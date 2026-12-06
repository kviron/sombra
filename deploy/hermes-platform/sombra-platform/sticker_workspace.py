import base64
from uuid import uuid4

from .public_runner import ConfinedTool, PolicyError, sdk_public_wrappers


def workspace_wrappers(broker, root, inbound_paths, provider_snapshot, *, inherited_references=False):
    pack_read = False
    reference_images = {}

    def search(args, root, guard):
        if args:
            raise PolicyError("Invalid tool search")
        return {
            "read_sticker_pack": "Без аргументов — первые три стикера. С listCursor (начни с 0) — страница названий, ID и ключевых слов без изображений. При наличии nextCursor её можно продолжить. С query — до трёх совпадений по названию, ID или ключевым словам во всём наборе, с изображениями.",
            "draft_sticker": {"prompt": "описание", "name": "название", "keywords": ["слово"],
                              "reference": "Дополнительный визуальный образец из пака (image). Если образец — вложение пользователя, опусти reference. В prompt укажи назначение каждого образца.",
                              **({"attachmentIndex": f"индекс вложения от 0 до {len(inbound_paths) - 1}"}
                                 if inbound_paths else {}),
                              **({"attachmentIndices": "Индексы до трёх нужных вложений. Используй вместо attachmentIndex для нескольких изображений."}
                                 if len(inbound_paths) > 1 else {}),
                              "targetId": "ID заменяемого стикера при правке. Сам по себе не задаёт внешность при наличии вложения."},
        }

    def call(args, root, guard):
        nonlocal pack_read, reference_images
        name, fields = args.get("name"), args.get("arguments")
        if not isinstance(fields, dict):
            raise PolicyError("Invalid tool arguments")
        if name == "read_sticker_pack":
            if set(fields) == {"listCursor"}:
                cursor = fields["listCursor"]
                if type(cursor) is not int or not 0 <= cursor < 200:
                    raise PolicyError("Invalid sticker list cursor")
                pack_read = True
                page = broker("page", cursor=cursor)
                return {**page, "stickers": [
                    {key: item.get(key) for key in ("id", "name", "keywords")}
                    for item in page["stickers"]
                ]}
            query = fields.get("query", "")
            if (set(fields) - {"query"} or not isinstance(query, str) or len(query) > 100
                    or (not query.strip() and pack_read)):
                raise PolicyError("Invalid sticker pack query")
            pack_read = True
            query = query.strip().casefold()
            page = broker("page", cursor=0)
            stickers = page["stickers"][:3]
            if query:
                matches = []
                cursor = 0
                while True:
                    for item in page["stickers"]:
                        terms = [item["id"], item.get("name", ""), *(item.get("keywords") or [])]
                        terms = [term.casefold() for term in terms if isinstance(term, str)]
                        if any(query in term for term in terms):
                            matches.append((query not in terms, item))
                    following = page.get("nextCursor")
                    if type(following) is not int or following <= cursor or following >= 200:
                        break
                    cursor = following
                    page = broker("page", cursor=cursor)
                stickers = [item for _, item in sorted(matches, key=lambda match: match[0])[:3]]
            images_for_read = {
                item["image"]: broker("reference", sticker=item["id"])["image"]
                for item in stickers
            }
            images = []
            reference_images.update(images_for_read)
            for ref, image in images_for_read.items():
                images.extend([{"type": "text", "text": "Референс " + ref},
                               {"type": "image_url", "image_url": {"url": image, "detail": "low"}}])
            page.pop("nextCursor", None)
            return {**page, "stickers": stickers, "inspect": images}
        if name != "draft_sticker" or set(fields) - {"prompt", "name", "keywords", "reference", "targetId", "attachmentIndex", "attachmentIndices"}:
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
        indices = fields.get("attachmentIndices")
        if indices is not None:
            if (attachment is not None or not isinstance(indices, list) or not 1 <= len(indices) <= 3
                    or any(type(index) is not int or not 0 <= index < len(inbound_paths) for index in indices)
                    or len(set(indices)) != len(indices)):
                raise PolicyError("Invalid attachment indices")
        elif inbound_paths and (attachment is not None or not inherited_references):
            indices = [attachment if attachment is not None else 0]
        paths = [inbound_paths[index] for index in indices or []]
        if target:
            target_ref = "sombra:sticker:" + target
            if target_ref not in reference_images:
                raise PolicyError("Read the target sticker before editing")
            if reference is None and not paths:
                reference = target_ref
        if reference is None and not paths:
            reference = next(iter(reference_images), None)
        if reference is not None:
            if not isinstance(reference, str) or reference not in reference_images:
                raise PolicyError("Invalid reference")
            if len(paths) == 3:
                raise PolicyError("Use up to three images total")
            image = reference_images[reference]
            prefix, data = image.split(",", 1)
            suffix = {"data:image/png;base64": ".png", "data:image/webp;base64": ".webp"}[prefix]
            path = root.parent / "inbound" / (uuid4().hex + suffix)
            path.write_bytes(base64.b64decode(data, validate=True))
            paths.insert(0, path)
        combine_references = len(paths) > 1
        wrapper = sdk_public_wrappers(
            tuple(paths), provider_snapshot=provider_snapshot, combine_image_references=combine_references,
            transparent_sticker=True,
        ).get("image_generate")
        if wrapper is None:
            raise PolicyError("Configured Codex image provider unavailable")
        instructions = "Стикер на прозрачном фоне, квадрат. "
        if combine_references:
            if reference is not None:
                instructions += "Первое изображение — стикер из набора. "
            if len(paths) == 2 and reference is not None:
                instructions += "Второе — вложение пользователя. "
            elif indices:
                instructions += f"Вложения идут в порядке индексов: {', '.join(map(str, indices))}. "
            instructions += "Используй изображения согласно описанию правки. "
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
