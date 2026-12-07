use super::{arr, id, now, s, session_active, Backend, Value};
use serde_json::json;
use std::{
    collections::{BTreeSet, HashMap, HashSet, VecDeque},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

pub(super) const PREFIX: &str = "sombra-assistant-";
const TTL: Duration = Duration::from_secs(10);
const WORKER_SCOPE: &[u8] = b"sombra-assistant-worker";
const MAX_CALL: Duration = Duration::from_secs(30 * 60);
const HOLD_TTL: Duration = Duration::from_secs(3);
// Allow a completed utterance to finish an agent turn with search and playback.
const HOLD_COMPLETION: Duration = Duration::from_secs(30);

#[derive(Default)]
pub(super) struct Assistant {
    bot: String,
    credential: Option<ring::hmac::Tag>,
    available: Option<Instant>,
    reconciled: bool,
    stopping: Option<Instant>,
    failed: Option<&'static str>,
    lease: Option<Lease>,
    start_requests: VecDeque<String>,
    reconcile_now: Arc<tokio::sync::Notify>,
}

pub(super) struct Lease {
    generation: String,
    worker: Option<uuid::Uuid>,
    identity: String,
    invited_by: String,
    greeting_ready: bool,
    expires: Instant,
    max: Instant,
    start_deadline: Instant,
    active: bool,
    camera: bool,
    consent: HashSet<String>,
    holds: HashMap<String, (u64, Option<Instant>)>,
    released_hold: Option<(u64, String, Instant)>,
    allowed: BTreeSet<String>,
    revision: u64,
    applied: Option<u64>,
    input_ids: HashSet<String>,
    inputs: VecDeque<Value>,
    chat_messages: HashSet<uuid::Uuid>,
    pub(super) music_tracks: HashMap<String, super::music::Track>,
    pub(super) music_results: HashMap<uuid::Uuid, Value>,
}

impl Lease {
    fn held(&self, client: &str, clock: Instant) -> bool {
        self.holds.get(client).and_then(|(_, until)| *until).is_some_and(|until| until > clock)
    }

    fn hold(&mut self, client: &str, sequence: u64, enabled: bool) {
        if self.holds.get(client).is_some_and(|(previous, _)| sequence <= *previous) {
            return;
        }
        let clock = Instant::now();
        if !enabled && self.held(client, clock) && !self.consent.contains(client)
            && self.allowed.len() == 1 && self.allowed.contains(client)
        {
            self.released_hold = Some((self.revision, client.into(), clock + HOLD_COMPLETION));
        }
        self.holds.insert(client.into(), (sequence, enabled.then_some(clock + HOLD_TTL)));
    }
}

fn worker_key(credential: &str) -> ring::hmac::Key {
    ring::hmac::Key::new(ring::hmac::HMAC_SHA256, credential.as_bytes())
}

impl Assistant {
    pub(super) fn configured() -> Self {
        let bot = std::env::var("SOMBRA_ASSISTANT_BOT_ID").unwrap_or_default();
        let credential = std::env::var("SOMBRA_ASSISTANT_WORKER_TOKEN").unwrap_or_default();
        if bot.is_empty() || credential.len() < 32 || credential.trim() != credential {
            return Self::default();
        }
        Self {
            bot,
            credential: Some(ring::hmac::sign(&worker_key(&credential), WORKER_SCOPE)),
            ..Self::default()
        }
    }

    fn available(&self) -> bool {
        self.reconciled && self.available.is_some_and(|until| until > Instant::now())
    }

    fn revoke(&mut self, reason: Option<&'static str>) {
        if self.lease.take().is_some() {
            self.stopping = Some(Instant::now() + Duration::from_secs(15));
            self.failed = reason;
            self.reconcile_now.notify_one();
        }
    }
}

impl Backend {
    pub(super) fn clear_assistant_consent(&mut self, client: &str) {
        if let Some(lease) = self.assistant.lease.as_mut() {
            lease.consent.remove(client);
            lease.holds.remove(client);
        }
    }

    pub(super) fn assistant_reserved(&mut self, room: &str) -> bool {
        self.sync_assistant();
        self.livekit.as_ref().is_some_and(|p| p.room == room) && self.assistant.lease.is_some()
    }

    fn assistant_group(&self, room: &str) -> Option<&Value> {
        if self.assistant.bot.is_empty()
            || !self
                .livekit
                .as_ref()
                .is_some_and(|pilot| pilot.room == room)
        {
            return None;
        }
        let group = self.db["groups"].as_array()?.iter().find(|group| {
            arr(&group["channels"])
                .iter()
                .any(|channel| channel["id"] == room && channel["kind"] == "voice")
        })?;
        let bot = &self.assistant.bot;
        let enabled = arr(&self.db["bots"]).iter().any(|row| {
            row["id"] == *bot
                && row["legacy"] != true
                && row["enabled"] != false
                && arr(&row["groups"]).contains(&group["id"])
        });
        (enabled
            && arr(&self.db["users"])
                .iter()
                .any(|row| row["id"] == *bot && row["bot"] == true && row["active"] != false))
        .then_some(group)
    }

    pub(super) fn sync_assistant(&mut self) {
        let (Some(pilot), Some(lease)) = (&self.livekit, &self.assistant.lease) else {
            return;
        };
        let clock = Instant::now();
        if lease.expires <= clock {
            self.assistant.revoke(Some("lease_expired"));
            return;
        }
        let room = &pilot.room;
        let mut allowed = BTreeSet::new();
        let mut connected = HashSet::new();
        for peer in self.voice.iter().filter(|peer| peer["room"] == *room) {
            let client = s(peer, "client");
            if self.allowed(s(peer, "user"), room)
                && peer["seen"].as_u64().unwrap_or(0) + 20 > now()
                && arr(&self.db["sessions"])
                    .iter()
                    .any(|row| row["token_hash"] == peer["session"] && session_active(row, now()))
            {
                connected.insert(client.to_owned());
                if (lease.consent.contains(client) || lease.held(client, clock))
                    && peer["muted"] != true && peer["deaf"] != true
                {
                    allowed.insert(client.to_owned());
                }
            }
        }
        if connected.is_empty() || self.assistant_group(room).is_none() {
            self.assistant.revoke(None);
            return;
        }
        let lease = self.assistant.lease.as_mut().unwrap();
        lease.consent.retain(|client| connected.contains(client));
        lease.holds.retain(|client, _| connected.contains(client));
        if lease.released_hold.as_ref().is_some_and(|(_, client, until)| {
            clock >= *until || !connected.contains(client) || !allowed.is_empty() && !allowed.contains(client)
        }) {
            lease.released_hold = None;
        }
        lease
            .inputs
            .retain(|item| connected.contains(s(item, "identity")));
        if lease.allowed != allowed {
            lease.allowed = allowed;
            lease.revision += 1;
        }
    }

    pub(super) fn assistant_snapshot(&self, room: &str, uid: &str, client: &str) -> Option<Value> {
        let owner = self.assistant_group(room)?["owner"] == uid;
        let supports = self
            .voice
            .iter()
            .any(|p| p["client"] == client && p["assistantCapability"] == true);
        if !supports {
            return None;
        }
        let a = &self.assistant;
        let room_has_space = self.voice.iter().filter(|p| p["room"] == room).count() < 8;
        Some(match &a.lease {
            Some(lease) => json!({
                "state":if lease.active {"active"} else {"starting"},"generation":lease.generation,
                "canStart":false,"canStop":owner,"listening":lease.consent.contains(client),
                "pushToTalk":lease.held(client, Instant::now()),
                "awaitingVideo":lease.active && !lease.greeting_ready && lease.invited_by == client,
                "camera":lease.camera,"listeningApplied":lease.applied == Some(lease.revision) && lease.allowed.contains(client)
            }),
            None => {
                let mut status = json!({
                    "state":if a.failed.is_some() {"failed"} else if a.stopping.is_some() {"stopping"} else {"idle"},
                    "canStart":owner && room_has_space && a.stopping.is_none() && a.available(),"canStop":false,
                    "listening":false,"camera":false
                });
                if let Some(reason) = a.failed {
                    status["reason"] = json!(reason);
                }
                status
            }
        })
    }

    pub(super) fn assistant_peer(&self, room: &str) -> Option<Value> {
        self.assistant_group(room)?;
        let lease = self
            .assistant
            .lease
            .as_ref()
            .filter(|lease| lease.active && lease.expires > Instant::now())?;
        Some(
            json!({"client":lease.identity,"user":self.assistant.bot,"kind":"assistant","muted":false,"deaf":false}),
        )
    }

    pub(super) fn assistant_control(
        &mut self,
        v: &Value,
        uid: &str,
        client: &str,
        room: &str,
    ) -> Result<Value, String> {
        self.sync_assistant();
        let op = s(v, "op");
        let owner = self
            .assistant_group(room)
            .ok_or("Голосовая Сомбра недоступна")?["owner"]
            == uid;
        if !self
            .voice
            .iter()
            .any(|p| p["client"] == client && p["assistantCapability"] == true)
        {
            return Err("Для голосовой Сомбры обновите клиент".into());
        }
        if matches!(op, "voice_assistant_start" | "voice_assistant_stop") && !owner {
            return Err("FORBIDDEN".into());
        }
        let a = &mut self.assistant;
        if op == "voice_assistant_start" {
            let request = s(v, "requestId");
            if request.is_empty() || request.len() > 64 {
                return Err("Некорректный запрос".into());
            }
            if a.start_requests.iter().any(|id| id == request) {
                return Ok(json!({"assistant":self.assistant_snapshot(room,uid,client)}));
            }
            if a.lease.is_none() {
                if !a.available() || a.stopping.is_some() {
                    return Err("Голосовая Сомбра сейчас недоступна".into());
                }
                if self.voice.iter().filter(|p| p["room"] == room).count() >= 8 {
                    return Err("Комната заполнена (8 участников)".into());
                }
                let start = Instant::now();
                let generation = id();
                a.failed = None;
                a.lease = Some(Lease {
                    identity: format!("{PREFIX}{generation}"),
                    invited_by: client.to_owned(),
                    greeting_ready: false,
                    generation,
                    worker: None,
                    expires: start + TTL,
                    max: start + MAX_CALL,
                    start_deadline: start + Duration::from_secs(20),
                    active: false,
                    camera: false,
                    consent: Default::default(),
                    holds: Default::default(),
                    released_hold: None,
                    allowed: Default::default(),
                    revision: 0,
                    applied: None,
                    input_ids: Default::default(),
                    inputs: Default::default(),
                    chat_messages: Default::default(),
                    music_tracks: Default::default(),
                    music_results: Default::default(),
                });
            }
            a.start_requests.push_back(request.to_owned());
            if a.start_requests.len() > 64 {
                a.start_requests.pop_front();
            }
        } else {
            let lease = a
                .lease
                .as_mut()
                .filter(|lease| v["generation"] == lease.generation)
                .ok_or("Голосовая сессия завершена")?;
            match op {
                "voice_assistant_stop" => a.revoke(None),
                "voice_assistant_video_ready" if lease.active && lease.invited_by == client => {
                    lease.greeting_ready = true;
                }
                "voice_assistant_listen" => {
                    let enabled = v["enabled"].as_bool().ok_or("Укажите режим слушания")?;
                    if let Some(sequence) = v.get("holdSequence") {
                        if !lease.active {
                            return Err("Голосовая Сомбра сейчас недоступна".into());
                        }
                        lease.hold(client, sequence.as_u64().ok_or("Некорректная команда микрофона")?, enabled);
                    } else if enabled {
                        lease.consent.insert(client.into());
                    } else {
                        lease.consent.remove(client);
                    }
                }
                "voice_assistant_input" => {
                    let text = s(v, "text").trim();
                    let request = s(v, "requestId");
                    if request.is_empty()
                        || request.len() > 64
                        || text.is_empty()
                        || text.chars().count() > 500
                    {
                        return Err("Некорректный голосовой запрос".into());
                    }
                    if !lease.input_ids.contains(request) {
                        if lease.inputs.len() >= 16 || lease.input_ids.len() >= 512 {
                            return Err("Слишком много голосовых запросов".into());
                        }
                        lease.input_ids.insert(request.to_owned());
                        lease.inputs.push_back(
                            json!({"requestId":request,"identity":client,"user":uid,"text":text}),
                        );
                    }
                }
                _ => return Err("Неизвестная операция".into()),
            }
        }
        self.sync_assistant();
        Ok(json!({"assistant":self.assistant_snapshot(room,uid,client)}))
    }

    fn check_assistant_credential(&self, v: &Value) -> Result<(), String> {
        let credential = self.assistant.credential.as_ref().ok_or("AUTH_REQUIRED")?;
        ring::hmac::verify(
            &worker_key(s(v, "bot_token")),
            WORKER_SCOPE,
            credential.as_ref(),
        )
        .map_err(|_| "AUTH_REQUIRED".into())
    }

    pub(super) fn assistant_tool_lease(&mut self, v: &Value) -> Result<&mut Lease, String> {
        self.check_assistant_credential(v)?;
        if self.assistant_group(s(v, "room")).is_none() {
            return Err("FORBIDDEN".into());
        }
        self.sync_assistant();
        let lease = self.assistant.lease.as_mut()
            .filter(|lease| lease.active && v["generation"] == lease.generation)
            .ok_or("FORBIDDEN")?;
        // A typed command is tied to its sender. A mixed audio command is attributable
        // only while exactly one consented client is present at the same revision.
        let authorized = if let Some(request) = v["inputRequestId"].as_str() {
            lease.inputs.iter().any(|item| item["requestId"] == request)
        } else {
            let revision = v["consentRevision"].as_u64();
            revision == Some(lease.revision) && lease.allowed.len() == 1
                || lease.allowed.is_empty() && lease.released_hold.as_ref().is_some_and(|(released, _, _)| {
                    revision == Some(*released)
                })
        };
        if !authorized {
            return Err("FORBIDDEN".into());
        }
        Ok(lease)
    }

    pub(super) fn assistant_chat(&mut self, v: &Value) -> Result<Value, String> {
        let request = uuid::Uuid::parse_str(s(v, "requestId")).map_err(|_| "ASSISTANT_CHAT_INVALID")?;
        let text = s(v, "text").trim();
        if text.is_empty() || text.chars().count() > 2000 {
            return Err("ASSISTANT_CHAT_INVALID".into());
        }
        let lease = self.assistant_tool_lease(v)?;
        if lease.chat_messages.contains(&request) {
            return Ok(json!({"sent": true}));
        }
        if lease.chat_messages.len() >= 32 {
            return Err("ASSISTANT_CHAT_LIMIT".into());
        }
        let bot = self.assistant.bot.clone();
        let room = s(v, "room");
        self.store_message(&json!({"channel": room, "text": text}), &bot, room)?;
        if let Some(lease) = self.assistant.lease.as_mut() {
            lease.chat_messages.insert(request);
        }
        Ok(json!({"sent": true}))
    }

    pub(super) fn remember_assistant_music(&mut self, request: uuid::Uuid, result: Value) {
        if let Some(lease) = self.assistant.lease.as_mut() {
            lease.music_results.insert(request, result);
        }
    }

    pub(super) fn assistant_worker(&mut self, v: &Value) -> Result<Value, String> {
        self.check_assistant_credential(v)?;
        let pilot = self.livekit.as_ref().ok_or("FORBIDDEN")?;
        if !v["room"].is_null() && v["room"] != pilot.room {
            return Err("FORBIDDEN".into());
        }
        self.sync_assistant();
        let pilot = self.livekit.as_ref().unwrap();
        let a = &mut self.assistant;
        let clock = Instant::now();
        let worker = if v["workerId"].is_null() {
            None
        } else {
            Some(uuid::Uuid::parse_str(s(v, "workerId")).map_err(|_| "Invalid worker ID")?)
        };
        let update = v["op"] == "voice_assistant_worker_update";
        if !update && worker.is_some() && v["generation"].is_null() {
            a.available = Some(clock + TTL);
        }
        let Some(lease) = a
            .lease
            .as_mut()
            .filter(|l| v["generation"].is_null() || v["generation"] == l.generation)
        else {
            return Ok(json!({"lease":null}));
        };
        if let Some(worker) = worker {
            if !update && lease.worker.is_none() {
                lease.worker = Some(worker);
            }
            if lease.worker != Some(worker) {
                return Ok(json!({"lease":null}));
            }
        } else if update || v["generation"].is_null() || v["room"] != pilot.room {
            return Ok(json!({"lease":null}));
        }
        if update {
            if v["room"] != pilot.room || v["generation"] != lease.generation {
                return Err("FORBIDDEN".into());
            }
            if v["state"] == "failed" {
                let reason = match v["failureReason"].as_str() {
                    Some("session_timeout") => "session_timeout",
                    _ => "worker_failed",
                };
                a.revoke(Some(reason));
                return Ok(json!({"lease":null}));
            }
            if v["state"] == "active" {
                lease.active = true;
            }
            if let Some(camera) = v["camera"].as_bool() {
                lease.camera = lease.active && camera;
            }
            if v["consentRevision"].as_u64() == Some(lease.revision) {
                lease.applied = Some(lease.revision);
            }
            if let Some(acked) = v["ackRequestIds"].as_array() {
                lease
                    .inputs
                    .retain(|item| !acked.contains(&item["requestId"]));
            }
            let deadline = if lease.active {
                lease.max
            } else {
                lease.start_deadline
            };
            lease.expires = (clock + TTL).min(deadline);
            a.available = Some(clock + TTL);
        }
        let mut result = if worker.is_some() {
            pilot.assistant_ticket(&lease.identity)
        } else {
            json!({})
        };
        result["room"] = json!(pilot.room);
        result["identity"] = json!(lease.identity);
        result["generation"] = json!(lease.generation);
        result["ttlMs"] = json!(lease
            .expires
            .saturating_duration_since(Instant::now())
            .as_millis());
        result["consentRevision"] = json!(lease.revision);
        result["allowedIdentities"] = json!(lease.allowed);
        if worker.is_some() {
            result["greetingReady"] = json!(lease.greeting_ready);
            result["inputs"] = json!(lease.inputs);
        } else if let Some(request_id) = v["inputRequestId"].as_str() {
            result["inputs"] = json!(lease
                .inputs
                .iter()
                .filter(|item| item["requestId"] == request_id)
                .collect::<Vec<_>>());
        } else {
            result["inputs"] = json!([]);
        }
        if worker.is_none() {
            if let Some(group) = self.assistant_group(s(&result, "room")) {
                let channel = group["channels"].as_array().and_then(|channels| {
                    channels.iter().find(|channel| channel["id"] == result["room"])
                });
                let profile = self.db["users"].as_array().and_then(|users| {
                    users.iter().find(|user| user["id"] == self.assistant.bot)
                });
                if let (Some(channel), Some(profile)) = (channel, profile) {
                    result["assistantContext"] = json!({
                        "name": s(profile, "name"),
                        "username": s(profile, "username"),
                        "bio": s(profile, "bio"),
                        "group": s(group, "name"),
                        "channel": s(channel, "name"),
                    });
                }
            }
        }
        Ok(json!({"lease":result}))
    }
}

pub(super) fn spawn_reconciliation(backend: Arc<Mutex<Backend>>) {
    let Some(reconcile_now) = backend.lock().ok().and_then(|b| {
        (!b.assistant.bot.is_empty() && b.livekit.is_some())
            .then(|| b.assistant.reconcile_now.clone())
    }) else {
        return;
    };
    let Ok(runtime) = tokio::runtime::Handle::try_current() else {
        return;
    };
    let _ = rustls::crypto::ring::default_provider().install_default();
    let Ok(http) = reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .redirect(reqwest::redirect::Policy::none())
        .build()
    else {
        return;
    };
    let backend = Arc::downgrade(&backend);
    runtime.spawn(async move {
        // A previous process may have issued a ticket just before restart.
        let startup_grace = Instant::now() + Duration::from_secs(15);
        loop {
            let Some(store) = backend.upgrade() else {
                return;
            };
            let Some((pilot, current)) = store.lock().ok().and_then(|mut b| {
                b.sync_assistant();
                Some((
                    b.livekit.clone()?,
                    b.assistant
                        .lease
                        .as_ref()
                        .map(|lease| lease.identity.clone()),
                ))
            }) else {
                return;
            };
            let clean = pilot
                .reconcile_assistant(&http, |identity| {
                    store.lock().is_ok_and(|b| {
                        b.assistant
                            .lease
                            .as_ref()
                            .is_some_and(|lease| lease.identity == identity)
                    })
                })
                .await;
            if let Ok(mut b) = store.lock() {
                b.assistant.reconciled = clean && Instant::now() >= startup_grace;
                if clean && b.assistant.lease.is_none() && current.is_none() {
                    b.assistant.stopping =
                        b.assistant.stopping.filter(|until| *until > Instant::now());
                }
            }
            drop(store);
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(2)) => {},
                _ = reconcile_now.notified() => {},
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;

    #[test]
    fn generation_scopes_tickets_consent_and_acknowledgements() {
        let path = std::env::temp_dir().join(id()).join("db.json");
        let mut b = Backend::open(path.clone()).unwrap();
        let owner = b.db["users"][0].clone();
        let room = b.db["groups"][0]["channels"][4]["id"].clone();
        let group = b.db["groups"][0]["id"].clone();
        let human_token = b.token(&owner, "fixture", false).unwrap();
        let client = id();
        let bot = id();
        b.db["bots"] = json!([{"id":bot,"groups":[group],"enabled":true}]);
        b.db["users"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":bot,"bot":true,"active":true}));
        b.livekit = Some(super::super::livekit::Pilot::fixture(
            room.as_str().unwrap().into(),
        ));
        let secret = "worker-secret-fixture-at-least-32-bytes";
        b.assistant = Assistant {
            bot,
            credential: Some(ring::hmac::sign(&worker_key(secret), WORKER_SCOPE)),
            reconciled: true,
            ..Assistant::default()
        };
        let worker_id = id();
        let join = json!({"op":"voice_join","room":room,"client":client,"token":human_token,"supportsLiveKit":true,"supportsVoiceAssistant":true});
        let worker =
            json!({"op":"voice_assistant_worker_poll","bot_token":secret,"workerId":worker_id});
        assert_eq!(
            b.request(join.clone()).unwrap()["assistant"]["canStart"],
            false
        );
        assert!(b
            .request(json!({"op":"voice_assistant_worker_poll","token":human_token}))
            .is_err());
        assert_eq!(b.request(worker.clone()).unwrap()["lease"], Value::Null);
        let start = json!({"op":"voice_assistant_start","room":room,"client":client,"token":human_token,"requestId":id()});
        let mut forged = join.clone();
        forged["client"] = json!(format!("{PREFIX}{}", id()));
        assert!(b.request(forged).is_err());
        let started = b.request(start.clone()).unwrap();
        let generation = &started["assistant"]["generation"];
        let video_ready = json!({"op":"voice_assistant_video_ready","room":room,"client":client,"token":human_token,"generation":generation});
        assert!(b.request(video_ready.clone()).is_err());
        assert_eq!(
            b.request(start).unwrap()["assistant"]["generation"],
            *generation
        );
        assert!(started.get("liveKit").is_none());
        let initial = b.request(worker.clone()).unwrap();
        let ticket = &initial["lease"];
        assert_eq!(ticket["allowedIdentities"], json!([]));
        assert_eq!(ticket["generation"], *generation);
        assert!(ticket["identity"]
            .as_str()
            .unwrap()
            .ends_with(generation.as_str().unwrap()));
        let part = ticket["token"].as_str().unwrap().split('.').nth(1).unwrap();
        let claims: Value =
            serde_json::from_slice(&super::super::B64.decode(part).unwrap()).unwrap();
        assert_eq!(claims["sub"], ticket["identity"]);
        assert_eq!(claims["video"]["room"], room);
        assert_eq!(
            claims["video"]["canPublishSources"],
            json!(["microphone", "camera"])
        );
        assert_eq!(
            claims["exp"].as_u64().unwrap() - claims["nbf"].as_u64().unwrap(),
            15
        );
        assert_eq!(
            b.request(
                json!({"op":"voice_assistant_worker_poll","bot_token":secret,"workerId":id()})
            )
            .unwrap()["lease"],
            Value::Null
        );
        let check = json!({"op":"voice_assistant_worker_poll","bot_token":secret,"room":room,"generation":generation});
        let context = b.request(check.clone()).unwrap()["lease"]["assistantContext"].clone();
        assert_eq!(context["channel"], b.db["groups"][0]["channels"][4]["name"]);
        assert_eq!(context["group"], b.db["groups"][0]["name"]);
        let expiry = b.assistant.lease.as_ref().unwrap().expires;
        assert!(b.request(check.clone()).unwrap()["lease"]
            .get("token")
            .is_none());
        assert_eq!(b.assistant.lease.as_ref().unwrap().expires, expiry);
        let listen = json!({"op":"voice_assistant_listen","room":room,"client":client,"token":human_token,"generation":generation,"enabled":true});
        b.request(listen.clone()).unwrap();
        let allowed = b.request(worker.clone()).unwrap();
        assert_eq!(allowed["lease"]["allowedIdentities"], json!([client]));
        let revision = &allowed["lease"]["consentRevision"];
        let input_id = id();
        let input = json!({"op":"voice_assistant_input","room":room,"client":client,"token":human_token,"generation":generation,"requestId":input_id,"text":"fixture"});
        b.request(input.clone()).unwrap();
        b.request(input.clone()).unwrap();
        assert_eq!(
            b.request(check.clone()).unwrap()["lease"]["inputs"],
            json!([])
        );
        let mut read_input = check.clone();
        read_input["inputRequestId"] = json!(input_id);
        assert_eq!(
            b.request(read_input.clone()).unwrap()["lease"]["inputs"][0]["text"],
            "fixture"
        );
        read_input["inputRequestId"] = json!(id());
        assert_eq!(b.request(read_input).unwrap()["lease"]["inputs"], json!([]));
        assert_eq!(
            b.request(worker.clone()).unwrap()["lease"]["inputs"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let update = json!({"op":"voice_assistant_worker_update","bot_token":secret,"workerId":worker_id,"room":room,"generation":generation,"state":"active","camera":true,"ackRequestIds":[input_id],"consentRevision":revision});
        b.request(update.clone()).unwrap();
        b.request(input).unwrap();
        assert_eq!(
            b.request(worker.clone()).unwrap()["lease"]["inputs"],
            json!([])
        );
        let poll = json!({"op":"voice_poll","room":room,"client":client,"token":human_token});
        let active = b.request(poll.clone()).unwrap();
        assert_eq!(active["assistant"]["listeningApplied"], true);
        assert_eq!(active["assistant"]["camera"], true);
        assert_eq!(active["assistant"]["awaitingVideo"], true);
        assert_eq!(active["peers"][1]["kind"], "assistant");
        let roster = json!({"op":"state","token":human_token});
        let listed = b.request(roster.clone()).unwrap();
        assert!(arr(&listed["voicePresence"][room.as_str().unwrap()])
            .iter()
            .any(|peer| peer == &json!({"user":b.assistant.bot,"muted":false,"deaf":false,"kind":"assistant"})));
        let mut stale_video = video_ready.clone();
        stale_video["generation"] = json!(id());
        assert!(b.request(stale_video).is_err());
        assert_eq!(b.request(worker.clone()).unwrap()["lease"]["greetingReady"], false);
        assert_eq!(b.request(video_ready.clone()).unwrap()["assistant"]["awaitingVideo"], false);
        b.request(video_ready).unwrap();
        assert_eq!(b.request(worker).unwrap()["lease"]["greetingReady"], true);
        let music = json!({"room":room,"generation":generation,"bot_token":secret,"consentRevision":revision,"action":"search","query":"Тестовый трек","requestId":id()});
        assert!(b.prepare_assistant_music(&music).unwrap().is_none());
        assert_eq!(b.finish_assistant_music(&music, None).unwrap()["matches"], json!([]));
        assert_eq!(b.assistant.lease.as_ref().unwrap().music_results.len(), 1);
        assert_eq!(b.finish_assistant_music(&music, None).unwrap()["matches"], json!([]));
        let mut pause = music.clone();
        pause["requestId"] = json!(id());
        pause["action"] = json!("pause");
        pause.as_object_mut().unwrap().remove("query");
        assert!(b.prepare_assistant_music(&pause).unwrap().is_none());
        assert_eq!(b.finish_assistant_music(&pause, None).unwrap(), json!({"changed":false}));
        let mut status = pause.clone();
        status["requestId"] = json!(id());
        status["action"] = json!("status");
        assert!(b.prepare_assistant_music(&status).unwrap().is_none());
        assert_eq!(
            b.finish_assistant_music(&status, None).unwrap(),
            json!({"status":"idle","track":null})
        );
        let chat = json!({"op":"voice_assistant_chat","room":room,"generation":generation,
            "bot_token":secret,"consentRevision":revision,"requestId":id(),"text":"Привет из звонка"});
        assert_eq!(b.request(chat.clone()).unwrap(), json!({"sent":true}));
        assert_eq!(b.request(chat.clone()).unwrap(), json!({"sent":true}));
        assert_eq!(arr(&b.db["messages"]).iter().filter(|message| {
            message["channel"] == room && message["user"] == b.assistant.bot
                && message["text"] == "Привет из звонка"
        }).count(), 1);
        let mut wrong_room = chat;
        wrong_room["room"] = json!(id());
        assert_eq!(b.request(wrong_room).unwrap_err(), "FORBIDDEN");
        let held = |sequence, enabled| json!({
            "op":"voice_assistant_listen","room":room,"client":client,"token":human_token,
            "generation":generation,"holdSequence":sequence,"enabled":enabled
        });
        let mut stop_listening = listen.clone();
        stop_listening["enabled"] = json!(false);
        b.request(stop_listening).unwrap();
        let pressed = b.request(held(1, true)).unwrap();
        assert_eq!(pressed["assistant"]["pushToTalk"], true);
        assert_eq!(pressed["assistant"]["listening"], false);
        let mut held_music = music.clone();
        held_music["consentRevision"] = b.request(check.clone()).unwrap()["lease"]["consentRevision"].clone();
        b.request(held(2, false)).unwrap();
        assert_eq!(b.request(held(1, true)).unwrap()["assistant"]["pushToTalk"], false);
        assert_eq!(b.request(check.clone()).unwrap()["lease"]["allowedIdentities"], json!([]));
        assert!(b.prepare_assistant_music(&held_music).is_ok());
        let mut muted = poll.clone();
        muted["muted"] = json!(true);
        b.request(muted).unwrap();
        assert!(b.prepare_assistant_music(&music).is_err());
        assert_eq!(
            b.request(check.clone()).unwrap()["lease"]["allowedIdentities"],
            json!([])
        );
        b.request(join).unwrap();
        assert_eq!(
            b.request(poll.clone()).unwrap()["assistant"]["listening"],
            false
        );
        b.assistant.lease.as_mut().unwrap().expires = Instant::now();
        assert!(!arr(&b.request(roster).unwrap()["voicePresence"][room.as_str().unwrap()])
            .iter()
            .any(|peer| peer["kind"] == "assistant"));
        assert_eq!(b.request(update).unwrap()["lease"], Value::Null);
        assert_eq!(b.request(check).unwrap()["lease"], Value::Null);
        assert_eq!(
            b.request(poll).unwrap()["peers"].as_array().unwrap().len(),
            1
        );
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
