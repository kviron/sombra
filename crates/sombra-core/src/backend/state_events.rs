//! Ephemeral, cookie-authenticated snapshot invalidation. Watch retains one generation,
//! never message data; a slow receiver compares the latest authorized snapshot.
use super::*;
use axum::{
    http::{HeaderMap, StatusCode, Uri},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
};
use std::{convert::Infallible, time::Duration};
use tokio::sync::watch;

pub(super) struct Events {
    generation: watch::Sender<u64>,
    deadline: Option<u64>,
    limits: Arc<Mutex<Limits>>,
}
impl Default for Events {
    fn default() -> Self {
        Self {
            generation: watch::channel(0).0,
            deadline: None,
            limits: Arc::default(),
        }
    }
}
impl Events {
    pub(super) fn notify(&self) {
        self.generation
            .send_modify(|generation| *generation = generation.wrapping_add(1));
    }
}

// A permit belongs to the HTTP body. Closing/cancelling the body releases it even
// when no subsequent notification arrives.
#[derive(Default)]
struct Limits {
    total: usize,
    sessions: std::collections::HashMap<String, usize>,
    users: std::collections::HashMap<String, usize>,
}
struct Permit {
    limits: Arc<Mutex<Limits>>,
    session: String,
    user: String,
}
impl Drop for Permit {
    fn drop(&mut self) {
        if let Ok(mut limits) = self.limits.lock() {
            limits.total -= 1;
            if let Some(count) = limits.sessions.get_mut(&self.session) {
                *count -= 1;
                if *count == 0 {
                    limits.sessions.remove(&self.session);
                }
            }
            if let Some(count) = limits.users.get_mut(&self.user) {
                *count -= 1;
                if *count == 0 {
                    limits.users.remove(&self.user);
                }
            }
        }
    }
}
impl Events {
    fn permit(&self, token: &str, user: &str) -> Result<Permit, StatusCode> {
        let session = token_hash(token);
        let mut limits = self
            .limits
            .lock()
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        if limits.total >= 256
            || limits.sessions.get(&session).copied().unwrap_or(0) >= 4
            || limits.users.get(user).copied().unwrap_or(0) >= 8
        {
            return Err(StatusCode::TOO_MANY_REQUESTS);
        }
        limits.total += 1;
        *limits.sessions.entry(session.clone()).or_default() += 1;
        *limits.users.entry(user.to_owned()).or_default() += 1;
        Ok(Permit {
            limits: self.limits.clone(),
            session,
            user: user.into(),
        })
    }
}

/// Reads must not make every subscriber rebuild state, especially worker polls.
/// Presence transitions and timed lease expiry are signalled separately.
pub(super) fn may_change_state(op: &str) -> bool {
    !matches!(
        op,
        "state"
            | "me"
            | "sessions"
            | "admin_list_users"
            | "admin_user_details"
            | "mail_auth_status"
            | "mail_code_login"
            | "mail_reset_password"
            | "admin_mail_settings"
            | "diagnostics_recent"
            | "admin_integrations"
            | "admin_hermes_queue"
            | "bot_hermes_queue"
            | "admin_server_metrics"
            | "admin_check_integration"
            | "bot_get_admin_hermes_runtime"
            | "diagnostics_report"
            | "avatar_file"
            | "group_background"
            | "steam_workshop_search"
            | "profile_cover"
            | "profile_effect_file"
            | "list_profile_effects"
            | "sticker_image"
            | "sticker_thumbnail"
            | "sticker_agent_state"
            | "sticker_agent_chats"
            | "bot_sticker_agent"
            | "sticker_catalog"
            | "list_public_sticker_packs"
            | "search_conversation_members"
            | "messages_page"
            | "message_readers"
            | "message_attachments"
            | "attachment_file"
            | "bot_get_updates"
            | "bot_poll"
            | "bot_get_me"
            | "bot_get_stickers"
            | "bot_get_settings"
            | "bot_authorize_update"
            | "bot_attachment_file"
            | "get_profile_effect_draft"
            | "create_sticker_draft"
            | "get_sticker_draft"
            | "bot_claim_sticker_draft"
            | "bot_authorize_sticker_draft"
            | "bot_finish_sticker_draft"
            | "get_bot_settings"
            | "get_bot_stickers"
            | "get_bot_tool_users"
            | "bot_get_model_settings"
            | "gif_search"
            | "gif_resolve"
            | "bot_gif_search"
            | "bot_gif_resolve"
            | "voice_poll"
            | "voice_signal"
            | "music_state"
            | "music_file"
            | "music_stream_chunk"
    )
}

