use super::*;
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};

const HISTORY_TTL: u64 = 7 * 24 * 60 * 60;
const STORAGE: &str = "STORAGE_UNAVAILABLE";
const FORBIDDEN: &str = "VOICE_ROOM_DIAG_FORBIDDEN";
const UNAVAILABLE: &str = "VOICE_ROOM_DIAG_UNAVAILABLE";
pub(super) const MANAGE: &str = "voice.diagnostics.manage";
pub(super) const OPS: &[&str] = &[
    "voice_room_diag_config",
    "voice_room_diag_history",
    room_diagnostics_analysis::REQUEST,
    "voice_room_diag_submit",
    "voice_room_diag_sharing",
];

fn archive_key(value: &str) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(digest::digest(&digest::SHA256, value.as_bytes()).as_ref())
}

fn files(path: &std::path::Path) -> impl Iterator<Item = std::fs::DirEntry> {
    std::fs::read_dir(path)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
}

fn received_at(entry: &std::fs::DirEntry) -> Option<u64> {
    Some(
        entry
            .metadata()
            .ok()?
            .modified()
            .ok()?
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_secs(),
    )
}

impl Backend {
    fn room_diagnostics_root(&self) -> PathBuf {
        self.path.with_extension("voice-diagnostics")
    }

    fn room_diagnostics_path(&self, room: &str) -> PathBuf {
        self.room_diagnostics_root().join(archive_key(room))
    }

    pub(super) fn prune_room_diagnostics(&self, timestamp: u64) {
        let cutoff = timestamp.saturating_sub(HISTORY_TTL);
        for room in files(&self.room_diagnostics_root()) {
            for entry in files(&room.path()) {
                if entry.path().extension().is_some_and(|ext| ext == "tmp")
                    || received_at(&entry).is_some_and(|at| at <= cutoff)
                {
                    let _ = std::fs::remove_file(entry.path());
                }
            }
        }
    }

