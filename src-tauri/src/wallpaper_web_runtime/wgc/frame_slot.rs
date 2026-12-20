//! Bounded handoff between the capture callback and the trusted WebView thread.
use std::{
    sync::{Arc, Condvar, Mutex},
    time::Duration,
};

const MAX_BUFFERS: usize = 2;

#[derive(Default)]
struct State {
    latest: Option<Vec<u8>>,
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
    pub(super) fn publish(&self, pixels: &[u8]) -> Result<bool, String> {
        let mut state = self.state.lock().map_err(|_| "frame lock")?;
        if state.closed {
            return Ok(false);
        }
        let mut buffer = if let Some(buffer) = state.latest.take().or_else(|| state.spare.take()) {
            buffer
        } else if state.allocated < MAX_BUFFERS {
            state.allocated += 1;
            Vec::with_capacity(pixels.len())
        } else {
            return Ok(true);
        };
        buffer.clear();
        buffer.extend_from_slice(pixels);
        state.latest = Some(buffer);
        self.changed.notify_one();
        Ok(true)
    }

    pub(super) fn take(self: &Arc<Self>, timeout: Duration) -> Result<FrameLease, String> {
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
        let pixels = state.latest.take().ok_or("WGC first-frame timeout")?;
        Ok(FrameLease {
            pixels: Some(pixels),
            slot: self.clone(),
        })
    }

    pub(super) fn discard(&self) {
        if let Ok(mut state) = self.state.lock() {
            if let Some(buffer) = state.latest.take() {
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
    slot: Arc<FrameSlot>,
}

impl FrameLease {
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
        slot.publish(&[1; 16]).unwrap();
        let first = slot.take(NOW).unwrap();
        let first_address = first.pixels().as_ptr();
        slot.publish(&[2; 16]).unwrap();
        slot.publish(&[3; 16]).unwrap();
        assert_eq!(first.pixels(), &[1; 16]);
        let second = slot.take(NOW).unwrap();
        assert_eq!(second.pixels(), &[3; 16]);
        slot.publish(&[4; 16]).unwrap();
        assert!(slot.take(NOW).is_err());
        drop(first);
        slot.publish(&[5; 16]).unwrap();
        let reused = slot.take(NOW).unwrap();
        assert_eq!(reused.pixels().as_ptr(), first_address);
        assert_eq!(reused.pixels(), &[5; 16]);
        assert_eq!(second.pixels(), &[3; 16]);
    }

    #[test]
    fn discard_recycles_and_close_never_returns_late_frames() {
        let slot = Arc::new(FrameSlot::default());
        slot.publish(&[1; 16]).unwrap();
        slot.discard();
        assert!(slot.take(NOW).is_err());
        slot.publish(&[2; 16]).unwrap();
        let lease = slot.take(NOW).unwrap();
        slot.close();
        drop(lease);
        assert!(!slot.publish(&[3; 16]).unwrap());
        assert!(slot.take(NOW).is_err());
    }
}