impl Backend {
    pub fn request(&mut self, v: Value) -> Result<Value, String> {
        self.expire_state_events(now());
        let mutation = state_events::may_change_state(s(&v, "op"));
        let voice_status = (v["op"] == "voice_poll").then(|| {
            self.voice
                .iter()
                .map(|p| (p["client"].clone(), p["muted"].clone(), p["deaf"].clone()))
                .collect::<Vec<_>>()
        });
        let result = self.request_inner(v);
        // Failed operations may already have changed ephemeral state or cleaned leases.
        let voice_changed = voice_status.is_some_and(|before| {
            before
                != self
                    .voice
                    .iter()
                    .map(|p| (p["client"].clone(), p["muted"].clone(), p["deaf"].clone()))
                    .collect::<Vec<_>>()
        });
        if mutation || voice_changed {
            self.state_events.notify();
        }
        self.expire_state_events(now());
        self.schedule_state_event_expiry();
        result
    }

    pub(super) fn schedule_state_event_expiry(&mut self) {
        let timestamp = now();
        // Metadata only: no per-user snapshot work in the maintenance timer.
        self.state_events.deadline = self
            .presence
            .values()
            .map(|t| t + PRESENCE_TTL)
            .chain(
                arr(&self.db["bots"])
                    .iter()
                    .filter_map(|b| b["last_seen"].as_u64())
                    .map(|t| t + PRESENCE_TTL),
            )
            .chain(self.human_typing.values().map(|(_, until)| *until))
            .chain(self.bot_typing.iter().filter_map(|t| t["until"].as_u64()))
            .chain(self.sticker_agent_deadlines())
            .chain(
                self.voice
                    .iter()
                    .filter_map(|p| p["seen"].as_u64())
                    .map(|t| t + 20),
            )
            .chain(
                self.dialog_calls
                    .iter()
                    .filter_map(|c| c["empty_since"].as_u64())
                    .map(|t| t + 60),
            )
            .filter(|t| *t > timestamp)
            .min();
    }

    pub(super) fn expire_state_events(&mut self, timestamp: u64) {
        if self
            .state_events
            .deadline
            .is_some_and(|deadline| deadline <= timestamp)
        {
            self.prune_sticker_agent_jobs(timestamp);
            self.state_events.notify();
            self.schedule_state_event_expiry();
        }
    }

    fn event_fingerprint(&self, user: &Value) -> Vec<u8> {
        let mut state = self.state_with(user, true, true);
        // Online heartbeats change lastSeen every few seconds. Only the online/offline
        // transition matters for invalidation; a fresh snapshot still has the real time.
        if state["me"]["online"] == true {
            state["me"]["last_seen"] = json!(0);
        }
        if let Some(users) = state["users"].as_array_mut() {
            for user in users {
                if user["online"] == true {
                    user["last_seen"] = json!(0);
                }
            }
        }
        if let Some(bots) = state["bots"].as_array_mut() {
            for bot in bots {
                bot.as_object_mut().unwrap().remove("last_seen");
            }
        }
        // HashMap iteration order of typing entries must not look like a UI change.
        if let Some(typing) = state["humanTyping"].as_array_mut() {
            typing.sort_by(|a, b| s(a, "user").cmp(s(b, "user")));
        }
        digest::digest(&digest::SHA256, &serde_json::to_vec(&state).unwrap())
            .as_ref()
            .to_vec()
    }

    fn event_heartbeat(&mut self, token: &str) -> Result<Value, String> {
        let user = self.authenticate(token)?;
        self.expire_state_events(now());
        self.touch_presence(s(&user, "id"));
        let current = token_hash(token);
        if let Some(session) = self.db["sessions"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|session| session["token_hash"] == current)
        {
            if session["last_seen"].as_u64().unwrap_or(0) + 60 < now() {
                session["last_seen"] = json!(now());
                self.save()?;
            }
        }
        self.expire_state_events(now());
        self.schedule_state_event_expiry();
        Ok(user)
    }
}

