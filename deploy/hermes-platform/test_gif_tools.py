import asyncio
import importlib
import sqlite3
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

gifs = importlib.import_module('sombra-platform.gif_tools')
native = importlib.import_module('sombra-platform.native_tools')
LINK = 'https://klipy.com/gifs/happy-cat'


class GifToolsTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.item = {'link': LINK, 'title': 'Happy cat', 'video': 'https://static.klipy.com/cat.mp4'}
        self.adapter = SimpleNamespace(current={}, broker=SimpleNamespace(acall=AsyncMock(return_value=self.item)),
                                       _part=AsyncMock(return_value=('part-1', {})))
        owner_loop = asyncio.get_running_loop()
        self.adapter._scope = lambda: {'event_loop': owner_loop}
        self.live = patch.object(native, '_live', AsyncMock(return_value=(self.adapter, 42)))
        self.live.start()
        self.addCleanup(self.live.stop)

    async def test_send_uses_link_and_durable_delivery_only_once(self):
        result = await gifs.execute('sombra_gif_send', {'link': LINK})
        self.assertTrue(result['sent'])
        self.adapter._part.assert_awaited_once_with(LINK)
        again = await gifs.execute('sombra_gif_send', {'link': LINK})
        self.assertTrue(again['already_sent'])
        self.adapter._part.assert_awaited_once()

    async def test_native_worker_delivers_on_the_journal_owning_loop(self):
        connection = sqlite3.connect(':memory:')
        self.addCleanup(connection.close)
        connection.execute('CREATE TABLE parts(link TEXT)')
        owner_loop = asyncio.get_running_loop()
        self.adapter._scope = lambda: {'event_loop': owner_loop}

        async def deliver(link):
            connection.execute('INSERT INTO parts VALUES (?)', (link,))
            return 'part-1', {}

        self.adapter._part = deliver
        result = await asyncio.to_thread(lambda: asyncio.run(gifs.execute('sombra_gif_send', {'link': LINK})))
        self.assertTrue(result['sent'])
        self.assertEqual(connection.execute('SELECT link FROM parts').fetchall(), [(LINK,)])

    async def test_no_confirmation_or_deduplication_after_delivery_failure(self):
        self.adapter._part.side_effect = ValueError('delivery failed')
        with self.assertRaises(ValueError):
            await gifs.execute('sombra_gif_send', {'link': LINK})
        self.assertEqual(self.adapter.current['gif_sent'], {})

    async def test_search_is_scoped_and_limits_results(self):
        self.adapter.broker.acall.return_value = {'items': [self.item] * 24}
        result = await gifs.execute('sombra_gif_search', {'query': ' 😂 '})
        self.assertEqual(len(result['items']), 8)
        self.adapter.broker.acall.assert_awaited_once_with('bot_gif_search', update_id=42, query='😂')

    async def test_revocation_after_lookup_prevents_send(self):
        with patch.object(native, '_live', AsyncMock(side_effect=[(self.adapter, 42), ValueError('revoked')])):
            with self.assertRaises(ValueError):
                await gifs.execute('sombra_gif_send', {'link': LINK})
        self.adapter._part.assert_not_awaited()

    async def test_switched_turn_prevents_send(self):
        with patch.object(native, '_live', AsyncMock(side_effect=[(self.adapter, 42), (self.adapter, 43)])):
            with self.assertRaises(ValueError):
                await gifs.execute('sombra_gif_send', {'link': LINK})
        self.adapter._part.assert_not_awaited()

    async def test_inspection_passes_pixels_to_vision(self):
        vision = importlib.import_module('tools.vision_tools')
        analyze = AsyncMock(return_value={'success': True, 'analysis': 'A cat waves.'})
        with patch.object(gifs, 'contact_sheet', return_value=b'png-frames'), patch.object(vision, 'vision_analyze_tool', analyze):
            result = await gifs.execute('sombra_gif_inspect', {'link': LINK})
        self.assertEqual(result['analysis'], 'A cat waves.')
        self.assertTrue(analyze.call_args.args[0].startswith('data:image/png;base64,'))

    async def test_failed_vision_is_not_claimed_as_inspection(self):
        vision = importlib.import_module('tools.vision_tools')
        with patch.object(gifs, 'contact_sheet', return_value=b'png'), patch.object(vision, 'vision_analyze_tool', AsyncMock(return_value={'success': False})):
            result = await gifs.execute('sombra_gif_inspect', {'link': LINK})
        self.assertIn('error', result)

    def test_external_links_and_extra_arguments_are_refused(self):
        for link in ('http://klipy.com/gifs/cat', LINK + '?redirect=x', 'https://evil.test/gifs/cat', 'file:///etc/passwd'):
            with self.assertRaises(ValueError):
                gifs.validate('sombra_gif_send', {'link': link})
        with self.assertRaises(ValueError):
            gifs.validate('sombra_gif_search', {'query': 'cat', 'channel': 'other'})


if __name__ == '__main__':
    unittest.main()
