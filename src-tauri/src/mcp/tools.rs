use super::{Runtime, Trace};
use rmcp::{
    handler::server::{router::tool::ToolRouter, wrapper::Parameters},
    model::{CallToolResult, Implementation, ServerCapabilities, ServerConfig},
    schemars, tool, tool_handler, tool_router, ServerHandler,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Instant,
};

#[derive(Clone)]
pub struct SombraTools {
    runtime: Arc<Runtime>,
    diagnostics_dir: PathBuf,
    tool_router: ToolRouter<Self>,
}

impl SombraTools {
    pub fn new(runtime: Arc<Runtime>, diagnostics_dir: PathBuf) -> Self {
        Self {
            runtime,
            diagnostics_dir,
            tool_router: Self::tool_router(),
        }
    }

    async fn desktop(
        &self,
        operation: &'static str,
        arguments: Value,
        mutation: bool,
    ) -> CallToolResult {
        let started = Instant::now();
        let result = self.runtime.desktop(operation, arguments, mutation).await;
        super::record(
            &self.runtime.tool_calls,
            operation,
            started.elapsed(),
            result.is_ok(),
        );
        match result {
            Ok(value) => CallToolResult::structured(value),
            Err(code) => tool_error(&code),
        }
    }
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Room {
    #[schemars(length(min = 1, max = 128))]
    room_id: String,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CurrentCall {
    call_id: String,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Controls {
    call_id: String,
    muted: Option<bool>,
    deaf: Option<bool>,
    camera: Option<bool>,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
enum AudioSettingName {
    Mic,
    Speaker,
    Noise,
    Echo,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(untagged)]
enum AudioSettingValue {
    Text(String),
    Enabled(bool),
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AudioSetting {
    call_id: Option<String>,
    setting: AudioSettingName,
    value: AudioSettingValue,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
enum IceProfile {
    Stun,
    TurnUdp,
    TurnTcp,
    TurnTls,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct IceCheck {
    profile: IceProfile,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
enum ProbeTarget {
    ActiveCall,
    NextJoin,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProbeStart {
    target: ProbeTarget,
    #[schemars(range(min = 1, max = 120))]
    duration_seconds: Option<u8>,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProbeId {
    probe_id: String,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
enum ProbeMarkKind {
    SpeechStarted,
    SpeechEnded,
    CameraOn,
    CameraOff,
    VpnChanged,
    Heard,
    NotHeard,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProbeMark {
    probe_id: String,
    event: ProbeMarkKind,
}

#[derive(Default, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct Page {
    cursor: Option<u32>,
    #[schemars(range(min = 1, max = 100))]
    limit: Option<u8>,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProbeRead {
    probe_id: String,
    cursor: Option<u32>,
    #[schemars(range(min = 1, max = 100))]
    limit: Option<u8>,
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct DiagnosticsQuery {
    /// Include events at or after this Unix timestamp in seconds.
    since: Option<u64>,
    #[schemars(range(min = 1, max = 100))]
    limit: Option<u8>,
}

#[tool_router]
impl SombraTools {
    #[tool(
        description = "Read the running Sombra client version, account readiness and voice call ID.",
        annotations(read_only_hint = true)
    )]
    async fn client_status(&self) -> CallToolResult {
        self.desktop("client_status", json!({}), false).await
    }

    #[tool(
        description = "List voice rooms visible to the currently signed-in Sombra account.",
        annotations(read_only_hint = true)
    )]
    async fn voice_list_rooms(&self) -> CallToolResult {
        self.desktop("voice_list_rooms", json!({}), false).await
    }

    #[tool(
        description = "Join a listed voice room with camera off. An existing call in another room must be left first.",
        annotations(destructive_hint = false, idempotent_hint = true)
    )]
    async fn voice_join(&self, Parameters(input): Parameters<Room>) -> CallToolResult {
        self.desktop("voice_join", json!(input), true).await
    }

    #[tool(
        description = "Leave the specified active voice call. Read callId from voice_get_state.",
        annotations(destructive_hint = false, idempotent_hint = true)
    )]
    async fn voice_leave(&self, Parameters(input): Parameters<CurrentCall>) -> CallToolResult {
        self.desktop("voice_leave", json!(input), true).await
    }

    #[tool(
        description = "Read call ID, devices, audio processing settings, microphone, deafen and camera state.",
        annotations(read_only_hint = true)
    )]
    async fn voice_get_state(&self) -> CallToolResult {
        self.desktop("voice_get_state", json!({}), false).await
    }

    #[tool(
        description = "List audio inputs and outputs and cameras already visible to the app, without requesting permissions.",
        annotations(read_only_hint = true)
    )]
    async fn voice_list_devices(&self) -> CallToolResult {
        self.desktop("voice_list_devices", json!({}), false).await
    }

    #[tool(
        description = "Set the specified microphone, deafen and camera states on callId. Camera activation requires local permission.",
        annotations(destructive_hint = false, idempotent_hint = true)
    )]
    async fn voice_set_controls(&self, Parameters(input): Parameters<Controls>) -> CallToolResult {
        self.desktop("voice_set_controls", json!(input), true).await
    }

    #[tool(
        description = "Set one saved audio preference: mic/speaker device ID (empty means system default), noise (off/standard/enhanced) or echo (boolean). Provide callId when in a call.",
        annotations(destructive_hint = false, idempotent_hint = true)
    )]
    async fn voice_set_audio_setting(
        &self,
        Parameters(input): Parameters<AudioSetting>,
    ) -> CallToolResult {
        self.desktop("voice_set_audio_setting", json!(input), true)
            .await
    }

    #[tool(
        description = "Read sanitized audio RTP, selected ICE route and track state from the current WebRTC call.",
        annotations(read_only_hint = true)
    )]
    async fn voice_get_stats(&self) -> CallToolResult {
        self.desktop("voice_get_stats", json!({}), false).await
    }

    #[tool(
        description = "Gather ICE candidates for a configured STUN or TURN profile without changing the active call or capturing the microphone.",
        annotations(read_only_hint = true)
    )]
    async fn voice_ice_check(&self, Parameters(input): Parameters<IceCheck>) -> CallToolResult {
        self.desktop("voice_ice_check", json!(input), false).await
    }

    #[tool(
        description = "Start a bounded voice measurement for an active call or arm it before the next microphone capture.",
        annotations(destructive_hint = false)
    )]
    async fn voice_probe_start(&self, Parameters(input): Parameters<ProbeStart>) -> CallToolResult {
        if input
            .duration_seconds
            .is_some_and(|seconds| !(1..=120).contains(&seconds))
        {
            return tool_error("invalid_duration");
        }
        self.desktop("voice_probe_start", json!(input), true).await
    }

    #[tool(
        description = "Read one page of the probe timeline and the next cursor.",
        annotations(read_only_hint = true)
    )]
    async fn voice_probe_read(&self, Parameters(input): Parameters<ProbeRead>) -> CallToolResult {
        self.desktop("voice_probe_read", json!(input), false).await
    }

    #[tool(
        description = "Add a fixed marker to a probe, for example to confirm audibility or mark a VPN change.",
        annotations(destructive_hint = false)
    )]
    async fn voice_probe_mark(&self, Parameters(input): Parameters<ProbeMark>) -> CallToolResult {
        self.desktop("voice_probe_mark", json!(input), true).await
    }

    #[tool(
        description = "Stop sampling and retain the last probe timeline until the next probe or MCP shutdown.",
        annotations(destructive_hint = false, idempotent_hint = true)
    )]
    async fn voice_probe_stop(&self, Parameters(input): Parameters<ProbeId>) -> CallToolResult {
        self.desktop("voice_probe_stop", json!(input), true).await
    }

    #[tool(
        description = "Read the newest redacted entries in the existing desktop diagnostics journal.",
        annotations(read_only_hint = true)
    )]
    async fn diagnostics_read(
        &self,
        Parameters(query): Parameters<DiagnosticsQuery>,
    ) -> CallToolResult {
        let started = Instant::now();
        let directory = self.diagnostics_dir.clone();
        let result = tokio::task::spawn_blocking(move || {
            sombra_core::diagnostic_file::read_recent(
                &directory,
                sombra_core::diagnostic_file::now(),
            )
        })
        .await;
        let reply = match result {
            Ok(Ok(mut entries)) => {
                entries.retain(|entry| query.since.is_none_or(|since| entry.timestamp() >= since));
                entries.sort_by_key(|entry| std::cmp::Reverse(entry.timestamp()));
                entries.truncate(page_limit(query.limit));
                CallToolResult::structured(json!({"entries": entries}))
            }
            _ => tool_error("diagnostics_unavailable"),
        };
        super::record(
            &self.runtime.tool_calls,
            "diagnostics_read",
            started.elapsed(),
            reply.is_error != Some(true),
        );
        reply
    }

    #[tool(
        description = "Read recent API operation names, durations and outcomes by cursor. Payloads and credentials are excluded.",
        annotations(read_only_hint = true)
    )]
    async fn api_calls_read(&self, Parameters(page): Parameters<Page>) -> CallToolResult {
        trace_page(&self.runtime.api_calls, page)
    }

    #[tool(
        description = "Read the audit trail of MCP tool calls by cursor.",
        annotations(read_only_hint = true)
    )]
    async fn mcp_calls_read(&self, Parameters(page): Parameters<Page>) -> CallToolResult {
        trace_page(&self.runtime.tool_calls, page)
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for SombraTools {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build()).with_server_info(
            Implementation::new("sombra-desktop", env!("CARGO_PKG_VERSION")),
        )
    }
}

fn page_limit(limit: Option<u8>) -> usize {
    usize::from(limit.unwrap_or(50).clamp(1, 100))
}

fn trace_page(trace: &Mutex<Trace>, page: Page) -> CallToolResult {
    let Ok(trace) = trace.lock() else {
        return tool_error("trace_unavailable");
    };
    let cursor = u64::from(page.cursor.unwrap_or(0));
    let entries: Vec<_> = trace
        .entries
        .iter()
        .filter(|entry| entry.seq > cursor)
        .take(page_limit(page.limit))
        .collect();
    CallToolResult::structured(json!({
        "entries": entries,
        "nextCursor": entries.last().map_or(cursor, |entry| entry.seq),
        "cursorExpired": trace.entries.front().is_some_and(|entry| entry.seq > cursor.saturating_add(1)),
    }))
}

fn tool_error(code: &str) -> CallToolResult {
    CallToolResult::structured_error(json!({"code": code}))
}
