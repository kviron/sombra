//! One optional OS media reader across native WGC and PNG workers.
const LEASE_MS: u64 = 1500;

pub(super) struct MediaLease {
    current: Option<(String, u64)>,
}

impl MediaLease {
    pub(super) const fn new() -> Self {
        Self { current: None }
    }

    /// Keep a revoked owner's reservation until expiry. The IPC is one-way,
    /// so writing the revoke does not prove that the renderer processed it.
    pub(super) fn deadline(&mut self, token: &str, eligible: bool, now: u64) -> Option<u64> {
        if !eligible {
            return Some(0);
        }
        if self
            .current
            .as_ref()
            .is_some_and(|(owner, until)| owner != token && *until > now)
        {
            return None;
        }
        let deadline = now.saturating_add(LEASE_MS);
        self.current = Some((token.to_string(), deadline));
        Some(deadline)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_current_token_can_renew_until_its_deadline() {
        let mut lease = MediaLease::new();
        assert_eq!(lease.deadline("wgc", true, 100), Some(1600));
        assert_eq!(lease.deadline("png", true, 200), None);
        assert_eq!(lease.deadline("wgc", true, 300), Some(1800));
        assert_eq!(lease.deadline("wgc", false, 400), Some(0));
        assert_eq!(lease.deadline("png", true, 1799), None);
        assert_eq!(lease.deadline("png", true, 1800), Some(3300));
        assert_eq!(lease.deadline("wgc", true, 1801), None);
    }

    #[test]
    fn hidden_paused_or_disabled_workers_cannot_claim_or_extend_a_lease() {
        let mut lease = MediaLease::new();
        assert_eq!(lease.deadline("hidden", false, 100), Some(0));
        assert_eq!(lease.deadline("shown", true, 200), Some(1700));
        assert_eq!(lease.deadline("shown", false, 1500), Some(0));
        assert_eq!(lease.deadline("next", true, 1700), Some(3200));
    }
}
