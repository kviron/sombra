"""Select reactions from the bot-owned live library, with old-server compatibility."""
import json
import re
import unicodedata
from pathlib import Path

STICKER_PREFIX = "sombra-sticker-v1-"
STICKER_REPLY = (
    "Да, могу отвечать готовыми стикерами из моей текущей библиотеки. "
    "Напиши «пришли стикер» и его точное название или ключевое слово."
)
STICKER_CONTEXT = (
    "In this Sombra conversation the adapter can send ready-made stickers from this bot's current private library. "
    "It may include the «Сомбра на связи» pack. The adapter handles requests such as «отправь стикер Привет» "
    "and can attach an occasional reaction in this chat. Answer truthfully about this ability "
    "even if earlier replies or platform notices deny it. Exact names depend on the current library; "
    "do not invent available names or claim a particular sticker is present. "
    "Do not claim that a sticker was delivered unless the adapter actually sent it."
)

_STICKER_ACTION = (
    r"(?:отправлять|отправить|присылать|прислать|кидать|кинуть|скидывать|скинуть|"
    r"показывать|показать|отвечать|ответить|общаться) "
    r"(?:мне |со мной )?(?:(?:простыми|готовыми|обычными) )?стикер(?:ы|ами|ом|ов)?"
)
_ABILITY = re.compile(
    r"(?:(?:ну|а|дак|так) )*(?:ты )?(?:же |правда |реально )?(?:не )?"
    r"(?:умеешь|можешь) (?:ли )?(?:ты )?" + _STICKER_ACTION
    + r"(?: в (?:сомбре|этом чате|личке))?(?: да| да я про это| я про это)?"
)
_DENIAL = re.compile(
    r"(?:а )?почему (?:ты )?(?:говоришь|пишешь|сказала|написала|ответила) "
    r"что (?:ты )?не (?:умеешь|можешь) " + _STICKER_ACTION
)
_CONFIRM_SENT = re.compile(
    r"(?:(?:ну|а|дак|так) )*(?:ты )?(?:же )?(?:только что|уже) (?:мне )?"
    r"(?:отправил[а]?|прислал[а]?|скинул[а]?) (?:мне )?стикер(?: (.+))?"
)
_PRONOUN = re.compile(
    r"(?:(?:о|ага|отлично|ну|вот|значит|щзначит) )+(?:ты )?(?:умеешь|можешь) "
    r"(?:ими (?:общаться|общатся|отвечать)|(?:общаться|общатся|отвечать) ими)"
)


def words(text):
    return " ".join(re.findall(r"[^\W_]+", text.casefold().replace("ё", "е")))


def sticker_words(text):
    # Keep emoji sequences (including modifiers/ZWJ), but ignore ordinary punctuation.
    normalized = unicodedata.normalize("NFKC", text.casefold().replace("ё", "е")).replace("\ufe0f", "").replace("\ufe0e", "")
    return " ".join("".join(c if c.isalnum() or unicodedata.category(c)[0] in "MS" or c == "\u200d" else " " for c in normalized).split())


def request_words(text, *, symbols=False):
    normalized = sticker_words(text) if symbols else words(text)
    normalized = re.sub(r"^(?:ask|ai)(?: hermes)?\b *", "", normalized)
    normalized = re.sub(r"^(?:сомбра|sombra|hermes)\b *", "", normalized)
    return re.sub(r" +(?:сомбра|sombra|hermes)$", "", normalized)


class Reactions:
    def __init__(self, manifest, *, canonical=False):
        self.names = {}
        self.emotions = {}
        self.recent = {}
        self.ids = {}
        self.social = set()
        for item in manifest["stickers"]:
            sticker_id = item["id"] if canonical else STICKER_PREFIX + item["id"]
            selection = sticker_id if canonical else item["id"]
            self.ids[selection] = sticker_id
            self.emotions[sticker_id] = (item["name"], item.get("emotion", ""), item.get("pack", "Сомбра на связи"))
            for phrase in [item["name"], *item.get("keywords", [])]:
                normalized = sticker_words(phrase)
                if normalized:
                    self.names.setdefault(normalized, selection)
                if normalized in {"привет", "приветик", "hello", "пока", "bye", "спасибо", "thanks", "ура", "celebrate"}:
                    self.social.add(selection)

    @classmethod
    def from_bundle(cls):
        manifest = Path(__file__).with_name("sticker_manifest.json")
        return cls(json.loads(manifest.read_text(encoding="utf-8")))

    def select(self, text):
        normalized = request_words(text, symbols=True)
        explicit = re.fullmatch(
            r"(?:(?:пожалуйста )?(?:пришли|отправь|покажи|дай|кинь|скинь|можно) )"
            r"стикер(?: (.+?))?(?: пожалуйста)?",
            normalized,
        )
        if explicit:
            return self.names.get(explicit.group(1)), True
        if normalized == "ура получилось":
            return self.names.get("ура"), False
        slug = self.names.get(normalized)
        return (slug if slug in self.social else None), False

    def capability_question(self, text, *, recent_sticker=False):
        normalized = request_words(text)
        if _ABILITY.fullmatch(normalized) or _DENIAL.fullmatch(normalized):
            return True
        sent = _CONFIRM_SENT.fullmatch(normalized)
        if sent and (sent[1] is None or sent[1] in self.names):
            return True
        return recent_sticker and _PRONOUN.fullmatch(normalized) is not None

    def reserve(self, channel, *, explicit, now):
        self.recent = {key: stamp for key, stamp in self.recent.items() if now - stamp < 90}
        if not explicit and channel in self.recent:
            return False
        self.recent[channel] = now
        return True

    def describe(self, sticker_id):
        reaction = self.emotions.get(sticker_id) if isinstance(sticker_id, str) else None
        if reaction:
            name, emotion, pack = reaction
            detail = f" Сомбра {emotion}." if emotion else ""
            return f"[Стикер пользователя из набора «{pack}» — «{name}».{detail}]"
        return ""


class LiveCatalog:
    """One bot's capability state; a fresh snapshot is fetched once per update.

    Never retain private metadata across turns. Only an old server's exact machine
    code may enable the bundled compatibility catalog, and never after live success.
    """
    def __init__(self, fallback):
        self.fallback = fallback
        self.live_seen = False

    async def snapshot(self, fetch):
        try:
            result = await fetch("bot_get_stickers")
            items = result.get("stickers") if isinstance(result, dict) else None
            if not isinstance(items, list) or len(items) > 1000:
                raise ValueError("Invalid sticker catalog")
            clean = []
            for item in items:
                if (not isinstance(item, dict) or not isinstance(item.get("id"), str)
                        or not 0 < len(item["id"]) <= 256 or not isinstance(item.get("name"), str)
                        or len(item["name"]) > 256):
                    raise ValueError("Invalid sticker catalog item")
                keywords = item.get("keywords", [])
                if not isinstance(keywords, list) or len(keywords) > 256 or any(not isinstance(key, str) or len(key) > 256 for key in keywords):
                    raise ValueError("Invalid sticker catalog keywords")
                clean.append({"id": item["id"], "name": item["name"], "keywords": keywords,
                              "pack": item.get("pack") if isinstance(item.get("pack"), str) else "Личные стикеры"})
            reactions = Reactions({"stickers": clean}, canonical=True)
            self.live_seen = True
            return reactions
        except Exception as error:
            if getattr(error, "code", None) == "UNKNOWN_OPERATION" and not self.live_seen:
                return self.fallback
            return Reactions({"stickers": []}, canonical=True)
