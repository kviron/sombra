use serde::Serialize;
use std::{sync::Mutex, time::Duration};
use tauri::ipc::Channel;
use tokio_util::sync::CancellationToken;

const MAX_FRAME: usize = 64 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Kind {
    Connected,
    Changed,
    #[serde(rename = "voice-invalidate")]
    VoiceInvalidate,
    Disconnected,
    Unsupported,
    Unauthorized,
}

#[derive(Clone, Serialize)]
pub(crate) struct StateStreamEvent {
    kind: Kind,
}

// Parse bytes, rather than decoded chunks: UTF-8 code points may cross HTTP chunks.
#[derive(Default)]
struct Parser {
    line: Vec<u8>,
    event: String,
    frame_size: usize,
}
impl Parser {
    fn push(&mut self, bytes: &[u8]) -> Result<Vec<Kind>, ()> {
        let mut events = Vec::new();
        for &byte in bytes {
            self.frame_size += 1;
            if self.frame_size > MAX_FRAME {
                return Err(());
            }
            if byte != b'\n' {
                self.line.push(byte);
                continue;
            }
            let line = std::str::from_utf8(&self.line)
                .map_err(|_| ())?
                .trim_end_matches('\r');
            if line.is_empty() {
                match self.event.as_str() {
                    "ready" => events.push(Kind::Connected),
                    "invalidate" => events.push(Kind::Changed),
                    "voice-invalidate" => events.push(Kind::VoiceInvalidate),
                    _ => {}
                }
                self.event.clear();
                self.frame_size = 0;
            } else if let Some(value) = line.strip_prefix("event:") {
                self.event = value.strip_prefix(' ').unwrap_or(value).to_owned();
            }
            self.line.clear();
        }
        Ok(events)
    }
}

struct Subscription {
    id: String,
    cancel: CancellationToken,
    channel: Channel<StateStreamEvent>,
}
#[derive(Default)]
pub(crate) struct Streams {
    active: Mutex<Option<Subscription>>,
}
impl Streams {
    // Called while holding Remote's cookie lock, so a start cannot install old credentials
    // after session invalidation. The task never locks Remote or serializes API requests.
    pub(crate) fn session_changed(&self) {
        if let Ok(mut active) = self.active.lock() {
            if let Some(subscription) = active.take() {
                subscription.cancel.cancel();
                let _ = subscription.channel.send(StateStreamEvent {
                    kind: Kind::Disconnected,
                });
            }
        }
    }

    pub(crate) fn start(
        &self,
        id: String,
        channel: Channel<StateStreamEvent>,
        client: reqwest::Client,
        endpoint: reqwest::Url,
        cookie: String,
    ) -> Result<(), String> {
        let mut active = self.active.lock().map_err(|_| "State stream unavailable")?;
        if let Some(old) = active.take() {
            old.cancel.cancel();
        }
        let cancel = CancellationToken::new();
        *active = Some(Subscription {
            id,
            cancel: cancel.clone(),
            channel: channel.clone(),
        });
        tauri::async_runtime::spawn(async move {
            let kind = tokio::select! {
                biased;
                _ = cancel.cancelled() => return,
                kind = consume(client, endpoint, cookie, &channel, &cancel) => kind,
            };
            if !cancel.is_cancelled() {
                let _ = channel.send(StateStreamEvent { kind });
            }
        });
        Ok(())
    }

    pub(crate) fn stop(&self, id: &str) -> Result<(), String> {
        let mut active = self.active.lock().map_err(|_| "State stream unavailable")?;
        if active
            .as_ref()
            .is_some_and(|subscription| subscription.id == id)
        {
            if let Some(subscription) = active.take() {
                subscription.cancel.cancel();
            }
        }
        Ok(())
    }
}
impl Drop for Streams {
    fn drop(&mut self) {
        if let Ok(active) = self.active.get_mut() {
            if let Some(subscription) = active.take() {
                subscription.cancel.cancel();
            }
        }
    }
}

pub(crate) fn client() -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(40))
        .redirect(reqwest::redirect::Policy::none())
        .build()
}

