import asyncio
import base64
import json
import unittest

import aiohttp

from service import Call, EndSession, INPUT, OUTPUT


def message(event):
    return aiohttp.WSMessage(aiohttp.WSMsgType.TEXT, json.dumps(event), "")


class Socket:
    def __init__(self):
        self.receives = asyncio.Queue()
        self.sent = []
        self.bytes = []
        self.sent_event = asyncio.Event()

    async def send_json(self, event):
        self.sent.append(event)
        self.sent_event.set()

    async def send_bytes(self, data):
        self.bytes.append(data)

    async def receive(self, timeout=None):
        return await asyncio.wait_for(self.receives.get(), timeout)

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.receive()

    def feed(self, **event):
        self.receives.put_nowait(message(event))

    def feed_audio(self, seq, revision, pcm):
        self.receives.put_nowait(aiohttp.WSMessage(
            aiohttp.WSMsgType.BINARY, INPUT.pack(revision, seq) + pcm, ""))

    async def wait_for_event(self, kind, count=1):
        async with asyncio.timeout(5):
            while sum(event["type"] == kind for event in self.sent) < count:
                self.sent_event.clear()
                await self.sent_event.wait()


class FakeService:
    seconds = 30
    audio_limit = 480000
    fixture = "Справочная служба работает."
    lookup_url = None

    def __init__(self):
        self.lease = {"room": "pilot", "generation": "generation", "ttlMs": 10000,
                      "consentRevision": 1, "allowedIdentities": ["person1", "person2"],
                      "inputs": [{"requestId": "request", "identity": "person1", "text": "точный текст"}]}

    async def probe(self, room, generation, request_id=None):
        return self.lease.copy() if self.lease else None


class Tests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.service = FakeService()
        self.worker = Socket()
        self.provider = Socket()
        self.call = Call(self.service, self.worker, {"room": "pilot", "generation": "generation", "revision": 1})
        await self.call.verify()

    async def simulate(self):
        self.provider.feed(type="session.started")
        task = asyncio.create_task(self.call.bridge(self.provider))
        await self.worker.wait_for_event("ready")
        self.assertEqual(self.worker.sent[0], {"type": "ready"})
        self.assertEqual(self.provider.sent[0]["session"]["store"], False)
        return task

    async def test_microphone_burst_drops_excess_without_ending_the_call(self):
        self.call.live = self.provider
        self.call.consent_ready = True
        pcm = b"\x00\x11" * 480
        for sequence in range(40):
            await self.call.pcm(INPUT.pack(1, sequence) + pcm)
        self.assertGreater(len(self.provider.sent), 0)
        self.assertLess(len(self.provider.sent), 40)
        self.call.input_until -= 1
        accepted = len(self.provider.sent)
        await self.call.pcm(INPUT.pack(1, 40) + pcm)
        self.assertEqual(len(self.provider.sent), accepted + 1)

    async def test_revocation_discards_queued_mix_and_continues_new_revision(self):
        bridge = await self.simulate()
        self.worker.feed(type="consent", revision=1)
        self.worker.feed_audio(0, 1, b"\x00\x11" * 10)
        await self.provider.wait_for_event("session.input_audio.append")
        self.service.lease["consentRevision"] = 2
        self.service.lease["allowedIdentities"] = ["person1"]
        await self.call.verify()
        for seq in range(1, 21):
            self.worker.feed_audio(seq, 1, b"\x00\x22" * 10)
        self.worker.feed(type="consent", revision=2)
        self.worker.feed_audio(21, 2, b"\x00\x11" * 10)
        self.worker.feed(type="stop")
        await asyncio.wait_for(bridge, 5)
        appends = [e for e in self.provider.sent if e["type"] == "session.input_audio.append"]
        self.assertEqual([base64.b64decode(e["audio"]) for e in appends], [b"\x00\x11" * 10] * 2)
        self.assertEqual(self.worker.sent[-1], {"type": "consentAck", "revision": 2})

    async def test_typed_input_acknowledgment_replay_and_output(self):
        bridge = await self.simulate()
        self.provider.sent_event.clear()
        self.worker.feed(type="input", requestId="request")
        await self.provider.wait_for_event("session.commentary.append")
        event = self.provider.sent[-1]
        self.assertEqual(event["type"], "session.commentary.append")
        self.assertIsNone(event["delegation_id"])
        self.assertEqual(event["content"], self.service.fixture)
        self.provider.feed(type="session.commentary.appended", client_event_id=event["event_id"])
        self.provider.feed(type="session.output_audio.delta", delta="AAE=")
        self.provider.feed(type="session.input_transcript.delta", delta="Перебил")
        self.provider.feed(type="session.output_audio.delta", delta="AAI=")
        self.worker.feed(type="input", requestId="request")
        await self.worker.wait_for_event("interrupt")
        await self.worker.wait_for_event("inputAck", count=2)
        self.worker.feed(type="stop")
        await asyncio.wait_for(bridge, 5)
        self.assertEqual(self.worker.bytes, [OUTPUT.pack(1, 0, 1) + b"\x00\x01"])
        self.assertIn({"type": "interrupt", "turn": 1}, self.worker.sent)
        self.assertEqual(self.worker.sent.count({"type": "inputAck", "requestId": "request"}), 2)
        self.assertEqual(len(self.provider.sent), 2)

    async def test_voice_delegation_uses_provider_id_once(self):
        async def lookup(question, identity):
            self.assertEqual(question, "Справка: часы работы")
            self.assertIsNone(identity)
            return "Открыто до 20:00."

        self.call.lookup = lookup
        bridge = await self.simulate()
        self.provider.sent_event.clear()
        self.provider.feed(type="session.input_transcript.delta", delta="Справка: часы работы")
        for _ in range(2):
            self.provider.feed(type="session.delegation.created", delegation={"target": "client", "id": "id"})
        await self.provider.wait_for_event("session.commentary.append")
        event = self.provider.sent[-1]
        self.assertEqual(event["type"], "session.commentary.append")
        self.assertEqual(event["delegation_id"], "id")
        self.provider.feed(type="session.commentary.appended", client_event_id=event["event_id"])
        self.worker.feed(type="stop")
        await asyncio.wait_for(bridge, 5)
        self.assertEqual(len(self.provider.sent), 2)

    async def test_stop_cancels_pending_delegation_and_closes_provider(self):
        waiting = asyncio.Event()
        cancelled = asyncio.Event()

        async def lookup(question, identity):
            waiting.set()
            try:
                await asyncio.Future()
            finally:
                cancelled.set()

        self.call.lookup = lookup
        bridge = await self.simulate()
        self.provider.feed(type="session.delegation.created", delegation={"target": "client", "id": "id"})
        await asyncio.wait_for(waiting.wait(), 5)
        self.worker.feed(type="stop")
        await asyncio.wait_for(bridge, 5)
        self.assertTrue(cancelled.is_set())
        self.provider.feed(type="session.closed", usage={"seconds": 1})
        await self.call.finalize(self.provider)
        self.assertEqual(self.provider.sent[-1]["type"], "session.close")
        self.assertEqual(self.call.usage, 1)

    async def test_lease_failure_ends_live_call_without_worker_disconnect(self):
        bridge = await self.simulate()
        self.service.lease = None
        with self.assertRaisesRegex(EndSession, "lease_lost"):
            await asyncio.wait_for(bridge, 5)
