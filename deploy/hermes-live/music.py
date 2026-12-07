"""Match each delegated voice request to its final transcript and consent revision."""


class SpokenCommands:
    def __init__(self):
        self.started = False
        self.revision = None
        self.last_turn = None
        self.handoff = None
        self.handled = set()

    def accept(self, event, revision):
        kind = event.get("type")
        if kind == "input_transcript.added":
            if not self.started:
                self.started = True
                self.revision = revision
            elif revision is not None and self.revision != revision:
                self.revision = None
        elif kind == "turn.done":
            turn = event.get("turn")
            if isinstance(turn, dict) and turn.get("role") == "user":
                # Core may accept a completed utterance from a just-released push-to-talk key.
                actor = self.revision if revision is None or self.revision == revision else None
                turn_id, text = turn.get("id"), turn.get("transcript")
                self.started, self.revision = False, None
                if isinstance(turn_id, str) and turn_id:
                    self.last_turn = (turn_id, text, actor)
        elif kind == "delegation.created":
            item = event.get("item")
            if not isinstance(item, dict) or item.get("target") != "client":
                return None
            identifier, turn = item.get("id"), item.get("user_bidi_turn_id")
            if not all(isinstance(value, str) and 1 <= len(value) <= 128 for value in (identifier, turn)):
                return None
            if turn not in self.handled and len(self.handled) < 64:
                self.handoff = (turn, identifier)
        if self.last_turn and self.handoff and self.last_turn[0] == self.handoff[0]:
            _, text, actor = self.last_turn
            turn, identifier = self.handoff
            self.last_turn, self.handoff = None, None
            self.handled.add(turn)
            return identifier, text, actor
