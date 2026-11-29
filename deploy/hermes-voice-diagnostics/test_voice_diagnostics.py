from types import SimpleNamespace
import unittest

from voice_diagnostics import command_matches, deliver_ready, invite_response, make_report


def report(started, samples=(), events=()):
    return {
        "startedAt": started,
        "samples": list(samples),
        "events": [{"ms": ms, "kind": kind} for ms, kind in events],
    }


def sample(ms, outgoing=0, inbound=0, received=50, muted=False):
    return {
        "ms": ms, "outgoing": outgoing, "inbound": inbound, "sent": 50,
        "received": received, "playbackMuted": muted,
    }


START = 1_795_900_000_000


def camera_case():
    owner = report(
        START,
        [sample(ms, outgoing=0.04) for ms in range(31_000, 50_000, 1000)],
        [(42_000, "camera_on")],
    )
    recipient = report(
        START + 2000,
        [sample(ms, inbound=0.02) for ms in range(29_000, 48_000, 1000)],
        [(20_000, "inbound_first_packets"), (21_000, "inbound_first_audio_energy"),
         (36_000, "not_heard"), (40_200, "playback_started"), (40_500, "heard")],
    )
    return [owner, recipient]


class CorrelationTest(unittest.TestCase):
    def test_matches_only_the_exact_command_for_this_bot(self):
        self.assertTrue(command_matches("/diag", "sombra"))
        self.assertTrue(command_matches("/diag@Sombra", "sombra"))
        for text in ("/diag secret", " /diag extra", "/diag@other", "скажи /diag"):
            self.assertFalse(command_matches(text, "sombra"), text)

    def test_sound_received_before_camera_but_playback_appears_after(self):
        summary = make_report(camera_case())
        self.assertIn("42,0 с", summary)
        self.assertIn("сигнал приходил до включения камеры", summary)
        self.assertIn("воспроизведение началось рядом с включением камеры", summary)
        self.assertIn("«Слышно»", summary)
        self.assertIn("«Не слышно»", summary)
        self.assertEqual(summary, make_report(camera_case()))
        self.assertLessEqual(len(summary), 2000)

    def test_no_camera_or_peer_samples_does_not_assert_an_audio_failure(self):
        summary = make_report([report(START), report(START + 2000)])
        self.assertIn("Камера в замере не включалась", summary)
        self.assertIn("Недостаточно замеров", summary)

    def test_reports_unavailable_inbound_measurements_separately(self):
        reports = camera_case()
        for row in reports[1]["samples"]:
            row["inbound"] = None
        summary = make_report(reports)
        self.assertIn("не измерил входящий уровень", summary)
        self.assertNotIn("входящий уровень ниже", summary)

    def test_reports_webview_freeze_on_both_computers(self):
        reports = camera_case()
        reports[0]["events"].insert(0, {"ms": 1500, "kind": "ui_freeze"})
        reports[1]["events"].insert(0, {"ms": 500, "kind": "ui_freeze"})
        summary = make_report(reports)
        self.assertIn("Задержка WebView на твоём ПК — 1,5 с", summary)
        self.assertIn("на втором ПК — 0,5 с", summary)


class FakeBroker:
    def __init__(self):
        self.calls = []
        self.fail_reply = False

    async def acall(self, operation, **params):
        self.calls.append((operation, params))
        if operation == "bot_voice_diag":
            return {"code": "abcdef123456", "expiresAt": 1_795_900_600}
        if operation == "bot_voice_diag_ready":
            return {"reports": [{"code": "abcdef123456", "updateId": 42, "reports": camera_case()}]}
        if operation == "bot_reply" and self.fail_reply:
            raise OSError("response lost")
        return {"ok": True}


class DeliveryTest(unittest.IsolatedAsyncioTestCase):
    async def test_invitation_only_creates_a_session_for_canonical_private_update(self):
        broker = FakeBroker()
        adapter = SimpleNamespace(broker=broker, voice_diag_supported=True)
        payload = {"update": {"update_id": 42}, "authority": {"chat": {"kind": "direct"}, "update_id": 42}}
        response = await invite_response(adapter, payload)
        self.assertEqual(broker.calls, [("bot_voice_diag", {"update_id": 42})])
        self.assertIn("abcdef123456", response["text"])
        payload["authority"]["chat"]["kind"] = "group"
        self.assertIn("личку", (await invite_response(adapter, payload))["text"])
        self.assertEqual(len(broker.calls), 1)
        adapter.voice_diag_supported = False
        payload["authority"]["chat"]["kind"] = "direct"
        self.assertIn("недоступна", (await invite_response(adapter, payload))["text"])
        self.assertEqual(len(broker.calls), 1)

    async def test_delivery_is_scoped_and_never_marks_a_failed_reply(self):
        broker = FakeBroker()
        broker.fail_reply = True
        with self.assertLogs("voice_diagnostics", level="WARNING"):
            self.assertEqual(await deliver_ready(broker), 0)
        self.assertEqual([op for op, _ in broker.calls], ["bot_voice_diag_ready", "bot_reply"])
        first = broker.calls[-1][1]
        self.assertEqual(first["response_key"], "voice-diagnostic")
        self.assertEqual(first["update_id"], 42)
        self.assertEqual(set(first), {"update_id", "response_key", "text"})
        broker.fail_reply = False
        self.assertEqual(await deliver_ready(broker), 1)
        self.assertEqual(first, broker.calls[-2][1])
        self.assertEqual(broker.calls[-1], ("bot_voice_diag_delivered", {"code": "abcdef123456"}))


if __name__ == "__main__":
    unittest.main()
