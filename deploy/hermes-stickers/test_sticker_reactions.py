import json
import unittest
from pathlib import Path

from sticker_reactions import Reactions


class ReactionsTest(unittest.TestCase):
    def setUp(self):
        assets = Path(__file__).resolve().parents[2] / "crates/sombra-core/src/backend/sombra-stickers"
        self.reactions = Reactions(json.loads((assets / "manifest.json").read_text(encoding="utf-8")))

    def test_explicit_alias_is_available_including_negative_emotions(self):
        self.assertEqual(self.reactions.select('Сомбра, скинь стикер «ничего себе»'), ("wow", True))
        self.assertEqual(self.reactions.select('@hermes пришли стикер "Бесит"'), ("annoyed", True))
        self.assertEqual(self.reactions.select('отправь стикер которого нет'), (None, True))
        self.assertEqual(self.reactions.select('как отправить стикер?'), (None, False))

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


if __name__ == "__main__":
    unittest.main()
