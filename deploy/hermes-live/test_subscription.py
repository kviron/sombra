import asyncio
import json
import time
from tempfile import TemporaryDirectory
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from aiohttp import ClientSession

from music import SpokenCommands
from music_mcp import music_mcp

try:
    from subscription import BLOCK_BYTES, RoomMicrophone, SubscriptionCall, assistant_identity
except ModuleNotFoundError as error:
    if error.name not in ("aiortc", "av"):
        raise
    RoomMicrophone = None


class MusicCommandTests(unittest.TestCase):
    def test_speech_waits_for_matching_final_turn_and_original_consent(self):
        commands = SpokenCommands()
        commands.accept({"type": "input_transcript.added"}, 4)
        handoff = {"type": "delegation.created", "item": {
            "target": "client", "id": "handoff", "user_bidi_turn_id": "user-turn",
        }}
        self.assertIsNone(commands.accept(handoff, 4))
        self.assertIsNone(commands.accept({"type": "turn.done", "turn": {"role": "assistant"}}, 4))
        final = {"type": "turn.done", "turn": {
            "role": "user", "id": "user-turn", "transcript": "Включи песню Animals",
        }}
        self.assertEqual(commands.accept(final, 5), ("handoff", "Включи песню Animals", None))
        self.assertIsNone(commands.accept(handoff, 5))

    def test_follow_up_waits_for_model_handoff_and_keeps_released_revision(self):
        commands = SpokenCommands()
        commands.accept({"type": "input_transcript.added"}, 4)
        handoff = {"type": "delegation.created", "item": {
            "target": "client", "id": "handoff", "user_bidi_turn_id": "turn-1",
        }}
        final = {"type": "turn.done", "turn": {
            "role": "user", "id": "turn-1", "transcript": "Включи её",
        }}
        self.assertIsNone(commands.accept(final, None))
        self.assertEqual(commands.accept(handoff, None), ("handoff", "Включи её", 4))
        self.assertIsNone(commands.accept(handoff, None))


class MusicMcpTests(unittest.IsolatedAsyncioTestCase):
    async def test_discovers_tools_and_forwards_only_valid_parameters(self):
        async with music_mcp() as (url, tools), ClientSession() as client:
            tools.execute = AsyncMock(return_value={"changed": True})

            async def rpc(method, **params):
                async with client.post(url, json={
                    "jsonrpc": "2.0", "id": 1, "method": method, "params": params,
                }) as response:
                    return (await response.json())["result"]

            listing = await rpc("tools/list")
            status_tool = next(tool for tool in listing["tools"] if tool["name"] == "music_status")
            self.assertTrue(status_tool["annotations"]["readOnlyHint"])
            result = await rpc("tools/call", name="music_status")
            self.assertFalse(result["isError"])
            tools.execute.assert_awaited_once_with({"action": "status"})
            tools.execute.reset_mock()
            result = await rpc("tools/call", name="room_chat_send", arguments={"text": "Всем привет"})
            self.assertFalse(result["isError"])
            tools.execute.assert_awaited_once_with({"action": "chat_send", "text": "Всем привет"})
            tools.execute.reset_mock()
            result = await rpc("tools/call", name="music_play", arguments={"trackId": "found-track"})
            self.assertFalse(result["isError"])
            tools.execute.assert_awaited_once_with({"action": "play_now", "trackId": "found-track"})
            result = await rpc("tools/call", name="music_play", arguments={"query": "unresolved"})
            self.assertTrue(result["isError"])
            self.assertEqual(tools.execute.await_count, 1)


