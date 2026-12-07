import asyncio
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import socket
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest

from livekit import rtc
import numpy as np
from websockets.asyncio.server import serve

from worker import BLOCK, Config, OUTPUT, Publisher, RATE, VIDEO_SIZE, mix


class FramesTest(unittest.TestCase):
    def test_mix_uses_per_track_headroom_and_clips(self):
        positive = np.full(BLOCK, 30_000, dtype="<i2").tobytes()
        negative = np.full(BLOCK, -30_000, dtype="<i2").tobytes()
        self.assertEqual(mix([positive]), positive)
        self.assertEqual(mix([positive, negative]), bytes(len(positive)))
        self.assertEqual(int.from_bytes(mix([positive, positive])[:2], "little", signed=True), 32767)

    def test_rejects_plaintext_remote_credential_transports(self):
        with self.assertRaises(ValueError):
            Config("http://server.invalid/api", "ws://localhost", "credential")
        with self.assertRaises(ValueError):
            Config("https://server.invalid/api", "ws://server.invalid/live", "credential")


class AudioBufferTest(unittest.IsolatedAsyncioTestCase):
    async def test_output_overflow_keeps_the_latest_audio_and_continues(self):
        worker = SimpleNamespace(interrupted=0, turn=0, sample=0, output=asyncio.Queue(maxsize=2))

        async def packets():
            for index in range(5):
                yield OUTPUT.pack(1, index, 1) + index.to_bytes(2, "little")

        await Publisher.receive(worker, packets())
        self.assertEqual(worker.sample, 5)
        self.assertEqual(worker.output.get_nowait(), (1, bytes([3, 0])))
        self.assertEqual(worker.output.get_nowait(), (1, bytes([4, 0])))


def ticket(secret, identity, sources):
    def encode(data):
        return base64.urlsafe_b64encode(data).rstrip(b"=")
    claims = {"iss": "assistant-test", "sub": identity, "exp": int(time.time()) + 120,
              "video": {"room": "pilot", "roomJoin": True, "canPublish": True, "canSubscribe": True,
                        "canPublishData": False, "canPublishSources": sources}}
    data = b".".join(encode(json.dumps(part).encode()) for part in [{"alg": "HS256"}, claims])
    return b".".join((data, encode(hmac.digest(secret.encode(), data, hashlib.sha256)))).decode()


