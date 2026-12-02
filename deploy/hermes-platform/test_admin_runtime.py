import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest

spec = importlib.util.spec_from_file_location('admin_runtime', Path(__file__).parent / 'sombra-platform' / 'admin_runtime.py')
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)


class AdminRuntimeTests(unittest.TestCase):
    def fixture(self):
        return {
            'provider': 'openrouter', 'api_mode': 'chat_completions',
            'base_url': 'https://openrouter.ai/api/v1', 'api_key': 'test-managed-key',
            'model': 'openai/default', 'models': ['openai/default', 'openai/alternate'],
            'reasoning': 'medium',
        }

    def test_only_known_endpoints_and_valid_models_can_receive_managed_credentials(self):
        route = self.fixture()
        self.assertEqual(runtime.validate_route(route), route)
        for modification in (
            {'base_url': 'https://example.test'},
            {'provider': 'openai'},
            {'api_mode': 'codex_app_server'},
            {'model': 'unlisted'},
            {'models': ['https://example.test/key']},
            {'api_key': 'broken\nsecret'},
        ):
            self.assertIsNone(runtime.validate_route({**route, **modification}))

    def test_model_choice_is_scoped_to_the_active_provider_catalog(self):
        route = self.fixture()
        self.assertEqual(runtime.selection(route, {'model': 'other/unlisted', 'reasoning': ''}),
                         {'model': 'openai/default', 'reasoning': 'medium'})
        self.assertEqual(runtime.selection(route, {'model': 'openai/alternate', 'reasoning': 'high'}),
                         {'model': 'openai/alternate', 'reasoning': 'high'})
        self.assertEqual(runtime.selection(None, {'model': 'old', 'reasoning': 'low'}),
                         {'model': 'old', 'reasoning': 'low'})

    def test_gateway_credentials_are_applied_after_reset_for_only_the_admitted_turn(self):
        conversation = SimpleNamespace(model_override={'model': 'old'}, reasoning_override={'level': 'old'})
        fallback = object()

        class FakeAgent:
            def __init__(self):
                self._try_refresh_env_client_credentials = lambda: True

        class Runner:
            def _session_key_for_source(self, source):
                return source.scope_id

            def _session_state(self, key):
                return SimpleNamespace(conversation=conversation)

            def _refresh_fallback_model(self):
                return fallback

            def _run_agent_build_turn_context(self, disp, AIAgent, *, source, session_key, **params):
                def run():
                    if params.get('fail'):
                        raise RuntimeError('simulated turn failure')
                    return (conversation.model_override, conversation.reasoning_override,
                            self._refresh_fallback_model(), AIAgent()._try_refresh_env_client_credentials())

                return None, SimpleNamespace(_run_sync_scoped=run), None

        runner = Runner()
        source = SimpleNamespace(platform='sombra', scope_id='sombra-session')
        route = self.fixture()
        pool = object()

        def finish(source, message, **params):
            _, turn, _ = runner._run_agent_build_turn_context(
                None, FakeAgent, source=source, session_key=source.scope_id,
                inbound_message_id=message, **params,
            )
            return turn._run_sync_scoped()

        with runtime.bind_gateway_turn(runner, source, 'inbound', route, {'level': 'high'}, pool):
            conversation.model_override = conversation.reasoning_override = None
            other = SimpleNamespace(platform='telegram', scope_id=source.scope_id)
            self.assertEqual(finish(other, 'inbound'), (None, None, fallback, True))
            self.assertEqual(finish(source, 'other-message'), (None, None, fallback, True))
            override, reasoning, selected_fallback, refreshed = finish(source, 'inbound')
            self.assertEqual(override['api_key'], route['api_key'])
            self.assertEqual(override['model'], route['model'])
            self.assertIs(override['credential_pool'], pool)
            self.assertEqual(override['capabilities'], {'sombra_managed_credentials': True})
            self.assertEqual(reasoning, {'level': 'high'})
            self.assertIsNone(selected_fallback)
            self.assertFalse(refreshed)
            with self.assertRaises(RuntimeError):
                finish(source, 'inbound', fail=True)
            self.assertIsNone(conversation.model_override)
            self.assertIsNone(conversation.reasoning_override)

        self.assertEqual(finish(source, 'inbound'), (None, None, fallback, True))


if __name__ == '__main__':
    unittest.main()
