import asyncio
import base64
import importlib
import json
from contextlib import asynccontextmanager, nullcontext
from contextvars import ContextVar
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from types import ModuleType, SimpleNamespace
import sys
import unittest
from unittest.mock import patch

package = ModuleType("sticker_draft_fixture")
package.__path__ = [str(Path(__file__).parent / "sombra-platform")]
sys.modules[package.__name__] = package
runner = importlib.import_module(package.__name__ + ".public_runner")
delivery = importlib.import_module(package.__name__ + ".sticker_drafts")
trace = importlib.import_module(package.__name__ + ".agent_trace")
errors = importlib.import_module(package.__name__ + ".broker_errors")
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQ9y0HAAFyAORF3QdWAAAAAElFTkSuQmCC")
REFERENCE = "data:image/png;base64," + base64.b64encode(PNG).decode("ascii")


class StickerDraftTests(unittest.TestCase):

    def test_failure_question_finishes_without_opening_a_generation_runtime(self):
        calls = []

        async def broker(operation, action, **fields):
            self.assertEqual(operation, "bot_sticker_agent")
            calls.append((action, fields))
            if action == "claim":
                return {"draft": {"id":"draft", "job":"job", "owner":"owner", "lease":"lease",
                    "prompt":"а почему ошибка возникла?", "references":[], "history":[
                        {"prompt":"Создай три реакции", "reply":"Готово 2 из 3.",
                         "generationError":"temporary"}]}}
            self.assertEqual(action, "finish")
            return {"ok":True}

        @asynccontextmanager
        async def runtime_scope():
            self.fail("An explanation must never enter the generation runtime")
            yield

        with TemporaryDirectory() as temporary:
            asyncio.run(delivery.deliver(SimpleNamespace(acall=broker), Path(temporary), "bot", {},
                                        runtime_scope=runtime_scope, allow_workspace=True))
        self.assertEqual([action for action, _ in calls], ["claim", "finish"])
        self.assertEqual(calls[-1][1]["drafts"], [])
        self.assertIn("временно", calls[-1][1]["text"])
        self.assertIsNone(delivery.failure_explanation("Попробуй ещё раз", []))

    def test_whole_pack_streams_every_sticker_without_paginating_or_running_the_chat_model(self):
        workspace = importlib.import_module(package.__name__ + ".sticker_workspace")
        targets = [f"sticker-{index}" for index in range(24)]
        payload = {"id":"draft", "job":"job", "owner":"owner", "lease":"lease",
                   "prompt":"Переделай все стикеры под мои референсы", "references":[REFERENCE] * 8, "history":[],
                   "streamDrafts":True, "supportsPackSeries":True}
        calls = []
        published = []
        yielded = 0

        async def broker(operation, action, **fields):
            nonlocal yielded
            self.assertEqual(operation, "bot_sticker_agent")
            calls.append((action, fields))
            if action == "claim":
                return {"draft": {**payload, "nextBatch":len(published), "activePackSeries":bool(yielded)}}
            if action == "begin_pack_series":
                return {"targets":targets[len(published):len(published) + 3], "completed":len(published),
                        "hasMore":len(targets) - len(published) > 3,
                        "total":len(targets), "prompt":payload["prompt"]}
            if action == "reference":
                return {"name":fields["sticker"], "keywords":["поза"], "image":REFERENCE}
            if action == "finish" and fields.get("more"):
                self.assertEqual(fields["batch"], len(published))
                published.append(fields["drafts"][0]["targetId"])
            if action == "yield_pack_series":
                yielded += 1
            self.assertIn(action, ("authorize", "begin_preview", "step", "finish", "yield_pack_series"))
            return {"ok":True}

        @asynccontextmanager
        async def runtime_scope():
            yield lambda: self.fail("Whole-pack requests should not initialize a chat model")

        def image_tools(paths, **kwargs):
            self.assertEqual([path.read_bytes() for path in paths], [PNG] * 9)
            self.assertTrue(kwargs["combine_image_references"])
            def render(args, root, guard):
                self.assertIn("позу", args["prompt"])
                return runner.save_generated(root, PNG, ".png", guard)
            return {"image_generate":runner.ConfinedTool(lambda args:None, render, {"name":"image_generate"})}

        with TemporaryDirectory() as temporary, patch.object(workspace, "sdk_public_wrappers", side_effect=image_tools):
            async def run():
                for _ in range(8):
                    await delivery.deliver(SimpleNamespace(acall=broker), Path(temporary).resolve(), "bot", {},
                                           runtime_scope=runtime_scope, allow_workspace=True)
            asyncio.run(run())
        streamed = [fields for action, fields in calls if action == "finish" and fields.get("more")]
        self.assertEqual([row["drafts"][0]["targetId"] for row in streamed], targets)
        self.assertEqual([fields["sticker"] for action, fields in calls if action == "reference"], targets)
        self.assertEqual(yielded, 7)
        self.assertFalse(any(action in ("page", "list_pack") for action, _ in calls))
        self.assertIn("24 из 24", calls[-1][1]["text"])


    def test_revision_reads_only_the_selected_pending_preview(self):
        workspace = importlib.import_module(package.__name__ + ".sticker_workspace")
        items = [{"id":"first", "position":1, "name":"Радость", "keywords":["первая"]},
                 {"id":"second","position":2, "name":"Радость", "keywords":["вторая"]}]
        calls = []

        def broker(action, **fields):
            calls.append((action, fields))
            if action == "list_previews":
                return {"items":items}
            if action == "read_preview":
                self.assertEqual(fields, {"previewId":"second"})
                return {**items[1], "image":REFERENCE}
            self.assertEqual(action, "begin_preview")
            return {"ok":True}

        def image_tools(paths, **kwargs):
            self.assertEqual([path.read_bytes() for path in paths], [PNG])
            def render(args, root, guard):
                self.assertEqual(args["source_image"], 0)
                self.assertIn("поменяй глаза", args["prompt"])
                return {"media":[{"path":"revision.png"}]}
            return {"image_generate":runner.ConfinedTool(lambda args:None, render)}

        with TemporaryDirectory() as temporary, patch.object(workspace, "sdk_public_wrappers", side_effect=image_tools):
            root = Path(temporary) / "output"
            (root.parent / "inbound").mkdir()
            tool = workspace.workspace_wrappers(broker, root, [], {}, stream_drafts=True)["tool_call"].handler
            self.assertEqual(tool({"name":"read_sticker_drafts", "arguments":{}}, root, None)["items"], items)
            result = tool({"name":"draft_sticker", "arguments":{"previewId":"second","prompt":"поменяй глаза"}}, root, None)
            self.assertEqual(result["media"][0]["metadata"], {
                "previewId":"second", "name":"Радость", "keywords":["вторая"], "targetId":None,
            })
        self.assertEqual([action for action, _ in calls], ["list_previews", "read_preview", "begin_preview"])

    def test_full_list_returns_metadata_once_and_fetches_only_the_selected_image(self):
        workspace = importlib.import_module(package.__name__ + ".sticker_workspace")
        stickers = [{"id":f"id-{index}", "name":f"Эмоция {index}", "keywords":[]} for index in range(132)]
        actions = []

        def broker(action, **fields):
            actions.append((action, fields))
            return {"stickers":stickers} if action == "list_pack" else {"image":REFERENCE}

        call = workspace.workspace_wrappers(broker, None, [], {}, full_list=True)["tool_call"].handler
        self.assertEqual(call({"name":"list_pack_stickers", "arguments":{}}, None, None)["stickers"], stickers)
        result = call({"name":"read_sticker_pack", "arguments":{"query":"id-131"}}, None, None)
        self.assertEqual(result["stickers"][0]["name"], "Эмоция 131")
        self.assertEqual(actions, [("list_pack", {}), ("reference", {"sticker":"id-131"})])

    def test_workspace_uses_pack_reference_when_default_attachment_is_missing(self):
        workspace = importlib.import_module(package.__name__ + ".sticker_workspace")
        sticker = {"id":"fox", "image":"sombra:sticker:fox"}

        def broker(action, **_):
            return {"stickers":[sticker]} if action == "page" else {"image":REFERENCE}

        with TemporaryDirectory() as temporary, patch.object(workspace, "sdk_public_wrappers") as provider:
            root = Path(temporary) / "output"
            root.mkdir()
            (root.parent / "inbound").mkdir()
            render = provider.return_value.get.return_value
            render.handler.return_value = {"media":[]}
            workspace_call = workspace.workspace_wrappers(broker, root, [], {})["tool_call"].handler
            guard = lambda: None
            workspace_call({"name":"read_sticker_pack", "arguments":{}}, root, guard)
            fields = {"prompt":"orange fox", "name":"Лиса", "keywords":["лиса"]}
            workspace_call({"name":"draft_sticker", "arguments":{**fields, "attachmentIndex":0}}, root, guard)
            (reference,), = provider.call_args.args
            self.assertEqual(reference.read_bytes(), PNG)
            self.assertEqual(render.handler.call_args.args[0]["source_image"], 0)
            with self.assertRaisesRegex(runner.PolicyError, "Invalid attachment index"):
                workspace_call({"name":"draft_sticker", "arguments":{**fields, "attachmentIndex":1}}, root, guard)

    def test_edit_uses_uploaded_appearance_and_keeps_later_page_target(self):
        workspace = importlib.import_module(package.__name__ + ".sticker_workspace")
        def broker(action, **fields):
            if action == "reference":
                self.assertEqual(fields["sticker"], "agree")
                return {"image": REFERENCE}
            later = fields["cursor"] == 10
            return {"stickers": [{"id": "agree", "name": "Согласна", "image": "sombra:sticker:agree"}] if later else [],
                    "nextCursor": None if later else 10}
        with TemporaryDirectory() as temporary, patch.object(workspace, "sdk_public_wrappers") as provider:
            root = Path(temporary) / "output"
            upload = Path(temporary) / "user.png"
            upload.write_bytes(b"uploaded character")
            render = provider.return_value.get.return_value
            render.handler.return_value = {"media": [{}]}
            call = workspace.workspace_wrappers(broker, root, [upload], {})["tool_call"].handler
            listing = call({"name": "read_sticker_pack", "arguments": {"listCursor": 10}}, root, lambda: None)
            self.assertEqual(listing["stickers"][0]["name"], "Согласна")
            self.assertNotIn("image", listing["stickers"][0])
            self.assertNotIn("inspect", listing)
            found = call({"name": "read_sticker_pack", "arguments": {"query": "согласна"}}, root, lambda: None)
            target = found["stickers"][0]["id"]
            result = call({"name": "draft_sticker", "arguments": {"targetId": target, "attachmentIndex": 0,
                           "prompt": "Внешность как на вложении", "name": "Согласна", "keywords": ["да"]}}, root, lambda: None)
            self.assertEqual(provider.call_args.args[0], (upload,))
            self.assertEqual(render.handler.call_args.args[0]["source_image"], 0)
            self.assertEqual(result["media"][0]["metadata"]["targetId"], target)
            other_upload = Path(temporary) / "second.png"
            inherited = workspace.workspace_wrappers(
                broker, root, [upload, other_upload], {}, inherited_references=True,
            )["tool_call"].handler
            inherited({"name": "read_sticker_pack", "arguments": {"listCursor": 0}}, root, lambda: None)
            fields = {"prompt": "Новая эмоция", "name": "Привет", "keywords": ["да"]}
            inherited({"name": "draft_sticker", "arguments": fields}, root, lambda: None)
            self.assertEqual(provider.call_args.args[0], ())
            inherited({"name": "draft_sticker", "arguments": {**fields, "attachmentIndices": [1, 0]}}, root, lambda: None)
            self.assertEqual(provider.call_args.args[0], (other_upload, upload))
            third_upload = Path(temporary) / "third.png"
            uploads = (upload, other_upload, third_upload)
            revise = workspace.workspace_wrappers(
                broker, root, uploads, {}, inherited_references=True,
            )["tool_call"].handler
            revise({"name": "read_sticker_pack", "arguments": {"query": "agree"}}, root, lambda: None)
            revision = {**fields, "targetId": target, "reference": "sombra:sticker:agree"}
            revise({"name": "draft_sticker", "arguments": revision}, root, lambda: None)
            self.assertEqual(provider.call_args.args[0], uploads)
            (root.parent / "inbound").mkdir()
            revise({"name": "draft_sticker", "arguments": {**revision, "attachmentIndices": [0, 1, 2]}},
                   root, lambda: None)
            pack_image, *selected_uploads = provider.call_args.args[0]
            self.assertEqual(pack_image.read_bytes(), PNG)
            self.assertEqual(tuple(selected_uploads), uploads)
            self.assertTrue(provider.call_args.kwargs["combine_image_references"])

    def test_codex_requests_transparent_png_only_for_stickers(self):
        requests = []
        status = 200
        class TransportError(Exception):
            pass

        class OpenAICodexImageGenProvider:
            pass

        OpenAICodexImageGenProvider.__module__ = "fixture_codex_image_provider"

        def request(*, input_images, **_):
            return ("images/edits" if input_images else "images/generations"), {"background":"opaque"}

        response_body = json.dumps({"data":[{"b64_json":base64.b64encode(PNG).decode()}]}).encode()

        class Client:
            def __init__(self, **_):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *_):
                pass

            def stream(self, _method, url, *, json, **_):
                if status is None:
                    raise TransportError("private network detail")
                requests.append((url, json))
                return nullcontext(SimpleNamespace(status_code=status, iter_bytes=lambda **_: [response_body]))

        with TemporaryDirectory() as temporary, patch.dict(sys.modules, {
            "fixture_codex_image_provider": SimpleNamespace(
                _read_codex_credential=lambda: ("fixture", "https://example.test"),
                _resolve_model=lambda: ("fixture", {"quality":"low"}),
                _build_image_request=request, size_for=lambda _: "1024x1024",
            ),
            "agent.codex_headers": SimpleNamespace(codex_cloudflare_headers=lambda *_args, **_kwargs: {}),
            "httpx": SimpleNamespace(Client=Client, TransportError=TransportError, Timeout=lambda *_args, **_kwargs: None),
        }):
            root = Path(temporary).resolve()
            source = root / "reference.png"
            source.write_bytes(PNG)
            provider = {"image":OpenAICodexImageGenProvider()}
            for paths in ((), (source,)):
                for sticker in (False, True):
                    options = {"transparent_sticker":True} if sticker else {}
                    tool = runner.sdk_public_wrappers(paths, provider_snapshot=provider, **options)["image_generate"]
                    args = {"prompt":"orange fox", **({"source_image":0} if paths else {})}
                    tool.handler(args, root, lambda: None)
            self.assertEqual(requests, [
                ("https://example.test/images/generations", {"background":"opaque"}),
                ("https://example.test/images/generations", {"background":"transparent","output_format":"png"}),
                ("https://example.test/images/edits", {"background":"opaque"}),
                ("https://example.test/images/edits", {"background":"transparent","output_format":"png"}),
            ])

            tool = runner.sdk_public_wrappers(provider_snapshot=provider, transparent_sticker=True)["image_generate"]
            for status, body, reason in (
                (400, {"error":{"code":"moderation_blocked", "message":"private detail"}}, "safety"),
                (400, {"error":{"message":"Your request was rejected by the safety system."}}, "safety"),
                (400, {"error":{"code":"invalid_value"}}, "unknown"),
                (429, {}, "temporary"),
                (503, {}, "temporary"),
                (None, {}, "temporary"),
            ):
                with self.subTest(status=status, reason=reason):
                    response_body = json.dumps(body).encode()
                    with self.assertRaises(runner.StickerImageError) as rejected:
                        tool.handler({"prompt":"orange fox"}, root, lambda: None)
                    self.assertEqual((rejected.exception.status, rejected.exception.reason), (status, reason))
                    self.assertNotIn("private detail", str(rejected.exception))

    def test_workspace_lease_revocation_cancels_running_turn(self):
        async def run(root, denied_by_code):
            payload = {"id":"draft", "job":"job", "owner":"owner", "lease":"lease",
                       "prompt":"Нарисуй злость", "references":[REFERENCE], "history":[]}
            started = asyncio.Event()
            cancelled = asyncio.Event()
            polled = []

            async def broker(operation, action, **fields):
                self.assertEqual(operation, "bot_sticker_agent")
                if action == "claim":
                    return {"draft":payload}
                self.assertEqual(fields, {"job":"job", "lease":"lease"})
                self.assertEqual(action, "authorize")
                await started.wait()
                polled.append(action)
                if len(polled) == 1:
                    raise OSError("Temporary connection failure")
                if denied_by_code:
                    raise errors.BrokerRejected("STICKER_DRAFT_FORBIDDEN")
                return {"ok":False}

            @asynccontextmanager
            async def runtime_scope():
                yield None

            def callback_factory(**_kwargs):
                async def callback(data, _history):
                    reference = Path(data["media_urls"][0])
                    self.assertTrue(reference.is_file())
                    started.set()
                    try:
                        await asyncio.Future()
                    except asyncio.CancelledError:
                        self.assertTrue(reference.is_file())
                        cancelled.set()
                        raise
                return callback

            await asyncio.wait_for(delivery.deliver(
                SimpleNamespace(acall=broker), root, "bot", {}, runtime_scope=runtime_scope,
                callback_factory=callback_factory, allow_workspace=True,
            ), timeout=0.25)
            self.assertTrue(cancelled.is_set())
            self.assertEqual(polled, ["authorize", "authorize"])
            self.assertEqual(list(root.iterdir()), [])

        for denied_by_code in (False, True):
            with (self.subTest(denied_by_code=denied_by_code), TemporaryDirectory() as temporary,
                  patch.object(delivery, "LEASE_CHECK_INTERVAL", 0.001)):
                asyncio.run(run(Path(temporary), denied_by_code))

    def test_workspace_lease_revocation_interrupts_the_hermes_agent(self):
        payload = {"id":"draft", "job":"job", "owner":"owner", "lease":"lease",
                   "prompt":"Нарисуй злость", "references":[], "history":[]}
        running = Event()
        interrupted = Event()
        finished = []
        requests = []

        async def broker(operation, action, **_fields):
            self.assertEqual(operation, "bot_sticker_agent")
            if action == "claim":
                return {"draft":payload}
            if action == "authorize":
                if running.is_set():
                    raise errors.BrokerRejected("STICKER_DRAFT_FORBIDDEN")
                return {"ok":True}
            finished.append(action)
            return {"ok":True}

        @asynccontextmanager
        async def runtime_scope():
            yield lambda: {"provider":"fixture", "model":"managed-fixture"}

        class Agent:
            def __init__(self, **_options):
                self.tools = []
                self.valid_tool_names = set()

            def run_conversation(self, _prompt, **_options):
                running.set()
                if not interrupted.wait(2):
                    raise AssertionError("Hermes turn was not interrupted")
                return {"final_response":"Не нужно показывать"}

        def interrupt(agent, command):
            self.assertIsInstance(agent, Agent)
            requests.append(command)
            interrupted.set()

        def callback_factory(**kwargs):
            return runner.create_public_callback(
                **kwargs, agent_class=Agent, registry=SimpleNamespace(get_entry=lambda name:None))

        with (TemporaryDirectory() as temporary,
              patch.object(delivery, "LEASE_CHECK_INTERVAL", 0.001),
              patch.object(runner, "sdk_public_wrappers", return_value={}),
              self.assertNoLogs(runner.LOGGER, "WARNING"),
              patch.dict(sys.modules, {"agent.interrupt_compat": SimpleNamespace(request_hard_interrupt=interrupt)})):
            root = Path(temporary).resolve()
            asyncio.run(delivery.deliver(
                SimpleNamespace(acall=broker), root, "bot", {}, runtime_scope=runtime_scope,
                callback_factory=callback_factory, allow_workspace=True,
            ))
            self.assertEqual(list(root.iterdir()), [])
        self.assertEqual(requests, ["/stop"])
        self.assertEqual(finished, [])

    def test_workspace_finish_does_not_retry_a_revoked_lease(self):
        payload = {"id":"draft", "job":"job", "owner":"owner", "lease":"lease",
                   "prompt":"Нарисуй злость", "references":[], "history":[]}
        finished = []

        async def broker(operation, action, **fields):
            self.assertEqual(operation, "bot_sticker_agent")
            if action == "claim":
                return {"draft":payload}
            self.assertEqual(action, "finish")
            finished.append(fields)
            raise errors.BrokerRejected("STICKER_DRAFT_FORBIDDEN")

        @asynccontextmanager
        async def runtime_scope():
            yield None

        def callback_factory(**_kwargs):
            async def callback(_data, _history):
                return {"text":"Готово.", "media":[]}
            return callback

        with TemporaryDirectory() as temporary:
            asyncio.run(delivery.deliver(
                SimpleNamespace(acall=broker), Path(temporary).resolve(), "bot", {},
                runtime_scope=runtime_scope, callback_factory=callback_factory, allow_workspace=True,
            ))
        self.assertEqual(finished, [{"job":"job", "lease":"lease", "batch":0, "text":"Готово.", "drafts":[]}])

    def test_scoped_agent_uses_uploaded_and_existing_pack_references(self):
        for existing in (False, True):
            with self.subTest(existing=existing):
                self.run_sticker_turn(existing)

    def test_runtime_scope_closes_before_reporting_a_failure(self):
        self.run_sticker_turn(False, fail=True)

    def run_sticker_turn(self, existing, *, fail=False):
        payload = {
            "id": "draft", "owner": "owner", "lease": "lease", "prompt": "same character, happy",
            "references": [REFERENCE], "explicitReferences": int(not existing),
            "previousPrompt": "", "previousAnswer": "",
            "pack": {"name": "Fox", "items": ([{"name": "Sleeping fox", "imageIndex": 0}] if existing else [])},
        }
        authorized, completed, generated = [], [], []
        profile = ContextVar("fixture_profile", default="routing")

        def resolve_provider():
            self.assertEqual(profile.get(), "sombra")
            return {"provider": "fixture", "model": "managed-fixture"}

        @asynccontextmanager
        async def runtime_scope():
            token = profile.set("sombra")
            try:
                yield resolve_provider
            finally:
                profile.reset(token)

        async def broker(operation, **fields):
            if operation == "bot_claim_sticker_draft":
                self.assertEqual(fields, {"supportsDirect": True})
                return {"draft": payload}
            scope = {key: fields[key] for key in ("id", "lease")}
            self.assertEqual(scope, {"id": "draft", "lease": "lease"})
            if operation == "bot_authorize_sticker_draft":
                authorized.append(scope)
                return {"ok": True}
            self.assertEqual(operation, "bot_finish_sticker_draft")
            self.assertEqual(profile.get(), "routing")
            completed.append(fields)
            return {"status": "ready"}

        class Agent:
            def __init__(self, **options):
                assert profile.get() == "sombra"
                assert options["model"] == "managed-fixture"
                self.tools = []
                self.valid_tool_names = set()

            def run_conversation(self, message, **kwargs):
                names = {tool["function"]["name"] for tool in self.tools}
                assert names == {"image_generate", "sombra_sticker_pack"}, names
                assert "256 КБ" in kwargs["system_message"]
                assert "same character, happy" in (message if isinstance(message, str) else message[0]["text"])
                def call(identifier, name, args):
                    return SimpleNamespace(id=identifier, function=SimpleNamespace(name=name, arguments=json.dumps(args)))
                calls = [
                    call("first", "sombra_sticker_pack", {}),
                    call("forgery", "sombra_sticker_pack", {"packId": "foreign"}),
                    call("image", "image_generate", {"prompt": "happy fox"}),
                    call("outside", "web_search", {"query": "foreign"}),
                ]
                replies = []
                self._execute_tool_calls(SimpleNamespace(tool_calls=calls), replies, "test")
                self.listed = json.loads(replies[0]["content"])
                assert len(self.listed["items"]) == int(existing)
                assert json.loads(replies[1]["content"]).get("error")
                assert not json.loads(replies[2]["content"]).get("error")
                assert json.loads(replies[3]["content"]).get("error")
                return {"final_response": "Готово."}

        def mock_image_tools(paths, **kwargs):
            self.assertTrue(kwargs["transparent_sticker"])
            def render(args, root, guard):
                guard()
                self.assertEqual(args["source_image"], 0)
                self.assertEqual(Path(paths[0]).read_bytes(), PNG)
                generated.append(args)
                return runner.save_generated(root, PNG, ".png", guard)
            return {"image_generate": runner.ConfinedTool(lambda args: None, render, {"name": "image_generate"})}

        def callback_factory(**kwargs):
            self.assertEqual(profile.get(), "sombra")
            self.assertIs(kwargs["resolve_provider"], resolve_provider)
            if fail:
                raise RuntimeError("fixture cannot create an agent")
            return runner.create_public_callback(
                **kwargs, agent_class=Agent, registry=SimpleNamespace(get_entry=lambda name: None),
            )

        async def run(root):
            await delivery.deliver(
                SimpleNamespace(acall=broker), root, "bot", {},
                runtime_scope=runtime_scope, callback_factory=callback_factory,
            )
            self.assertEqual(profile.get(), "routing")

        with (TemporaryDirectory() as temporary,
              patch.object(runner, "sdk_public_wrappers", side_effect=mock_image_tools),
              patch.object(trace, "tool_event"),
              patch.dict(sys.modules, {
                  "agent.image_routing": SimpleNamespace(
                      decide_image_input_mode=lambda *_: "text", build_native_content_parts=lambda *_: ([], [])),
                  "hermes_cli.config": SimpleNamespace(load_config=lambda: {}),
              })):
            root = Path(temporary).resolve()
            asyncio.run(run(root))
            self.assertEqual(list(root.iterdir()), [])
        if fail:
            self.assertEqual(generated, [])
            self.assertEqual(completed, [{"id": "draft", "lease": "lease", "error": True}])
            return
        self.assertEqual(len(generated), 1)
        self.assertGreaterEqual(len(authorized), 4)
        self.assertEqual(completed, [{"id": "draft", "lease": "lease", "text": "Готово.", "images": [REFERENCE]}])


    def test_workspace_reports_provider_safety_refusal(self):
        self.run_workspace_test(blocked=True)

    def test_workspace_uses_codex_runtime_and_pack_references(self):
        self.run_workspace_test()

    def test_workspace_executes_only_the_approved_sticker_prompt(self):
        self.run_workspace_test(approved=True)

    def test_direct_sticker_uses_uploaded_references_without_a_chat_turn(self):
        self.run_workspace_test(direct=True)

    def test_direct_sticker_reports_refusal_without_retry_or_proposal(self):
        self.run_workspace_test(direct=True, blocked=True)

    def test_workspace_retries_format_error_without_inlining_inherited_images(self):
        self.run_workspace_test(malformed=True)

    def test_workspace_continues_with_new_targets_and_publishes_before_later_failure(self):
        self.run_workspace_test(stream=True)

    def test_workspace_finishes_five_distinct_edits_after_an_early_answer(self):
        self.run_workspace_test(batch=True)

    def test_batch_size_uses_the_current_generation_request(self):
        examples = {
            "а можешь переделать 5 стикеров под мои референсы": (5, True),
            "Сгенерируй несколько стикеров": (3, False),
            "Переделай ещё два других стикера": (2, True),
            "Переделай один стикер из 5": (0, False),
            "Почему на «переделай 5 стикеров» был только один?": (0, False),
        }
        for prompt, expected in examples.items():
            with self.subTest(prompt=prompt):
                self.assertEqual(runner.sticker_batch_request(prompt), expected)

    def run_workspace_test(self, *, blocked=False, approved=False, direct=False, malformed=False, stream=False, batch=False):
        workspace = importlib.import_module(package.__name__ + ".sticker_workspace")
        attached = PNG + b"attachment fixture"
        attached_reference = "data:image/png;base64," + base64.b64encode(attached).decode("ascii")
        payload = {"id":"draft", "job":"job", "owner":"owner", "lease":"lease",
                   "prompt":"Нарисуй злость", "references":[REFERENCE, attached_reference],
                   "history":[{"prompt":"Сохрани стиль", "reply":"Понял"}]}
        approved_draft = {"prompt":"annoyed cat", "name":"Злость", "keywords":["злость"],
                          "targetId":"sticker", "attachmentIndex":1, "reference":"sombra:sticker:sticker"}
        if approved:
            payload["approvedDraft"] = approved_draft
        if malformed:
            payload["inheritedReferences"] = True
        if stream:
            payload.update(prompt="Продолжи", streamDrafts=True, completedTargets=["sticker"])
        if batch:
            payload.update(prompt="а можешь переделать 5 стикеров под мои референсы",
                           streamDrafts=True, completedTargets=["laugh"],
                           history=[{"prompt":"Переделай Смех", "reply":"Готов черновик «Смех»."}])
        uploads = [PNG, attached]
        if direct:
            uploads.append(PNG + b"third attachment")
            payload["references"] = [
                "data:image/png;base64," + base64.b64encode(raw).decode("ascii") for raw in uploads
            ]
            payload["prompt"] = "/direct Нарисуй злость"
            payload["directPrompt"] = "Нарисуй злость"
        completed = []
        began = []
        pack_calls = []
        render_calls = []
        sticker_ids = ["sticker", "second", "third", "fourth"]
        if batch:
            sticker_ids += ["fifth", "sixth"]

        @asynccontextmanager
        async def runtime_scope():
            yield lambda: {"provider":"openai-codex", "model":"configured-model"}

        async def broker(operation, action, **fields):
            self.assertEqual(operation, "bot_sticker_agent")
            if action == "claim":
                return {"draft":payload}
            self.assertEqual((fields["job"], fields["lease"]), ("job", "lease"))
            if action == "page":
                pack_calls.append(("page", fields["cursor"]))
                return {"total":23, "nextCursor":10, "stickers":[
                    {"id":identifier, "image":"sombra:sticker:"+identifier} for identifier in sticker_ids]}
            if action == "reference":
                pack_calls.append(("reference", fields["sticker"]))
                return {"image":REFERENCE}
            if action == "finish":
                completed.append(fields)
            if action == "begin_preview":
                began.append(fields["name"])
            return {"ok":True}

        class Agent:
            def __init__(self, **options):
                assert not direct, "Direct mode must not initialize the chat model"
                assert options["provider"] == "openai-codex"
                assert options["model"] == "configured-model"
                self.tools = []
                self.valid_tool_names = set()

            def run_conversation(self, message, **kwargs):
                assert not (approved or direct), "The direct draft should go straight to the image tool"
                assert self.valid_tool_names == {"tool_search", "tool_call"}
                assert kwargs["conversation_history"][-1]["content"] == (
                    "Готов черновик «Смех»." if batch else "Понял")
                if malformed and isinstance(message, str):
                    assert message.endswith(payload["prompt"])
                    assert "из последнего сообщения" in message
                else:
                    assert [part['image_url']['url'] for part in message[1:]] == [REFERENCE, attached_reference]
                    if malformed:
                        return {"failed": True, "failure_reason": "format_error", "final_response": "private provider detail"}
                instructions = Path(workspace.__file__).with_name("sticker-workspace.md").read_text(encoding="utf-8")
                assert instructions.strip() in kwargs["system_message"]
                def call(identifier, name, fields):
                    args = {"name":name,"arguments":fields}
                    return SimpleNamespace(id=identifier, function=SimpleNamespace(name="tool_call", arguments=json.dumps(args)))
                replies = []
                if batch:
                    assert "5 разных" in kwargs["system_message"]
                    def draft_target(target, success):
                        fields = {"prompt":"strong anger","name":target or "Новинка","keywords":["злость"],
                                  "targetId":target,"attachmentIndex":1,"reference":"sombra:sticker:sticker"}
                        self._execute_tool_calls(SimpleNamespace(tool_calls=[call("render", "draft_sticker", fields)]),
                                                 replies, "test")
                        verdict = json.loads(replies[-1]["content"])
                        assert (verdict.get("generated") == 1) == success, verdict

                    if not completed:
                        self._execute_tool_calls(SimpleNamespace(tool_calls=[call("pack", "read_sticker_pack", {})]),
                                                 replies, "test")
                        draft_target(None, False)
                        draft_target("sticker", True)
                        return {"final_response":"Готов один черновик."}
                    assert "осталось 4" in message[0]["text"]
                    draft_target("sticker", False)
                    for target in sticker_ids[1:]:
                        self._execute_tool_calls(SimpleNamespace(tool_calls=[
                            call("target", "read_sticker_pack", {"query":target})
                        ]), replies, "test")
                        draft_target(target, target != "sixth")
                    return {"final_response":"Готово."}
                early_draft = call("early", "draft_sticker", {"prompt":"strong anger", "name":"Злость",
                    "keywords":["злость"]})
                self._execute_tool_calls(SimpleNamespace(tool_calls=[early_draft]), replies, "test")
                assert json.loads(replies.pop()["content"]).get("error")
                assert not render_calls
                self._execute_tool_calls(SimpleNamespace(tool_calls=[
                    call("page", "read_sticker_pack", {}),
                    call("repeat", "read_sticker_pack", {}),
                    call("paginated", "read_sticker_pack", {"cursor":10}),
                ]), replies, "test")
                page = json.loads(replies[0]["content"])
                assert page["total"] == 23
                assert [item["id"] for item in page["stickers"]] == sticker_ids[:3]
                assert "nextCursor" not in page
                assert json.loads(replies[1]["content"]).get("error")
                assert json.loads(replies[2]["content"]).get("error")
                images = [part for part in replies[-1]["content"] if part["type"] == "image_url"]
                assert [part["image_url"]["url"] for part in images] == [REFERENCE] * 3
                if stream:
                    assert 'Пропусти уже обработанные ID: ["sticker"]' in kwargs["system_message"]
                    for target, name, prompt in [
                        ("sticker", "Умоляю", "duplicate"), ("second", "Привет", "ready"),
                        ("third", "Радость", "ready"), ("third", "Радость", "duplicate"),
                        (None, "Новинка", "fail"),
                    ]:
                        self._execute_tool_calls(SimpleNamespace(tool_calls=[call(name, "draft_sticker", {
                            "prompt": prompt, "name": name, "keywords": [name], "targetId": target,
                            "attachmentIndex": 1, "reference": "sombra:sticker:sticker",
                        })]), replies, "test")
                        verdict = json.loads(replies[-1]["content"])
                        assert bool(verdict.get("error")) == (prompt != "ready"), verdict
                    assert [row["drafts"][0]["targetId"] for row in completed] == ["second", "third"]
                    return {"failed": True, "failure_reason": "timeout"}
                draft = call("render","draft_sticker",{"prompt":"strong anger","name":"Злость",
                    "keywords":["злость"],"targetId":"sticker","attachmentIndex":1,"reference":"sombra:sticker:sticker"})
                failed_draft = call("failed-render", "draft_sticker", {"prompt":"fail", "name":"Злость",
                    "keywords":["злость"], "targetId":"sticker"})
                self._execute_tool_calls(SimpleNamespace(tool_calls=[failed_draft]), replies, "test")
                assert json.loads(replies[-1]["content"]).get("error")
                for fields in ({"prompt":"private prompt marker" * 100}, {"name":"private name marker" * 4}, {"reference":"sombra:sticker:fourth"}, {"targetId":"fourth"}, {"attachmentIndex":2}):
                    denied = call("denied", "draft_sticker", {"prompt":"strong anger", "name":"Злость",
                        "keywords":["злость"], } | fields)
                    self._execute_tool_calls(SimpleNamespace(tool_calls=[denied]), replies, "test")
                    assert json.loads(replies[-1]["content"]).get("error")
                self._execute_tool_calls(SimpleNamespace(tool_calls=[draft]), replies, "test")
                if blocked:
                    denial = "Сервис генерации отклонил запрос по правилам безопасности."
                    assert json.loads(replies[-1]["content"])["error"] == denial
                    before_retry = len(render_calls)
                    self._execute_tool_calls(SimpleNamespace(tool_calls=[draft]), replies, "test")
                    assert len(render_calls) == before_retry
                    assert json.loads(replies[-1]["content"])["error"] == denial
                    proposal = call("proposal", "propose_sticker_retry", {"prompt":"annoyed cat"})
                    self._execute_tool_calls(SimpleNamespace(tool_calls=[proposal]), replies, "test")
                    assert json.loads(replies[-1]["content"]) == {"awaiting_confirmation":True}
                else:
                    assert json.loads(replies[-1]["content"])["generated"] == 1
                return {"final_response":"Сохранить вариант?"}

        def mock_images(paths, **kwargs):
            self.assertTrue(kwargs["transparent_sticker"])
            def render(args, root, guard):
                render_calls.append(args)
                guard()
                if args["prompt"].endswith("fail"):
                    raise RuntimeError("internal provider error detail")
                self.assertEqual([path.read_bytes() for path in paths], uploads)
                self.assertTrue(kwargs["combine_image_references"])
                if direct:
                    self.assertEqual(args["prompt"], "Нарисуй злость")
                else:
                    self.assertIn("Первое изображение — стикер из набора", args["prompt"])
                    self.assertIn("Второе — вложение пользователя", args["prompt"])
                    self.assertNotIn("Сохрани внешность", args["prompt"])
                if blocked:
                    raise runner.StickerImageError("safety", 400)
                return runner.save_generated(root, PNG, ".png", guard)
            return {"image_generate":runner.ConfinedTool(lambda args:None, render, {"name":"image_generate"})}

        def callback_factory(**kwargs):
            return runner.create_public_callback(
                **kwargs, agent_class=Agent, registry=SimpleNamespace(get_entry=lambda name:None))

        def native_image_parts(text, paths):
            self.assertEqual([Path(path).read_bytes() for path in paths], [PNG, attached])
            return ([{"type":"text", "text":text}, *[
                {"type":"image_url", "image_url":{"url":image}} for image in payload["references"]
            ]], [])

        with (TemporaryDirectory() as temporary,
              patch.object(runner, "sdk_public_wrappers", side_effect=mock_images),
              patch.object(workspace, "sdk_public_wrappers", side_effect=mock_images),
              patch.object(trace, "tool_event"),
              patch.dict(sys.modules, {
                  "agent.image_routing": SimpleNamespace(
                      decide_image_input_mode=lambda *_: "native", build_native_content_parts=native_image_parts),
                  "hermes_cli.config": SimpleNamespace(load_config=lambda: {}),
              }),
              (self.assertLogs(runner.LOGGER, "WARNING") if not (approved or direct) else nullcontext()) as diagnostics):
            asyncio.run(delivery.deliver(SimpleNamespace(acall=broker), Path(temporary).resolve(), "bot", {},
                runtime_scope=runtime_scope, callback_factory=callback_factory, allow_workspace=True))
        if stream:
            self.assertEqual(began, ["Привет", "Радость", "Новинка"])
            self.assertEqual([row["batch"] for row in completed[:-1]], [0, 1])
            self.assertTrue(all(row["more"] for row in completed[:-1]))
            self.assertTrue(completed[-1]["error"])
            return
        if batch:
            self.assertEqual([row["drafts"][0]["targetId"] for row in completed[:-1]], sticker_ids[:5])
            self.assertEqual(len(render_calls), 5)
            self.assertEqual(completed[-1]["drafts"], [])
            self.assertIn("5 из 5", completed[-1]["text"])
            return
        if direct:
            self.assertFalse(pack_calls)
            self.assertEqual(render_calls, [{"prompt": "Нарисуй злость"}])
            self.assertEqual(len(completed), 1)
            self.assertNotIn("proposal", completed[0])
            if blocked:
                self.assertEqual(completed[0]["generationError"], "safety")
                self.assertFalse(completed[0]["drafts"])
            else:
                self.assertEqual(completed[0]["drafts"][0]["name"], "Нарисуй злость")
            return
        if approved:
            self.assertEqual(len(render_calls), 1)
            self.assertTrue(render_calls[0]["prompt"].endswith(approved_draft["prompt"]))
            self.assertEqual(len(completed[0]["drafts"]), 1)
            return
        self.assertTrue(any("sombra_public_failure type=RuntimeError" in entry for entry in diagnostics.output))
        for reason in ("invalid_prompt", "invalid_name", "invalid_attachment_index", "target_not_read"):
            self.assertTrue(any(f"job=job action=draft_sticker reason={reason}" in entry
                                for entry in diagnostics.output))
        if malformed:
            self.assertTrue(any("reason=inherited_image_request_format" in entry for entry in diagnostics.output))
        for private in ("internal provider error detail", "private provider detail", "private prompt marker", "private name marker"):
            self.assertTrue(all(private not in entry for entry in diagnostics.output))
        self.assertEqual(pack_calls, [("page",0), ("reference","sticker"), ("reference","second"), ("reference","third")])
        if blocked:
            self.assertEqual(completed[0]["drafts"], [])
            self.assertEqual(completed[0]["text"], "Сервис генерации отклонил запрос по правилам безопасности.")
            self.assertEqual(completed[0]["generationError"], "safety")
            self.assertEqual(completed[0]["proposal"], approved_draft)
            self.assertTrue(any("status=400" in entry and "reason=safety" in entry and "job=job" in entry
                                for entry in diagnostics.output))
            return
        self.assertEqual(completed[0]["drafts"], [
            {"image":REFERENCE, "name":"Злость", "keywords":["злость"], "targetId":"sticker"}])


if __name__ == "__main__":
    unittest.main()
