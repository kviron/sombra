import asyncio
import base64
import importlib
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from gateway.platforms.event import MessageEvent, MessageType
from gateway.run_inbound import GatewayInboundMixin
from gateway.run_turn_runner import TurnRunner

runner = importlib.import_module('sombra-platform.public_runner')
adapter = importlib.import_module('sombra-platform.shared_host')
transport = importlib.import_module('sombra-platform.adapter')
PNG = base64.b64decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQ9y0HAAFyAORF3QdWAAAAAElFTkSuQmCC'
)
AUTHORITY = {
    'update_id': 1, 'bot_id': 'sombra', 'channel': 'dm',
    'sender': {'id': 'player'}, 'chat': {'id': 'dm', 'kind': 'direct'},
    'gameContext': {'id': 'medieval-dynasty', 'name': 'Medieval Dynasty',
                    'platform': 'windows', 'windowMode': 'borderless'},
}


class GameInputTest(unittest.TestCase):
    def run_public(self, text, supports_vision, *, attachment_unavailable=False):
        calls = []

        class Agent:
            def __init__(self, **kwargs):
                self.tools = []
                self.valid_tool_names = set()

            def run_conversation(self, message, **kwargs):
                calls.append((message, kwargs))
                return {'final_response': 'Подсказка по игре.'}

        async def authorize(payload):
            return AUTHORITY

        with (TemporaryDirectory() as temporary,
              patch('hermes_cli.config.load_config', return_value={}),
              patch('agent.image_routing.decide_image_input_mode', return_value='native' if supports_vision else 'text')):
            root = Path(temporary).resolve()
            inbound = root / 'inbound'
            inbound.mkdir()
            photo = inbound / 'game.png'
            photo.write_bytes(PNG)
            run = runner.create_public_callback(
                authorize=authorize, artifact_base=root, agent_class=Agent, registry=SimpleNamespace(get_entry=lambda name: None),
                resolve_provider=lambda: {'provider': 'fixture', 'model': 'fixture'}, provider_snapshot={},
            )
            result = asyncio.run(run({
                'authority': AUTHORITY, 'update': {'message': {'text': text, 'gameContext': {'name': 'Forged'}}},
                'artifact_dir': str(root / 'artifacts'),
                'media_urls': [] if attachment_unavailable else [str(photo)],
                'media_types': [] if attachment_unavailable else ['image/png'],
                'attachment_unavailable': attachment_unavailable,
            }, []))
            return result, calls

    def test_captionless_screenshot_is_multimodal_and_uses_authoritative_context(self):
        result, calls = self.run_public('', True)
        self.assertEqual(result['text'], 'Подсказка по игре.')
        message, kwargs = calls[0]
        self.assertTrue(message[0]['text'])
        self.assertEqual(message[1], {'type': 'image_url', 'image_url': {
            'url': 'data:image/png;base64,' + base64.b64encode(PNG).decode('ascii'),
        }})
        self.assertIn('Medieval Dynasty', kwargs['system_message'])
        self.assertNotIn('Forged', kwargs['system_message'])
        self.assertNotIn('game.png', str(message))

    def test_text_only_model_keeps_the_question_and_explains_the_missing_image(self):
        result, calls = self.run_public('Где находится деревня?', False)
        self.assertEqual(calls[0][0], 'Где находится деревня?')
        self.assertIn('изображение', result['text'])
        self.assertIn('Подсказка по игре.', result['text'])

    def test_captioned_screenshot_keeps_the_caption_with_the_pixels(self):
        _, calls = self.run_public('Где находится деревня?', True)
        parts, _ = calls[0]
        self.assertEqual(parts[0], {'type': 'text', 'text': 'Где находится деревня?'})
        self.assertEqual(parts[1]['type'], 'image_url')

    def test_unavailable_attachment_keeps_the_text_request(self):
        result, calls = self.run_public('Где находится деревня?', True, attachment_unavailable=True)
        self.assertEqual(calls[0][0], 'Где находится деревня?')
        self.assertIn('Вложение недоступно.', result['text'])
        self.assertIn('Подсказка по игре.', result['text'])

    def test_privileged_gateway_receives_the_staged_image_as_native_content(self):
        async def broker_call(operation, **kwargs):
            self.assertEqual((operation, kwargs), ('bot_attachment_file', {'update_id': 1}))
            return {'mime': 'application/octet-stream', 'data': base64.b64encode(PNG).decode('ascii')}

        async def authorize():
            return AUTHORITY

        with TemporaryDirectory() as temporary:
            fixture = SimpleNamespace(state_dir=Path(temporary), _authorize=authorize,
                                      broker=SimpleNamespace(acall=broker_call))
            media, types, kind, missing = asyncio.run(transport.SombraAdapter._inbound_media(
                fixture, {'update_id': 1, 'message': {'attachment': {'id': 'shot'}}},
            ))
            self.assertFalse(missing)
            self.assertEqual(types, ['image/png'])
            self.assertEqual(kind, MessageType.PHOTO)
            event = MessageEvent(text='Что видно?', message_type=kind, media_types=types, media_urls=media)
            state = SimpleNamespace(persistent=SimpleNamespace(native_image_paths=[]))
            gateway = SimpleNamespace(_decide_image_input_mode=lambda **kwargs: 'native',
                                      _session_state=lambda key: state, _peek_session_state=lambda key: state)
            gateway._consume_pending_native_image_paths = lambda key: GatewayInboundMixin._consume_pending_native_image_paths(gateway, key)
            text = asyncio.run(GatewayInboundMixin._enrich_inbound_images(gateway, None, 'dm', event.text, event.media_urls))
            turn = SimpleNamespace(_ctx=SimpleNamespace(session_key='dm', message=text), _runner=gateway)
            parts = TurnRunner._native_image_run_message(turn)
            self.assertEqual(parts[1], {'type': 'image_url', 'image_url': {
                'url': 'data:image/png;base64,' + base64.b64encode(PNG).decode('ascii'),
            }})
            self.assertFalse(state.persistent.native_image_paths)

    def test_privileged_hook_scopes_context_to_active_sombra_turn(self):
        scope = {'trusted': True, 'current': {'id': 1, 'turn_context': 'Medieval Dynasty'}}
        token = adapter.INVOCATION.set((object(), scope, '1'))
        try:
            self.assertEqual(adapter.bind_shared_agent_session(platform='sombra'), {'context': 'Medieval Dynasty'})
            self.assertIsNone(adapter.bind_shared_agent_session(platform='telegram'))
            self.assertIsNone(adapter.bind_shared_agent_session(platform='sombra', parent_session_id='delegate'))
        finally:
            adapter.INVOCATION.reset(token)
        self.assertIsNone(adapter.bind_shared_agent_session(platform='sombra'))
