import asyncio
import base64
import importlib
import sqlite3
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

gifs = importlib.import_module('sombra-platform.gif_tools')
native = importlib.import_module('sombra-platform.native_tools')
LINK = 'https://klipy.com/gifs/happy-cat'
CLIP = 'https://klipy.com/clips/happy-cat--kabcd1234'
MEME = 'https://klipy.com/static-memes/happy-cat'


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

    async def test_search_forwards_clip_and_meme_kinds(self):
        for kind, link in (('clip', CLIP), ('meme', MEME)):
            with self.subTest(kind=kind):
                item = {'link': link, 'kind': kind}
                self.adapter.broker.acall.return_value = {'items': [item]}
                result = await gifs.execute('sombra_gif_search', {'query': ' cat ', 'kind': kind})
                self.assertEqual(result['items'], [item])
                self.adapter.broker.acall.assert_awaited_with(
                    'bot_gif_search', update_id=42, query='cat', kind=kind)

    async def test_native_and_public_registrations_offer_typed_media_search(self):
        authority = {'bot_id': 'sombra', 'channel': 'dm', 'chat': 'chat', 'sender': 'user', 'update_id': 42}
        identity = ('sombra', 'dm', 'chat', 'user')
        self.adapter._authorize = AsyncMock(return_value=authority)
        item = {'link': CLIP, 'kind': 'clip'}
        self.adapter.broker.acall.return_value = {'items': [item]}
        shared_host = importlib.import_module('sombra-platform.shared_host')
        native_tools = {}

        def register_tool(name, **tool):
            native_tools[name] = tool

        gifs.register(SimpleNamespace(register_tool=register_tool))
        with patch.object(shared_host, 'get_current_adapter', return_value=self.adapter):
            public = gifs.public_wrappers(identity, 42)['sombra_gif_search']
            native_tool = native_tools['sombra_gif_search']
            self.assertEqual(native_tool['schema'], public.schema)
            self.assertEqual(public.schema['parameters']['properties']['kind']['enum'], ['gif', 'clip', 'meme'])
            args = {'query': 'cat', 'kind': 'clip'}
            public.validate(args)
            self.assertEqual(await public.handler(args, None, None), {'items': [item]})
            self.assertIn(CLIP, await native_tool['handler'](args))

    async def test_send_delivers_clip_or_meme_publication_once(self):
        for kind, link in (('clip', CLIP), ('meme', MEME)):
            with self.subTest(kind=kind):
                self.adapter.current.clear()
                self.adapter._part.reset_mock()
                self.adapter.broker.acall.return_value = {'link': link, 'kind': kind}
                result = await gifs.execute('sombra_gif_send', {'link': link})
                self.assertTrue(result['sent'])
                again = await gifs.execute('sombra_gif_send', {'link': link})
                self.assertTrue(again['already_sent'])
                self.adapter._part.assert_awaited_once_with(link)

    async def test_reaction_limit_is_shared_across_media_kinds(self):
        await gifs.execute('sombra_gif_send', {'link': LINK})
        self.adapter.broker.acall.return_value = {'link': CLIP, 'kind': 'clip'}
        result = await gifs.execute('sombra_gif_send', {'link': CLIP})
        self.assertIn('error', result)
        self.adapter._part.assert_awaited_once_with(LINK)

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

    async def test_clip_inspection_uses_video_frames_and_limits_claims_about_audio(self):
        video = 'https://static.klipy.com/cat.mp4'
        self.adapter.broker.acall.return_value = {'link': CLIP, 'kind': 'clip', 'video': video}
        vision = importlib.import_module('tools.vision_tools')
        analyze = AsyncMock(return_value={'success': True, 'analysis': 'A cat waves.'})
        with patch.object(gifs, 'contact_sheet', return_value=b'png-frames') as frames:
            with patch.object(vision, 'vision_analyze_tool', analyze):
                result = await gifs.execute('sombra_gif_inspect', {'link': CLIP})
        frames.assert_called_once_with(video)
        self.assertEqual(result['sampled_frames'], 6)
        self.assertIn('audio', analyze.call_args.args[1])

    async def test_meme_inspection_uses_the_full_image_with_its_actual_type(self):
        image = 'https://static1.klipy.com/cat.webp'
        self.adapter.broker.acall.return_value = {
            'link': MEME, 'kind': 'meme', 'image': image, 'preview': image + '?small', 'video': '',
        }
        data = b'RIFF\x00\x00\x00\x00WEBP'
        runner = importlib.import_module('sombra-platform.public_runner')
        vision = importlib.import_module('tools.vision_tools')
        analyze = AsyncMock(return_value={'success': True, 'analysis': 'Caption: me on Monday.'})
        with patch.object(runner, 'fetch_public', return_value=(data, 'application/octet-stream')) as fetch:
            with patch.object(vision, 'vision_analyze_tool', analyze):
                result = await gifs.execute('sombra_gif_inspect', {'link': MEME})
        self.assertEqual(fetch.call_args.args[0], image)
        self.assertEqual(analyze.call_args.args[0], 'data:image/webp;base64,' + base64.b64encode(data).decode())
        self.assertEqual(result['analysis'], 'Caption: me on Monday.')
        self.assertNotIn('sampled_frames', result)

    def test_external_links_and_extra_arguments_are_refused(self):
        for link in ('http://klipy.com/gifs/cat', LINK + '?redirect=x', 'https://evil.test/gifs/cat',
                     'file:///etc/passwd', CLIP + '/tail', MEME + '#tail', 'https://klipy.com/memes/cat'):
            with self.assertRaises(ValueError):
                gifs.validate('sombra_gif_send', {'link': link})
        with self.assertRaises(ValueError):
            gifs.validate('sombra_gif_search', {'query': 'cat', 'channel': 'other'})
        for kind in ('video', None, []):
            with self.assertRaises(ValueError):
                gifs.validate('sombra_gif_search', {'query': 'cat', 'kind': kind})


if __name__ == '__main__':
    unittest.main()
