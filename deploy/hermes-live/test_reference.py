import json
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from aiohttp.test_utils import AioHTTPTestCase

from reference import answer_question, bind_hermes, create_app


class ReferenceTests(unittest.TestCase):
    def test_pinned_runtime_options_and_tool_dispatch_guard(self):
        class FakeAgent:
            def __init__(self, **options):
                self.options = options

            def _execute_tool_calls(self, *args, **kwargs):
                raise AssertionError("Unsafe Hermes dispatch reached")

        bind = Mock()
        modules = {
            "agent.safe_worker_policy": SimpleNamespace(_bind_safe_worker_policy=bind),
            "run_agent": SimpleNamespace(AIAgent=FakeAgent),
        }
        with patch.dict("sys.modules", modules):
            agent = bind_hermes("model", "https://model.example/v1", "key")()

        bind.assert_called_once_with(safe_mode=True, ignore_user_config=True,
                                     config={"agent": {"api_max_retries": 1}})
        self.assertEqual(agent.options["enabled_toolsets"], [])
        self.assertTrue(agent.options["skip_memory"])
        self.assertTrue(agent.options["skip_context_files"])
        self.assertIsNone(agent.options["session_db"])
        with self.assertRaises(RuntimeError):
            agent._execute_tool_calls()

    def test_unexpected_tool_surface_never_calls_model(self):
        agent = Mock(tools=[], valid_tool_names={"terminal"})
        with self.assertRaises(RuntimeError):
            answer_question(lambda: agent, "reference", "question")
        agent.run_conversation.assert_not_called()
        agent.close.assert_called_once()


class EndpointTests(AioHTTPTestCase):
    async def get_application(self):
        self.agent = Mock(tools=[], valid_tool_names=set())
        self.agent.run_conversation.return_value = {"completed": True, "final_response": "Ответ"}
        return create_app("secret", "approved-room", "reference text", lambda: self.agent)

    async def test_only_approved_room_and_fixed_operation_reach_fresh_turn(self):
        payload = {
            "operation": "group_reference", "room": "approved-room", "generation": "generation",
            "identity": "private-user", "question": "Справка: Где правила?",
        }
        headers = {"Authorization": "Bearer secret"}
        for change, auth, status in (
            ({}, {}, 401),
            ({"room": "other-room"}, headers, 403),
            ({"operation": "terminal"}, headers, 400),
            ({"question": "Справка: "}, headers, 400),
        ):
            response = await self.client.post("/group-reference", json=payload | change, headers=auth)
            self.assertEqual(response.status, status)
        self.agent.run_conversation.assert_not_called()

        response = await self.client.post("/group-reference", json=payload, headers=headers)
        self.assertEqual(await response.json(), {"answer": "Ответ"})
        args, kwargs = self.agent.run_conversation.call_args
        self.assertEqual(json.loads(args[0]), {"reference": "reference text", "question": "Где правила?"})
        self.assertEqual(kwargs["conversation_history"], [])
        self.agent.close.assert_called_once()
