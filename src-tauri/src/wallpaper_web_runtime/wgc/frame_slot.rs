//! Bounded handoff between the capture callback and the trusted WebView thread.
use super::WgcProducerSample;
use std::{
    sync::{Arc, Condvar, Mutex},
    time::Duration,
};

const MAX_BUFFERS: usize = 2;

#[derive(Default)]
struct State {
    latest: Option<(Vec<u8>, Option<WgcProducerSample>)>,
    spare: Option<Vec<u8>>,
    allocated: usize,
    closed: bool,
}

#[derive(Default)]
pub(super) struct FrameSlot {
    state: Mutex<State>,
    changed: Condvar,
}

impl FrameSlot {
    /// Overwrite a pending frame rather than queueing it. Never allocate a third buffer,
    /// even if a WebView callback is still holding a lease during cancellation.
    #[cfg(test)]
    pub(super) fn publish(&self, pixels: &[u8], producer: Option<WgcProducerSample>) -> Result<bool, String> {
        self.publish_if(pixels, producer, || true)
    }

    pub(super) fn publish_if(&self, pixels: &[u8], producer: Option<WgcProducerSample>, current: impl FnOnce() -> bool) -> Result<bool, String> {
        let mut state = self.state.lock().map_err(|_| "frame lock")?;
        if state.closed {
            return Ok(false);
        }
        if !current() { return Ok(true); }
        let mut buffer = if let Some(buffer) = state.latest.take().map(|(bytes, _)| bytes).or_else(|| state.spare.take()) {
            buffer
        } else if state.allocated < MAX_BUFFERS {
            state.allocated += 1;
            Vec::with_capacity(pixels.len())
        } else {
            return Ok(true);
        };
        buffer.clear();
        buffer.extend_from_slice(pixels);
        state.latest = Some((buffer, producer));
        self.changed.notify_one();
        Ok(true)
    }

    #[cfg(test)]
    pub(super) fn take(self: &Arc<Self>, timeout: Duration) -> Result<FrameLease, String> {
        self.take_or_idle(timeout)?.ok_or_else(|| "WGC frame timeout".into())
    }

    pub(super) fn take_or_idle(self: &Arc<Self>, timeout: Duration) -> Result<Option<FrameLease>, String> {
        let state = self.state.lock().map_err(|_| "frame lock")?;
        let (mut state, _) = self
            .changed
            .wait_timeout_while(state, timeout, |state| {
                !state.closed && state.latest.is_none()
            })
            .map_err(|_| "frame wait")?;
        if state.closed {
            return Err("WGC source stopped".into());
        }
        let Some((pixels, producer)) = state.latest.take() else { return Ok(None); };
        Ok(Some(FrameLease {
            pixels: Some(pixels),
            producer,
            slot: self.clone(),
        }))
    }

    pub(super) fn discard(&self) {
        if let Ok(mut state) = self.state.lock() {
            if let Some((buffer, _)) = state.latest.take() {
                Self::recycle(&mut state, buffer);
            }
        }
    }

    pub(super) fn close(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.closed = true;
            state.latest = None;
            state.spare = None;
            self.changed.notify_all();
        }
    }

    fn recycle(state: &mut State, buffer: Vec<u8>) {
        if !state.closed && state.spare.is_none() {
            state.spare = Some(buffer);
        } else {
            state.allocated -= 1;
        }
    }
}

/// A frame's allocation survives until the UI-thread copy has finished or is skipped.
pub(in crate::wallpaper_web_runtime) struct FrameLease {
    pixels: Option<Vec<u8>>,
    producer: Option<WgcProducerSample>,
    slot: Arc<FrameSlot>,
}

impl FrameLease {
    pub(in crate::wallpaper_web_runtime) fn producer(&self) -> Option<WgcProducerSample> {
        self.producer
    }

    pub(super) fn pixels(&self) -> &[u8] {
        self.pixels.as_deref().unwrap_or_default()
    }
}

impl Drop for FrameLease {
    fn drop(&mut self) {
        if let (Some(buffer), Ok(mut state)) = (self.pixels.take(), self.slot.state.lock()) {
            FrameSlot::recycle(&mut state, buffer);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const NOW: Duration = Duration::ZERO;

    #[test]
    fn reuses_two_allocations_without_overwriting_in_flight_pixels() {
        let slot = Arc::new(FrameSlot::default());
        slot.publish(&[1; 16], None).unwrap();
        let first = slot.take(NOW).unwrap();
        let first_address = first.pixels().as_ptr();
        slot.publish(&[2; 16], None).unwrap();
        slot.publish(&[3; 16], None).unwrap();
        assert_eq!(first.pixels(), &[1; 16]);
        let second = slot.take(NOW).unwrap();
        assert_eq!(second.pixels(), &[3; 16]);
        slot.publish(&[4; 16], None).unwrap();
        assert!(slot.take(NOW).is_err());
        drop(first);
        slot.publish(&[5; 16], None).unwrap();
        let reused = slot.take(NOW).unwrap();
        assert_eq!(reused.pixels().as_ptr(), first_address);
        assert_eq!(reused.pixels(), &[5; 16]);
        assert_eq!(second.pixels(), &[3; 16]);
    }

    #[test]
    fn overwritten_slots_and_leases_keep_metrics_for_their_own_frame() {
        let slot = Arc::new(FrameSlot::default());
        let mark = |sequence| Some(WgcProducerSample { epoch: 1, sequence, received_us: sequence * 100, readback_us: 17 });
        slot.publish(&[1; 16], mark(1)).unwrap();
        let first = slot.take(NOW).unwrap();
        slot.publish(&[2; 16], mark(2)).unwrap();
        slot.publish(&[3; 16], mark(3)).unwrap();
        let latest = slot.take(NOW).unwrap();
        assert_eq!((first.pixels()[0], first.producer().unwrap().sequence), (1, 1));
        assert_eq!((latest.pixels()[0], latest.producer().unwrap().sequence), (3, 3));
        drop(first);
        drop(latest);
        slot.publish(&[4; 16], None).unwrap();
        assert!(slot.take(NOW).unwrap().producer().is_none());
    }

    #[test]
    fn idle_is_not_a_lease_and_cannot_replay_an_old_frame() {
        let slot = Arc::new(FrameSlot::default());
        assert!(slot.take_or_idle(NOW).unwrap().is_none());
        slot.publish_if(&[3; 16], None, || false).unwrap();
        assert!(slot.take_or_idle(NOW).unwrap().is_none());
        slot.publish(&[4; 16], None).unwrap();
        drop(slot.take_or_idle(NOW).unwrap().unwrap());
        assert!(slot.take_or_idle(NOW).unwrap().is_none());
        slot.close();
        assert!(slot.take_or_idle(NOW).is_err());
    }

    #[test]
    fn discard_recycles_and_close_never_returns_late_frames() {
        let slot = Arc::new(FrameSlot::default());
        slot.publish(&[1; 16], None).unwrap();
        slot.discard();
        assert!(slot.take(NOW).is_err());
        slot.publish(&[2; 16], None).unwrap();
        let lease = slot.take(NOW).unwrap();
        slot.close();
        drop(lease);
        assert!(!slot.publish(&[3; 16], None).unwrap());
        assert!(slot.take(NOW).is_err());
    }
}
