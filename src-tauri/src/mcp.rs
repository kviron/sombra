mod tools;

use axum::{
    extract::{Request, State},
    http::{header, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    Router,
};
use rmcp::transport::streamable_http_server::{
    session::never::NeverSessionManager, StreamableHttpServerConfig, StreamableHttpService,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{HashMap, VecDeque},
    net::Ipv4Addr,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{ipc::Channel, Manager, WebviewWindow};
use tokio::sync::{oneshot, Semaphore};
use tokio_util::sync::CancellationToken;

#[derive(Clone, Serialize)]
pub struct DesktopRequest {
    id: u32,
    instance: String,
    name: &'static str,
    arguments: Value,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DesktopReply {
    Success { data: Value },
    Failure { code: String },
}

#[derive(Clone, Serialize)]
pub struct Connection {
    url: String,
    token: String,
}

struct Subscription {
    id: String,
    channel: Channel<DesktopRequest>,
}

#[derive(Default)]
struct DesktopState {
    subscription: Option<Subscription>,
    server: Option<Arc<Runtime>>,
}

#[derive(Default)]
pub struct McpState(Mutex<DesktopState>);

impl McpState {
    pub fn current(&self) -> Option<Arc<Runtime>> {
        self.0.lock().ok()?.server.clone()
    }

    pub fn stop(&self) {
        if let Ok(mut state) = self.0.lock() {
            stop_server(&mut state);
        }
    }
}

fn stop_server(state: &mut DesktopState) {
    if let Some(server) = state.server.take() {
        server.cancel.cancel();
        if let Some(subscription) = &state.subscription {
            let _ = subscription.channel.send(DesktopRequest {
                id: 0,
                instance: server.instance.clone(),
                name: "disabled",
                arguments: Value::Null,
            });
        }
    }
}

#[derive(Default)]
struct RequestQueue {
    next_id: u32,
    pending: HashMap<u32, (bool, oneshot::Sender<DesktopReply>)>,
}

pub struct Runtime {
    connection: Connection,
    instance: String,
    cancel: CancellationToken,
    channel: Channel<DesktopRequest>,
    queue: Mutex<RequestQueue>,
    capacity: Semaphore,
    mutations: Semaphore,
    api_calls: Mutex<Trace>,
    tool_calls: Mutex<Trace>,
}

impl Runtime {
    pub fn record_api(&self, name: &'static str, elapsed: Duration, success: bool) {
        if !self.cancel.is_cancelled() {
            record(&self.api_calls, name, elapsed, success);
        }
    }

    async fn desktop(
        &self,
        name: &'static str,
        arguments: Value,
        mutation: bool,
    ) -> Result<Value, String> {
        let _slot = self.capacity.try_acquire().map_err(|_| "busy")?;
        let _mutation = if mutation {
            Some(self.mutations.try_acquire().map_err(|_| "busy")?)
        } else {
            None
        };
        let (reply, result) = oneshot::channel();
        let id = {
            let mut queue = self.queue.lock().map_err(|_| "desktop_unavailable")?;
            queue.next_id = queue.next_id.checked_add(1).ok_or("desktop_unavailable")?;
            let id = queue.next_id;
            queue.pending.insert(id, (false, reply));
            id
        };
        // Remove pending requests even when the HTTP client disconnects.
        let _pending = PendingRequest {
            id,
            queue: &self.queue,
        };
        if self.cancel.is_cancelled() {
            return Err("disabled".into());
        }
        self.channel
            .send(DesktopRequest {
                id,
                instance: self.instance.clone(),
                name,
                arguments,
            })
            .map_err(|_| "desktop_unavailable")?;
        tokio::select! {
            biased;
            () = self.cancel.cancelled() => Err("disabled".into()),
            reply = tokio::time::timeout(Duration::from_secs(40), result) => match reply {
                Ok(Ok(DesktopReply::Success { data })) => Ok(data),
                Ok(Ok(DesktopReply::Failure { code })) => Err(code),
                Ok(Err(_)) => Err("desktop_unavailable".into()),
                Err(_) => Err("timed_out".into()),
            }
        }
    }
}

struct PendingRequest<'a> {
    id: u32,
    queue: &'a Mutex<RequestQueue>,
}

impl Drop for PendingRequest<'_> {
    fn drop(&mut self) {
        if let Ok(mut queue) = self.queue.lock() {
            queue.pending.remove(&self.id);
        }
    }
}

const TRACE_CAPACITY: usize = 512;

#[derive(Clone, Serialize)]
struct TraceEntry {
    seq: u64,
    time: u64,
    operation: &'static str,
    duration_ms: u64,
    success: bool,
}

#[derive(Default)]
struct Trace {
    seq: u64,
    entries: VecDeque<TraceEntry>,
}

fn record(trace: &Mutex<Trace>, operation: &'static str, elapsed: Duration, success: bool) {
    let Ok(mut trace) = trace.lock() else { return };
    trace.seq += 1;
    let seq = trace.seq;
    if trace.entries.len() == TRACE_CAPACITY {
        trace.entries.pop_front();
    }
    trace.entries.push_back(TraceEntry {
        seq,
        time: sombra_core::diagnostic_file::now(),
        operation,
        duration_ms: elapsed.as_millis() as u64,
        success,
    });
}

fn main_window(window: &WebviewWindow) -> Result<(), &'static str> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("invalid_window")
    }
}

