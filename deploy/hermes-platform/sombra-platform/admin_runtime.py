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
