use super::{id, now, s, Backend, Value, B64};
use base64::Engine;
use ring::hmac;
use serde_json::json;

#[derive(Clone)]
pub(super) struct Pilot {
    pub(super) room: String,
    url: String,
    key: String,
    secret: String,
}

impl Backend {
    pub fn provision_livekit_room_offline(&mut self, group_id: &str) -> Result<String, String> {
        let group = self.db["groups"]
            .as_array_mut()
            .and_then(|groups| groups.iter_mut().find(|group| s(group, "id") == group_id))
            .ok_or("Sombra group not found")?;
        let channels = group["channels"].as_array_mut().ok_or("Invalid channels")?;
        if let Some(existing) = channels.iter().find(|channel| channel["name"] == "LiveKit") {
            if existing["kind"] != "voice" {
                return Err("A non-voice channel already uses the name LiveKit".into());
            }
            return Ok(s(existing, "id").to_string());
        }
        let room = id();
        channels.push(json!({"id":room,"name":"LiveKit","kind":"voice"}));
        self.save()?;
        Ok(room)
    }
}

impl Pilot {
    #[cfg(test)]
    pub(super) fn fixture(room: String) -> Self {
        Self {
            room,
            url: "ws://127.0.0.1:7880".into(),
            key: "devkey".into(),
            secret: "secret".into(),
        }
    }

