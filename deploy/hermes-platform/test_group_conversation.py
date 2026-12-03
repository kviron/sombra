import asyncio
import importlib
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import ModuleType, SimpleNamespace
import unittest

package = ModuleType("group_conversation_fixture")
package.__path__ = [str(Path(__file__).parent / "sombra-platform")]
sys.modules[package.__name__] = package
conversation = importlib.import_module(package.__name__ + ".group_conversation")


def update(reason, text="", **fields):
    return {"reason":reason, "message":{"text":text, **fields}}


class GroupConversationTests(unittest.TestCase):
    def test_bare_media_is_quiet_but_direct_address_is_preserved(self):
        room = conversation.GroupConversation()
        self.assertIsNone(room.candidate(update("free_response", sticker="fox"), 10))
        self.assertIsNone(room.candidate(update("followup", attachments=[{"id":"photo"}]), 10))
        self.assertFalse(conversation.is_optional(update("reply", sticker="fox")))
        self.assertFalse(conversation.is_optional(update("mention", "@sombra привет")))
        self.assertIsNone(room.candidate(update("free_response", "@dima как прошла игра"), 10))
        self.assertEqual(room.candidate(update("free_response", "мы опять проиграли боссу"), 10), [])

    def test_another_person_can_continue_recent_exchange_in_same_room(self):
        room = conversation.GroupConversation()
        room.record("Аня", "Как победить босса?", "Дождись второго удара.", 10, proactive=False)
        history = room.candidate(update("free_response", "А в кооперативе тоже?"), 12)
        self.assertEqual(history, [
            {"role":"user", "content":"Аня: Как победить босса?"},
            {"role":"assistant", "content":"Дождись второго удара."},
        ])
        self.assertEqual(conversation.GroupConversation().candidate(update("free_response", "А в кооперативе тоже?"), 12), [])
        self.assertEqual(room.candidate(update("free_response", "А в кооперативе тоже?"), 140), [])

    def test_proactive_cooldown_does_not_block_relevant_continuation(self):
        room = conversation.GroupConversation()
        self.assertEqual(room.candidate(update("free_response", "мы снова упали в яму"), 10), [])
        self.assertIsNone(room.candidate(update("free_response", "тут даже лестница есть"), 12))
        room.record("Аня", "Мы снова упали в яму", "Яма уже ждёт вас на бис.", 15, proactive=True)
        self.assertIsNotNone(room.candidate(update("free_response", "а как оттуда выбраться?"), 18))
        self.assertIsNone(room.candidate(update("free_response", "кто сегодня заходит?"), 102))

    def test_only_a_deliberate_short_reply_can_be_sent(self):
        self.assertEqual(conversation.optional_reply("ОТВЕТ: Без лестницы это уже традиция."), "Без лестницы это уже традиция.")
        for answer in ("ПРОПУСК", "Сбой модели.", "ОТВЕТ: ", "ОТВЕТ: " + "а" * 241, "ОТВЕТ: первая\nвторая"):
            self.assertEqual(conversation.optional_reply(answer), "", answer)

    def test_group_reaction_model_has_room_context_and_no_tools(self):
        runner = importlib.import_module(package.__name__ + ".public_runner")
        observed = []
        authority = {
            "bot_id":"sombra", "channel":"room", "update_id":1,
            "chat":{"id":"group", "kind":"group"},
            "sender":{"id":"second", "name":"Миша"},
        }
        history = [{"role":"assistant", "content":"Дождись второго удара."}]

        class Agent:
            tools = []
            valid_tool_names = set()

            def __init__(self, **options):
                observed.append(options["run_budget_seconds"])

            def run_conversation(self, message, **options):
                observed.append((message, options["conversation_history"], options["system_message"], self.tools))
                return {"final_response":"ПРОПУСК"}

        async def authorize(_):
            return authority

        with TemporaryDirectory() as temporary:
            callback = runner.create_public_callback(
                authorize=authorize, artifact_base=Path(temporary), agent_class=Agent,
                registry=SimpleNamespace(get_entry=lambda name: None),
                resolve_provider=lambda: {"provider":"fixture", "model":"fixture"},
            )
            result = asyncio.run(callback({
                "authority":authority, "update":update("free_response", "А в кооперативе тоже?"),
                "group_optional":True,
            }, history))
        self.assertEqual(result, {"text":"ПРОПУСК", "media":[]})
        self.assertEqual(observed[0], 25)
        prompt, replayed, instructions, tools = observed[1]
        self.assertEqual(prompt, "Миша: А в кооперативе тоже?")
        self.assertEqual(replayed, history)
        self.assertIn("по умолчанию промолчи", instructions.lower())
        self.assertEqual(tools, [])


if __name__ == "__main__":
    unittest.main()
