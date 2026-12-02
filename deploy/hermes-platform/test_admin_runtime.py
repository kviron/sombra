import importlib.util
from pathlib import Path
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


if __name__ == '__main__':
    unittest.main()
