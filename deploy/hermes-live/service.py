import asyncio
import base64
import hmac
import json
import logging
import os
import struct
import time
from urllib.parse import urlsplit
from uuid import uuid4

import aiohttp
from aiohttp import web

LOG = logging.getLogger("hermes-live")
OPENAI_URL = "wss://api.openai.com/v1/live/sessions"
INPUT = struct.Struct("!QQ")
OUTPUT = struct.Struct("!QQI")
BYTES_PER_SECOND = 48_000
PCM_LIMIT = 4_800
HTTP_LIMIT = 64 * 1024
EVENT_LIMIT = 64
TASK_PREFIX = "справка:"
DELEGATION_REFUSAL = "В этой комнате доступны только общие справочные вопросы."
SEND_TIMEOUT = 0.5


class EndSession(Exception):
    pass


async def bounded_json(response, limit=HTTP_LIMIT):
    response.raise_for_status()
    data = bytearray()
    async for chunk in response.content.iter_chunked(4096):
        data.extend(chunk)
        if len(data) > limit:
            raise ValueError("response size")
    return json.loads(data)


async def send_json(socket, event_type, **fields):
    await asyncio.wait_for(socket.send_json({"type": event_type, **fields}), SEND_TIMEOUT)


def control(message):
    if message.type != aiohttp.WSMsgType.TEXT:
        raise EndSession("protocol")
    body = message.json()
    if not isinstance(body, dict):
        raise EndSession("protocol")
    return body


