use super::*;

pub(super) const REQUEST: &str = "voice_room_diag_analyze";
pub(super) const PENDING: &str = "bot_room_diag_pending";
pub(super) const COMPLETE: &str = "bot_room_diag_complete";
const TTL: u64 = 7 * 24 * 60 * 60;
const FORBIDDEN: &str = "VOICE_ROOM_DIAG_FORBIDDEN";
const UNAVAILABLE: &str = "VOICE_ROOM_DIAG_UNAVAILABLE";

impl Backend {
    fn diagnostic_job_allowed(&self, job: &Value) -> bool {
        let Some(group) = self.db["groups"]
            .as_array()
            .and_then(|groups| groups.iter().find(|group| group["id"] == job["group"]))
        else {
            return false;
        };
        job["at"].as_u64().unwrap_or(0).saturating_add(TTL) > now()
            && self.group_permission(group, s(job, "requester"), room_diagnostics::MANAGE)
            && arr(&group["channels"]).iter().any(|channel| {
                channel["id"] == job["room"] && channel["diagnosticsAllowSombra"] == true
            })
    }

    pub(super) fn request_room_diagnostic_analysis(
        &mut self,
        group: &str,
        room: &str,
        requester: &str,
        batch: &str,
    ) -> Result<Value, String> {
        let source = self.room_diagnostic_batch(room, batch).ok_or(UNAVAILABLE)?;
        if !self.voice_diagnostics_supported() {
            return Err(UNAVAILABLE.into());
        }
        let job_id = token_hash(&format!("{group}:{room}:{batch}:{requester}"));
        let mut jobs = arr(&self.db["roomDiagnosticJobs"]);
        jobs.retain(|job| self.diagnostic_job_allowed(job));
        if let Some(job) = jobs.iter().find(|job| job["id"] == job_id) {
            return Ok(json!({"id":job_id,"result":job["result"]}));
        }
        if jobs.len() >= 256 {
            return Err(UNAVAILABLE.into());
        }
        let at = source["receivedAt"].as_u64().ok_or(UNAVAILABLE)?;
        let before = format!("{:012}-", at.saturating_add(11));
        let nearby = self.room_diagnostics_history(room, &before);
        let peer_batches = arr(&nearby["batches"])
            .into_iter()
            .filter(|row| {
                row["run"] == source["run"]
                    && row["participant"] != source["participant"]
                    && row["receivedAt"]
                        .as_u64()
                        .is_some_and(|time| time.abs_diff(at) <= 10)
            })
            .map(|row| row["id"].clone())
            .take(12)
            .collect::<Vec<_>>();
        let job = json!({"id":job_id,"at":at,"group":group,"room":room,"requester":requester,"batch":batch,"peerBatches":peer_batches,"result":null});
        if !self.diagnostic_job_allowed(&job) {
            return Err(FORBIDDEN.into());
        }
        jobs.push(job);
        self.save_diagnostic_jobs(json!(jobs))?;
        Ok(json!({"id":job_id,"result":null}))
    }

    fn save_diagnostic_jobs(&mut self, jobs: Value) -> Result<(), String> {
        let previous = std::mem::replace(&mut self.db["roomDiagnosticJobs"], jobs);
        if let Err(error) = self.save() {
            self.db["roomDiagnosticJobs"] = previous;
            return Err(error);
        }
        Ok(())
    }

    pub(super) fn room_diagnostic_analysis_status(
        &self,
        group: &str,
        room: &str,
        uid: &str,
    ) -> Value {
        json!(
            arr(&self.db["roomDiagnosticJobs"])
                .into_iter()
                .filter(|job| job["group"] == group
                    && job["room"] == room
                    && job["requester"] == uid
                    && self.diagnostic_job_allowed(job))
                .map(|job| json!({"batch":job["batch"],"result":job["result"]}))
                .collect::<Vec<_>>()
        )
    }

    pub(super) fn prune_room_diagnostic_jobs(&mut self) -> Result<(), String> {
        let mut jobs = arr(&self.db["roomDiagnosticJobs"]);
        let previous = jobs.len();
        jobs.retain(|job| self.diagnostic_job_allowed(job));
        if previous != jobs.len() {
            self.save_diagnostic_jobs(json!(jobs))?;
        }
        Ok(())
    }

    pub(super) fn room_diagnostic_bot_action(
        &mut self,
        v: &Value,
        bot: &Value,
    ) -> Result<Value, String> {
        if !self.voice_diagnostics.accepts(s(bot, "id")) {
            return Err(FORBIDDEN.into());
        }
        let mut jobs = arr(&self.db["roomDiagnosticJobs"]);
        if v["op"] == PENDING {
            let pending = jobs
                .iter()
                .filter(|job| job["result"].is_null() && self.diagnostic_job_allowed(job))
                .filter_map(|job| {
                    let batch = self.room_diagnostic_batch(s(job, "room"), s(job, "batch"))?;
                    let peer_reports = arr(&job["peerBatches"])
                        .into_iter()
                        .filter_map(|id| {
                            self.room_diagnostic_batch(s(job, "room"), id.as_str()?)
                                .map(|peer| peer["report"].clone())
                        })
                        .collect::<Vec<_>>();
                    Some(
                        json!({"id":job["id"],"report":batch["report"],"peerReports":peer_reports}),
                    )
                })
                .take(10)
                .collect::<Vec<_>>();
            return Ok(json!({"jobs":pending}));
        }
        let job = jobs
            .iter_mut()
            .find(|job| job["id"] == v["id"])
            .ok_or(UNAVAILABLE)?;
        if !self.diagnostic_job_allowed(job) {
            return Err(FORBIDDEN.into());
        }
        let text = s(v, "text").trim();
        if text.is_empty() || text.chars().count() > 2000 {
            return Err(UNAVAILABLE.into());
        }
        if !job["result"].is_null() {
            return if job["result"] == text {
                Ok(json!({"ok":true}))
            } else {
                Err(UNAVAILABLE.into())
            };
        }
        job["result"] = json!(text);
        self.save_diagnostic_jobs(json!(jobs))?;
        Ok(json!({"ok":true}))
    }
}