@unittest.skipUnless(os.environ.get("SOMBRA_LIVEKIT_TEST_BIN"), "requires test LiveKit binary")
class LocalMediaTest(unittest.IsolatedAsyncioTestCase):
    async def test_publisher_remote_audio_camera_and_authorized_input(self):
        secret = secrets.token_hex(32)
        url = "ws://127.0.0.1:19980"
        sent = asyncio.Event()
        microphone_received = asyncio.Event()
        camera_received = asyncio.Event()
        greeting_received = asyncio.Event()
        tone = (np.sin(np.arange(BLOCK) * 2 * np.pi * 440 / RATE) * 2500).astype("<i2").tobytes()
        generation = "test-run"
        lease = {"room": "pilot", "generation": generation, "url": url,
                 "identity": "assistant", "token": ticket(secret, "assistant", ["microphone", "camera"]),
                 "ttlMs": 9000, "consentRevision": 1, "allowedIdentities": ["person"], "inputs": [],
                 "greetingReady": False}

        class CoreStub:
            async def request(self, operation, **fields):
                return lease

        async def live(ws):
            first = json.loads(await ws.recv())
            self.assertEqual(first["generation"], generation)
            await ws.send('{"type":"ready","joinGreeting":true}')
            count = 0
            async for message in ws:
                if isinstance(message, str):
                    event = json.loads(message)
                    if event["type"] == "consent":
                        await ws.send('{"type":"consentAck","revision":1}')
                    if event["type"] == "greet":
                        self.assertTrue(bot.camera)
                        self.assertTrue(lease["greetingReady"])
                        self.assertFalse(greeting_received.is_set())
                        greeting_received.set()
                    if event["type"] == "stop":
                        break
                elif np.abs(np.frombuffer(message[16:], dtype="<i2")).max() > 200:
                    sent.set()
                    await ws.send(OUTPUT.pack(1, count * BLOCK, BLOCK) + tone)
                    count += 1

        room = rtc.Room()
        samples = []
        published_video_sizes = []
        tasks = []

        async def listen(track):
            stream = rtc.AudioStream.from_track(track=track, capacity=2, sample_rate=RATE, num_channels=1)
            try:
                async for event in stream:
                    if np.abs(np.frombuffer(event.frame.data, dtype="<i2")).max() > 200:
                        microphone_received.set()
                        return
            finally:
                await stream.aclose()

        async def watch(track):
            stream = rtc.VideoStream.from_track(track=track, capacity=1)
            try:
                async for event in stream:
                    samples.append((event.frame.width, event.frame.height))
                    camera_received.set()
                    return
            finally:
                await stream.aclose()

        @room.on("track_subscribed")
        def subscribed(track, pub, participant):
            if participant.identity == "assistant":
                if track.kind == rtc.TrackKind.KIND_AUDIO:
                    tasks.append(asyncio.create_task(listen(track)))
                else:
                    published_video_sizes.append((pub.width, pub.height))
                    tasks.append(asyncio.create_task(watch(track)))

        async def feed(source):
            while True:
                await source.capture_frame(rtc.AudioFrame(tone, RATE, 1, BLOCK))
                await asyncio.sleep(0.02)

        with tempfile.TemporaryDirectory() as directory:
            # The native Windows WebRTC client gathers candidates on active interfaces.
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as route:
                route.connect(("192.0.2.1", 9))
                node_ip = route.getsockname()[0]
            config_path = Path(directory) / "livekit.yaml"
            config_path.write_text(f"port: 19980\nrtc:\n  tcp_port: 19981\n  udp_port: 19982\nkeys:\n"
                                   f"  assistant-test: {secret}\n")
            server = await asyncio.create_subprocess_exec(
                os.environ["SOMBRA_LIVEKIT_TEST_BIN"], "--bind", "127.0.0.1", "--node-ip",
                node_ip, "--config", str(config_path),
                stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
            )
            renderer = (sys.executable, "-u", "-c",
                        f"import sys\nwhile len(sys.stdin.buffer.read(1921)) == 1921:\n"
                        f" sys.stdout.buffer.write(bytes([120]) * {VIDEO_SIZE * VIDEO_SIZE * 3}); sys.stdout.buffer.flush()")
            if command := os.environ.get("SOMBRA_AVATAR_TEST_RENDERER"):
                renderer = tuple(json.loads(command))
            try:
                async with asyncio.timeout(35):
                    while True:
                        if server.returncode is not None:
                            self.fail("LiveKit exited early")
                        try:
                            _, writer = await asyncio.wait_for(asyncio.open_connection("127.0.0.1", 19980), 0.8)
                            writer.close()
                            await writer.wait_closed()
                            break
                        except (OSError, TimeoutError):
                            await asyncio.sleep(0.1)
                    await room.connect(url, ticket(secret, "person", ["microphone"]))
                    source = rtc.AudioSource(RATE, 1, queue_size_ms=60)
                    track = rtc.LocalAudioTrack.create_audio_track("probe", source)
                    await room.local_participant.publish_track(
                        track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE))
                    tasks.append(asyncio.create_task(feed(source)))
                    async with serve(live, "127.0.0.1", 0) as voice_server:
                        ws = f"ws://127.0.0.1:{voice_server.sockets[0].getsockname()[1]}"
                        bot = Publisher(Config("http://127.0.0.1:1/api", ws, "test", renderer), CoreStub(), lease)
                        call = asyncio.create_task(bot.run())
                        async def confirm_camera():
                            await camera_received.wait()
                            await asyncio.sleep(1.2)
                            self.assertFalse(greeting_received.is_set())
                            lease["greetingReady"] = True
                        completion = asyncio.gather(
                            sent.wait(), microphone_received.wait(), confirm_camera(), greeting_received.wait())
                        try:
                            done, _ = await asyncio.wait(
                                [call, completion],
                                return_when=asyncio.FIRST_COMPLETED)
                            if call in done:
                                call.result()
                                self.fail("assistant left before media arrived")
                            completion.result()
                            self.assertEqual(published_video_sizes, [(VIDEO_SIZE, VIDEO_SIZE)])
                            # Congestion control can downscale the first decoded frame.
                            self.assertTrue(all(0 < width == height <= VIDEO_SIZE for width, height in samples))
                        finally:
                            completion.cancel()
                            await asyncio.gather(completion, return_exceptions=True)
                            bot.stop.set()
                            await call
                    await source.aclose()
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
                await room.disconnect()
                if server.returncode is None:
                    server.kill()
                await server.wait()
