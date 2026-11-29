"""Deterministic summaries for administrator-requested room measurements."""

import asyncio
import logging

log = logging.getLogger(__name__)
SIGNAL_RMS = 10 ** (-50 / 20)


def summarize(report, peer_reports=()):
    samples = report.get("samples", [])
    events = report.get("events", [])

    def signal(name):
        observed = [row[name] for row in samples if row.get(name) is not None]
        if not observed:
            return "нет измерения"
        return f"{sum(rms >= SIGNAL_RMS for rms in observed)} из {len(observed)} выше −50 дБFS"

    lines = [
        "Замер одного клиента",
        f"Микрофон: {signal('input')}. После обработки: {signal('filtered')}.",
        f"На отправку: {signal('outgoing')}. На приёме: {signal('inbound')}.",
        f"Аудиопакеты: отправлено {sum(row.get('sent', 0) for row in samples)}, "
        f"получено {sum(row.get('received', 0) for row in samples)}.",
    ]
    slots = {}
    for row in samples:
        for peer in row.get("peers", []):
            totals = slots.setdefault(peer["slot"], [0, 0])
            totals[0] += peer["sent"]
            totals[1] += peer["received"]
    if slots:
        lines.append("Отдельные дорожки, отправлено / получено: " + ", ".join(
            f"{slot}: {sent} / {received}" for slot, (sent, received) in sorted(slots.items())
        ) + ".")
    camera = next((event["ms"] for event in events if event["kind"] == "camera_on"), None)
    if camera is not None:
        lines.append(f"Камера включилась через {camera / 1000:.1f} с от начала замера.")
    if any(event["kind"] in ("ice_disconnected", "ice_failed") for event in events):
        lines.append("Зафиксирован разрыв или сбой ICE.")
    if peer_reports:
        peers = [sample for report in peer_reports for sample in report.get("samples", [])]
        measured = [sample["inbound"] for sample in peers if sample.get("inbound") is not None]
        if measured:
            count = sum(rms >= SIGNAL_RMS for rms in measured)
            lines.append(f"В соседних замерах других клиентов: {count} из {len(measured)} входящих отсчётов выше −50 дБFS.")
        else:
            lines.append("В соседних замерах других клиентов входящий уровень недоступен.")
        lines.append("Пакеты и уровни показывают состояние тракта. Слышимость подтверждает участник.")
    else:
        lines.append("Слышимость у другого участника нужно сверять с его замером за то же время.")
    return "\n".join(lines)


async def deliver_ready(broker):
    response = await broker.acall("bot_room_diag_pending")
    for job in response.get("jobs", [])[:10]:
        try:
            await broker.acall("bot_room_diag_complete", id=job["id"], text=summarize(job["report"], job.get("peerReports", ())))
        except Exception:
            log.warning("Room diagnostics analysis will retry")


async def run_delivery(broker):
    while True:
        try:
            await deliver_ready(broker)
        except Exception:
            log.warning("Room diagnostics analysis poll unavailable")
        await asyncio.sleep(10)
