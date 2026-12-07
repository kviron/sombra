"""Publishes a single assistant participant to LiveKit."""
import asyncio
from collections import defaultdict, deque
from contextlib import suppress
from dataclasses import dataclass
import json
import logging
import os
import struct
import subprocess
import time
import urllib.request
from urllib.parse import urlsplit
from uuid import uuid4

from livekit import rtc
import numpy as np
from websockets.asyncio.client import connect

RATE = 24_000
BLOCK = 480
BLOCK_BYTES = BLOCK * 2
VIDEO_SIZE = 896
VIDEO_FPS = 25
VIDEO_BITRATE = 3_000_000
OUTPUT = struct.Struct(">QQI")
LOG = logging.getLogger("sombra-avatar")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def mix(frames):
    """Mix one 20 ms frame per microphone with clipping and channel headroom."""
    active = [np.frombuffer(frame, dtype="<i2").astype(np.int32) for frame in frames]
    if not active:
        return bytes(BLOCK_BYTES)
    return (np.sum(active, axis=0) / max(1, len(active) ** 0.5)).clip(
        -32768, 32767
    ).astype("<i2").tobytes()


@dataclass(frozen=True)
class Config:
    api: str
    live: str
    credential: str
    renderer: tuple[str, ...] = ()
    video_size: int = VIDEO_SIZE

    def __post_init__(self):
        if not 512 <= self.video_size <= 1024 or self.video_size % 32:
            raise ValueError("video size must be a multiple of 32 between 512 and 1024")
        for value, secure, local in ((self.api, "https", "http"), (self.live, "wss", "ws")):
            url = urlsplit(value)
            if url.username or url.password or not url.hostname or (
                url.scheme != secure
                and not (url.scheme == local and url.hostname in ("localhost", "127.0.0.1", "::1"))
            ):
                raise ValueError(f"{secure} is required")


class Core:
    def __init__(self, config):
        self.config = config
        self.worker_id = str(uuid4())

    async def request(self, operation, **fields):
        def read():
            request = urllib.request.Request(
                self.config.api,
                json.dumps({"op": operation, "workerId": self.worker_id, **fields}).encode(),
                {
                    "Authorization": "Bearer " + self.config.credential,
                    "Content-Type": "application/json",
                },
            )
            with urllib.request.build_opener(NoRedirect()).open(request, timeout=3) as response:
                return json.load(response)["data"]["lease"]
        return await asyncio.to_thread(read)


class Renderer:
    """One local process with stdout reserved for raw RGB frames."""
    def __init__(self, argv, size):
        self.argv = argv
        self.size = size
        self.process = None

    async def start(self):
        self.process = await asyncio.create_subprocess_exec(
            *self.argv, *(('--size', str(self.size)) if self.size != 512 else ()),
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )

    async def frame(self, command, pcm):
        self.process.stdin.write(command + pcm)
        await self.process.stdin.drain()
        return await self.process.stdout.readexactly(self.size * self.size * 3)

    async def close(self):
        if self.process is not None and self.process.returncode is None:
            with suppress(ProcessLookupError):
                self.process.kill()
            await self.process.communicate()


