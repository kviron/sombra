import importlib
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock

adapter = importlib.import_module('sombra-platform.shared_host')


class ModelCatalogTest(unittest.IsolatedAsyncioTestCase):
    async def test_only_active_provider_models_are_published_with_default_first(self):
        broker = SimpleNamespace(acall=AsyncMock())
        fixture = SimpleNamespace(
            broker=broker,
            _configured_default_route=AsyncMock(return_value=('chosen', 'current')),
            _model_variants=AsyncMock(return_value=[
                {'provider': 'other', 'models': ['unavailable']},
                {'provider': 'current', 'models': ['chosen', 'second']},
            ]),
        )
        await adapter.SharedHostAdapter._publish_model_catalog(fixture)
        broker.acall.assert_awaited_once_with('bot_publish_model_catalog', models=['chosen', 'second'])

    async def test_unavailable_catalog_does_not_clear_previous_models(self):
        broker = SimpleNamespace(acall=AsyncMock())
        fixture = SimpleNamespace(broker=broker,
                                  _configured_default_route=AsyncMock(return_value=('', '')),
                                  _model_variants=AsyncMock(return_value=[]))
        await adapter.SharedHostAdapter._publish_model_catalog(fixture)
        broker.acall.assert_not_awaited()
