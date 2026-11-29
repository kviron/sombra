use super::*;

pub(super) const BOT_CREATE: &str = "bot_voice_diag";
pub(super) const BOT_READY: &str = "bot_voice_diag_ready";
pub(super) const BOT_DELIVERED: &str = "bot_voice_diag_delivered";
pub(super) const BOT_OPS: &[&str] = &[BOT_CREATE, BOT_READY, BOT_DELIVERED];
pub(super) const HUMAN_OPS: &[&str] =
    &["voice_diag_join", "voice_diag_submit", "voice_diag_cancel"];
pub(super) const FORBIDDEN: &str = "VOICE_DIAG_FORBIDDEN";
pub(super) const BOT_FORBIDDEN: &str = "BOT_VOICE_DIAG_FORBIDDEN";
const UNAVAILABLE: &str = "VOICE_DIAG_UNAVAILABLE";
const INVALID: &str = "VOICE_DIAG_INVALID";
const TTL: u64 = 600;
const MAX_SESSIONS: usize = 24;
pub(super) const RESULT_KEY: &str = "voice-diagnostic";

const EVENTS: &[&str] = &[
    "probe_started",
    "join_started",
    "join_failed",
    "join_cancelled",
    "join_not_started",
    "join_timed_out",
    "completed",
    "call_left",
    "microphone_opened",
    "capture_signal",
    "post_noise_signal",
    "outgoing_signal",
    "inbound_first_packets",
    "inbound_first_audio_energy",
    "playback_started",
    "playback_already_running",
    "playback_stopped",
    "camera_toggle_requested",
    "camera_on",
    "camera_off",
    "speech_started",
    "heard",
    "not_heard",
    "ui_freeze",
    "multiple_peers",
    "ice_connected",
    "ice_checking",
    "ice_disconnected",
    "ice_failed",
    "audio_track_replaced",
    "microphone_track_muted",
    "microphone_track_unmuted",
    "microphone_ended",
    "voice_controls_changed",
];

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct Report {
    started_at: u64,
    samples: Vec<Sample>,
    events: Vec<Event>,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Sample {
    ms: u32,
    input: Option<f64>,
    filtered: Option<f64>,
    outgoing: Option<f64>,
    inbound: Option<f64>,
    sent: u32,
    received: u32,
    playback_muted: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    peers: Vec<PeerSample>,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Event {
    ms: u32,
    kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    slot: Option<u8>,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct PeerSample {
    slot: u8,
    inbound: Option<f64>,
    sent: u32,
    received: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    playback: Option<Playback>,
    #[serde(skip_serializing_if = "Option::is_none")]
    network: Option<Network>,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Playback {
    decoded: Option<f64>,
    output: Option<f64>,
    state: PlaybackState,
    sink: AudioSink,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum PlaybackState {
    Playing,
    Paused,
    Waiting,
    Muted,
    Error,
    Unattached,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum AudioSink {
    Default,
    Selected,
    Unavailable,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Network {
    #[serde(skip_serializing_if = "Option::is_none")]
    route: Option<IceRoute>,
    #[serde(skip_serializing_if = "Option::is_none")]
    protocol: Option<NetworkProtocol>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rtt_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    jitter_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    buffer_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    lost: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    concealed: Option<u32>,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum IceRoute {
    Host,
    Srflx,
    Prflx,
    Relay,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum NetworkProtocol {
    Udp,
    Tcp,
    Tls,
}

impl Report {
    pub(super) fn validate(value: &Value) -> Result<Self, String> {
        let report: Self = serde_json::from_value(value.clone()).map_err(|_| INVALID)?;
        if report.started_at == 0
            || report.started_at > 8_640_000_000_000_000
            || report.samples.len() > 100
            || report.events.len() > 150
            || !report.samples.iter().map(|sample| sample.ms).is_sorted()
            || !report.events.iter().map(|event| event.ms).is_sorted()
            || report.samples.iter().any(|sample| {
                sample.ms > 130_000
                    || sample.peers.len() > 8
                    || sample.peers.iter().enumerate().any(|(index, peer)| {
                        !(1..=32).contains(&peer.slot)
                            || sample.peers[..index]
                                .iter()
                                .any(|previous| previous.slot == peer.slot)
                            || peer.inbound.is_some_and(|rms| !(0.0..=4.0).contains(&rms))
                            || peer.playback.as_ref().is_some_and(|playback| {
                                [playback.decoded, playback.output]
                                    .into_iter()
                                    .flatten()
                                    .any(|rms| !(0.0..=1.0).contains(&rms))
                            })
                            || peer.network.as_ref().is_some_and(|network| {
                                [network.rtt_ms, network.jitter_ms, network.buffer_ms]
                                    .into_iter()
                                    .flatten()
                                    .any(|ms| !(0.0..=300_000.0).contains(&ms))
                            })
                    })
                    || [
                        sample.input,
                        sample.filtered,
                        sample.outgoing,
                        sample.inbound,
                    ]
                    .into_iter()
                    .flatten()
                    .any(|level| !(0.0..=4.0).contains(&level))
            })
            || report.events.iter().any(|event| {
                event.ms > 130_000
                    || !EVENTS.contains(&event.kind.as_str())
                    || event.slot.is_some_and(|slot| !(1..=32).contains(&slot))
            })
        {
            return Err(INVALID.into());
        }
        Ok(report)
    }
}

struct Participant {
    user: String,
    session: String,
    lease: String,
    report: Option<Report>,
}

struct Session {
    code: String,
    owner: String,
    update_id: u64,
    expires_at: u64,
    participants: [Option<Participant>; 2],
    room: Option<String>,
    closed: bool,
}

impl Session {
    fn invitation(&self) -> Value {
        json!({"code":self.code,"expiresAt":self.expires_at})
    }

    fn participant_index(&self, user: &str) -> usize {
        usize::from(user != self.owner)
    }

    fn reports(&self) -> Option<[&Report; 2]> {
        if self.closed {
            return None;
        }
        let [Some(owner), Some(peer)] = &self.participants else {
            return None;
        };
        Some([owner.report.as_ref()?, peer.report.as_ref()?])
    }
}

pub(super) struct Sessions {
    bot: Option<String>,
    entries: Vec<Session>,
}

impl Sessions {
    pub(super) fn configured() -> Self {
        Self {
            bot: std::env::var("SOMBRA_VOICE_DIAG_BOT_ID")
                .ok()
                .filter(|value| uuid::Uuid::parse_str(value).is_ok()),
            entries: Vec::new(),
        }
    }

    pub(super) fn accepts(&self, bot: &str) -> bool {
        self.bot.as_deref() == Some(bot)
    }

    pub(super) fn prune(&mut self, at: u64) {
        self.entries.retain(|session| session.expires_at > at);
    }
}

impl Backend {
    #[cfg(test)]
    pub(super) fn set_voice_diagnostics_bot(&mut self, bot: &str) {
        self.voice_diagnostics.bot = Some(bot.into());
    }

    pub(super) fn voice_diagnostics_supported(&self) -> bool {
        arr(&self.db["bots"]).iter().any(|bot| {
            bot["enabled"] != false
                && bot["legacy"] != true
                && self.voice_diagnostics.accepts(s(bot, "id"))
        })
    }

    pub(super) fn require_voice_diagnostic_result(
        &self,
        bot: &Value,
        update: &Value,
    ) -> Result<(), String> {
        let ready = self.voice_diagnostics.accepts(s(bot, "id"))
            && update["done"] == true
            && self.voice_diagnostics.entries.iter().any(|session| {
                update["update_id"].as_u64() == Some(session.update_id)
                    && session.expires_at > now()
                    && session.reports().is_some()
            });
        if ready {
            Ok(())
        } else {
            Err(UNAVAILABLE.into())
        }
    }

    fn voice_diagnostics_update(&self, bot: &Value, update_id: u64) -> Result<Value, String> {
        let update = arr(&self.db["bot_updates"])
            .into_iter()
            .find(|entry| {
                entry["bot"] == bot["id"] && entry["update_id"].as_u64() == Some(update_id)
            })
            .ok_or(BOT_FORBIDDEN)?;
        let auth = self.invocation_authority(bot, &update)?;
        let text = s(&update["message"], "text").trim();
        let bot_command = format!("/diag@{}", s(bot, "username"));
        if auth["chat"]["kind"] != "direct"
            || !(text.eq_ignore_ascii_case("/diag") || text.eq_ignore_ascii_case(&bot_command))
            || !arr(&self.db["dialogs"]).iter().any(|dialog| {
                dialog["id"] == update["channel"]
                    && arr(&dialog["members"]).len() == 2
                    && arr(&dialog["members"]).contains(&bot["id"])
                    && arr(&dialog["members"]).contains(&auth["sender"]["id"])
            })
        {
            return Err(BOT_FORBIDDEN.into());
        }
        Ok(update)
    }

    pub(super) fn bot_voice_diagnostics(
        &mut self,
        request: &Value,
        bot: &Value,
    ) -> Result<Value, String> {
        if !self.voice_diagnostics.accepts(s(bot, "id")) {
            return Err(BOT_FORBIDDEN.into());
        }
        let timestamp = now();
        self.voice_diagnostics.prune(timestamp);
        let op = s(request, "op");
        if op == BOT_CREATE {
            let update_id = request["update_id"].as_u64().ok_or(INVALID)?;
            let update = self.voice_diagnostics_update(bot, update_id)?;
            let owner = s(&update["sender"], "id");
            let sessions = &mut self.voice_diagnostics.entries;
            if let Some(session) = sessions
                .iter()
                .find(|session| session.update_id == update_id)
            {
                return Ok(session.invitation());
            }
            if update["done"] == true {
                return Err(UNAVAILABLE.into());
            }
            if sessions.len() >= MAX_SESSIONS
                || sessions
                    .iter()
                    .any(|session| session.owner == owner && !session.closed)
            {
                return Err("VOICE_DIAG_BUSY".into());
            }
            let code = loop {
                let random = uuid::Uuid::new_v4().simple().to_string();
                let code = &random[..12];
                if !sessions.iter().any(|session| session.code == code) {
                    break code.to_string();
                }
            };
            let session = Session {
                code,
                owner: owner.to_string(),
                update_id,
                expires_at: timestamp + TTL,
                participants: [None, None],
                room: None,
                closed: false,
            };
            let invitation = session.invitation();
            sessions.push(session);
            return Ok(invitation);
        }
        if op == BOT_READY {
            let reports: Vec<_> = self
                .voice_diagnostics
                .entries
                .iter()
                .filter_map(|session| {
                    let reports = session.reports()?;
                    let update = self.voice_diagnostics_update(bot, session.update_id).ok()?;
                    if update["done"] != true {
                        return None;
                    }
                    Some(
                        json!({"code":session.code,"updateId":session.update_id,"reports":reports}),
                    )
                })
                .take(10)
                .collect();
            return Ok(json!({"reports":reports}));
        }

        let index = self
            .voice_diagnostics
            .entries
            .iter()
            .position(|session| session.code == s(request, "code"))
            .ok_or(UNAVAILABLE)?;
        let session = &self.voice_diagnostics.entries[index];
        let update = self.voice_diagnostics_update(bot, session.update_id)?;
        if update["responses"][RESULT_KEY]["deleted"] == true
            || !update["responses"][RESULT_KEY]["message"]["id"].is_string()
        {
            return Err(UNAVAILABLE.into());
        }
        let session = &mut self.voice_diagnostics.entries[index];
        session.closed = true;
        session.participants = [None, None];
        Ok(json!({"ok":true}))
    }

    pub(super) fn human_voice_diagnostics(
        &mut self,
        request: &Value,
        user: &str,
    ) -> Result<Value, String> {
        if !self.voice_diagnostics_supported() {
            return Err(UNAVAILABLE.into());
        }
        self.voice_diagnostics.prune(now());
        let code = s(request, "code").trim();
        if code.len() != 12 || !code.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(INVALID.into());
        }
        let index = self
            .voice_diagnostics
            .entries
            .iter()
            .position(|session| !session.closed && session.code.eq_ignore_ascii_case(code))
            .ok_or(UNAVAILABLE)?;
        let session = &self.voice_diagnostics.entries[index];
        let bot = arr(&self.db["bots"])
            .into_iter()
            .find(|entry| self.voice_diagnostics.accepts(s(entry, "id")))
            .ok_or(UNAVAILABLE)?;
        self.voice_diagnostics_update(&bot, session.update_id)
            .map_err(|_| UNAVAILABLE)?;
        let op = s(request, "op");
        let device = token_hash(s(request, "token"));
        let session = &mut self.voice_diagnostics.entries[index];
        let participant_index = session.participant_index(user);
        let participant = &mut session.participants[participant_index];
        if op == "voice_diag_join" {
            if participant.is_none() {
                *participant = Some(Participant {
                    user: user.to_string(),
                    session: device.clone(),
                    lease: id(),
                    report: None,
                });
            }
            let participant = participant.as_ref().ok_or(FORBIDDEN)?;
            if participant.user != user || participant.session != device {
                return Err(FORBIDDEN.into());
            }
            return Ok(json!({"lease":participant.lease}));
        }
        let participant = participant
            .as_mut()
            .filter(|participant| {
                participant.user == user
                    && participant.session == device
                    && participant.lease == s(request, "lease")
            })
            .ok_or(FORBIDDEN)?;
        if op == "voice_diag_cancel" {
            session.closed = true;
            session.participants = [None, None];
        } else {
            let report = Report::validate(&request["report"])?;
            let room = request
                .get("roomId")
                .map(|value| {
                    let value = value.as_str().ok_or(INVALID)?;
                    uuid::Uuid::parse_str(value)
                        .map(|uuid| uuid.to_string())
                        .map_err(|_| INVALID)
                })
                .transpose()?;
            if let (Some(expected), Some(room)) = (&session.room, &room) {
                if expected != room {
                    return Err("VOICE_DIAG_ROOM_MISMATCH".into());
                }
            }
            if participant
                .report
                .as_ref()
                .is_some_and(|previous| previous != &report)
            {
                return Err(INVALID.into());
            }
            if let Some(room) = room {
                session.room = Some(room);
            }
            participant.report = Some(report);
        }
        Ok(json!({"ok":true}))
    }
}

#[cfg(test)]
#[test]
fn extended_peer_report_round_trips_without_accepting_device_identifiers() {
    let mut payload = json!({
        "startedAt": 1000, "events": [],
        "samples": [{"ms":1000,"input":null,"filtered":null,"outgoing":null,"inbound":0,
            "sent":0,"received":48,"playbackMuted":false,"peers":[
                {"slot":1,"inbound":0,"sent":0,"received":48,
                 "playback":{"decoded":0.12,"output":0,"state":"paused","sink":"selected"},
                 "network":{"route":"relay","protocol":"udp","rttMs":52,"jitterMs":4,
                            "bufferMs":28,"lost":2,"concealed":640}}
            ]}]
    });
    let report = Report::validate(&payload).unwrap();
    let stored = serde_json::to_value(&report).unwrap();
    assert!(Report::validate(&stored).unwrap() == report);
    let peer = &stored["samples"][0]["peers"][0];
    assert_eq!(peer["playback"]["output"].as_f64(), Some(0.0));
    assert_eq!(peer["network"]["rttMs"].as_f64(), Some(52.0));
    payload["samples"][0]["peers"][0]["playback"]["deviceId"] = json!("private");
    assert!(Report::validate(&payload).is_err());
}
