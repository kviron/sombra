from unittest import IsolatedAsyncioTestCase

from room_diagnostics import deliver_ready, summarize


class RoomDiagnosticsTest(IsolatedAsyncioTestCase):
    async def test_retries_the_same_protected_result(self):
        report = {
            "samples": [{"sent": 5, "received": 3, "outgoing": 0.06, "peers": [
                {"slot": 1, "sent": 5, "received": 3}]}],
            "events": [{"kind": "camera_on", "ms": 2400}],
        }

        class Broker:
            attempts = []

            async def acall(self, operation, **data):
                if operation == "bot_room_diag_pending":
                    return {"jobs": [{"id": "job-1", "report": report}]}
                self.attempts.append((operation, data))
                if len(self.attempts) == 1:
                    raise ConnectionError("retry")

        broker = Broker()
        await deliver_ready(broker)
        await deliver_ready(broker)
        self.assertEqual(broker.attempts, [
            ("bot_room_diag_complete", {"id": "job-1", "text": summarize(report)})
        ] * 2)
        self.assertIn("1: 5 / 3", summarize(report))
        self.assertIn("Камера включилась", summarize(report))
