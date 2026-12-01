"""Catalog tests run without importing an installed Hermes gateway version."""
import ast
import asyncio
import contextvars
import importlib.util
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

PLUGIN = Path(__file__).with_name('sombra-platform')
spec = importlib.util.spec_from_file_location('sombra_sticker_catalog', PLUGIN / 'sticker_reactions.py')
reactions = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reactions)


def host_method(name):
    # Execute the real transport methods in isolation: the local Hermes install may
    # have a different gateway event API from the explicitly pinned deployed SDK.
    tree = ast.parse((PLUGIN / 'shared_host.py').read_text(encoding='utf-8'))
    cls = next(node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == 'SharedHostAdapter')
    method = next(node for node in cls.body if isinstance(node, ast.AsyncFunctionDef) and node.name == name)
    namespace = {'time': time, 'INVOCATION': contextvars.ContextVar('catalog_test'),
                 'voice_diagnostics': SimpleNamespace(command_matches=lambda *_: False),
                 'STICKER_REPLY': reactions.STICKER_REPLY}
    exec(compile(ast.Module(body=[method], type_ignores=[]), str(PLUGIN / 'shared_host.py'), 'exec'), namespace)
    return namespace[name]


class Rejected(Exception):
    def __init__(self, code):
        self.code = code


class LiveCatalogTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.fallback = reactions.Reactions({'stickers': [
            {'id': 'hello', 'name': 'Привет', 'keywords': [], 'emotion': 'машет'}]})
        self.catalog = reactions.LiveCatalog(self.fallback)
        self.item = {'id': 'private-imported-42', 'name': 'Новая луна', 'keywords': ['🌙', 'мой ключ'],
                     'pack': 'Мои стикеры', 'unrelated_secret': 'must not be forwarded'}

    async def test_live_names_keys_emoji_and_canonical_ids(self):
        fetch = AsyncMock(return_value={'stickers': [self.item]})
        current = await self.catalog.snapshot(fetch)
        fetch.assert_awaited_once_with('bot_get_stickers')
        for text in ['пришли стикер Новая луна', '/ask@sombra отправь стикер 🌙', 'Сомбра, скинь стикер мой ключ']:
            self.assertEqual(current.select(text), ('private-imported-42', True))
        self.assertEqual(current.ids['private-imported-42'], 'private-imported-42')
        self.assertNotIn('must not be forwarded', str(vars(current)))
        self.assertIn('Мои стикеры', current.describe('private-imported-42'))

    async def test_next_update_replaces_names_keys_and_ids(self):
        first = await self.catalog.snapshot(AsyncMock(return_value={'stickers': [self.item]}))
        second = await self.catalog.snapshot(AsyncMock(return_value={'stickers': [
            dict(self.item, id='replacement-id', name='Солнце', keywords=['☀️'])]}))
        self.assertEqual(first.select('пришли стикер 🌙'), ('private-imported-42', True))
        self.assertEqual(second.select('пришли стикер 🌙'), (None, True))
        self.assertEqual(second.select('пришли стикер ☀️'), ('replacement-id', True))
        self.assertEqual(second.select('пришли стикер ☀'), ('replacement-id', True))

    async def test_successful_empty_list_never_resurrects_bundle(self):
        empty = await self.catalog.snapshot(AsyncMock(return_value={'stickers': []}))
        self.assertEqual(empty.select('Привет'), (None, False))
        after = await self.catalog.snapshot(AsyncMock(side_effect=Rejected('UNKNOWN_OPERATION')))
        self.assertEqual(after.select('пришли стикер Привет'), (None, True))

    async def test_fallback_is_only_exact_unknown_operation_before_live_success(self):
        old = await self.catalog.snapshot(AsyncMock(side_effect=Rejected('UNKNOWN_OPERATION')))
        self.assertIs(old, self.fallback)
        for error in [Rejected('FORBIDDEN'), Rejected('UNKNOWN_OPERATION detail'), TimeoutError(), ValueError('UNKNOWN_OPERATION')]:
            with self.subTest(error=type(error).__name__):
                current = await self.catalog.snapshot(AsyncMock(side_effect=error))
                self.assertFalse(current.names)
        await self.catalog.snapshot(AsyncMock(return_value={'stickers': [self.item]}))
        current = await self.catalog.snapshot(AsyncMock(side_effect=TimeoutError()))
        self.assertFalse(current.names)

    async def test_malformed_catalog_never_enables_bundle(self):
        for value in [{}, {'stickers': None}, {'stickers': [{'id': 'bad'}]},
                      {'stickers': [dict(self.item, keywords='🌙')]}, {'stickers': [self.item] * 1001}]:
            with self.subTest(value_type=type(value).__name__):
                current = await self.catalog.snapshot(AsyncMock(return_value=value))
                self.assertFalse(current.names)

    async def test_cancellation_is_propagated(self):
        with self.assertRaises(asyncio.CancelledError):
            await self.catalog.snapshot(AsyncMock(side_effect=asyncio.CancelledError()))

    async def test_delivery_uses_exact_catalog_id_and_existing_durable_part_boundary(self):
        current = await self.catalog.snapshot(AsyncMock(return_value={'stickers': [self.item]}))
        scope = {'sticker_catalog': current}
        host = SimpleNamespace(current={'failed': False, 'parts': 0}, channel='chat-one',
                               _reactions=self.fallback, _scope=lambda: scope, _part=AsyncMock())
        send = host_method('_send_sticker_reaction')
        await send(host, 'private-imported-42', explicit=False)
        host._part.assert_awaited_once_with('', sticker='private-imported-42')
        await send(host, 'private-imported-42', explicit=False)
        host._part.assert_awaited_once()
        await send(host, 'private-imported-42', explicit=True)
        self.assertEqual(host._part.await_count, 2)
        await send(host, 'foreign-sticker-id', explicit=True)
        self.assertEqual(host._part.await_count, 2)

    async def test_selection_refreshes_before_local_response_and_replacement_send(self):
        scope = {}
        responses = []
        async def ingest(update, canonical, *, local_response):
            responses.append(await local_response(None, None))
        host = SimpleNamespace(_semaphore=asyncio.Semaphore(1), _sticker_catalog=self.catalog,
                               broker=SimpleNamespace(acall=AsyncMock(return_value={'stickers': [self.item]})),
                               bot_handle='sombra', _public_ingest=ingest)
        run = host_method('_run_scope')
        await run(host, scope, {'update_id': 1, 'message': {'text': 'пришли стикер 🌙'}}, {'access': {}})
        self.assertEqual(responses, [{'sticker': 'private-imported-42', 'media': []}])
        self.assertIn('sticker_catalog', scope)
        host.broker.acall.return_value = {'stickers': []}
        await run(host, scope, {'update_id': 2, 'message': {'text': 'пришли стикер 🌙'}}, {'access': {}})
        self.assertNotIn('sticker', responses[-1])
        self.assertFalse(scope['sticker_catalog'].names)

    def test_legacy_mirror_is_identical(self):
        mirror = PLUGIN.parents[1] / 'hermes-stickers' / 'sticker_reactions.py'
        self.assertEqual(mirror.read_bytes(), (PLUGIN / 'sticker_reactions.py').read_bytes())


if __name__ == '__main__':
    unittest.main()
