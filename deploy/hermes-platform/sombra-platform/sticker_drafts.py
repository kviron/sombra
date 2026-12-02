import asyncio
import base64
import logging
from pathlib import Path
from tempfile import TemporaryDirectory

from .public_runner import GENERIC_ERROR, artifact_file, create_public_callback

log = logging.getLogger(__name__)
FORMATS = {"data:image/png;base64,": ("image/png", ".png"), "data:image/webp;base64,": ("image/webp", ".webp")}
MAX_OUTPUT = 10 * 1024 * 1024


async def deliver(broker, artifact_base, bot_id, provider_snapshot, *, runtime_scope,
                  callback_factory=create_public_callback):
    response = await broker.acall("bot_claim_sticker_draft")
    draft = response.get("draft")
    if not draft:
        return
    scope = {"id": draft["id"], "lease": draft["lease"]}
    authority = {"bot_id": bot_id, "channel": draft["id"], "chat": draft["id"],
                 "sender": draft["owner"], "update_id": draft["id"]}

    async def authorize(_payload):
        result = await broker.acall("bot_authorize_sticker_draft", **scope)
        if result.get("ok") is not True:
            raise RuntimeError("Sticker draft scope closed")
        return authority

    try:
        # Keep uploaded references and generated files under one disposable turn root.
        if artifact_base.is_symlink():
            raise ValueError("Invalid sticker draft directory")
        artifact_base.mkdir(mode=0o700, parents=True, exist_ok=True)
        with TemporaryDirectory(prefix="draft-", dir=artifact_base) as temporary:
            root = Path(temporary).resolve()
            inbound = root / "inbound"
            inbound.mkdir(mode=0o700)
            paths, types = [], []
            for index, value in enumerate(draft["references"]):
                prefix, data = value.split(",", 1)
                mime, suffix = FORMATS[prefix + ","]
                if len(data) > 350_000 or index >= 8:
                    raise ValueError("Invalid sticker reference")
                name = inbound / (str(index) + suffix)
                name.write_bytes(base64.b64decode(data, validate=True))
                paths.append(str(name))
                types.append(mime)
            output = root / "output"
            previous = []
            if draft["previousPrompt"] and draft["previousAnswer"]:
                previous = [{"role": "user", "content": draft["previousPrompt"]},
                            {"role": "assistant", "content": draft["previousAnswer"]}]
            async with runtime_scope() as resolve_provider:
                callback = callback_factory(
                    authorize=authorize, artifact_base=root, sticker_workspace=True,
                    provider_snapshot={"image": provider_snapshot.get("image"), "video": None},
                    resolve_provider=resolve_provider,
                )
                result = await callback({
                    "authority": authority, "update": {"message": {"text": draft["prompt"]}},
                    "sticker_pack": draft["pack"], "media_urls": paths, "media_types": types,
                    "explicit_sticker_references": draft["explicitReferences"],
                    "artifact_dir": str(output),
                }, previous)
            if result["text"] == GENERIC_ERROR:
                raise RuntimeError("Sticker agent unavailable")
            images, total = [], 0
            for media in result["media"]:
                file = artifact_file(output, media["path"])
                total += file.stat().st_size
                if len(images) >= 4 or total > MAX_OUTPUT:
                    raise ValueError("Sticker draft output exceeds budget")
                data = file.read_bytes()
                if not data.startswith(b"\x89PNG\r\n\x1a\n"):
                    raise ValueError("Unexpected sticker output")
                images.append("data:image/png;base64," + base64.b64encode(data).decode("ascii"))
            await broker.acall("bot_finish_sticker_draft", **scope, text=result["text"][:2000], images=images)
    except Exception:
        await broker.acall("bot_finish_sticker_draft", **scope, error=True)


async def run_delivery(broker, artifact_base, bot_id, provider_snapshot, semaphore, *, runtime_scope):
    while True:
        try:
            async with semaphore:
                await deliver(broker, artifact_base, bot_id, provider_snapshot, runtime_scope=runtime_scope)
        except Exception:
            log.warning("Sombra sticker draft processing unavailable")
        await asyncio.sleep(3)