    pub(super) fn configured() -> Result<Option<Self>, String> {
        let Ok(room) = std::env::var("MINES_LIVEKIT_ROOM") else {
            return Ok(None);
        };
        let required = |name: &str| {
            std::env::var(name)
                .ok()
                .filter(|value| !value.trim().is_empty())
                .ok_or_else(|| format!("Missing {name}"))
        };
        let url = required("MINES_LIVEKIT_URL")?;
        let parsed = reqwest::Url::parse(&url).map_err(|_| "Invalid LiveKit URL")?;
        if parsed.host_str().is_none()
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.query().is_some()
            || parsed.fragment().is_some()
            || !(parsed.scheme() == "wss"
                || (parsed.scheme() == "ws"
                    && matches!(parsed.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))))
        {
            return Err("LiveKit requires WSS or a local WS URL".into());
        }
        Ok(Some(Self {
            room,
            url,
            key: required("MINES_LIVEKIT_KEY")?,
            secret: required("MINES_LIVEKIT_SECRET")?,
        }))
    }

    pub(super) fn ticket(&self, client: &str) -> Value {
        self.join_ticket(client, &["microphone"], 120)
    }

    pub(super) fn assistant_ticket(&self, client: &str) -> Value {
        self.join_ticket(client, &["microphone", "camera"], 15)
    }

    fn join_ticket(&self, client: &str, sources: &[&str], ttl: u64) -> Value {
        json!({"url":self.url,"token":self.sign(client, ttl,json!({
            "room":self.room,"roomJoin":true,"canSubscribe":true,
            "canPublish":true,"canPublishSources":sources,
            "canPublishData":false,"canUpdateOwnMetadata":false
        }))})
    }

    fn sign(&self, client: &str, ttl: u64, grant: Value) -> String {
        let issued = now();
        let claims = json!({
            "iss":self.key,"sub":client,"nbf":issued,"exp":issued + ttl,"video":grant
        });
        let signing_input = format!(
            "{}.{}",
            B64.encode(br#"{"alg":"HS256","typ":"JWT"}"#),
            B64.encode(claims.to_string())
        );
        let key = hmac::Key::new(hmac::HMAC_SHA256, self.secret.as_bytes());
        let signature = B64.encode(hmac::sign(&key, signing_input.as_bytes()));
        format!("{signing_input}.{signature}")
    }

    pub(super) async fn reconcile_assistant(
        &self,
        http: &reqwest::Client,
        active: impl Fn(&str) -> bool,
    ) -> bool {
        let mut endpoint = reqwest::Url::parse(&self.url).expect("validated LiveKit URL");
        let scheme = if endpoint.scheme() == "wss" {
            "https"
        } else {
            "http"
        };
        endpoint.set_scheme(scheme).expect("HTTP scheme");
        let base = endpoint.path().trim_end_matches('/').to_owned();
        endpoint.set_path(&format!(
            "{base}/twirp/livekit.RoomService/ListParticipants"
        ));
        let token = self.sign("", 15, json!({"roomAdmin":true,"room":self.room}));
        let body = json!({"room":self.room});
        let Ok(response) = http
            .post(endpoint.clone())
            .bearer_auth(&token)
            .json(&body)
            .send()
            .await
        else {
            return false;
        };
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            return response
                .json::<Value>()
                .await
                .is_ok_and(|error| error["code"] == "not_found");
        }
        let Ok(response) = response.error_for_status() else {
            return false;
        };
        let Ok(result) = response.json::<Value>().await else {
            return false;
        };
        endpoint.set_path(&format!(
            "{base}/twirp/livekit.RoomService/RemoveParticipant"
        ));
        let mut clean = true;
        for participant in super::arr(&result["participants"]) {
            let identity = s(&participant, "identity");
            if identity.starts_with(super::voice_assistant::PREFIX) && !active(identity) {
                let body = json!({"room":self.room,"identity":identity});
                clean &= http
                    .post(endpoint.clone())
                    .bearer_auth(&token)
                    .json(&body)
                    .send()
                    .await
                    .is_ok_and(|response| {
                        response.status().is_success()
                            || response.status() == reqwest::StatusCode::NOT_FOUND
                    });
            }
        }
        clean
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{extract::State, http::HeaderMap, routing::post, Json, Router};
    use std::sync::{Arc, Mutex};

    #[tokio::test]
    async fn reconciles_only_stale_service_identities_in_pilot_room() {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut pilot = Pilot::fixture("pilot".into());
        pilot.url = format!("ws://{}", listener.local_addr().unwrap());
        let removed = Arc::new(Mutex::new(Vec::new()));
        let router = Router::new()
            .route("/twirp/livekit.RoomService/ListParticipants", post(list))
            .route("/twirp/livekit.RoomService/RemoveParticipant", post(remove))
            .with_state(removed.clone());
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(2))
            .build()
            .unwrap();
        assert!(
            pilot
                .reconcile_assistant(&http, |name| name == "sombra-assistant-current")
                .await
        );
        assert_eq!(
            *removed.lock().unwrap(),
            vec![json!("sombra-assistant-stale")]
        );
        server.abort();
    }

    async fn list(headers: HeaderMap, Json(body): Json<Value>) -> Json<Value> {
        verify_room_admin(headers, &body);
        Json(
            json!({"participants":[{"identity":"human"},{"identity":"sombra-assistant-current"},{"identity":"sombra-assistant-stale"}]}),
        )
    }

    async fn remove(
        State(removed): State<Arc<Mutex<Vec<Value>>>>,
        headers: HeaderMap,
        Json(body): Json<Value>,
    ) -> Json<Value> {
        verify_room_admin(headers, &body);
        removed.lock().unwrap().push(body["identity"].clone());
        Json(json!({}))
    }

    fn verify_room_admin(headers: HeaderMap, body: &Value) {
        let token = headers["authorization"]
            .to_str()
            .unwrap()
            .strip_prefix("Bearer ")
            .unwrap();
        let (signed, sig) = token.rsplit_once('.').unwrap();
        let key = hmac::Key::new(hmac::HMAC_SHA256, b"secret");
        hmac::verify(&key, signed.as_bytes(), &B64.decode(sig).unwrap()).unwrap();
        let claims: Value =
            serde_json::from_slice(&B64.decode(signed.split('.').nth(1).unwrap()).unwrap())
                .unwrap();
        assert_eq!(claims["video"], json!({"roomAdmin":true,"room":"pilot"}));
        assert_eq!(body["room"], "pilot");
    }
}