    pub(super) fn room_diagnostics_action(
        &mut self,
        v: &Value,
        uid: &str,
        session: &str,
    ) -> Result<Value, String> {
        let op = s(v, "op");
        let room = s(v, "room");
        let groups = self.db["groups"].as_array().ok_or(FORBIDDEN)?;
        let (group_index, channel_index) = groups
            .iter()
            .enumerate()
            .find_map(|(index, group)| {
                group["channels"]
                    .as_array()?
                    .iter()
                    .position(|channel| channel["id"] == room && channel["kind"] == "voice")
                    .map(|channel| (index, channel))
            })
            .ok_or(FORBIDDEN)?;
        let group = &groups[group_index];
        let channel = &group["channels"][channel_index];
        if matches!(
            op,
            "voice_room_diag_config"
                | "voice_room_diag_history"
                | room_diagnostics_analysis::REQUEST
        ) {
            if group["id"] != v["group"] || !self.group_permission(group, uid, MANAGE) {
                return Err(FORBIDDEN.into());
            }
            if op == "voice_room_diag_history" {
                let mut history = self.room_diagnostics_history(room, s(v, "before"));
                history["analysis"] =
                    self.room_diagnostic_analysis_status(s(group, "id"), room, uid);
                return Ok(history);
            }
            if op == room_diagnostics_analysis::REQUEST {
                let group = s(group, "id").to_owned();
                return self.request_room_diagnostic_analysis(&group, room, uid, s(v, "batch"));
            }
            let enabled = v["enabled"].as_bool().ok_or(UNAVAILABLE)?;
            let allow_sombra = v["allowSombra"].as_bool().ok_or(UNAVAILABLE)?;
            let run = if !enabled {
                Value::Null
            } else if channel["diagnosticsRun"].is_string() {
                channel["diagnosticsRun"].clone()
            } else {
                json!(id())
            };
            let old_channel = channel.clone();
            let group = &mut self.db["groups"][group_index];
            group["channels"][channel_index]["diagnosticsRun"] = run.clone();
            group["channels"][channel_index]["diagnosticsAllowSombra"] = json!(allow_sombra);
            if let Err(error) = self.save() {
                self.db["groups"][group_index]["channels"][channel_index] = old_channel;
                return Err(error);
            }
            return Ok(json!({"run":run,"allowSombra":allow_sombra}));
        }

        if !arr(&group["members"]).contains(&json!(uid)) {
            return Err(FORBIDDEN.into());
        }
        let run = channel["diagnosticsRun"].as_str().ok_or(UNAVAILABLE)?;
        if v["run"] != run {
            return Err(UNAVAILABLE.into());
        }
        let timestamp = now();
        let client = s(v, "client");
        let peer_index = self
            .voice
            .iter()
            .position(|p| {
                p["client"] == client
                    && p["session"] == session
                    && p["user"] == uid
                    && p["room"] == room
                    && p["seen"].as_u64().unwrap_or(0).saturating_add(20) > timestamp
            })
            .ok_or(FORBIDDEN)?;
        if op == "voice_room_diag_sharing" {
            self.voice[peer_index]["diagnosticsStopped"] =
                json!(!v["enabled"].as_bool().ok_or(UNAVAILABLE)?);
            return Ok(json!({"ok":true}));
        }
        if self.voice[peer_index]["diagnosticsStopped"] == true {
            return Err(UNAVAILABLE.into());
        }
        let batch = uuid::Uuid::parse_str(s(v, "batch"))
            .map_err(|_| UNAVAILABLE)?
            .to_string();
        let report = voice_diagnostics::Report::validate(&v["report"])?;
        let scope = archive_key(&format!("{uid}:{client}:{run}:{batch}"));
        let path = self.room_diagnostics_path(room);
        let destination = path.join(format!("{scope}.json"));
        if destination.is_file() {
            let saved: Value =
                serde_json::from_slice(&std::fs::read(&destination).map_err(|_| STORAGE)?)
                    .map_err(|_| STORAGE)?;
            if saved["report"] != serde_json::to_value(&report).map_err(|_| STORAGE)? {
                return Err(UNAVAILABLE.into());
            }
            return Ok(json!({"ok":true}));
        }
        if self.voice[peer_index]["diagnosticsReceivedAt"]
            .as_u64()
            .is_some_and(|at| timestamp.saturating_sub(at) < 3)
        {
            return Err("VOICE_ROOM_DIAG_RETRY".into());
        }
        let user = arr(&self.db["users"])
            .into_iter()
            .find(|user| user["id"] == uid);
        let name = user.as_ref().map_or("", |user| s(user, "name"));
        let mut directory = std::fs::DirBuilder::new();
        directory.recursive(true);
        #[cfg(unix)]
        directory.mode(0o700);
        directory.create(&path).map_err(|_| STORAGE)?;
        let stem = format!("{timestamp:012}-{scope}");
        let temporary = path.join(format!("{scope}.tmp"));
        let participant = archive_key(&format!("{uid}:{client}:{run}"));
        let payload = json!({"id":stem,"run":run,"user":uid,"name":name,"participant":participant,"receivedAt":timestamp,"report":report});
        let mut options = std::fs::OpenOptions::new();
        options.create(true).truncate(true).write(true);
        #[cfg(unix)]
        options.mode(0o600);
        let mut file = options.open(&temporary).map_err(|_| STORAGE)?;
        serde_json::to_writer(&mut file, &payload).map_err(|_| STORAGE)?;
        file.set_modified(UNIX_EPOCH + std::time::Duration::from_secs(timestamp))
            .map_err(|_| STORAGE)?;
        file.sync_all().map_err(|_| STORAGE)?;
        drop(file);
        std::fs::rename(&temporary, &destination).map_err(|_| STORAGE)?;
        #[cfg(unix)]
        std::fs::File::open(&path)
            .and_then(|dir| dir.sync_all())
            .map_err(|_| STORAGE)?;
        self.voice[peer_index]["diagnosticsReceivedAt"] = json!(timestamp);
        Ok(json!({"ok":true}))
    }

    pub(super) fn room_diagnostic_batch(&self, room: &str, batch: &str) -> Option<Value> {
        let (at, scope) = batch.split_once('-')?;
        if at.len() != 12
            || scope.len() != 43
            || !scope
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            || at.parse::<u64>().ok()?.saturating_add(HISTORY_TTL) <= now()
        {
            return None;
        }
        let path = self
            .room_diagnostics_path(room)
            .join(format!("{scope}.json"));
        let batch_row: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
        (batch_row["id"] == batch).then_some(batch_row)
    }

    pub(super) fn room_diagnostics_history(&self, room: &str, before: &str) -> Value {
        let cutoff = now().saturating_sub(HISTORY_TTL);
        let mut entries = files(&self.room_diagnostics_path(room))
            .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "json"))
            .filter_map(|entry| {
                let at = received_at(&entry).filter(|at| *at > cutoff)?;
                let path = entry.path();
                let stem = path.file_stem()?.to_str()?;
                Some((format!("{at:012}-{stem}"), path))
            })
            .filter(|(id, _)| before.is_empty() || id.as_str() < before)
            .collect::<Vec<_>>();
        entries.sort_unstable_by(|(left, _), (right, _)| right.cmp(left));
        let batches = entries
            .iter()
            .filter_map(|(_, path)| {
                let batch: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
                (batch["receivedAt"].as_u64()? > cutoff).then_some(batch)
            })
            .take(31)
            .collect::<Vec<_>>();
        let next = if batches.len() > 30 {
            batches[29]["id"].as_str()
        } else {
            None
        };
        json!({"batches":batches.iter().take(30).collect::<Vec<_>>(),"next":next})
    }
}
