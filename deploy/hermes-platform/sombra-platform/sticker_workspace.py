import base64
from uuid import uuid4

from .broker_errors import BrokerRejected
from .public_runner import (
    ConfinedTool, PolicyError, StickerImageError, StickerInputError, artifact_file,
    log_sticker_image_failure, sdk_public_wrappers,
)


def run_pack_series(broker, root, references, provider_snapshot, guard, renew, *, resume, job):
    if not references:
        return {"text": "Приложите референсы внешности, чтобы обработать весь набор.", "media": []}
    series = broker("begin_pack_series", resume=resume)
    completed, total = series["completed"], series["total"]
    skipped = series.get("skipped", 0)
    if not total:
        return {"text": "В наборе пока нет стикеров для правки.", "media": []}
    prompt = (
        "Перерисуй только один стикер на прозрачном фоне. С первого изображения сохрани позу, "
        "жест и эмоцию. С остальных изображений возьми внешность персонажа и стиль. "
        "Пожелания для всего набора примени к этой одной картинке: " + series["prompt"]
    )
    for target in series["targets"]:
        renew()
        guard()
        source = broker("reference", sticker=target)
        if source.get("missing"):
            broker("skip_pack_target", targetId=target)
            skipped += 1
            continue
        prefix, encoded = source["image"].split(",", 1)
        suffix = {"data:image/png;base64": ".png", "data:image/webp;base64": ".webp"}[prefix]
        path = root.parent / "inbound" / ("series-source" + suffix)
        path.write_bytes(base64.b64decode(encoded, validate=True))
        wrapper = sdk_public_wrappers((path, *references), provider_snapshot=provider_snapshot,
                                      combine_image_references=True, transparent_sticker=True).get("image_generate")
        try:
            if wrapper is None:
                raise StickerImageError("temporary")
            args = {"prompt": prompt}
            wrapper.validate(args)
            broker("begin_preview", name=source["name"])
            broker("step", name="Генерация изображения", status="running")
            result = wrapper.handler(args, root, guard)
            (item,) = result["media"]
            output = artifact_file(root, item["path"])
            broker("publish_preview", media={"path": str(output), "name": source["name"],
                   "keywords": source.get("keywords") or [source["name"]], "targetId": target})
        except StickerImageError as error:
            broker("step", name="Генерация изображения", status="error")
            log_sticker_image_failure(error, job)
            if error.reason == "safety":
                broker("skip_pack_target", targetId=target)
                skipped += 1
                continue
            return {"text": f"Готово {completed} из {total}. {error} Чтобы возобновить серию, напишите «продолжи».",
                    "media": [], "generation_error": error.reason}
        broker("step", name="Генерация изображения", status="done")
        output.unlink()
        completed += 1
    if series["hasMore"]:
        return {"pack_series_more": True}
    message = f"Готово {completed} из {total}."
    if skipped:
        message += f" Пропущено карточек: {skipped}."
    if completed:
        message += " Черновики можно проверить и сохранить."
    return {"text": message, "media": []}