#[tauri::command]
pub fn mcp_subscribe(
    window: WebviewWindow,
    state: tauri::State<'_, McpState>,
    id: String,
    channel: Channel<DesktopRequest>,
) -> Result<(), &'static str> {
    main_window(&window)?;
    let mut state = state.0.lock().map_err(|_| "desktop_unavailable")?;
    stop_server(&mut state);
    state.subscription = Some(Subscription { id, channel });
    Ok(())
}

#[tauri::command]
pub fn mcp_unsubscribe(
    window: WebviewWindow,
    state: tauri::State<'_, McpState>,
    id: String,
) -> Result<(), &'static str> {
    main_window(&window)?;
    let mut state = state.0.lock().map_err(|_| "desktop_unavailable")?;
    if state
        .subscription
        .as_ref()
        .is_some_and(|subscription| subscription.id == id)
    {
        stop_server(&mut state);
        state.subscription = None;
    }
    Ok(())
}

#[tauri::command]
pub fn mcp_status(
    window: WebviewWindow,
    state: tauri::State<'_, McpState>,
) -> Result<Option<Connection>, &'static str> {
    main_window(&window)?;
    Ok(state.current().map(|server| server.connection.clone()))
}

#[tauri::command]
pub async fn mcp_set_enabled(
    window: WebviewWindow,
    state: tauri::State<'_, McpState>,
    enabled: bool,
) -> Result<Option<Connection>, String> {
    main_window(&window)?;
    if !enabled {
        state.stop();
        return Ok(None);
    }
    let mut state = state.0.lock().map_err(|_| "desktop_unavailable")?;
    if let Some(server) = &state.server {
        return Ok(Some(server.connection.clone()));
    }
    let subscription = state.subscription.as_ref().ok_or("desktop_unavailable")?;
    let socket =
        std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|_| "bind_failed")?;
    socket.set_nonblocking(true).map_err(|_| "bind_failed")?;
    let listener = tokio::net::TcpListener::from_std(socket).map_err(|_| "bind_failed")?;
    let host = listener
        .local_addr()
        .map_err(|_| "bind_failed")?
        .to_string();
    let diagnostics_dir = window
        .path()
        .app_data_dir()
        .map_err(|_| "desktop_unavailable")?;
    let runtime = Arc::new(Runtime {
        connection: Connection {
            url: format!("http://{host}/mcp"),
            token: uuid::Uuid::new_v4().simple().to_string(),
        },
        instance: uuid::Uuid::new_v4().simple().to_string(),
        cancel: CancellationToken::new(),
        channel: subscription.channel.clone(),
        queue: Mutex::default(),
        capacity: Semaphore::new(8),
        mutations: Semaphore::new(1),
        api_calls: Mutex::default(),
        tool_calls: Mutex::default(),
    });
    let connection = runtime.connection.clone();
    let tools = tools::SombraTools::new(runtime.clone(), diagnostics_dir);
    let app = router(tools, &host, &connection.token, runtime.cancel.clone());
    let cancel = runtime.cancel.clone();
    tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(cancel.clone().cancelled_owned())
            .await;
        cancel.cancel();
    });
    state.server = Some(runtime);
    Ok(Some(connection))
}

fn router(tools: tools::SombraTools, host: &str, token: &str, cancel: CancellationToken) -> Router {
    let config = StreamableHttpServerConfig::default()
        .with_legacy_session_mode(false)
        .with_json_response(true)
        .with_allowed_hosts([host.to_owned()])
        .enforce_origin_validation()
        .with_max_request_body_bytes(16 * 1024)
        .with_cancellation_token(cancel);
    let service = StreamableHttpService::new(
        move || Ok(tools.clone()),
        Arc::new(NeverSessionManager::default()),
        config,
    );
    Router::new()
        .route_service("/mcp", service)
        .layer(middleware::from_fn_with_state(
            Arc::<str>::from(format!("Bearer {token}")),
            authorize,
        ))
}

async fn authorize(State(expected): State<Arc<str>>, request: Request, next: Next) -> Response {
    use ring::hmac;
    let supplied = request
        .headers()
        .get(header::AUTHORIZATION)
        .map(|value| value.as_bytes())
        .unwrap_or_default();
    let key = hmac::Key::new(hmac::HMAC_SHA256, expected.as_bytes());
    let tag = hmac::sign(&key, expected.as_bytes());
    if hmac::verify(&key, supplied, tag.as_ref()).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            [(header::WWW_AUTHENTICATE, "Bearer")],
        )
            .into_response();
    }
    next.run(request).await
}