pub(crate) fn endpoint(api: &str) -> Result<reqwest::Url, String> {
    let mut url = reqwest::Url::parse(api).map_err(|_| "Invalid state stream endpoint")?;
    let local_debug = cfg!(debug_assertions) && api == "http://127.0.0.1:3847/api";
    if (url.scheme() != "https" && !local_debug)
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("State stream requires HTTPS".into());
    }
    url.set_path(&format!("{}/events", url.path().trim_end_matches('/')));
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

async fn consume(
    client: reqwest::Client,
    endpoint: reqwest::Url,
    cookie: String,
    channel: &Channel<StateStreamEvent>,
    cancel: &CancellationToken,
) -> Kind {
    let response = client
        .get(endpoint)
        .header(reqwest::header::COOKIE, cookie)
        .header(reqwest::header::ACCEPT, "text/event-stream")
        .send()
        .await;
    let Ok(mut response) = response else {
        return Kind::Disconnected;
    };
    match response.status().as_u16() {
        401 | 403 => return Kind::Unauthorized,
        404 | 405 => return Kind::Unsupported,
        200 => {}
        _ => return Kind::Disconnected,
    }
    if !response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            value
                .split(';')
                .next()
                .is_some_and(|mime| mime.trim().eq_ignore_ascii_case("text/event-stream"))
        })
    {
        return Kind::Disconnected;
    }
    let mut parser = Parser::default();
    loop {
        let Ok(Some(chunk)) = response.chunk().await else {
            return Kind::Disconnected;
        };
        let Ok(events) = parser.push(&chunk) else {
            return Kind::Disconnected;
        };
        for kind in events {
            if cancel.is_cancelled() || channel.send(StateStreamEvent { kind }).is_err() {
                return Kind::Disconnected;
            }
        }
    }
}

#[tauri::command]
pub fn start_state_events(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::remote::Remote>,
    id: String,
    channel: Channel<StateStreamEvent>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("State stream unavailable".into());
    }
    if id.is_empty() || id.len() > 128 {
        return Err("Invalid state stream id".into());
    }
    state.start_state_events(id, channel)
}

