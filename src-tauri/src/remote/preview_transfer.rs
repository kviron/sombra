//! One cancellable HTTP reader per image lease. No state outside the originating WebView.
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::ipc::Channel;
use tokio_util::sync::CancellationToken;

const MAX_ACTIVE: usize = 16;
// Existing attachment API returns base64 within a JSON envelope; its decoded media limit is 10 MiB.
const MAX_IMAGE_RESPONSE: usize = 16 * 1024 * 1024;
type Key = (String, uuid::Uuid);

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Event {
    Started,
    Progress {
        received: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        total: Option<u64>,
    },
}

#[derive(Default)]
pub(super) struct Registry(Mutex<HashMap<Key, CancellationToken>>);

pub(super) struct Job<'a> {
    registry: &'a Registry,
    key: Key,
    token: CancellationToken,
}

impl Registry {
    pub(super) fn start(&self, window: &str, id: uuid::Uuid) -> Result<Job<'_>, String> {
        let key = (window.to_owned(), id);
        let mut jobs = self.0.lock().map_err(|_| "Image transfer unavailable")?;
        if jobs.len() >= MAX_ACTIVE || jobs.contains_key(&key) {
            return Err("Image transfer unavailable".into());
        }
        let token = CancellationToken::new();
        jobs.insert(key.clone(), token.clone());
        Ok(Job { registry: self, key, token })
    }

    pub(super) fn cancel(&self, window: &str, id: uuid::Uuid) {
        if let Ok(jobs) = self.0.lock() {
            if let Some(token) = jobs.get(&(window.to_owned(), id)) {
                token.cancel();
            }
        }
    }
}

impl Job<'_> {
    pub(super) async fn cancelled(&self) {
        self.token.cancelled().await;
    }
}

impl Drop for Job<'_> {
    fn drop(&mut self) {
        if let Ok(mut jobs) = self.registry.0.lock() {
            jobs.remove(&self.key);
        }
    }
}

pub(super) enum ReadError {
    Timeout,
    Invalid,
}

impl From<reqwest::Error> for ReadError {
    fn from(error: reqwest::Error) -> Self {
        if error.is_timeout() { Self::Timeout } else { Self::Invalid }
    }
}

pub(super) async fn read_json(
    mut response: reqwest::Response,
    progress: &Channel<Event>,
) -> Result<Value, ReadError> {
    // reqwest reports the body size after decoder selection, or None for unknown/decoded streams.
    let total = response.content_length().filter(|size| *size > 0);
    if total.is_some_and(|size| size > MAX_IMAGE_RESPONSE as u64) {
        return Err(ReadError::Invalid);
    }
    let mut body = Vec::new();
    let mut last_report: Option<Instant> = None;
    while let Some(chunk) = response.chunk().await? {
        if chunk.len() > MAX_IMAGE_RESPONSE - body.len() {
            return Err(ReadError::Invalid);
        }
        body.extend_from_slice(&chunk);
        let received = body.len() as u64;
        if last_report.is_none_or(|last| last.elapsed() >= Duration::from_millis(60))
            || total == Some(received)
        {
            last_report = Some(Instant::now());
            let _ = progress.send(Event::Progress { received, total: total.filter(|size| *size >= received) });
        }
    }
    serde_json::from_slice(&body).map_err(|_| ReadError::Invalid)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cancellation_is_local_to_window_and_job_and_releases_the_key() {
        let registry = Registry::default();
        let id = uuid::Uuid::new_v4();
        let first = registry.start("main", id).unwrap();
        let second = registry.start("other", id).unwrap();
        let third = registry.start("main", uuid::Uuid::new_v4()).unwrap();
        assert!(registry.start("main", id).is_err());
        registry.cancel("other", id);
        second.cancelled().await;
        assert!(!first.token.is_cancelled() && !third.token.is_cancelled());
        registry.cancel("main", id);
        first.cancelled().await;
        drop(first);
        let next = registry.start("main", id).unwrap();
        assert!(!next.token.is_cancelled());
    }
}