struct Subscription {
    backend: Arc<Mutex<Backend>>,
    token: String,
    receiver: watch::Receiver<u64>,
    fingerprint: Vec<u8>,
    ready: bool,
    _permit: Permit,
}

pub(super) async fn subscribe(
    backend: Arc<Mutex<Backend>>,
    headers: HeaderMap,
    uri: Uri,
) -> Response {
    let forbidden =
        headers.get("sec-fetch-site").and_then(|v| v.to_str().ok()) == Some("cross-site");
    // Native desktop requests omit Origin. Browsers must be same-origin; forwarded
    // host is intentionally not trusted to grant access.
    let foreign_origin = headers.get("origin").is_some_and(|origin| {
        let origin = origin.to_str().ok().and_then(|v| v.parse::<Uri>().ok());
        let host = headers.get("host").and_then(|v| v.to_str().ok());
        match (origin.as_ref().and_then(Uri::authority), host) {
            (Some(origin), Some(host)) => origin.as_str() != host,
            _ => true,
        }
    });
    if forbidden || foreign_origin {
        return (StatusCode::FORBIDDEN, [("cache-control", "no-store")]).into_response();
    }
    // No alternative credential transport (including a Bearer header alongside a cookie).
    if headers.contains_key("authorization") || uri.query().is_some() {
        return (StatusCode::UNAUTHORIZED, [("cache-control", "no-store")]).into_response();
    }
    let token = headers
        .get("cookie")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .map(str::trim)
        .find_map(|v| v.strip_prefix("mines_session="))
        .unwrap_or("")
        .to_owned();
    let initial = backend
        .lock()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)
        .and_then(|mut backend| {
            let user = backend
                .event_heartbeat(&token)
                .map_err(|_| StatusCode::UNAUTHORIZED)?;
            let permit = backend.state_events.permit(&token, s(&user, "id"))?;
            // Subscription and fingerprint happen under the same mutex as mutations.
            let receiver = backend.state_events.generation.subscribe();
            let fingerprint = backend.event_fingerprint(&user);
            Ok((receiver, fingerprint, permit))
        });
    let (receiver, fingerprint, permit) = match initial {
        Ok(initial) => initial,
        Err(status) => return (status, [("cache-control", "no-store")]).into_response(),
    };
    let subscription = Subscription {
        backend,
        token,
        receiver,
        fingerprint,
        ready: true,
        _permit: permit,
    };
    let stream = futures_util::stream::unfold(subscription, |mut subscription| async move {
        if subscription.ready {
            subscription.ready = false;
            return Some((
                Ok::<_, Infallible>(Event::default().event("ready").data("{}")),
                subscription,
            ));
        }
        loop {
            let changed =
                tokio::time::timeout(Duration::from_secs(10), subscription.receiver.changed())
                    .await;
            if matches!(changed, Ok(Err(_))) {
                return None;
            }
            let fingerprint = {
                let mut backend = subscription.backend.lock().ok()?;
                let user = backend.event_heartbeat(&subscription.token).ok()?;
                // A heartbeat validates auth but does not build state unless a mutation
                // or expiry actually changed the watch generation.
                let notified = changed.is_ok() || subscription.receiver.has_changed().ok()?;
                if notified {
                    subscription.receiver.borrow_and_update();
                    Some(backend.event_fingerprint(&user))
                } else {
                    None
                }
            };
            if let Some(fingerprint) = fingerprint {
                if fingerprint != subscription.fingerprint {
                    subscription.fingerprint = fingerprint;
                    return Some((
                        Ok(Event::default().event("invalidate").data("{}")),
                        subscription,
                    ));
                }
            }
        }
    });
    let mut response = Sse::new(stream)
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(10)))
        .into_response();
    response
        .headers_mut()
        .insert("cache-control", "no-store".parse().unwrap());
    response
        .headers_mut()
        .insert("x-accel-buffering", "no".parse().unwrap());
    response
}

#[cfg(test)]
mod tests;
