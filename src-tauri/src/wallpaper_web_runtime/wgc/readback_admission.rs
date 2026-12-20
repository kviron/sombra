//! At most one demand readback per browser request, with no accumulated credit.
use std::sync::atomic::{AtomicU64, Ordering};

const FREE: u64 = 0;
const WAITING: u64 = 1;
const ARMED: u64 = 2;
const SUSPENDED: u64 = 3;
const STATE: u64 = 3;

pub(super) struct Permit(u64);
impl Permit {
    pub(super) fn producer(&self) -> bool {
        self.0 & STATE == FREE
    }
    pub(super) fn generation(&self) -> u64 {
        self.0 & !STATE
    }
}

pub(super) struct ReadbackAdmission(AtomicU64);
impl ReadbackAdmission {
    pub(super) fn new() -> Self {
        Self(AtomicU64::new(SUSPENDED))
    }

    pub(super) fn reset(&self, producer: bool) {
        self.set(if producer { FREE } else { WAITING });
    }

    pub(super) fn suspend(&self) {
        self.set(SUSPENDED);
    }

    fn set(&self, mode: u64) {
        let mut state = self.0.load(Ordering::Acquire);
        loop {
            let next = (state & !STATE).wrapping_add(STATE + 1) | mode;
            match self
                .0
                .compare_exchange_weak(state, next, Ordering::AcqRel, Ordering::Acquire)
            {
                Ok(_) => return,
                Err(actual) => state = actual,
            }
        }
    }

    pub(super) fn prepare(&self, producer: bool) {
        let state = self.0.load(Ordering::Acquire);
        let mode = match (producer, state & STATE) {
            (true, SUSPENDED) => FREE,
            (false, WAITING | SUSPENDED) => ARMED,
            _ => return,
        };
        let _ = self.0.compare_exchange(
            state,
            (state & !STATE) | mode,
            Ordering::AcqRel,
            Ordering::Acquire,
        );
    }

    pub(super) fn admit(&self) -> Option<Permit> {
        let state = self.0.load(Ordering::Acquire);
        match state & STATE {
            FREE => Some(Permit(state)),
            ARMED => self
                .0
                .compare_exchange(
                    state,
                    (state & !STATE) | WAITING,
                    Ordering::AcqRel,
                    Ordering::Acquire,
                )
                .ok()
                .map(|_| Permit(state)),
            _ => None,
        }
    }

    pub(super) fn current(&self, permit: &Permit) -> bool {
        self.0.load(Ordering::Acquire) & !STATE == permit.generation()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_copy_per_request_at_low_cadence_or_uncapped_auto() {
        let gate = ReadbackAdmission::new();
        for rate in [15, 30, 144] {
            gate.reset(false);
            assert!(gate.admit().is_none());
            let mut copies = 0;
            for native in 0..1440 {
                if native * rate % 144 < rate {
                    gate.prepare(false);
                    gate.prepare(false);
                }
                if let Some(permit) = gate.admit() {
                    assert!(!permit.producer());
                    copies += 1;
                }
            }
            assert_eq!(copies, 10 * rate);
        }
    }

    #[test]
    fn no_idle_copy_or_stale_lease_after_mode_switch_and_pause() {
        let gate = ReadbackAdmission::new();
        gate.reset(false);
        gate.prepare(false);
        let old = gate.admit().unwrap();
        assert!(gate.current(&old));
        assert!(gate.admit().is_none());
        gate.reset(true);
        assert!(!gate.current(&old));
        let producer = gate.admit().unwrap();
        assert!(producer.producer());
        gate.suspend();
        assert!(!gate.current(&producer));
        assert!(gate.admit().is_none());
        gate.prepare(true);
        assert!(gate.admit().unwrap().producer());
    }
}