#[tauri::command]
pub fn stop_state_events(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::remote::Remote>,
    id: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("State stream unavailable".into());
    }
    state.state_events.stop(&id)
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_keeps_origin_and_removes_url_credentials_and_queries() {
        let url = endpoint("https://example.test/api?token=forbidden#fragment").unwrap();
        assert_eq!(url.as_str(), "https://example.test/api/events");
        assert!(endpoint("http://example.test/api").is_err());
        assert!(endpoint("https://user:secret@example.test/api").is_err());
    }

    #[test]
    fn stale_stop_does_not_cancel_current_and_session_change_does() {
        let streams = Streams::default();
        let cancel = CancellationToken::new();
        let received = std::sync::Arc::new(Mutex::new(Vec::new()));
        let events = received.clone();
        let channel = Channel::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(body) = body {
                events.lock().unwrap().push(body);
            }
            Ok(())
        });
        *streams.active.lock().unwrap() = Some(Subscription {
            id: "current".into(),
            cancel: cancel.clone(),
            channel,
        });
        streams.stop("stale").unwrap();
        assert!(!cancel.is_cancelled());
        streams.session_changed();
        assert!(cancel.is_cancelled());
        assert!(streams.active.lock().unwrap().is_none());
        assert_eq!(
            *received.lock().unwrap(),
            vec![r#"{"kind":"disconnected"}"#]
        );
        streams.session_changed();
        assert_eq!(received.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn http_statuses_and_ready_eof_are_classified() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let _ = rustls::crypto::ring::default_provider().install_default();
        for (status, body, expected, expected_events) in [
            (401, "", Kind::Unauthorized, vec![]),
            (403, "", Kind::Unauthorized, vec![]),
            (404, "", Kind::Unsupported, vec![]),
            (405, "", Kind::Unsupported, vec![]),
            (500, "", Kind::Disconnected, vec![]),
            (
                200,
                ": ping\n\nevent: ready\ndata: {}\n\nevent: invalidate\ndata: {}\n\n",
                Kind::Disconnected,
                vec!["connected", "changed"],
            ),
            (200, ": ping\n\n", Kind::Disconnected, vec![]),
        ] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let address = listener.local_addr().unwrap();
            let server = tokio::spawn(async move {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = vec![0; 8192];
                let count = socket.read(&mut request).await.unwrap();
                let request = String::from_utf8_lossy(&request[..count]);
                assert!(request.contains("mines_session=test-only"));
                let response = format!("HTTP/1.1 {status} Test\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                socket.write_all(response.as_bytes()).await.unwrap();
            });
            let received = std::sync::Arc::new(Mutex::new(Vec::new()));
            let events = received.clone();
            let channel = Channel::new(move |body| {
                if let tauri::ipc::InvokeResponseBody::Json(body) = body {
                    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
                    events
                        .lock()
                        .unwrap()
                        .push(value["kind"].as_str().unwrap().to_owned());
                }
                Ok(())
            });
            assert_eq!(
                consume(
                    client().unwrap(),
                    format!("http://{address}/api/events").parse().unwrap(),
                    "mines_session=test-only".into(),
                    &channel,
                    &CancellationToken::new()
                )
                .await,
                expected
            );
            assert_eq!(*received.lock().unwrap(), expected_events);
            server.await.unwrap();
        }
    }

    #[tokio::test]
    async fn session_change_closes_idle_http_stream_promptly() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let _ = rustls::crypto::ring::default_provider().install_default();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (ready, received) = tokio::sync::oneshot::channel();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = vec![0; 8192];
            socket.read(&mut request).await.unwrap();
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\nevent: ready\ndata: {}\n\n").await.unwrap();
            ready.send(()).unwrap();
            assert_eq!(socket.read(&mut request).await.unwrap(), 0);
        });
        let streams = Streams::default();
        streams
            .start(
                "idle".into(),
                Channel::new(|_| Ok(())),
                client().unwrap(),
                format!("http://{address}/api/events").parse().unwrap(),
                "mines_session=test-only".into(),
            )
            .unwrap();
        tokio::time::timeout(Duration::from_secs(2), received)
            .await
            .unwrap()
            .unwrap();
        streams.session_changed();
        tokio::time::timeout(Duration::from_secs(2), server)
            .await
            .unwrap()
            .unwrap();
    }

    #[test]
    fn split_utf8_crlf_and_multiple_frames() {
        let input = ": keepalive\r\nevent: ready\r\ndata: {\"note\":\"привет\"}\r\n\r\nevent: invalidate\ndata: {}\n\n";
        let mut parser = Parser::default();
        let mut events = Vec::new();
        for byte in input.as_bytes() {
            events.extend(parser.push(&[*byte]).unwrap());
        }
        assert_eq!(events, vec![Kind::Connected, Kind::Changed]);
    }

    #[test]
    fn voice_wake_has_its_own_channel_kind() {
        let mut parser = Parser::default();
        let input = b"event: voice-invalidate\ndata: {}\n\nevent: invalidate\ndata: {}\n\n";
        assert_eq!(
            parser.push(input).unwrap(),
            vec![Kind::VoiceInvalidate, Kind::Changed]
        );
        assert_eq!(
            serde_json::to_value(StateStreamEvent {
                kind: Kind::VoiceInvalidate
            })
            .unwrap(),
            serde_json::json!({"kind":"voice-invalidate"})
        );
    }

    #[test]
    fn incomplete_unknown_and_comments_do_not_connect() {
        let mut parser = Parser::default();
        assert!(parser
            .push(b": ready\n\nevent: other\ndata: ready\n\nevent: ready\n")
            .unwrap()
            .is_empty());
        assert_eq!(parser.push(b"data: {}\n\n").unwrap(), vec![Kind::Connected]);
    }

    #[test]
    fn limits_line_and_frame_even_with_short_lines() {
        assert!(Parser::default().push(&vec![b'x'; MAX_FRAME + 1]).is_err());
        let mut parser = Parser::default();
        for _ in 0..MAX_FRAME / 2 {
            parser.push(b":\n").unwrap();
        }
        assert!(parser.push(b":\n").is_err());
    }

    #[test]
    fn invalid_utf8_is_rejected_only_once_line_completes() {
        let mut parser = Parser::default();
        assert!(parser.push(&[0xff]).unwrap().is_empty());
        assert!(parser.push(b"\n").is_err());
    }
}
