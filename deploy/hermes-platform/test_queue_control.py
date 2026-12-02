import asyncio
import importlib
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch

shared = importlib.import_module("sombra-platform.shared_host")


class QueueControlTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.adapter = object.__new__(shared.SharedHostAdapter)
        self.adapter.bot_handle = "hermes"
        self.adapter.broker = SimpleNamespace(acall=AsyncMock())
        self.adapter._active_key = "alice"
        self.adapter._task_updates = {"alice": 3}
        self.adapter._scopes = {
            actor: {"journal": shared.Journal(Path(temporary.name) / f"{actor}.sqlite", {"actor": actor})}
            for actor in ("alice", "bob")
        }
        for scope in self.adapter._scopes.values():
            self.addCleanup(scope["journal"].db.close)
        self.adapter._new_scope = lambda canonical: (canonical["sender"], self.adapter._scopes[canonical["sender"]])
        self.adapter.gateway_runner = SimpleNamespace(
            _session_key_for_source=Mock(return_value="exact-session"),
            _interrupt_and_clear_session=AsyncMock(),
            request_restart=Mock(return_value=True),
        )
        self.adapter.cancel_session_processing = AsyncMock()
        self.adapter._tasks = {"alice": asyncio.create_task(asyncio.sleep(600))}
        self.addAsyncCleanup(self.cleanup_task)

    async def cleanup_task(self):
        task = self.adapter._tasks["alice"]
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)

    def test_only_exact_text_command_targets_this_platform(self):
        def command(text, **fields):
            return self.adapter._is_stop_update({"message": {"text": text, **fields}})

        self.assertTrue(command(" /STOP "))
        self.assertTrue(command("@Hermes /stop"))
        self.assertTrue(command("/stop@hermes"))
        self.assertFalse(command("/stop@telegram"))
        self.assertFalse(command("/stop now"))
        self.assertFalse(command("/stop@"))
        self.assertFalse(command("/stop", attachments=[{"id": "file"}]))

    async def test_chat_stop_interrupts_own_session_fences_update_and_confirms_once(self):
        source = object()
        self.adapter._scopes["alice"]["current"] = {"source": source}
        stop = {"update_id": 4, "message": {"text": "/stop"}}
        await self.adapter._stop_chat_turn(stop, {"sender": "alice"})
        self.assertTrue(self.adapter._tasks["alice"].cancelled())
        self.adapter.gateway_runner._interrupt_and_clear_session.assert_awaited_once_with(
            "exact-session", source, interrupt_reason="/stop", invalidation_reason="sombra_stop"
        )
        self.adapter.cancel_session_processing.assert_awaited_once_with("exact-session")
        self.adapter.broker.acall.assert_any_await("bot_ack", update_id=3, cancelled=True)
        self.adapter.broker.acall.assert_any_await(
            "bot_reply", update_id=4, response_key="stop_status", text="Задача остановлена."
        )
        await self.adapter._stop_chat_turn(stop, {"sender": "alice"})
        self.adapter.gateway_runner._interrupt_and_clear_session.assert_awaited_once()
        self.adapter.broker.acall.assert_any_await(
            "bot_reply", update_id=4, response_key="stop_status", text="Задача остановлена."
        )

    async def test_cancellation_retries_before_teardown_if_durable_ack_fails(self):
        scope = self.adapter._scopes["alice"]
        scope["current"] = {"source": object()}
        self.adapter.broker.acall.side_effect = [OSError("temporary failure"), {}]
        with self.assertRaises(OSError):
            await self.adapter._cancel_scope("alice")
        self.assertFalse(self.adapter._tasks["alice"].done())
        self.assertNotIn("cancelled_update", scope)
        self.adapter.gateway_runner._interrupt_and_clear_session.assert_not_awaited()
        self.assertTrue(await self.adapter._cancel_scope("alice"))
        await asyncio.gather(self.adapter._tasks["alice"], return_exceptions=True)
        self.assertTrue(self.adapter._tasks["alice"].cancelled())

    async def test_sdk_interrupt_failure_still_fences_replay_and_attempts_session_cleanup(self):
        scope = self.adapter._scopes["alice"]
        scope["current"] = {"source": object()}

        async def fail_interrupt(*args, **kwargs):
            self.adapter.broker.acall.assert_awaited_once_with("bot_ack", update_id=3, cancelled=True)
            raise RuntimeError("interrupt failed")

        self.adapter.gateway_runner._interrupt_and_clear_session.side_effect = fail_interrupt
        self.assertFalse(await self.adapter._cancel_scope("alice"))
        self.adapter.cancel_session_processing.assert_awaited_once_with("exact-session")
        await asyncio.gather(self.adapter._tasks["alice"], return_exceptions=True)
        self.assertTrue(self.adapter._tasks["alice"].cancelled())

    async def test_chat_stop_cannot_cancel_other_author_or_newer_task(self):
        for actor, update_id in (("bob", 4), ("alice", 2)):
            await self.adapter._stop_chat_turn(
                {"update_id": update_id, "message": {"text": "/stop"}}, {"sender": actor}
            )
            self.assertFalse(self.adapter._tasks["alice"].done())
            self.adapter.broker.acall.assert_any_await(
                "bot_reply", update_id=update_id, response_key="stop_status",
                text="В этом чате нет вашей выполняющейся задачи."
            )

    async def test_restart_requires_supervisor_and_acknowledgement_before_request(self):
        operation = {"id": "restart-id", "action": "restart"}
        self.adapter._queue_exchange = AsyncMock(return_value={"operation": operation})
        with patch("gateway.restart.is_gateway_supervisor_process", return_value=False):
            await self.adapter._apply_queue_operation(operation)
        self.adapter.gateway_runner.request_restart.assert_not_called()
        self.adapter._queue_exchange.assert_awaited_once_with(operationId="restart-id", result="failed")
        self.adapter._queue_exchange.reset_mock()
        with patch("gateway.restart.is_gateway_supervisor_process", return_value=True):
            await self.adapter._apply_queue_operation(operation)
        self.adapter._queue_exchange.assert_awaited_once_with(operationId="restart-id", result="restarting")
        self.adapter.gateway_runner.request_restart.assert_called_once_with(detached=False, via_service=True)
