import importlib
import unittest
from types import SimpleNamespace
from unittest.mock import patch

trace = importlib.import_module('sombra-platform.agent_trace')


class AgentTraceTest(unittest.TestCase):
    def test_credentials_are_redacted_inside_nested_and_json_results(self):
        value = trace.clean({'authorization':'Bearer raw-secret', 'items':[{'api_key':'secret-value'}],
                             'result':'{"password":"secret-pass","text":"ok"}'})
        self.assertNotIn('secret', str(value))
        self.assertEqual(value['result']['text'], 'ok')

    def test_tool_start_and_result_share_call_identity(self):
        with patch.object(trace, 'publish') as publish:
            trace.tool_event('sombra_gif_search', {'query':'cat'}, 'call-1')
            trace.tool_event('sombra_gif_search', {'query':'cat'}, 'call-1', result={'items':[]}, status='complete')
        first, second = [call.args[0] for call in publish.call_args_list]
        self.assertEqual(first['id'], second['id'])
        self.assertEqual(second['result'], {'items':[]})

    def test_only_sdk_exposed_reasoning_text_is_recorded(self):
        with patch.object(trace, 'publish') as publish:
            trace.reasoning_event(assistant_message=SimpleNamespace(reasoning_content='Проверяю результаты.'), api_call_count=2)
            trace.reasoning_event(assistant_message={'encrypted_reasoning':'opaque'}, api_call_count=3)
        publish.assert_called_once()
        self.assertEqual(publish.call_args.args[0]['text'], 'Проверяю результаты.')

    def test_large_and_binary_results_have_visible_replacement(self):
        self.assertEqual(trace.clean('data:image/png;base64,abc'), '[Двоичные данные]')
        self.assertIn('сокращён', trace.clean('long text ' * 2000))

    def test_complete_authentication_and_cookie_header_lines_are_redacted(self):
        value = trace.clean('HTTP/1.1 200 OK\nAuthorization: Basic dXNlcjpwYXNz\nCookie: theme=dark; session=private-session\nSet-Cookie: sid=private-cookie; Secure\nContent-Type: text/plain')
        for secret in ['dXNlcjpwYXNz', 'private-session', 'private-cookie']:
            self.assertNotIn(secret, value)
        self.assertIn('Content-Type: text/plain', value)
