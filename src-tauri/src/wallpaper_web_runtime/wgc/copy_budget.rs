//! Bound expensive GPU readbacks without discarding every pair of closely spaced frames.
use std::{mem, time::Instant};

const RATE: u64 = 72;
// A native tick is 100 ns. Scaling credit by RATE avoids timestamp rounding drift.
const TOKEN: u64 = 10_000_000;
const CAPACITY: u64 = 2 * TOKEN;

pub(super) struct CopyBudget {
    credit: u64,
    last_source: Option<i64>,
    source_needs_rebase: bool,
    last_local: Option<Instant>,
}

impl CopyBudget {
    pub(super) fn new() -> Self {
        Self {
            credit: CAPACITY,
            last_source: None,
            source_needs_rebase: false,
            last_local: None,
        }
    }

    pub(super) fn admit(&mut self, source_timestamp: Option<i64>, now: Instant) -> bool {
        let source_timestamp = source_timestamp.filter(|&value| value > 0);
        let source_pair =
            source_timestamp.zip(mem::replace(&mut self.last_source, source_timestamp));
        let source_ticks = match source_pair {
            Some((current, last)) if current <= last => {
                self.source_needs_rebase = true;
                None
            }
            Some((current, last)) => {
                // Use local time once more when the source resumes. Its first advance
                // can include time already credited while the source was frozen.
                let recovering = mem::take(&mut self.source_needs_rebase);
                (!recovering).then_some((current - last) as u64)
            }
            None => {
                // A missing stamp breaks the pair. The next valid stamp only anchors it.
                self.source_needs_rebase = false;
                None
            }
        };
        let local_ticks = self
            .last_local
            .replace(now)
            .and_then(|last| now.checked_duration_since(last))
            .map_or(0, |elapsed| {
                (elapsed.as_nanos() / 100).min(u64::MAX as u128) as u64
            });
        // Use the local monotonic delta when source time is unavailable or regresses.
        // Neither a discontinuity nor a long idle period can mint more than two copies.
        let earned = source_ticks.unwrap_or(local_ticks).saturating_mul(RATE);
        self.credit = self.credit.saturating_add(earned).min(CAPACITY);
        if self.credit < TOKEN {
            return false;
        }
        self.credit -= TOKEN;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn keeps_clustered_sixty_fps_source_frames() {
        let local = Instant::now();
        let mut budget = CopyBudget::new();
        let mut refresh = 0;
        for i in 0..600 {
            // Five updates in twelve ticks at 144 Hz, including a one-tick gap.
            let timestamp = refresh * 10_000_000 / 144 + 1;
            assert!(
                budget.admit(Some(timestamp), local),
                "frame {i} was dropped"
            );
            refresh += [3, 1, 3, 3, 2][i % 5];
        }
    }

    #[test]
    fn caps_a_fast_source_at_seventy_two_copies_per_second() {
        let local = Instant::now();
        let mut budget = CopyBudget::new();
        let accepted = (0..1440)
            .filter(|&frame| budget.admit(Some(frame * 10_000_000 / 144 + 1), local))
            .count();
        assert!((719..=722).contains(&accepted), "copied {accepted} frames");
    }

    #[test]
    fn malformed_or_backward_source_time_uses_local_elapsed_time() {
        let local = Instant::now();
        let mut budget = CopyBudget::new();
        assert!(budget.admit(Some(200_000), local));
        assert!(budget.admit(Some(1), local));
        assert!(!budget.admit(Some(-1), local));
        assert!(!budget.admit(None, local + Duration::from_millis(13)));
        assert!(budget.admit(None, local + Duration::from_millis(14)));
    }

    #[test]
    fn repeated_source_timestamp_uses_the_local_clock_until_recovery() {
        let local = Instant::now();
        let mut budget = CopyBudget::new();
        assert!(budget.admit(Some(200_000), local));
        assert!(budget.admit(Some(200_000), local));
        assert!(!budget.admit(Some(200_000), local));
        assert!(budget.admit(Some(200_000), local + Duration::from_millis(14)));
        assert!(budget.admit(Some(200_000), local + Duration::from_millis(28)));
        assert!(budget.admit(Some(800_000), local + Duration::from_millis(42)));
        assert!(!budget.admit(Some(800_001), local + Duration::from_millis(43)));
        // A subsequent advancing pair can earn credit even without local elapsed time.
        assert!(budget.admit(Some(950_001), local + Duration::from_millis(43)));
    }

    #[test]
    fn first_advance_after_regression_does_not_double_count_local_time() {
        let local = Instant::now();
        let mut budget = CopyBudget::new();
        assert!(budget.admit(Some(200_000), local));
        assert!(budget.admit(Some(210_000), local));
        assert!(budget.admit(Some(100_000), local + Duration::from_millis(14)));
        assert!(budget.admit(Some(900_000), local + Duration::from_millis(28)));
        assert!(!budget.admit(Some(900_001), local + Duration::from_millis(29)));
    }

    #[test]
    fn idle_or_source_discontinuity_never_accumulates_more_than_two_copies() {
        let local = Instant::now();
        let mut budget = CopyBudget::new();
        assert!(budget.admit(Some(1), local));
        assert!(budget.admit(Some(2), local));
        assert!(!budget.admit(Some(3), local));
        assert!(budget.admit(Some(i64::MAX), local));
        assert!(budget.admit(Some(i64::MAX), local));
        assert!(!budget.admit(Some(i64::MAX), local));
    }
}
