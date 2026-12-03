import asyncio
import base64
import importlib
import json
from contextlib import asynccontextmanager
from contextvars import ContextVar
from pathlib import Path
from tempfile import TemporaryDirectory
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
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQ9y0HAAFyAORF3QdWAAAAAElFTkSuQmCC")
REFERENCE = "data:image/png;base64," + base64.b64encode(PNG).decode("ascii")


class StickerDraftTests(unittest.TestCase):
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
                self.assertEqual(fields, {})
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


    def test_workspace_uses_codex_runtime_and_pack_references(self):
        workspace = importlib.import_module(package.__name__ + ".sticker_workspace")
        payload = {"id":"draft", "job":"job", "owner":"owner", "lease":"lease",
                   "prompt":"Нарисуй злость", "references":[],
                   "history":[{"prompt":"Сохрани стиль", "reply":"Понял"}]}
        completed = []

        @asynccontextmanager
        async def runtime_scope():
            yield lambda: {"provider":"openai-codex", "model":"configured-model"}

        async def broker(operation, action, **fields):
            self.assertEqual(operation, "bot_sticker_agent")
            if action == "claim":
                return {"draft":payload}
            self.assertEqual((fields["job"], fields["lease"]), ("job", "lease"))
            if action == "page":
                return {"total":23, "nextCursor":20, "stickers":[{"id":"sticker"}]}
            if action == "reference":
                if fields["sticker"] != "sticker":
                    raise RuntimeError("foreign sticker")
                return {"image":REFERENCE}
            if action == "finish":
                completed.append(fields)
            return {"ok":True}

        class Agent:
            def __init__(self, **options):
                assert options["provider"] == "openai-codex"
                assert options["model"] == "configured-model"
                self.tools = []
                self.valid_tool_names = set()

            def run_conversation(self, message, **kwargs):
                assert self.valid_tool_names == {"tool_search", "tool_call"}
                assert kwargs["conversation_history"][-1]["content"] == "Понял"
                instructions = Path(workspace.__file__).with_name("sticker-workspace.md").read_text(encoding="utf-8")
                assert kwargs["system_message"].endswith(instructions.strip())
                def call(identifier, name, fields):
                    args = {"name":name,"arguments":fields}
                    return SimpleNamespace(id=identifier, function=SimpleNamespace(name="tool_call", arguments=json.dumps(args)))
                replies = []
                self._execute_tool_calls(SimpleNamespace(tool_calls=[
                    call("page","read_sticker_pack",{"cursor":10}),
                    call("denied","inspect_stickers",{"references":["sombra:sticker:foreign"]}),
                    call("inspect","inspect_stickers",{"references":["sombra:sticker:sticker"]}),
                ]), replies, "test")
                assert json.loads(replies[0]["content"])["total"] == 23
                assert json.loads(replies[1]["content"]).get("error")
                assert replies[-1]["content"][-1]["image_url"]["url"] == REFERENCE
                draft = call("render","draft_sticker",{"prompt":"strong anger","name":"Злость",
                    "keywords":["злость"],"targetId":"sticker"})
                failed_draft = call("failed-render", "draft_sticker", {"prompt":"fail", "name":"Злость",
                    "keywords":["злость"], "targetId":"sticker"})
                self._execute_tool_calls(SimpleNamespace(tool_calls=[failed_draft]), replies, "test")
                assert json.loads(replies[-1]["content"]).get("error")
                self._execute_tool_calls(SimpleNamespace(tool_calls=[draft]), replies, "test")
                assert json.loads(replies[-1]["content"])["generated"] == 1
                return {"final_response":"Сохранить вариант?"}

        def mock_images(paths, **kwargs):
            def render(args, root, guard):
                guard()
                if args["prompt"].endswith("fail"):
                    raise RuntimeError("internal provider error detail")
                self.assertEqual(args["source_image"], 0)
                self.assertEqual(Path(paths[0]).read_bytes(), PNG)
                return runner.save_generated(root, PNG, ".png", guard)
            return {"image_generate":runner.ConfinedTool(lambda args:None, render, {"name":"image_generate"})}

        def callback_factory(**kwargs):
            return runner.create_public_callback(
                **kwargs, agent_class=Agent, registry=SimpleNamespace(get_entry=lambda name:None))

        with (TemporaryDirectory() as temporary,
              patch.object(runner, "sdk_public_wrappers", side_effect=mock_images),
              patch.object(workspace, "sdk_public_wrappers", side_effect=mock_images),
              patch.object(trace, "tool_event"),
              self.assertLogs(runner.LOGGER, "WARNING") as diagnostics):
            asyncio.run(delivery.deliver(SimpleNamespace(acall=broker), Path(temporary).resolve(), "bot", {},
                runtime_scope=runtime_scope, callback_factory=callback_factory, allow_workspace=True))
        self.assertIn("sombra_public_failure type=RuntimeError", diagnostics.output[0])
        self.assertNotIn("internal provider error detail", diagnostics.output[0])
        self.assertEqual(completed[0]["drafts"], [
            {"image":REFERENCE, "name":"Злость", "keywords":["злость"], "targetId":"sticker"}])


if __name__ == "__main__":
    unittest.main()
