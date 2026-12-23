use super::*;
use std::collections::HashSet;

pub(super) const PEER_TTL: u64 = 20;
const SIGNAL_TTL: u64 = 30;
const MAX_SIGNALS: usize = 256;
const MAX_PAYLOAD_BYTES: usize = 65_536;

pub(super) enum VoiceRoom {
    Group,
    Dialog(usize),
}

struct Connection<'a> {
    client: &'a str,
    room: &'a str,
    uid: &'a str,
    session: &'a str,
}

impl Connection<'_> {
    fn owns(&self, peer: &Value) -> bool {
        peer["client"] == self.client
            && peer["room"] == self.room
            && peer["user"] == self.uid
            && peer["session"] == self.session
    }
}

impl Backend {
    pub(super) fn voice_room(&self, uid: &str, room: &str) -> Option<VoiceRoom> {
        if let Some(index) = self.dialog_calls.iter().position(|c| c["id"] == room) {
            return self
                .dialog_member(uid, s(&self.dialog_calls[index], "dialog"))
                .then_some(VoiceRoom::Dialog(index));
        }
        let allowed = self.db["groups"].as_array()?.iter().any(|g| {
            g["members"]
                .as_array()
                .is_some_and(|members| members.iter().any(|u| u == uid))
                && g["channels"].as_array().is_some_and(|channels| {
                    channels
                        .iter()
                        .any(|c| c["id"] == room && c["kind"] == "voice")
                })
        });
        allowed.then_some(VoiceRoom::Group)
    }

    pub(super) fn voice_action(
        &mut self,
        v: &Value,
        uid: &str,
        session: &str,
    ) -> Result<Value, String> {
        let timestamp = now();
        self.cleanup_calls(timestamp);
        let conn = Connection {
            client: s(v, "client"),
            room: s(v, "room"),
            uid,
            session,
        };
        if !(16..=64).contains(&conn.client.len())
            || conn.client.starts_with(voice_assistant::PREFIX)
        {
            return Err("Некорректное подключение".into());
        }
        let room = self
            .voice_room(uid, conn.room)
            .ok_or("Нет доступа к голосовой комнате")?;
        let pilot = self
            .livekit
            .as_ref()
            .filter(|pilot| matches!(room, VoiceRoom::Group) && pilot.room == conn.room);
        let is_pilot = pilot.is_some();
        let ticket = match (s(v, "op"), pilot) {
            ("voice_join", Some(pilot)) if v["supportsLiveKit"] == true => {
                Some(pilot.ticket(conn.client))
            }
            ("voice_join" | "voice_signal", Some(_)) => {
                return Err("Для пилотной комнаты LiveKit обновите клиент Sombra".into());
            }
            _ => None,
        };
        let existing = self.voice.iter().position(|peer| conn.owns(peer));
        let active = || existing.ok_or("Соединение завершено. Войдите в комнату снова.");
        match s(v, "op") {
            "voice_join" => {
                let index = match existing {
                    Some(index) => index,
                    None => self.join_voice(&conn, room)?,
                };
                self.voice[index]["presentationAudio"] = json!(v["supportsPresentationAudio"] == true);
                self.clear_assistant_consent(conn.client);
                self.voice[index]["assistantCapability"] =
                    json!(v["supportsVoiceAssistant"] == true);
                let mut response = self.voice_snapshot(index, &conn, v, timestamp, !is_pilot);
                if existing.is_none() {
                    self.notify_voice_room(conn.room, conn.client);
                }
                if let Some(ticket) = ticket {
                    response["liveKit"] = ticket;
                }
                Ok(response)
            }
            "voice_poll" => Ok(self.voice_snapshot(
                active()?,
                &conn,
                v,
                timestamp,
                !is_pilot && v["refreshIce"] == true,
            )),
            "voice_signal" => {
                active()?;
                self.queue_signal(&conn, v, timestamp)?;
                Ok(json!({}))
            }
            "voice_leave" => {
                if self.disconnect_voice_where(|peer| conn.owns(peer)) {
                    self.cleanup_calls(timestamp);
                }
                Ok(json!({}))
            }
            op if op.starts_with("voice_assistant_") => {
                active()?;
                self.assistant_control(v, uid, conn.client, conn.room)
            }
            _ => Err("Неизвестная голосовая операция".into()),
        }
    }

