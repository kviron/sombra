use serde::Serialize;
use sombra_core::backend::diagnostics::operation;
use std::{
    collections::VecDeque,
    sync::Mutex,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

const LIMIT: usize = 200;

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
enum Outcome {
    Pending,
    Success,
    Failed,
    Cancelled,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NetworkEntry {
    id: u64,
    time: u64,
    operation: &'static str,
    status: Option<u16>,
    duration_ms: Option<u64>,
    outcome: Outcome,
}

#[derive(Default)]
pub(crate) struct NetworkJournal(Mutex<(u64, VecDeque<NetworkEntry>)>);

impl NetworkJournal {
    pub(crate) fn start(&self, name: &str) -> RequestTrace<'_> {
        let id = self.0.lock().ok().map(|mut state| {
            state.0 += 1;
            let id = state.0;
            let rows = &mut state.1;
            if rows.len() == LIMIT {
                rows.pop_back();
            }
            rows.push_front(NetworkEntry {
                id,
                time: SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as u64,
                operation: operation(name),
                status: None,
                duration_ms: None,
                outcome: Outcome::Pending,
            });
            id
        });
        RequestTrace {
            journal: self,
            id,
            started: Instant::now(),
            status: None,
            outcome: Outcome::Cancelled,
        }
    }

    pub(crate) fn entries(&self) -> Vec<NetworkEntry> {
        self.0
            .lock()
            .map(|state| state.1.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub(crate) fn clear(&self) {
        if let Ok(mut state) = self.0.lock() {
            state.1.clear();
        }
    }
}

pub(crate) struct RequestTrace<'a> {
    journal: &'a NetworkJournal,
    id: Option<u64>,
    started: Instant,
    pub(crate) status: Option<u16>,
    outcome: Outcome,
}

impl RequestTrace<'_> {
    pub(crate) fn finish(&mut self, success: bool) {
        self.outcome = if success {
            Outcome::Success
        } else {
            Outcome::Failed
        };
    }
}

impl Drop for RequestTrace<'_> {
    fn drop(&mut self) {
        if let (Some(id), Ok(mut state)) = (self.id, self.journal.0.lock()) {
            if let Some(row) = state.1.iter_mut().find(|row| row.id == id) {
                row.status = self.status;
                row.duration_ms = Some(self.started.elapsed().as_millis() as u64);
                row.outcome = self.outcome;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::to_value;

    #[test]
    fn network_journal_is_bounded_and_cleared_requests_stay_cleared() {
        let journal = NetworkJournal::default();
        let old = journal.start("unknown-private-value");
        assert_eq!(
            to_value(journal.entries()).unwrap()[0]["operation"],
            "unknown"
        );
        journal.clear();
        drop(old);
        assert!(journal.entries().is_empty());

        for _ in 0..=LIMIT {
            let mut trace = journal.start("state");
            trace.status = Some(200);
            trace.finish(true);
        }
        let rows = journal.entries();
        assert_eq!(rows.len(), LIMIT);
        assert!(rows[0].id > rows[LIMIT - 1].id);
        let latest = to_value(&rows[0]).unwrap();
        assert_eq!(latest["outcome"], "success");
        assert_eq!(latest["status"], 200);
        assert!(latest["durationMs"].is_u64());

        drop(journal.start("voice_poll"));
        assert_eq!(
            to_value(journal.entries()).unwrap()[0]["outcome"],
            "cancelled"
        );
    }
}
