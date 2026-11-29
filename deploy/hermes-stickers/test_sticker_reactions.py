import json
import unittest
from pathlib import Path

from sticker_reactions import STICKER_CONTEXT, Reactions


class ReactionsTest(unittest.TestCase):
    def setUp(self):
        assets = Path(__file__).resolve().parents[2] / "crates/sombra-core/src/backend/sombra-stickers"
        self.reactions = Reactions(json.loads((assets / "manifest.json").read_text(encoding="utf-8")))

    def test_explicit_alias_is_available_including_negative_emotions(self):
        self.assertEqual(self.reactions.select('Сомбра, скинь стикер «ничего себе»'), ("wow", True))
        self.assertEqual(self.reactions.select('@hermes пришли стикер "Бесит"'), ("annoyed", True))
        self.assertEqual(self.reactions.select('отправь стикер которого нет'), (None, True))
        self.assertEqual(self.reactions.select('как отправить стикер?'), (None, False))
        self.assertEqual(self.reactions.select('/ask@sombra отправь стикер привет'), ("hello", True))
        self.assertEqual(self.reactions.select('/ai@sombra отправь стикер ура'), ("celebrate", True))

    def test_contextual_reactions_require_unambiguous_social_intent(self):
        self.assertEqual(self.reactions.select('Приветик, Сомбра!'), ("hello", False))
        self.assertEqual(self.reactions.select('Сомбра, спасибо большое!'), ("thanks", False))
        self.assertEqual(self.reactions.select('Ура, получилось!'), ("celebrate", False))
        self.assertEqual(self.reactions.select('спасибо, объясни как устроен поиск'), (None, False))
        self.assertEqual(self.reactions.select('мне очень грустно'), (None, False))
        self.assertEqual(self.reactions.select('да'), (None, False))

    def test_cooldown_is_per_chat_and_explicit_requests_bypass_it(self):
        self.assertTrue(self.reactions.reserve("one", explicit=False, now=100))
        self.assertFalse(self.reactions.reserve("one", explicit=False, now=101))
        self.assertTrue(self.reactions.reserve("two", explicit=False, now=101))
        self.assertTrue(self.reactions.reserve("one", explicit=True, now=102))
        self.assertFalse(self.reactions.reserve("one", explicit=False, now=191))
        self.assertTrue(self.reactions.reserve("one", explicit=False, now=192))

    def test_incoming_sticker_resolves_to_manifest_emotion_only(self):
        self.assertIn("дружелюбно машет ладонью", self.reactions.describe("sombra-sticker-v1-hello"))
        self.assertEqual(self.reactions.describe("unrelated-sticker"), "")
        self.assertEqual(self.reactions.describe(None), "")

    def test_follows_the_screenshot_conversation_without_denying_stickers(self):
        self.assertEqual(self.reactions.select("ОТПРАВЬ стикер привет"), ("hello", True))
        for message in (
            "ну ты же можешь отвечать мне простыми стикерами да я про это",
            "Дак ты только что мне отправила стикер привет))",
            "Сомбра, умеешь отправлять стикеры в Сомбре?",
            "/ask@sombra ты можешь отвечать стикерами?",
            "Почему ты говоришь, что не можешь отправлять стикеры?",
        ):
            with self.subTest(message=message):
                self.assertTrue(self.reactions.capability_question(message))
        followup = "о отлично щзначит ты умеешь ими общатся))"
        self.assertTrue(self.reactions.capability_question(followup, recent_sticker=True))
        self.assertFalse(self.reactions.capability_question(followup))

    def test_leaves_unrelated_and_mixed_requests_to_the_agent(self):
        for message in (
            "как отправить стикер?",
            "можешь отправлять стикеры в телеграм?",
            "объясни как ты можешь отправлять стикеры через api",
            "можешь отвечать стикерами и расскажи как работает поиск",
            "пришли стикер привет",
        ):
            with self.subTest(message=message):
                self.assertFalse(self.reactions.capability_question(message, recent_sticker=True))
        self.assertIn("Сомбра на связи", STICKER_CONTEXT)
        self.assertIn("отправь стикер Привет", STICKER_CONTEXT)


if __name__ == "__main__":
    unittest.main()