    fn join_voice(&mut self, conn: &Connection, room: VoiceRoom) -> Result<usize, String> {
        if self.voice.iter().any(|p| p["client"] == conn.client) {
            return Err("Подключение уже используется".into());
        }
        let limit = match room {
            VoiceRoom::Group => 8,
            VoiceRoom::Dialog(_) => 10,
        } - usize::from(self.assistant_reserved(conn.room));
        if self.voice.iter().filter(|p| p["room"] == conn.room).count() >= limit {
            return Err(format!("Комната заполнена ({limit} участников)"));
        }
        if let VoiceRoom::Dialog(index) = room {
            self.joined_dialog_call(index, conn.uid);
        }
        let index = self.voice.len();
        self.voice.push(json!({
            "client":conn.client, "user":conn.uid, "session":conn.session, "room":conn.room,
            "muted":false,"deaf":false
        }));
        Ok(index)
    }

    fn queue_signal(&mut self, conn: &Connection, v: &Value, timestamp: u64) -> Result<(), String> {
        let target = s(v, "target");
        let target_peer = self.voice.iter().find(|peer| {
            peer["client"] == target
                && peer["room"] == conn.room
                && self.voice_room(s(peer, "user"), conn.room).is_some()
        });
        if target == conn.client || target_peer.is_none() {
            return Err("Участник отключился".into());
        }
        let payload = &v["payload"];
        if !payload.is_object() || payload.to_string().len() > MAX_PAYLOAD_BYTES {
            return Err("Некорректный сигнал".into());
        }
        if self
            .signals
            .iter()
            .filter(|p| p["from"] == conn.client)
            .nth(MAX_SIGNALS - 1)
            .is_some()
        {
            return Err("Слишком много сигналов".into());
        }
        self.voice_seq += 1;
        self.signals.push(json!({
            "id":self.voice_seq, "room":conn.room, "from":conn.client,
            "target":target, "payload":payload, "time":timestamp
        }));
        if let Some(peer) = target_peer {
            self.state_events.notify_voice(peer);
        }
        Ok(())
    }

    pub(super) fn disconnect_revoked_voice(&mut self, uid: &str) {
        let timestamp = now();
        let sessions: HashSet<_> = self.db["sessions"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|row| row["user_id"] == uid && session_active(row, timestamp))
            .map(|row| s(row, "token_hash").to_owned())
            .collect();
        if self.disconnect_voice_where(|p| p["user"] == uid && !sessions.contains(s(p, "session")))
        {
            self.cleanup_calls(timestamp);
        }
    }

    fn notify_voice_room(&self, room: &str, except: &str) {
        for peer in &self.voice {
            if peer["room"] == room
                && peer["client"] != except
                && self.voice_room(s(peer, "user"), room).is_some()
            {
                self.state_events.notify_voice(peer);
            }
        }
    }

    // Client IDs are globally unique while connected. Clear both directions before reuse.
    pub(super) fn disconnect_voice_where(&mut self, remove: impl Fn(&Value) -> bool) -> bool {
        let mut removed = HashSet::new();
        let mut rooms = HashSet::new();
        self.voice.retain(|peer| {
            if !remove(peer) {
                return true;
            }
            removed.insert(s(peer, "client").to_owned());
            rooms.insert(s(peer, "room").to_owned());
            false
        });
        if removed.is_empty() {
            return false;
        }
        self.signals
            .retain(|p| !removed.contains(s(p, "from")) && !removed.contains(s(p, "target")));
        self.sync_assistant();
        for room in rooms {
            self.notify_voice_room(&room, "");
        }
        true
    }

    pub(super) fn cleanup_voice_signals(&mut self, timestamp: u64) {
        self.signals.retain(|p| {
            p["time"]
                .as_u64()
                .unwrap_or_default()
                .saturating_add(SIGNAL_TTL)
                > timestamp
        });
    }

