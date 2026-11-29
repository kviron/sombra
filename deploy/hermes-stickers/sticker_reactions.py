"""Select occasional reactions from the server's built-in sticker manifest."""
import json
import re
from pathlib import Path

STICKER_PREFIX = "sombra-sticker-v1-"


def words(text):
    return " ".join(re.findall(r"[^\W_]+", text.casefold().replace("ё", "е")))


class Reactions:
    def __init__(self, manifest):
        self.names = {}
        self.emotions = {}
        self.recent = {}
        for item in manifest["stickers"]:
            self.emotions[STICKER_PREFIX + item["id"]] = (item["name"], item["emotion"])
            for phrase in [item["name"], *item["keywords"]]:
                self.names.setdefault(words(phrase), item["id"])

    @classmethod
    def from_bundle(cls):
        manifest = Path(__file__).with_name("sticker_manifest.json")
        return cls(json.loads(manifest.read_text(encoding="utf-8")))

    def select(self, text):
        normalized = words(text)
        normalized = re.sub(r"^(?:ask|ai)(?: hermes)?\b *", "", normalized)
        normalized = re.sub(r"^(?:сомбра|sombra|hermes)\b *", "", normalized)
        normalized = re.sub(r" +(?:сомбра|sombra|hermes)$", "", normalized)
        explicit = re.fullmatch(
            r"(?:(?:пожалуйста )?(?:пришли|отправь|покажи|дай|кинь|скинь|можно) )"
            r"стикер(?: (.+?))?(?: пожалуйста)?",
            normalized,
        )
        if explicit:
            return self.names.get(explicit.group(1)), True
        if normalized == "ура получилось":
            return "celebrate", False
        slug = self.names.get(normalized)
        return (slug if slug in {"hello", "bye", "thanks", "celebrate"} else None), False

    def reserve(self, channel, *, explicit, now):
        self.recent = {key: stamp for key, stamp in self.recent.items() if now - stamp < 90}
        if not explicit and channel in self.recent:
            return False
        self.recent[channel] = now
        return True

    def describe(self, sticker_id):
        reaction = self.emotions.get(sticker_id) if isinstance(sticker_id, str) else None
        if reaction:
            name, emotion = reaction
            return f"[Стикер пользователя из набора «Сомбра на связи» — «{name}». Сомбра {emotion}.]"
        return ""
