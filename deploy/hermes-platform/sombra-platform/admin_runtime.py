from contextlib import contextmanager
from contextvars import ContextVar
import re

ENDPOINTS = {
    'openai': 'https://api.openai.com/v1',
    'openrouter': 'https://openrouter.ai/api/v1',
    'xai': 'https://api.x.ai/v1',
}
MODEL_ID = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.:/@+\-]{0,119}')
SECRET = re.compile(r'[A-Za-z0-9._+/=\-]{1,512}')
REASONING = ('', 'low', 'medium', 'high')


def model_id(value):
    return (isinstance(value, str) and MODEL_ID.fullmatch(value) and '://' not in value
            and not value.startswith(('sk-', 'sk_', 'eyJ')))


def validate_route(value):
    """Treat the runtime bridge as operator input with fixed provider endpoints."""
    if not isinstance(value, dict):
        return None
    provider = value.get('provider')
    models = value.get('models')
    key = value.get('api_key')
    if (not isinstance(provider, str) or provider not in ENDPOINTS
            or value.get('base_url') != ENDPOINTS[provider] or value.get('api_mode') != 'chat_completions'
            or not isinstance(key, str) or not SECRET.fullmatch(key)
            or not isinstance(models, list) or not 1 <= len(models) <= 40 or not all(map(model_id, models))
            or value.get('model') not in models or value.get('reasoning') not in REASONING):
        return None
    return {name: value[name] for name in ('provider', 'base_url', 'api_mode', 'api_key', 'model', 'models', 'reasoning')}


def selection(route, settings):
    model = settings.get('model') or ''
    reasoning = settings.get('reasoning') or ''
    if route:
        model = model if model in route['models'] else route['model']
        reasoning = reasoning or route['reasoning']
    return {'model': model, 'reasoning': reasoning}


def provider_kwargs(route):
    return {name: route[name] for name in ('provider', 'api_key', 'base_url', 'api_mode', 'model')}


def public_provider(route):
    if route:
        return {**provider_kwargs(route), 'sombra_managed_credentials': True}
    from .public_runner import existing_provider
    return existing_provider()


def keep_managed_credentials(agent):
    # The pinned SDK otherwise replaces an explicit key with a different key from the profile .env.
    agent._try_refresh_env_client_credentials = lambda: False
    return agent


def _platform(source):
    platform = getattr(source, 'platform', None)
    return getattr(platform, 'value', platform)


def _gateway_turn_binding(runner):
    binding = getattr(runner, '_sombra_managed_turn_binding', None)
    if binding is not None:
        return binding

    build_turn = runner._run_agent_build_turn_context
    profile_fallback = runner._refresh_fallback_model
    binding = ContextVar('sombra_managed_gateway_admission', default=None)
    executing = ContextVar('sombra_managed_gateway_execution', default=False)

    def build(disp, AIAgent, *, source, session_key, **params):
        bound = binding.get()
        if (bound is None or _platform(source) != 'sombra' or session_key != bound[0]
                or params.get('inbound_message_id') != bound[1]):
            return build_turn(disp, AIAgent, source=source, session_key=session_key, **params)

        def make_agent(*args, **kwargs):
            return keep_managed_credentials(AIAgent(*args, **kwargs))

        ctx, turn, cleanup = build_turn(disp, make_agent, source=source, session_key=session_key, **params)
        run = turn._run_sync_scoped

        def run_managed():
            # At the pinned SDK revision, the opener's auto-reset has finished. The executor
            # resolves the route and reasoning next, then constructs or reuses its AIAgent.
            conversation = runner._session_state(session_key).conversation
            old_model, old_reasoning = conversation.model_override, conversation.reasoning_override
            override, reasoning = bound[2:]
            conversation.model_override = override
            conversation.reasoning_override = reasoning
            token = executing.set(True)
            try:
                return run()
            finally:
                executing.reset(token)
                if conversation.model_override is override:
                    conversation.model_override = old_model
                if conversation.reasoning_override is reasoning:
                    conversation.reasoning_override = old_reasoning

        turn._run_sync_scoped = run_managed
        return ctx, turn, cleanup

    def fallback():
        return None if executing.get() else profile_fallback()

    runner._run_agent_build_turn_context = build
    runner._refresh_fallback_model = fallback
    runner._sombra_managed_turn_binding = binding
    return binding


@contextmanager
def bind_gateway_turn(runner, source, message_id, route, reasoning, pool):
    if _platform(source) != 'sombra' or not message_id:
        raise ValueError('Missing managed Sombra turn identity')
    session_key = runner._session_key_for_source(source)
    if not session_key:
        raise ValueError('Missing managed Sombra session identity')
    binding = _gateway_turn_binding(runner)
    override = {
        **provider_kwargs(route),
        'credential_pool': pool,
        # The pinned cache signature includes capabilities. Keep managed agents separate
        # even when the profile currently uses the same model, endpoint and key.
        'capabilities': {'sombra_managed_credentials': True},
    }
    token = binding.set((session_key, str(message_id), override, reasoning))
    try:
        yield
    finally:
        binding.reset(token)
