//! Local, native, no-activate attended control indicator.
//! The button and closing the indicator only revoke a grant; there are no input APIs.
use std::{
    cell::RefCell,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Arc,
    },
    thread,
    time::{Duration, Instant},
};
use windows::{
    core::w,
    Win32::{
        Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, RECT, WPARAM},
        Graphics::Gdi::{GetSysColorBrush, COLOR_WINDOW},
        System::LibraryLoader::GetModuleHandleW,
        UI::WindowsAndMessaging::*,
    },
};

thread_local! {
    static CURRENT: RefCell<Option<Gate>> = const { RefCell::new(None) };
}
static THREAD_ACTIVE: AtomicBool = AtomicBool::new(false);
const BUTTON: usize = 1;
const TIMER: usize = 2;

const STALE_HEARTBEAT_MS: u64 = 1500;
struct GateState {
    alive: AtomicBool,
    epoch: Instant,
    beat_ms: AtomicU64,
}
#[derive(Clone)]
struct Gate(Arc<GateState>);
impl Gate {
    fn new() -> Self {
        Self::new_at(Instant::now())
    }
    fn new_at(epoch: Instant) -> Self {
        Self(Arc::new(GateState {
            alive: AtomicBool::new(true),
            epoch,
            beat_ms: AtomicU64::new(0),
        }))
    }
    fn millis(&self, now: Instant) -> u64 {
        now.saturating_duration_since(self.0.epoch)
            .as_millis()
            .min(u128::from(u64::MAX)) as u64
    }
    fn active_at(&self, now: Instant) -> bool {
        if self
            .millis(now)
            .saturating_sub(self.0.beat_ms.load(Ordering::Acquire))
            > STALE_HEARTBEAT_MS
        {
            self.revoke();
        }
        self.0.alive.load(Ordering::Acquire)
    }
    fn active(&self) -> bool {
        self.active_at(Instant::now())
    }
    fn refresh_at(&self, now: Instant) -> bool {
        if !self.active_at(now) {
            return false;
        }
        self.0.beat_ms.store(self.millis(now), Ordering::Release);
        self.0.alive.load(Ordering::Acquire)
    }
    fn revoke(&self) {
        self.0.alive.store(false, Ordering::Release);
    }
}
pub(super) struct Status(Gate);
impl Drop for Status {
    fn drop(&mut self) {
        self.0.revoke();
    }
}
impl Status {
    pub(super) fn active(&self) -> bool {
        self.0.active()
    }
    pub(super) fn open(rect: RECT) -> Result<Self, String> {
        THREAD_ACTIVE
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| "Previous control indicator is closing")?;
        let permit = ThreadPermit;
        let gate = Gate::new();
        let worker = gate.clone();
        let (ready, result) = mpsc::sync_channel(1);
        thread::Builder::new()
            .name("sombra-remote-status".into())
            .spawn(move || {
                let _permit = permit;
                CURRENT.with(|state| *state.borrow_mut() = Some(worker.clone()));
                let outcome = unsafe { show(rect, &worker, &ready) };
                worker.revoke();
                if let Err(message) = outcome {
                    let _ = ready.try_send(Err(message));
                }
                CURRENT.with(|state| state.borrow_mut().take());
            })
            .map_err(|e| e.to_string())?;
        let status = Self(gate);
        result
            .recv_timeout(Duration::from_secs(2))
            .map_err(|_| "Control indicator did not open")??;
        if !status.active() {
            return Err("Control indicator closed".into());
        }
        Ok(status)
    }
}
struct ThreadPermit;
impl Drop for ThreadPermit {
    fn drop(&mut self) {
        THREAD_ACTIVE.store(false, Ordering::Release);
    }
}
fn heartbeat() -> bool {
    CURRENT.with(|state| {
        state
            .borrow()
            .as_ref()
            .is_some_and(|gate| gate.refresh_at(Instant::now()))
    })
}
fn revoke() {
    CURRENT.with(|state| {
        if let Some(gate) = state.borrow().as_ref() {
            gate.revoke();
        }
    });
}
unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match msg {
        WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
        WM_COMMAND if w.0 & 0xffff == BUTTON => {
            revoke();
            let _ = DestroyWindow(hwnd);
            LRESULT(0)
        }
        WM_CLOSE => {
            revoke();
            let _ = DestroyWindow(hwnd);
            LRESULT(0)
        }
        WM_TIMER => {
            if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() || !heartbeat() {
                revoke();
                let _ = DestroyWindow(hwnd);
            }
            LRESULT(0)
        }
        WM_DESTROY => {
            revoke();
            PostQuitMessage(0);
            LRESULT(0)
        }
        _ => DefWindowProcW(hwnd, msg, w, l),
    }
}
unsafe fn show(
    rect: RECT,
    gate: &Gate,
    ready: &mpsc::SyncSender<Result<(), String>>,
) -> Result<(), String> {
    let class = w!("SombraAttendedControlStatus");
    let instance = HINSTANCE(GetModuleHandleW(None).map_err(|e| e.to_string())?.0);
    let registration = WNDCLASSW {
        lpfnWndProc: Some(wndproc),
        hInstance: instance,
        lpszClassName: class,
        hbrBackground: GetSysColorBrush(COLOR_WINDOW),
        hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
        ..Default::default()
    };
    if RegisterClassW(&registration) == 0 {
        return Err("Failed to register local control indicator".into());
    }
    let outcome = (|| {
        if !gate.active() {
            return Err("Control cancelled".into());
        }
        let width = (rect.right - rect.left).clamp(100, 300);
        let x = rect.left + (rect.right - rect.left - width) / 2;
        let hwnd = CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            class,
            w!("Sombra Remote"),
            WS_POPUP | WS_BORDER,
            x,
            rect.top + 16,
            width,
            52,
            None,
            None,
            Some(instance),
            None,
        )
        .map_err(|e| e.to_string())?;
        let inner = (|| {
            let _button = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                w!("BUTTON"),
                w!("Sombra Remote — Отключить"),
                WS_CHILD | WS_VISIBLE | WINDOW_STYLE(BS_PUSHBUTTON as u32),
                4,
                4,
                width - 10,
                42,
                Some(hwnd),
                Some(HMENU(BUTTON as _)),
                Some(instance),
                None,
            )
            .map_err(|e| e.to_string())?;
            if !gate.active() {
                return Err("Control cancelled".into());
            }
            let _ = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
            SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            )
            .map_err(|e| e.to_string())?;
            if !IsWindowVisible(hwnd).as_bool() || SetTimer(Some(hwnd), TIMER, 25, None) == 0 {
                return Err("Local control indicator unavailable".into());
            }
            if !gate.refresh_at(Instant::now()) {
                return Err("Control indicator timed out".into());
            }
            ready
                .try_send(Ok(()))
                .map_err(|_| "Control cancelled".to_string())?;
            let mut msg = MSG::default();
            while gate.active() {
                let received = GetMessageW(&mut msg, None, 0, 0).0;
                if received <= 0 {
                    break;
                }
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            Ok(())
        })();
        if IsWindow(Some(hwnd)).as_bool() {
            let _ = DestroyWindow(hwnd);
        }
        inner
    })();
    let _ = UnregisterClassW(class, Some(instance));
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_heartbeat_is_permanently_revoked() {
        let now = Instant::now();
        let old = Gate::new_at(now);
        let new = Gate::new_at(now);
        assert!(old.refresh_at(now + Duration::from_secs(1)));
        assert!(old.active_at(now + Duration::from_secs(2)));
        assert!(!old.active_at(now + Duration::from_millis(2501)));
        assert!(!old.refresh_at(now + Duration::from_millis(2502)));
        assert!(!old.active_at(now + Duration::from_millis(2503)));
        assert!(new.refresh_at(now + Duration::from_secs(1)));
    }
    #[test]
    fn closing_status_revokes_only_its_grant() {
        let old = Gate::new();
        let new = Gate::new();
        let status = Status(old.clone());
        assert!(status.active());
        drop(status);
        assert!(!old.active());
        assert!(new.active());
    }
}
