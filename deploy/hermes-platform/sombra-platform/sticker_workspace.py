import base64
from uuid import uuid4

from .public_runner import ConfinedTool, PolicyError, sdk_public_wrappers


def workspace_wrappers(broker, root, inbound_paths, provider_snapshot):
    pack_read = False
    reference_images = {}

    def search(args, root, guard):
        if args:
            raise PolicyError("Invalid tool search")
        return {
            "read_sticker_pack": "Один вызов без аргументов. Возвращает первые три стикера и их изображения.",
            "draft_sticker": {"prompt": "описание", "name": "название", "keywords": ["слово"],
                              "reference": "image из read_sticker_pack или null",
                              **({"attachmentIndex": f"индекс вложения от 0 до {len(inbound_paths) - 1}"}
                                 if inbound_paths else {}),
                              "targetId": "ID при правке, иначе null"},
        }

    def call(args, root, guard):
        nonlocal pack_read, reference_images
        name, fields = args.get("name"), args.get("arguments")
        if not isinstance(fields, dict):
            raise PolicyError("Invalid tool arguments")
        if name == "read_sticker_pack":
            if fields or pack_read:
                raise PolicyError("Sticker pack can be read once without arguments")
            pack_read = True
            page = broker("page", cursor=0)
            stickers = page["stickers"][:3]
            reference_images = {
                item["image"]: broker("reference", sticker=item["id"])["image"]
                for item in stickers
            }
            images = []
            for ref, image in reference_images.items():
                images.extend([{"type": "text", "text": "Референс " + ref},
                               {"type": "image_url", "image_url": {"url": image, "detail": "low"}}])
            page.pop("nextCursor", None)
            return {**page, "stickers": stickers, "inspect": images}
        if name != "draft_sticker" or set(fields) - {"prompt", "name", "keywords", "reference", "targetId", "attachmentIndex"}:
            raise PolicyError("Unknown sticker tool")
        if not pack_read:
            raise PolicyError("Read the sticker pack before drafting")
        prompt, title, words = fields.get("prompt"), fields.get("name"), fields.get("keywords")
        if not isinstance(prompt, str) or not 1 <= len(prompt) <= 1600 or not isinstance(title, str) or not 1 <= len(title.strip()) <= 40:
            raise PolicyError("Invalid sticker prompt or name")
        if not isinstance(words, list) or not 1 <= len(words) <= 20 or any(not isinstance(word, str) or not 1 <= len(word.strip()) <= 64 for word in words):
            raise PolicyError("Invalid sticker keywords")
        target = fields.get("targetId")
        reference = fields.get("reference")
        if target is not None and (not isinstance(target, str) or not target):
            raise PolicyError("Invalid sticker target")
        attachment = fields.get("attachmentIndex")
        # A model may still emit its default index when only pack references exist.
        if attachment is not None and (type(attachment) is not int or not 0 <= attachment < max(1, len(inbound_paths))):
            raise PolicyError("Invalid attachment index")
        paths = [inbound_paths[attachment if attachment is not None else 0]] if inbound_paths else []
        if target:
            reference = "sombra:sticker:" + target
        if reference is None and not paths:
            reference = next(iter(reference_images), None)
        if reference is not None:
            if not isinstance(reference, str) or reference not in reference_images:
                raise PolicyError("Invalid reference")
            image = reference_images[reference]
            prefix, data = image.split(",", 1)
            suffix = {"data:image/png;base64": ".png", "data:image/webp;base64": ".webp"}[prefix]
            path = root.parent / "inbound" / (uuid4().hex + suffix)
            path.write_bytes(base64.b64decode(data, validate=True))
            paths.insert(0, path)
        combine_references = len(paths) == 2
        wrapper = sdk_public_wrappers(
            tuple(paths), provider_snapshot=provider_snapshot, combine_image_references=combine_references,
            transparent_sticker=True,
        ).get("image_generate")
        if wrapper is None:
            raise PolicyError("Configured Codex image provider unavailable")
        instructions = "Стикер на прозрачном фоне, квадрат. "
        if combine_references:
            instructions += (
                "Сохрани внешность персонажа и стиль первого изображения. "
                "Возьми запрошенную эмоцию, мимику или позу со второго изображения. "
            )
        image_args = {"prompt": instructions + prompt}
        if len(paths) == 1:
            image_args["source_image"] = 0
        wrapper.validate(image_args)
        output = wrapper.handler(image_args, root, guard)
        for part in output["media"]:
            part["metadata"] = {"name": title.strip(), "keywords": words, "targetId": target}
        return output

    noop = lambda args: None
    return {
        "tool_search": ConfinedTool(noop, search, {"name": "tool_search", "description": "Найти инструменты текущего стикерпака",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False}}),
        "tool_call": ConfinedTool(noop, call, {"name": "tool_call", "description": "Вызвать инструмент текущего стикерпака",
            "parameters": {"type": "object", "properties": {"name": {"type": "string"}, "arguments": {"type": "object"}},
                           "required": ["name", "arguments"], "additionalProperties": False}}),
    }