    fn voice_snapshot(
        &mut self,
        index: usize,
        conn: &Connection,
        v: &Value,
        timestamp: u64,
        issue_turn: bool,
    ) -> Value {
        let peer = &mut self.voice[index];
        peer["seen"] = json!(timestamp);
        let mut changed = false;
        for key in ["muted", "deaf"] {
            if let Some(value) = v[key].as_bool() {
                changed |= peer[key] != value;
                peer[key] = json!(value);
            }
        }
        if changed {
            self.notify_voice_room(conn.room, conn.client);
        }
        let mut peers: Vec<_> = self
            .voice
            .iter()
            .filter(|p| p["room"] == conn.room)
            .map(|p| {
                json!({
                    "client":p["client"], "user":p["user"],
                    "presentationAudio":p["presentationAudio"] == true,
                    "muted":p["muted"].as_bool().unwrap_or(false),
                    "deaf":p["deaf"].as_bool().unwrap_or(false)
                })
            })
            .collect();
        self.sync_assistant();
        if let Some(peer) = self.assistant_peer(conn.room) {
            peers.push(peer);
        }
        let after = v["after"].as_u64().unwrap_or(0);
        let signals = self.signals_after(conn, after);
        let (ice, ttl) = voice_ice::servers(issue_turn.then_some(conn.uid));
        let mut response =
            json!({"peers":peers,"signals":signals,"cursor":self.voice_seq,"iceServers":ice});
        if let Some(assistant) = self.assistant_snapshot(conn.room, conn.uid, conn.client) {
            response["assistant"] = assistant;
        }
        if let Some(seconds) = ttl {
            response["iceTtlSeconds"] = json!(seconds);
        }
        response
    }

    fn signals_after(&self, conn: &Connection, after: u64) -> Vec<Value> {
        // IDs increase monotonically, and retain preserves the order of the queue.
        let first = self
            .signals
            .partition_point(|p| p["id"].as_u64().unwrap_or_default() <= after);
        self.signals[first..]
            .iter()
            .filter(|p| p["room"] == conn.room && p["target"] == conn.client)
            .map(|p| {
                json!({
                    "id":p["id"], "from":p["from"], "payload":p["payload"],
                    "target":p["target"], "time":p["time"]
                })
            })
            .collect()
    }

    pub(super) fn voice_presence(&self, groups: &[Value]) -> Value {
        let cutoff = now().saturating_sub(PEER_TTL);
        let rooms: std::collections::HashSet<_> = groups
            .iter()
            .filter_map(|g| g["channels"].as_array())
            .flatten()
            .filter(|c| c["kind"] == "voice")
            .map(|c| s(c, "id"))
            .collect();
        let mut presence =
            std::collections::BTreeMap::<_, std::collections::BTreeMap<_, (bool, bool)>>::new();
        for peer in &self.voice {
            let room = s(peer, "room");
            if !rooms.contains(room) || peer["seen"].as_u64().unwrap_or_default() <= cutoff {
                continue;
            }
            let muted = peer["muted"].as_bool().unwrap_or_default();
            let deaf = peer["deaf"].as_bool().unwrap_or_default();
            let status = presence
                .entry(room)
                .or_default()
                .entry(s(peer, "user"))
                .or_insert((true, true));
            status.0 &= muted || deaf;
            status.1 &= deaf;
        }
        let mut roster = presence
            .into_iter()
            .map(|(room, people)| {
                let peers = people
                    .into_iter()
                    .map(|(user, (muted, deaf))| json!({"user":user,"muted":muted,"deaf":deaf}))
                    .collect::<Vec<_>>();
                (room, peers)
            })
            .collect::<std::collections::BTreeMap<_, _>>();
        if let Some(pilot) = &self.livekit {
            let room = pilot.room.as_str();
            if rooms.contains(room) {
                if let Some(peer) = self.assistant_peer(room) {
                    roster.entry(room).or_default().push(json!({
                        "user":peer["user"],"muted":peer["muted"],"deaf":peer["deaf"],"kind":"assistant"
                    }));
                }
            }
        }
        json!(roster)
    }
}

#[cfg(test)]
mod tests;
