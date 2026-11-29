"""Diagnose consented Sombra calls inside the platform adapter, outside model context."""
from __future__ import annotations

import asyncio
import logging
import re


log = logging.getLogger(__name__)
CODE = re.compile(r"[0-9a-f]{12}")
SIGNAL_RMS = 10 ** (-50 / 20)


def command_matches(text, handle):
    return isinstance(text, str) and text.strip().casefold() in ("/diag", "/diag@" + handle.casefold())


async def invite_response(adapter, payload):
    authority = payload["authority"]
    if authority.get("chat", {}).get("kind") != "direct":
        text = "Открой личку со мной и отправь /diag, чтобы создать сеанс диагностики звонка."
    elif not adapter.voice_diag_supported:
        text = "Диагностика звонков сейчас недоступна на сервере."
    else:
        try:
            invite = await adapter.broker.acall("bot_voice_diag", update_id=authority["update_id"])
            code = invite.get("code")
            if not isinstance(code, str) or CODE.fullmatch(code) is None:
                raise ValueError("Invalid voice diagnostics invitation")
            text = (
                f"Код для диагностики звонка — `{code}`. Код действует 10 минут.\n\n"
                "На обоих ПК откройте **Настройки → Журнал → Диагностика звонка**, "
                "введите код и подтвердите запуск. Для проверки повторного входа выберите замер при следующем входе.\n\n"
                "Проводите замер вдвоём. Он длится до 90 секунд. Скажи одну и ту же фразу до и после включения камеры. "
                "Собеседник может отметить «Слышно» или «Не слышно» прямо в клиенте. "
                "Я пришлю результат сюда, когда получу оба замера."
            )
        except Exception:
            log.warning("Sombra voice diagnostics invitation unavailable")
            text = "Сейчас не удалось создать сеанс диагностики звонка. Попробуй /diag ещё раз."
    return {"text": text, "media": []}


def first_event(report, *kinds):
    return next((event["ms"] for event in report["events"] if event["kind"] in kinds), None)


def seconds(ms):
    return f"{ms / 1000:.1f}".replace(".", ",") + " с"


def milestone(label, ms):
    return f"{label} — {seconds(ms)}" if ms is not None else f"{label} — нет отметки"


def watch_window(report, wall_time, before):
    relative = wall_time - report["startedAt"]
    # Leave a two-second gap around the transition to reduce sensitivity to clock skew.
    start, end = (relative - 12_000, relative - 2_000) if before else (relative + 2_000, relative + 12_000)
    return [sample for sample in report["samples"] if start <= sample["ms"] <= end]


def has_signal(samples, field):
    return any(sample.get(field) is not None and sample[field] >= SIGNAL_RMS for sample in samples)


def relay_diagnosis(owner, recipient, wall_camera):
    owner_before = watch_window(owner, wall_camera, True)
    peer_before = watch_window(recipient, wall_camera, True)
    peer_after = watch_window(recipient, wall_camera, False)
    if min(len(owner_before), len(peer_before), len(peer_after)) < 2:
        return "Недостаточно совпадающих замеров вокруг включения камеры."

    if has_signal(peer_before, "inbound"):
        playback_near = any(
            event["kind"] == "playback_started"
            and abs(recipient["startedAt"] + event["ms"] - wall_camera) <= 4000
            for event in recipient["events"]
        )
        if playback_near:
            return "На втором ПК сигнал приходил до включения камеры, а воспроизведение началось рядом с включением камеры."
        if all(sample["playbackMuted"] for sample in peer_before):
            return "На втором ПК сигнал приходил до включения камеры, пока вывод был заглушён."
        return "Во входящем потоке второго ПК был сигнал до включения камеры. По нему одному нельзя подтвердить звук из динамиков."

    if any(all(sample.get("inbound") is None for sample in window) for window in (peer_before, peer_after)):
        return "В одном из окон второй ПК не измерил входящий уровень. Сравнить звук до и после включения камеры не удалось."
    if not has_signal(peer_after, "inbound"):
        return "В окнах до и после включения камеры на втором ПК не зафиксирован входящий сигнал выше −50 дБFS."

    if has_signal(owner_before, "outgoing"):
        if any(sample["received"] > 0 for sample in peer_before):
            return ("До включения камеры сигнал был в исходящем потоке первого ПК, а второй получал пакеты. "
                    "Измеренный входящий уровень превысил −50 дБFS после включения камеры.")
        return ("До включения камеры сигнал был в исходящем потоке первого ПК. "
                "На втором ПК входящий сигнал зафиксирован после включения камеры, до него пакеты в окне не отмечены.")
    return "После включения камеры появился входящий сигнал. До включения уровень исходящего сигнала был низким или недоступным."


def make_report(reports):
    owner, recipient = reports
    camera = first_event(owner, "camera_on")
    owner_signal = ", ".join((
        milestone("микрофон", first_event(owner, "capture_signal")),
        milestone("после шумоподавления", first_event(owner, "post_noise_signal")),
        milestone("на отправку", first_event(owner, "outgoing_signal")),
    ))
    peer_signal = ", ".join((
        milestone("входящие пакеты", first_event(recipient, "inbound_first_packets")),
        milestone("входящий уровень", first_event(recipient, "inbound_first_audio_energy")),
        milestone("старт звука", first_event(recipient, "playback_started", "playback_already_running")),
    ))
    marks = ", ".join((
        milestone("«Не слышно»", first_event(recipient, "not_heard")),
        milestone("«Слышно»", first_event(recipient, "heard")),
    ))
    lines = [
        "**Диагностика звонка**",
        f"Твой ПК: {owner_signal}.",
        f"Второй ПК: {peer_signal}.",
        f"Отметки собеседника: {marks}.",
    ]
    owner_freeze = first_event(owner, "ui_freeze")
    peer_freeze = first_event(recipient, "ui_freeze")
    if owner_freeze is not None or peer_freeze is not None:
        lines.append(
            "Задержка WebView " + ", ".join((
                milestone("на твоём ПК", owner_freeze),
                milestone("на втором ПК", peer_freeze),
            )) + "."
        )
    multiple_peers = any(first_event(report, "multiple_peers") is not None for report in reports)
    if multiple_peers:
        lines.append("В замере были другие участники. Сравнение входящего звука доступно в звонке вдвоём.")
    elif camera is None:
        lines.append("Камера в замере не включалась. Недостаточно замеров для сравнения до и после.")
    else:
        lines.extend((
            f"Камера включилась через {seconds(camera)} от начала замера на твоём ПК.",
            relay_diagnosis(owner, recipient, owner["startedAt"] + camera),
            "Время на двух ПК сопоставлено по их системным часам.",
        ))
    return "\n\n".join(lines)


async def deliver_ready(broker):
    ready = await broker.acall("bot_voice_diag_ready")
    delivered = 0
    for item in ready.get("reports", [])[:10]:
        try:
            await broker.acall(
                "bot_reply", update_id=item["updateId"], response_key="voice-diagnostic",
                text=make_report(item["reports"]),
            )
            await broker.acall("bot_voice_diag_delivered", code=item["code"])
            delivered += 1
        except Exception:
            # The server retains this report until acknowledgment; a retry uses the same response key and text.
            log.warning("Sombra voice diagnostics report delivery will retry")
    return delivered


async def run_delivery(broker):
    while True:
        try:
            await deliver_ready(broker)
        except Exception:
            log.warning("Sombra voice diagnostics report poll unavailable")
        await asyncio.sleep(10)