class Call:
    def __init__(self, service, worker, start):
        self.service = service
        self.worker = worker
        self.room = start["room"]
        self.generation = start["generation"]
        self.revision = start["revision"]
        self.consent_ready = False
        if (not isinstance(self.room, str) or not 1 <= len(self.room) <= 128
                or not isinstance(self.generation, str) or not 1 <= len(self.generation) <= 128
                or type(self.revision) is not int or self.revision < 0):
            raise EndSession("protocol")
        self.sequence = 0
        self.turn = 0
        self.sample = 0
        self.last_audio = 0
        self.transcript = ""
        self.interrupted = False
        self.audio_bytes = 0
        self.input_bytes = 0
        self.input_until = time.monotonic()
        self.expiry = 0
        self.lease = None
        self.lease_lock = asyncio.Lock()
        self.sent_inputs = set()
        self.input_requests = asyncio.Queue(maxsize=4)
        self.delegations = set()
        self.tasks = set()
        self.pending = {}
        self.usage = None
        self.finalized = False
        self.usage_key = uuid4().hex
        self.live = None

    async def verify(self, request_id=None):
        async with self.lease_lock:
            start = time.monotonic()
            lease = await self.service.probe(self.room, self.generation, request_id)
            if (not isinstance(lease, dict) or lease.get("room") != self.room
                    or lease.get("generation") != self.generation
                    or type(lease.get("ttlMs")) is not int
                    or type(lease.get("consentRevision")) is not int
                    or not isinstance(lease.get("allowedIdentities"), list)
                    or not isinstance(lease.get("inputs"), list)):
                raise EndSession("lease_lost")
            expiry = start + min(lease["ttlMs"], 10_000) / 1000
            if expiry <= time.monotonic():
                raise EndSession("lease_lost")
            if self.lease and self.lease["consentRevision"] != lease["consentRevision"]:
                self.transcript = ""
            self.expiry = expiry
            self.lease = lease
            return lease

    def ensure_lease(self):
        if time.monotonic() >= self.expiry:
            raise EndSession("lease_lost")

    async def watch_lease(self):
        while True:
            await asyncio.sleep(min(0.35, max(0, self.expiry - time.monotonic())))
            await self.verify()

    async def provider_send(self, event_type, **fields):
        self.ensure_lease()
        await asyncio.wait_for(send_json(self.live, event_type, **fields),
                               self.expiry - time.monotonic())

    async def pcm(self, frame):
        count = len(frame) - INPUT.size
        if not 0 < count <= PCM_LIMIT or count % 2:
            raise EndSession("protocol")
        revision, sequence = INPUT.unpack_from(frame)
        if sequence != self.sequence or revision != self.revision:
            raise EndSession("protocol")
        self.sequence += 1
        self.ensure_lease()
        if (not self.consent_ready or self.lease["consentRevision"] != revision
                or not self.lease["allowedIdentities"]):
            return
        now = time.monotonic()
        input_until = max(now, self.input_until) + count / BYTES_PER_SECOND
        # A burst of microphone packets must not end a live call.
        if input_until > now + 0.25:
            return
        if self.input_bytes + count > self.service.audio_limit:
            raise EndSession("input_budget")
        self.input_until = input_until
        self.input_bytes += count
        await self.provider_send("session.input_audio.append",
                                 audio=base64.b64encode(frame[INPUT.size:]).decode("ascii"))

    async def append(self, event_type, content, delegation=None):
        event_id = str(uuid4())
        future = asyncio.get_running_loop().create_future()
        self.pending[event_id] = future
        try:
            await self.provider_send(event_type, content=content, delegation_id=delegation, event_id=event_id)
            await asyncio.wait_for(future, 2)
        finally:
            self.pending.pop(event_id, None)

    async def typed_input(self, request_id):
        if not isinstance(request_id, str) or not 1 <= len(request_id) <= 128:
            raise EndSession("protocol")
        lease = await self.verify(request_id)
        if request_id not in self.sent_inputs:
            if len(self.sent_inputs) >= EVENT_LIMIT:
                raise EndSession("budget")
            item = next((item for item in lease["inputs"] if item.get("requestId") == request_id), None)
            if not item:
                await send_json(self.worker, "inputAck", requestId=request_id)
                return
            question = item["text"]
            if not isinstance(question, str) or not 1 <= len(question) <= 1_000:
                raise EndSession("protocol")
            if self.service.fixture:
                await self.append("session.commentary.append", self.service.fixture)
            elif self.service.lookup_url and question.casefold().startswith(TASK_PREFIX):
                result = await self.lookup(question, item.get("user"))
                await self.verify()
                await self.append("session.commentary.append", result)
            else:
                await self.append("session.thinking.append",
                                  f"Ответь вслух на адресное сообщение участника: {json.dumps(question, ensure_ascii=False)}")
            self.sent_inputs.add(request_id)
        await send_json(self.worker, "inputAck", requestId=request_id)

    async def read_worker(self):
        async for message in self.worker:
            if message.type == aiohttp.WSMsgType.BINARY:
                await self.pcm(message.data)
                continue
            event = control(message)
            match event.get("type"):
                case "stop":
                    return
                case "consent":
                    revision = event.get("revision")
                    lease = await self.verify()
                    if (type(revision) is not int or revision < self.revision
                            or revision > lease["consentRevision"]):
                        raise EndSession("protocol")
                    self.revision = revision
                    self.consent_ready = True
                    self.transcript = ""
                    await send_json(self.worker, "consentAck", revision=revision)
                case "input":
                    try:
                        self.input_requests.put_nowait(event.get("requestId"))
                    except asyncio.QueueFull as error:
                        raise EndSession("budget") from error
                case "greet":
                    self.greet()
                case _:
                    raise EndSession("protocol")

    def greet(self):
        raise EndSession("protocol")

    async def read_typed_inputs(self):
        while True:
            await self.typed_input(await self.input_requests.get())

    async def lookup(self, question, identity):
        if not self.service.lookup_url or not question.casefold().startswith(TASK_PREFIX):
            return DELEGATION_REFUSAL
        try:
            async with self.service.http.post(
                self.service.lookup_url, json={"room": self.room, "generation": self.generation,
                                               "operation": "group_reference", "identity": identity,
                                               "question": question},
                headers={"Authorization": f"Bearer {self.service.lookup_token}"},
                timeout=aiohttp.ClientTimeout(total=5), allow_redirects=False,
            ) as response:
                if response.status != 200:
                    return DELEGATION_REFUSAL
                result = (await bounded_json(response, 4096)).get("answer")
                if isinstance(result, str) and result.strip() and len(result) <= 500:
                    return result
        except (aiohttp.ClientError, TimeoutError, ValueError):
            pass
        return DELEGATION_REFUSAL

    async def delegate(self, delegation, question, revision):
        lease = await self.verify()
        if lease["consentRevision"] != revision or not lease["allowedIdentities"]:
            return
        result = await self.lookup(question, None)
        await self.verify()
        if self.lease["consentRevision"] == revision:
            await self.append("session.commentary.append", result, delegation)

    async def read_provider(self):
        async for message in self.live:
            event = control(message)
            self.ensure_lease()
            match event.get("type"):
                case "session.output_audio.delta":
                    pcm = base64.b64decode(event["delta"], validate=True)
                    if not pcm or len(pcm) % 2:
                        raise EndSession("provider")
                    self.audio_bytes += len(pcm)
                    if self.audio_bytes > self.service.audio_limit:
                        raise EndSession("budget")
                    now = time.monotonic()
                    gap = now - self.last_audio
                    # shortcut: primary WS has no turn markers. Drop consecutive buffered audio
                    # after a barge-in until a quiet gap, which the paid pilot must calibrate.
                    self.last_audio = now
                    if self.interrupted and gap <= 0.5:
                        continue
                    if self.interrupted or gap > 0.5:
                        self.turn += 1
                        self.sample = 0
                        self.interrupted = False
                    for offset in range(0, len(pcm), PCM_LIMIT):
                        self.ensure_lease()
                        block = pcm[offset:offset + PCM_LIMIT]
                        samples = len(block) // 2
                        await asyncio.wait_for(self.worker.send_bytes(
                            OUTPUT.pack(self.turn, self.sample, samples) + block), SEND_TIMEOUT)
                        self.sample += samples
                case "session.input_transcript.delta":
                    if (self.lease["allowedIdentities"]
                            and self.lease["consentRevision"] == self.revision):
                        self.transcript = (self.transcript + event["delta"])[-500:]
                    if self.turn and not self.interrupted:
                        self.interrupted = True
                        await send_json(self.worker, "interrupt", turn=self.turn)
                case "session.delegation.created":
                    delegation = event["delegation"]
                    identifier = delegation["id"]
                    if delegation["target"] != "client" or identifier in self.delegations:
                        continue
                    if len(self.delegations) >= EVENT_LIMIT or len(self.tasks) >= 1:
                        raise EndSession("budget")
                    self.delegations.add(identifier)
                    question, self.transcript = self.transcript.strip(), ""
                    task = asyncio.create_task(self.delegate(identifier, question, self.revision))
                    self.tasks.add(task)
                    task.add_done_callback(self.delegation_done)
                case "session.thinking.appended" | "session.commentary.appended":
                    pending = self.pending.get(event.get("client_event_id"))
                    if pending and not pending.done():
                        pending.set_result(None)
                case "session.usage.updated":
                    self.read_usage(event)
                    if self.usage is not None and self.usage >= self.service.seconds:
                        raise EndSession("budget")
                case "session.closed":
                    self.finish_usage(event)
                    raise EndSession("provider")
                case "error":
                    raise EndSession("provider")
        raise EndSession("provider")

    def delegation_done(self, task):
        self.tasks.discard(task)
        if not task.cancelled() and task.exception() is not None:
            self.delegation_error = task.exception()
            self.provider_reader.cancel()

    async def bridge(self, live):
        self.live = live
        self.delegation_error = None
        await self.provider_send("session.start", session={
            "model": "gpt-live-1.1",
            "instructions": "Ты голосовая Сомбра в общей комнате. Отвечай кратко. "
                            "Делегируй только вопросы, начинающиеся со слова «Справка». "
                            "Не выполняй действий от имени участников.",
            "audio": {"format": {"type": "audio/pcm", "rate": 24000}, "output": {"voice": "marin"}},
            "delegation": {"type": "client"},
            "store": False,
        })
        event = control(await live.receive(timeout=4))
        if event.get("type") != "session.started":
            raise EndSession("provider")
        lease = await self.verify()
        if self.revision > lease["consentRevision"]:
            raise EndSession("protocol")
        await send_json(self.worker, "ready")
        self.provider_reader = asyncio.create_task(self.read_provider())
        tasks = [asyncio.create_task(self.read_worker()), self.provider_reader,
                 asyncio.create_task(self.watch_lease()), asyncio.create_task(self.read_typed_inputs())]
        try:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            if self.delegation_error:
                raise self.delegation_error
            for task in done:
                task.result()
        finally:
            tasks.extend(self.tasks)
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

    def read_usage(self, event):
        seconds = event.get("usage", {}).get("seconds")
        if type(seconds) in (int, float) and 0 <= seconds < 1_000_000:
            self.usage = seconds

    def finish_usage(self, event):
        self.finalized = True
        self.read_usage(event)
        LOG.info("provider_finalized id=%s usage_seconds=%s", self.usage_key, self.usage)

    async def finalize(self, live):
        if self.finalized:
            return
        try:
            async with asyncio.timeout(3):
                await send_json(live, "session.close")
                async for message in live:
                    event = control(message)
                    if event.get("type") == "session.closed":
                        self.finish_usage(event)
                        return
                    if event.get("type") == "session.usage.updated":
                        self.read_usage(event)
        except (EndSession, TimeoutError, aiohttp.ClientError, ValueError, ConnectionError):
            pass
        LOG.warning("provider_usage_unconfirmed id=%s usage_seconds=%s", self.usage_key, self.usage)

    async def report_error(self, code):
        LOG.warning("session_ended code=%s", code)
        try:
            await send_json(self.worker, "error", code=code)
        except (TimeoutError, aiohttp.ClientError, ConnectionError):
            pass

    async def run(self):
        async with self.service.open_provider() as live:
            LOG.info("provider_started id=%s usage_pending", self.usage_key)
            try:
                async with asyncio.timeout(self.service.seconds):
                    await self.bridge(live)
            except TimeoutError:
                await self.report_error("budget")
            except EndSession as error:
                await self.report_error(str(error))
            finally:
                await self.finalize(live)