class Publisher:
    def __init__(self, config, core, lease):
        self.config, self.core, self.lease = config, core, lease
        self.room = rtc.Room()
        self.source = rtc.AudioSource(RATE, 1, queue_size_ms=60)
        self.video = rtc.VideoSource(config.video_size, config.video_size)
        self.allowed = set()
        self.revision = None
        self.pending_revision = None
        self.deadline = 0.0
        self.incoming = defaultdict(lambda: deque(maxlen=3))
        self.subscribers = {}
        self.sequence = 0
        self.output = asyncio.Queue(maxsize=64)
        self.camera_queue = asyncio.Queue(maxsize=1)
        self.turn = 0
        self.sample = 0
        self.interrupted = 0
        self.camera = False
        self.camera_ready = asyncio.Event()
        self.viewer_ready = asyncio.Event()
        self.wave_requested = False
        self.stop = asyncio.Event()
        self.failure_reason = None
        self.sent = set()
        self.acked = set()

    @property
    def fields(self):
        return {"room": self.lease["room"], "generation": self.lease["generation"]}

    async def capture(self, identity, track):
        stream = rtc.AudioStream.from_track(
            track=track, capacity=2, sample_rate=RATE, num_channels=1, frame_size_ms=20
        )
        try:
            async for event in stream:
                frame = bytes(event.frame.data.cast("B"))
                if identity in self.allowed and len(frame) == BLOCK_BYTES:
                    self.incoming[identity].append((time.monotonic(), frame))
        finally:
            await stream.aclose()

    def cancel_track(self, sid):
        if task := self.subscribers.pop(sid, None):
            task.cancel()

    def subscriptions(self):
        for participant in self.room.remote_participants.values():
            allowed = participant.identity in self.allowed
            for pub in participant.track_publications.values():
                if pub.source != rtc.TrackSource.SOURCE_MICROPHONE:
                    continue
                subscribe = allowed and not pub.muted
                if subscribe != pub.subscribed:
                    pub.set_subscribed(subscribe)
                if not subscribe:
                    self.cancel_track(pub.sid)
                    self.incoming.pop(participant.identity, None)
                elif pub.track and pub.sid not in self.subscribers:
                    self.subscribers[pub.sid] = asyncio.create_task(
                        self.capture(participant.identity, pub.track)
                    )

    async def control(self, ws):
        while True:
            # Fresh consent and a live owner are required before forwarding microphones.
            ack = {} if self.revision is None else {"consentRevision": self.revision}
            lease = await self.core.request("voice_assistant_worker_update", **self.fields,
                                            **ack, state="active", camera=self.camera,
                                            ackRequestIds=list(self.acked))
            if not lease or lease["generation"] != self.lease["generation"]:
                return
            if lease.get("greetingReady") is True:
                self.viewer_ready.set()
            self.deadline = time.monotonic() + lease["ttlMs"] / 1000
            self.acked.intersection_update(item["requestId"] for item in lease["inputs"])
            revision = lease["consentRevision"]
            if self.pending_revision != revision:
                self.incoming.clear()
                self.allowed = set(lease["allowedIdentities"])
                self.pending_revision = revision
                self.subscriptions()
                await ws.send(json.dumps({"type": "consent", "revision": revision}))
            for item in lease["inputs"]:
                request_id = item["requestId"]
                if request_id not in self.sent:
                    await ws.send(json.dumps({"type": "input", "requestId": request_id}))
                    self.sent.add(request_id)
            self.sent.intersection_update(item["requestId"] for item in lease["inputs"])
            await asyncio.sleep(0.5)

    async def send_input(self, ws):
        while True:
            await asyncio.sleep(0.02)
            now = time.monotonic()
            if now >= self.deadline:
                return
            if self.revision != self.pending_revision or self.revision is None or not self.allowed:
                continue
            frames = []
            for queue in self.incoming.values():
                while queue and now - queue[0][0] > 0.06:
                    queue.popleft()
                if queue:
                    frames.append(queue.popleft()[1])
            pcm = mix(frames)
            await asyncio.wait_for(ws.send(struct.pack(">QQ", self.revision, self.sequence) + pcm), 0.5)
            self.sequence += 1

    async def receive(self, ws):
        async for message in ws:
            if isinstance(message, str):
                event = json.loads(message)
                kind = event["type"]
                if kind == "consentAck" and event["revision"] == self.pending_revision:
                    self.incoming.clear()
                    self.revision = event["revision"]
                elif kind == "inputAck":
                    self.acked.add(event["requestId"])
                elif kind == "interrupt":
                    self.interrupted = max(self.interrupted, event["turn"])
                    self.source.clear_queue()
                    discard(self.output)
                    discard(self.camera_queue)
                elif kind == "error":
                    if event.get("code") == "subscription_timeout":
                        self.failure_reason = "session_timeout"
                    raise RuntimeError("GPT-Live session failed")
                continue
            if len(message) < OUTPUT.size:
                raise ValueError("invalid PCM packet")
            turn, first, count = OUTPUT.unpack_from(message)
            pcm = message[OUTPUT.size:]
            if not count or len(pcm) != count * 2:
                raise ValueError("invalid PCM packet")
            if turn <= self.interrupted:
                continue
            if self.turn != turn:
                if turn < self.turn:
                    raise ValueError("out-of-order turn")
                self.turn, self.sample = turn, 0
            if first != self.sample:
                raise ValueError("discontinuous PCM")
            self.sample += count
            # Keep current audio when playback falls behind instead of ending the call.
            if self.output.full():
                self.output.get_nowait()
            self.output.put_nowait((turn, pcm))

    async def playback(self):
        pcm = bytearray()
        previous = bytes(BLOCK_BYTES)
        turn = 0
        ticks = 0
        next_tick = time.monotonic()
        while True:
            if turn and turn <= self.interrupted:
                pcm.clear()
                previous = bytes(BLOCK_BYTES)
                turn = 0
            while len(pcm) < BLOCK_BYTES and not self.output.empty():
                number, chunk = self.output.get_nowait()
                if number <= self.interrupted:
                    continue
                turn = number
                pcm.extend(chunk)
            raw = bytes(pcm[:BLOCK_BYTES])
            del pcm[:BLOCK_BYTES]
            audio = raw.ljust(BLOCK_BYTES, b"\0")
            ticks += 1
            if ticks % 2 == 0:
                discard(self.camera_queue)
                self.camera_queue.put_nowait((turn if raw else 0, previous + audio))
            previous = audio
            if raw:
                await self.source.capture_frame(rtc.AudioFrame(audio, RATE, 1, BLOCK))
            next_tick = max(time.monotonic(), next_tick + 0.02)
            await asyncio.sleep(next_tick - time.monotonic())

    async def render(self):
        if not self.config.renderer:
            return
        for attempt in range(2):
            if attempt:
                await asyncio.sleep(2)
            await self.render_camera()

    async def render_camera(self):
        side = self.config.video_size
        renderer = Renderer(self.config.renderer, side)
        publication = None
        last_interrupt = 0
        try:
            await renderer.start()
            while True:
                turn, pcm = await self.camera_queue.get()
                command = b"C" if self.interrupted != last_interrupt else b"P"
                last_interrupt = self.interrupted
                if command == b"P" and self.wave_requested:
                    command = b"G"
                    self.wave_requested = False
                frame = await asyncio.wait_for(renderer.frame(command, pcm), 15 if publication is None else 1)
                if turn and turn <= self.interrupted:
                    continue
                self.video.capture_frame(rtc.VideoFrame(side, side, rtc.VideoBufferType.RGB24, frame))
                if publication is None:
                    track = rtc.LocalVideoTrack.create_video_track("sombra-avatar", self.video)
                    publication = await self.room.local_participant.publish_track(track, rtc.TrackPublishOptions(
                        source=rtc.TrackSource.SOURCE_CAMERA,
                        video_encoding=rtc.VideoEncoding(max_bitrate=VIDEO_BITRATE, max_framerate=VIDEO_FPS),
                    ))
                    self.camera = True
                    self.camera_ready.set()
        except Exception as error:
            LOG.warning("renderer_unavailable %s", type(error).__name__)
        finally:
            self.camera = False
            if publication is not None:
                with suppress(Exception):
                    await asyncio.wait_for(self.room.local_participant.unpublish_track(publication.sid), 2)
            with suppress(TimeoutError):
                await asyncio.wait_for(renderer.close(), 2)

    async def open_room(self, ws):
        await ws.send(json.dumps({"type": "start", **self.fields,
                                  "revision": self.lease["consentRevision"]}))
        raw = await asyncio.wait_for(ws.recv(), 17)
        result = json.loads(raw) if isinstance(raw, str) else {}
        if result.get("type") != "ready":
            raise RuntimeError("voice provider unavailable")
        # Voice negotiation can outlast the initial short-lived LiveKit ticket.
        ticket = await self.core.request("voice_assistant_worker_update", **self.fields)
        if not ticket or ticket["generation"] != self.lease["generation"]:
            raise RuntimeError("startup lease ended")
        await asyncio.wait_for(self.room.connect(
            ticket["url"], ticket["token"], rtc.RoomOptions(auto_subscribe=False)), 8)
        mic = rtc.LocalAudioTrack.create_audio_track("sombra-voice", self.source)
        await asyncio.wait_for(self.room.local_participant.publish_track(
            mic, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE)), 3)
        return result.get("joinGreeting") is True

    async def announce(self, ws, speak):
        if self.config.renderer:
            try:
                await asyncio.wait_for(self.camera_ready.wait(), 16)
            except TimeoutError:
                LOG.info("greeting_without_camera")
            else:
                await self.viewer_ready.wait()
                self.wave_requested = True
        if speak:
            await asyncio.wait_for(ws.send('{"type":"greet"}'), 0.5)

    async def renew_start(self):
        while True:
            lease = await self.core.request("voice_assistant_worker_update", **self.fields)
            if not lease:
                raise RuntimeError("startup lease ended")
            await asyncio.sleep(2)

    async def run(self):
        self.room.on("track_published", lambda *_: self.subscriptions())
        self.room.on("track_subscribed", lambda *_: self.subscriptions())
        self.room.on("track_unsubscribed", lambda track, publication, participant:
                     self.cancel_track(publication.sid))
        self.room.on("track_muted", lambda *_: self.subscriptions())
        self.room.on("track_unmuted", lambda *_: self.subscriptions())
        self.room.on("disconnected", lambda *_: self.stop.set())
        self.room.on("reconnecting", lambda *_: self.stop.set())
        try:
            async with connect(self.config.live,
                               additional_headers={"Authorization": "Bearer " + self.config.credential},
                               max_size=131_072, max_queue=8, open_timeout=5, close_timeout=2) as ws:
                opening = asyncio.create_task(self.open_room(ws))
                renewing = asyncio.create_task(self.renew_start())
                try:
                    done, _ = await asyncio.wait((opening, renewing), return_when=asyncio.FIRST_COMPLETED)
                    for task in done:
                        task.result()
                finally:
                    for task in (opening, renewing):
                        task.cancel()
                    await asyncio.gather(opening, renewing, return_exceptions=True)
                # Control renews the lease before media starts.
                initial = await self.core.request("voice_assistant_worker_update", **self.fields, state="active")
                if not initial:
                    return
                self.deadline = time.monotonic() + initial["ttlMs"] / 1000
                monitored = [asyncio.create_task(fn) for fn in (
                    self.control(ws), self.send_input(ws), self.receive(ws),
                    self.playback(), self.stop.wait(),
                )]
                tasks = [*monitored, asyncio.create_task(self.render()),
                         asyncio.create_task(self.announce(ws, opening.result()))]
                try:
                    done, _ = await asyncio.wait(monitored, return_when=asyncio.FIRST_COMPLETED)
                    for task in done:
                        task.result()
                finally:
                    self.allowed.clear()
                    self.source.clear_queue()
                    for task in tasks:
                        task.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)
                    with suppress(Exception):
                        await asyncio.wait_for(ws.send('{"type":"stop"}'), 0.5)
        finally:
            for task in self.subscribers.values():
                task.cancel()
            await asyncio.gather(*self.subscribers.values(), return_exceptions=True)
            with suppress(TimeoutError):
                await asyncio.wait_for(self.room.disconnect(), 2)
            with suppress(TimeoutError):
                await asyncio.wait_for(self.source.aclose(), 2)


def discard(queue):
    while not queue.empty():
        queue.get_nowait()


async def run(config):
    core = Core(config)
    previous = None
    while True:
        try:
            lease = await core.request("voice_assistant_worker_poll")
            if lease and lease["generation"] != previous:
                previous = lease["generation"]
                publisher = Publisher(config, core, lease)
                try:
                    await publisher.run()
                except Exception as error:
                    LOG.warning("session_failed %s", type(error).__name__)
                finally:
                    await core.request("voice_assistant_worker_update", **publisher.fields, state="failed",
                                       failureReason=publisher.failure_reason)
        except Exception as error:
            LOG.warning("worker_control_failed %s", type(error).__name__)
        await asyncio.sleep(1)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    argv = json.loads(os.environ.get("SOMBRA_AVATAR_RENDERER", "[]"))
    size = int(os.environ.get("SOMBRA_AVATAR_VIDEO_SIZE", VIDEO_SIZE))
    asyncio.run(run(Config(os.environ["SOMBRA_API"], os.environ["SOMBRA_HERMES_LIVE_URL"],
                           os.environ["SOMBRA_ASSISTANT_WORKER_TOKEN"], tuple(argv), size)))