#[tauri::command]
pub fn mcp_claim(
    window: WebviewWindow,
    state: tauri::State<'_, McpState>,
    id: u32,
    instance: String,
) -> bool {
    if main_window(&window).is_err() {
        return false;
    }
    let Some(runtime) = state.current().filter(|server| server.instance == instance) else {
        return false;
    };
    let Ok(mut queue) = runtime.queue.lock() else {
        return false;
    };
    let Some((claimed, _)) = queue.pending.get_mut(&id) else {
        return false;
    };
    !std::mem::replace(claimed, true)
}

#[tauri::command]
pub fn mcp_reply(
    window: WebviewWindow,
    state: tauri::State<'_, McpState>,
    id: u32,
    instance: String,
    reply: DesktopReply,
) {
    if main_window(&window).is_err() {
        return;
    }
    let Some(runtime) = state.current().filter(|server| server.instance == instance) else {
        return;
    };
    let Ok(mut queue) = runtime.queue.lock() else {
        return;
    };
    if let Some((true, send)) = queue.pending.remove(&id) {
        let _ = send.send(reply);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::ipc::InvokeResponseBody;

    #[tokio::test]
    async fn streamable_http_authenticates_lists_and_dispatches_tools() {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let host = listener.local_addr().unwrap().to_string();
        let token = "test-token";
        let (send, mut receive) = tokio::sync::mpsc::unbounded_channel();
        let runtime = Arc::new(Runtime {
            connection: Connection {
                url: format!("http://{host}/mcp"),
                token: token.into(),
            },
            instance: "test-instance".into(),
            cancel: CancellationToken::new(),
            channel: Channel::new(move |body| {
                send.send(body).unwrap();
                Ok(())
            }),
            queue: Mutex::default(),
            capacity: Semaphore::new(8),
            mutations: Semaphore::new(1),
            api_calls: Mutex::default(),
            tool_calls: Mutex::default(),
        });
        let tools = tools::SombraTools::new(runtime.clone(), std::env::temp_dir());
        let app = router(tools, &host, token, runtime.cancel.clone());
        let cancel = runtime.cancel.clone();
        let server = tokio::spawn(async move {
            axum::serve(listener, app)
                .with_graceful_shutdown(cancel.cancelled_owned())
                .await
                .unwrap();
        });
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let rpc = |id, method, params: Value| {
            http.post(&runtime.connection.url)
                .header("Accept", "application/json, text/event-stream")
                .json(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}))
        };
        let init = json!({"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}});
        assert_eq!(
            rpc(1, "initialize", init.clone())
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        let forbidden = rpc(1, "initialize", init.clone())
            .bearer_auth(token)
            .header("Origin", "https://example.com")
            .send()
            .await
            .unwrap();
        assert!(!forbidden.status().is_success());
        let forbidden = rpc(1, "initialize", init.clone())
            .bearer_auth(token)
            .header("Host", "example.com")
            .send()
            .await
            .unwrap();
        assert!(!forbidden.status().is_success());
        let result: Value = rpc(1, "initialize", init)
            .bearer_auth(token)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(result["result"]["serverInfo"]["name"], "sombra-desktop");
        let version = result["result"]["protocolVersion"]
            .as_str()
            .unwrap()
            .to_owned();
        let list: Value = rpc(2, "tools/list", json!({}))
            .bearer_auth(token)
            .header("MCP-Protocol-Version", &version)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .any(|tool| tool["name"] == "voice_probe_start"));
        let pending = rpc(
            3,
            "tools/call",
            json!({"name":"client_status","arguments":{}}),
        )
        .bearer_auth(token)
        .header("MCP-Protocol-Version", &version);
        let pending =
            tokio::spawn(
                async move { pending.send().await.unwrap().json::<Value>().await.unwrap() },
            );
        let body = tokio::time::timeout(Duration::from_secs(5), receive.recv())
            .await
            .unwrap()
            .unwrap();
        let InvokeResponseBody::Json(body) = body else {
            panic!("expected JSON IPC request")
        };
        let request: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(request["name"], "client_status");
        let id = request["id"].as_u64().unwrap() as u32;
        let (_, respond) = runtime.queue.lock().unwrap().pending.remove(&id).unwrap();
        respond
            .send(DesktopReply::Success {
                data: json!({"signedIn": true}),
            })
            .unwrap_or_else(|_| panic!("tool lost reply"));
        let result = pending.await.unwrap();
        assert_eq!(result["result"]["structuredContent"]["signedIn"], true);

        let pending = rpc(
            4,
            "tools/call",
            json!({"name":"client_status","arguments":{}}),
        )
        .bearer_auth(token)
        .header("MCP-Protocol-Version", &version);
        let pending = tokio::spawn(async move { pending.send().await });
        tokio::time::timeout(Duration::from_secs(5), receive.recv())
            .await
            .unwrap()
            .unwrap();
        runtime.cancel.cancel();
        let _ = pending.await.unwrap();
        tokio::time::timeout(Duration::from_secs(5), server)
            .await
            .unwrap()
            .unwrap();
        assert!(runtime.queue.lock().unwrap().pending.is_empty());
        assert!(rpc(5, "tools/list", json!({}))
            .bearer_auth(token)
            .send()
            .await
            .is_err());
    }
}