def workspace_wrappers(broker, root, inbound_paths, provider_snapshot, *, inherited_references=False,
                       stream_drafts=False, completed_targets=(), require_target=False, full_list=False):
    pack_read = False
    reference_images = {}
    listed_stickers = {}
    listed_previews = {}
    revised_previews = set()

    def search(args, root, guard):
        if args:
            raise PolicyError("Invalid tool search")
        return {
            **({"list_pack_stickers": "Весь список карточек набора за один вызов: ID, названия и ключевые слова без изображений."}
               if full_list else {}),
            "read_sticker_pack": "Без аргументов — первые три стикера. С listCursor (начни с 0) — страница названий, ID и ключевых слов без изображений. При наличии nextCursor её можно продолжить. С query — до трёх совпадений по названию, ID или ключевым словам во всём наборе, с изображениями.",
            **({"read_sticker_drafts": "Текущие несохранённые варианты. position начинается с 1."}
               if stream_drafts else {}),
            "draft_sticker": {"prompt": "описание, от 1 до 1600 символов", "name": "название, от 1 до 40 символов", "keywords": ["слово"],
                              "reference": "Дополнительный визуальный образец из пака (image). При замене по вложению опусти reference, если пользователь не просит сохранить конкретную деталь с исходного стикера. В prompt укажи назначение каждого образца.",
                              **({"attachmentIndex": f"индекс вложения от 0 до {len(inbound_paths) - 1}"}
                                 if inbound_paths else {}),
                              **({"attachmentIndices": "Индексы до восьми нужных вложений. Используй вместо attachmentIndex для нескольких изображений."}
                                 if len(inbound_paths) > 1 else {}),
                              **({"previewId": "ID выбранного черновика из read_sticker_drafts. Не совмещай с targetId."}
                                 if stream_drafts else {}),
                              "targetId": "ID заменяемого стикера при правке. Сам по себе не задаёт внешность при наличии вложения."},
        }

    def call(args, root, guard):
        nonlocal pack_read, reference_images
        name, fields = args.get("name"), args.get("arguments")
        if not isinstance(fields, dict):
            raise StickerInputError("invalid_arguments", "Invalid tool arguments")
        if name == "read_sticker_drafts" and stream_drafts and not fields:
            result = broker("list_previews")
            listed_previews.clear()
            listed_previews.update((item["id"], item) for item in result["items"])
            return result
        if name == "list_pack_stickers" and full_list and not fields:
            pack_read = True
            page = broker("list_pack")
            listed_stickers.update((item["id"], item) for item in page["stickers"])
            return page
        if name == "read_sticker_pack":
            if set(fields) == {"listCursor"}:
                cursor = fields["listCursor"]
                if type(cursor) is not int or not 0 <= cursor < 200:
                    raise StickerInputError("invalid_list_cursor", "Invalid sticker list cursor")
                pack_read = True
                page = broker("page", cursor=cursor)
                return {**page, "stickers": [
                    {key: item.get(key) for key in ("id", "name", "keywords")}
                    for item in page["stickers"]
                ]}
            query = fields.get("query", "")
            if (set(fields) - {"query"} or not isinstance(query, str) or len(query) > 100
                    or (not query.strip() and pack_read)):
                raise StickerInputError("invalid_pack_query", "Invalid sticker pack query")
            pack_read = True
            query = query.strip().casefold()
            if query and listed_stickers:
                page = {"total": len(listed_stickers), "stickers": [
                    {**item, "image": "sombra:sticker:" + item["id"]} for item in listed_stickers.values()
                ]}
            else:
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
        if name != "draft_sticker" or set(fields) - {"prompt", "name", "keywords", "reference", "targetId", "previewId", "attachmentIndex", "attachmentIndices"}:
            raise StickerInputError("unknown_tool", "Unknown sticker tool")
        preview_id = fields.get("previewId")
        if preview_id is not None and (not stream_drafts or not isinstance(preview_id, str)
                or preview_id not in listed_previews or preview_id in revised_previews
                or fields.get("targetId") is not None):
            raise StickerInputError("invalid_preview", "Выберите один вариант из текущих черновиков.")
        if preview_id is None and not pack_read:
            raise StickerInputError("pack_not_read", "Read the sticker pack before drafting")
        prompt, title, words = fields.get("prompt"), fields.get("name"), fields.get("keywords")
        if preview_id is not None:
            preview = listed_previews[preview_id]
            title = preview["name"] if title is None else title
            words = preview["keywords"] if words is None else words
        if not isinstance(prompt, str) or not 1 <= len(prompt) <= 1600 or not prompt.strip():
            raise StickerInputError("invalid_prompt", "Укажите описание стикера от 1 до 1600 символов.")
        if not isinstance(title, str) or not 1 <= len(title.strip()) <= 40:
            raise StickerInputError("invalid_name", "Укажите название стикера от 1 до 40 символов.")
        if not isinstance(words, list) or not 1 <= len(words) <= 20 or any(not isinstance(word, str) or not 1 <= len(word.strip()) <= 64 for word in words):
            raise StickerInputError("invalid_keywords", "Invalid sticker keywords")
        target = fields.get("targetId")
        reference = fields.get("reference")
        if target is not None and (not isinstance(target, str) or not target):
            raise StickerInputError("invalid_target", "Invalid sticker target")
        if require_target and target is None and preview_id is None:
            raise StickerInputError("missing_batch_target", "Выберите карточку набора и укажите её ID в targetId.")
        if target in completed_targets:
            raise StickerInputError("already_drafted", "Для этого стикера уже есть результат. Выберите другой стикер.")
        attachment = fields.get("attachmentIndex")
        # A model may still emit its default index when only pack references exist.
        if attachment is not None and (type(attachment) is not int or not 0 <= attachment < max(1, len(inbound_paths))):
            raise StickerInputError("invalid_attachment_index", "Invalid attachment index")
        indices = fields.get("attachmentIndices")
        if indices is not None:
            if (attachment is not None or not isinstance(indices, list) or not 1 <= len(indices) <= 8
                    or any(type(index) is not int or not 0 <= index < len(inbound_paths) for index in indices)
                    or len(set(indices)) != len(indices)):
                raise StickerInputError("invalid_attachment_indices", "Invalid attachment indices")
        elif attachment is not None and inbound_paths:
            indices = [attachment]
        elif inbound_paths and not inherited_references:
            indices = list(range(len(inbound_paths)))
        # A follow-up edit keeps the previous uploaded appearance unless the
        # agent explicitly selects another pack reference.
        if indices is None and inherited_references and target and reference in (None, "sombra:sticker:" + target):
            indices = list(range(len(inbound_paths)))
            reference = None
        paths = [inbound_paths[index] for index in indices or []]
        if target:
            target_ref = "sombra:sticker:" + target
            if target_ref not in reference_images and target not in listed_stickers:
                raise StickerInputError("target_not_read", "Read the target sticker before editing")
            if reference is None and not paths:
                reference = target_ref
        if reference is None and not paths and preview_id is None:
            reference = next(iter(reference_images), None)
        if reference is not None:
            if isinstance(reference, str) and reference.startswith("sombra:sticker:") and reference not in reference_images:
                identifier = reference.removeprefix("sombra:sticker:")
                if identifier in listed_stickers:
                    reference_images[reference] = broker("reference", sticker=identifier)["image"]
            if not isinstance(reference, str) or reference not in reference_images:
                raise StickerInputError("invalid_pack_reference", "Invalid reference")
            image = reference_images[reference]
            prefix, data = image.split(",", 1)
            suffix = {"data:image/png;base64": ".png", "data:image/webp;base64": ".webp"}[prefix]
            path = root.parent / "inbound" / (uuid4().hex + suffix)
            path.write_bytes(base64.b64decode(data, validate=True))
            paths.insert(0, path)
        if preview_id is not None:
            try:
                image = broker("read_preview", previewId=preview_id)["image"]
            except BrokerRejected as error:
                if error.code == "STICKER_PREVIEW_STALE":
                    raise StickerInputError("invalid_preview", "Этот черновик изменился. Откройте список заново.") from error
                raise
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
        if preview_id is not None:
            instructions += "Первое изображение — черновик, который нужно править. Измени только запрошенное. "
            if combine_references:
                instructions += "Остальные изображения — дополнительные референсы. "
        elif combine_references:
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
        if stream_drafts:
            broker("begin_preview", name=title.strip())
        output = wrapper.handler(image_args, root, guard)
        metadata = {"name": title.strip(), "keywords": words, "targetId": target}
        if preview_id is not None:
            revised_previews.add(preview_id)
            metadata["previewId"] = preview_id
        for part in output["media"]:
            part["metadata"] = metadata
        return output

    noop = lambda args: None
    return {
        "tool_search": ConfinedTool(noop, search, {"name": "tool_search", "description": "Найти инструменты текущего стикерпака",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False}}),
        "tool_call": ConfinedTool(noop, call, {"name": "tool_call", "description": "Вызвать инструмент текущего стикерпака",
            "parameters": {"type": "object", "properties": {"name": {"type": "string"}, "arguments": {"type": "object"}},
                           "required": ["name", "arguments"], "additionalProperties": False}}),
    }