class Service:
    call_type = Call

    def __init__(self, http, *, local_subscription=False):
        self.http = http
        self.worker_token = os.environ["SOMBRA_ASSISTANT_WORKER_TOKEN"]
        self.core = os.environ["SOMBRA_CORE_API"]
        self.openai_key = "" if local_subscription else os.environ["OPENAI_API_KEY"]
        self.lookup_url = os.environ.get("SOMBRA_HERMES_LOOKUP_URL")
        self.lookup_token = os.environ.get("SOMBRA_HERMES_LOOKUP_TOKEN")
        self.fixture = os.environ.get("SOMBRA_HERMES_FIXTURE", "")[:500]
        self.seconds = int(os.environ.get("SOMBRA_LIVE_MAX_SECONDS", "300"))
        self.audio_limit = BYTES_PER_SECOND * self.seconds
        self.active = False
        self.last_generation = None
        if not (self.worker_token and (local_subscription or self.openai_key) and 1 <= self.seconds <= 1800):
            raise ValueError("invalid voice service settings")
        url = urlsplit(self.core)
        if url.scheme != "https" and not (
            local_subscription and url.scheme == "http" and url.hostname in ("127.0.0.1", "::1")
        ):
            raise ValueError("Core endpoint requires HTTPS")
        if self.lookup_url and (urlsplit(self.lookup_url).scheme != "https" or not self.lookup_token):
            raise ValueError("lookup endpoint requires HTTPS and a dedicated token")

    async def probe(self, room, generation, request_id=None):
        try:
            async with self.http.post(
                self.core, json={"op": "voice_assistant_worker_poll", "room": room,
                                 "generation": generation, "inputRequestId": request_id},
                headers={"Authorization": f"Bearer {self.worker_token}"},
                timeout=aiohttp.ClientTimeout(total=4.5), allow_redirects=False,
            ) as response:
                if response.status != 200:
                    raise EndSession("lease_lost")
                return (await bounded_json(response))["data"].get("lease")
        except (aiohttp.ClientError, TimeoutError, ValueError, AttributeError, KeyError, TypeError) as error:
            LOG.info("worker_lease_probe_failed reason=%s", type(error).__name__)
            raise EndSession("lease_lost") from error

    def open_provider(self):
        return self.http.ws_connect(
            OPENAI_URL, headers={"Authorization": f"Bearer {self.openai_key}"},
            max_msg_size=64 * 1024, timeout=aiohttp.ClientWSTimeout(ws_close=1),
        )

    async def handle(self, request):
        expected = f"Bearer {self.worker_token}".encode()
        received = request.headers.get("Authorization", "").encode()
        if request.headers.get("Origin") or not hmac.compare_digest(expected, received):
            raise web.HTTPUnauthorized()
        if self.active:
            raise web.HTTPConflict()
        self.active = True
        worker = web.WebSocketResponse(max_msg_size=PCM_LIMIT + INPUT.size, heartbeat=5,
                                       writer_limit=PCM_LIMIT * 2, compress=False)
        try:
            await worker.prepare(request)
            event = control(await worker.receive(timeout=2))
            if event.get("type") != "start":
                raise EndSession("protocol")
            call = self.call_type(self, worker, event)
            if call.generation == self.last_generation:
                raise EndSession("lease_lost")
            await call.verify()
            self.last_generation = call.generation
            await call.run()
        except (EndSession, KeyError, TypeError, ValueError, TimeoutError,
                aiohttp.ClientError, ConnectionError) as error:
            code = str(error) if isinstance(error, EndSession) else "unavailable"
            LOG.warning("session_ended code=%s", code)
            if worker.prepared and not worker.closed:
                try:
                    await send_json(worker, "error", code=code)
                except (TimeoutError, aiohttp.ClientError, ConnectionError):
                    pass
        finally:
            try:
                if worker.prepared:
                    await asyncio.wait_for(worker.close(), 1)
            except TimeoutError:
                pass
            finally:
                self.active = False
        return worker


async def create_app(service_factory=Service):
    app = web.Application()

    async def setup(application):
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=5)) as http:
            service = service_factory(http)
            application[service_key] = service
            yield

    async def live(request):
        return await request.app[service_key].handle(request)

    service_key = web.AppKey("service", Service)
    app.cleanup_ctx.append(setup)
    app.router.add_get("/live", live)
    return app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    web.run_app(create_app(), host="127.0.0.1",
                port=int(os.environ.get("SOMBRA_LIVE_PORT", "17885")), access_log=None)