@unittest.skipIf(RoomMicrophone is None, "optional subscription dependencies")
class SubscriptionMicrophoneTests(unittest.TestCase):
    def test_only_current_consented_revision_is_sent(self):
        lease = {"consentRevision": 4, "allowedIdentities": ["person"]}
        call = SimpleNamespace(lease=lease, consent_ready=True, revision=4, expiry=time.monotonic() + 10)
        microphone = RoomMicrophone(call)
        voice = b"\xff\x01" * (BLOCK_BYTES // 2)

        microphone.enqueue(3, voice)
        microphone.enqueue(4, voice)
        self.assertEqual(microphone.next_block(), voice)
        self.assertEqual(microphone.next_block(), bytes(BLOCK_BYTES))

        microphone.enqueue(4, voice)
        lease["consentRevision"] = 5
        self.assertEqual(microphone.next_block(), bytes(BLOCK_BYTES))

        call.revision = 5
        microphone.enqueue(5, voice)
        lease["allowedIdentities"] = []
        self.assertEqual(microphone.next_block(), bytes(BLOCK_BYTES))

        lease["allowedIdentities"] = ["person"]
        microphone.enqueue(5, voice)
        call.expiry = time.monotonic() - 1
        self.assertEqual(microphone.next_block(), bytes(BLOCK_BYTES))


@unittest.skipIf(RoomMicrophone is None, "optional subscription dependencies")
class SubscriptionGreetingTests(unittest.IsolatedAsyncioTestCase):
    def test_identity_combines_hermes_persona_and_verified_room(self):
        with TemporaryDirectory() as folder:
            soul = Path(folder) / "SOUL.md"
            soul.write_text("Говорю спокойно и люблю игры.", encoding="utf-8")
            identity = assistant_identity({"assistantContext": {
                "name": "Сомбра", "username": "sombra", "bio": "ИИ-помощница",
                "group": "Игровая", "channel": "Гостиная", "private": "hidden-token",
            }}, soul)
        for text in ("Говорю спокойно", "Игровая", "Гостиная", "ИИ-помощница", "sombra"):
            self.assertIn(text, identity)
        self.assertNotIn("hidden-token", identity)

    async def test_slow_reply_preserves_confirmed_play_and_allows_next_command(self):
        call = SubscriptionCall(None, None, {"room": "pilot", "generation": "1", "revision": 0})
        call.tool_stack = SimpleNamespace(aclose=AsyncMock())
        call.room_music = AsyncMock(return_value={"selected": {"title": "Animals"}, "playing": True})
        tools = SimpleNamespace(execute=None)
        next_tools = SimpleNamespace(execute=None)

        async def slow_reply(_):
            await tools.execute({"action": "play_now", "trackId": "found-track"})
            await asyncio.Future()

        call.tool_start = asyncio.create_task(asyncio.sleep(0, result=(tools, slow_reply)))
        call.open_room_tools = AsyncMock(return_value=(next_tools, AsyncMock(return_value="На связи")))
        with patch("subscription.MUSIC_TURN_TIMEOUT", 0.05):
            result = await call.ask_music("Включи её", consentRevision=5)
        self.assertIn("Animals", result)
        self.assertIsNone(tools.execute)
        self.assertIsNone(call.tool_start)
        call.tool_stack.aclose.assert_awaited_once()
        self.assertEqual(call.room_music.await_count, 1)
        self.assertEqual(await call.ask_music("Ты тут?", consentRevision=6), "На связи")

    async def test_voice_announces_play_before_agent_finishes(self):
        call = SubscriptionCall(None, None, {"room": "pilot", "generation": "1", "revision": 0})
        call.room_music = AsyncMock(side_effect=[
            {"matches": [{"title": "Animals"}]},
            {"selected": {"title": "Animals"}, "playing": True},
        ])
        call.expiry = time.monotonic() + 10
        events = []
        call.channel = SimpleNamespace(send=lambda raw: events.append(json.loads(raw)))
        tools = SimpleNamespace(execute=None)
        release = asyncio.Event()
        announced = asyncio.Event()

        async def reply(_):
            await tools.execute({"action": "search", "query": "Animals"})
            self.assertEqual(events, [])
            await tools.execute({"action": "play_now", "trackId": "found-track"})
            announced.set()
            await release.wait()
            return "Включила Animals."

        call.tool_start = asyncio.create_task(asyncio.sleep(0, result=(tools, reply)))
        turn = asyncio.create_task(call.ask_music("Включи Animals", delegation="voice", consentRevision=5))
        try:
            await asyncio.wait_for(announced.wait(), 1)
            self.assertFalse(turn.done())
            self.assertEqual(len(events), 1)
            self.assertIn("«Включила.»", events[0]["content"][0]["text"])
            release.set()
            self.assertIsNone(await turn)
        finally:
            turn.cancel()
            await asyncio.gather(turn, return_exceptions=True)

    async def test_greeting_is_sent_once_without_a_room_message(self):
        call = SubscriptionCall(None, None, {"room": "pilot", "generation": "1", "revision": 0})
        call.verify = AsyncMock()
        call.expiry = time.monotonic() + 10
        call.appended = asyncio.Event()
        events = []

        def append(raw):
            events.append(json.loads(raw))
            call.appended.set()

        call.channel = SimpleNamespace(send=append)
        call.greet()
        call.greet()
        reader = asyncio.create_task(call.read_typed_inputs())
        try:
            await asyncio.wait_for(call.appended.wait(), 1)
        finally:
            reader.cancel()
            await asyncio.gather(reader, return_exceptions=True)
        call.verify.assert_awaited_once_with()
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["channel"], "speakable")
        self.assertIn("Всем привет! Сомбра на связи", events[0]["content"][0]["text"])
