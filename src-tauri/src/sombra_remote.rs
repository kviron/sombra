use crate::presentation_audio::outside_own_tree;
use crate::presentation_capture::with_remote_monitor;
use crate::remote_status::Status;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Manager, WebviewWindow};
use windows::Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::Gdi::*,
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};
use windows_capture::monitor::Monitor;

struct Grant {
    token: String,
    source: String,
    capture_id: String,
    rate: InputRate,
    status: Status,
    display: usize,
    rect: RECT,
    since: Instant,
}
const MAX_INPUT_PER_SECOND: f64 = 90.0;
const INPUT_BURST: u32 = 12;
struct InputRate {
    last: Instant,
    tokens: f64,
}
impl InputRate {
    fn new(now: Instant) -> Self {
        Self {
            last: now,
            tokens: f64::from(INPUT_BURST),
        }
    }
    fn allow(&mut self, now: Instant) -> bool {
        self.tokens = (self.tokens
            + now.duration_since(self.last).as_secs_f64() * MAX_INPUT_PER_SECOND)
            .min(f64::from(INPUT_BURST));
        self.last = now;
        if self.tokens < 1.0 {
            return false;
        }
        self.tokens -= 1.0;
        true
    }
}
#[derive(Default)]
pub struct Access(Mutex<Option<Grant>>);

fn screen(source: &str) -> Result<(usize, RECT), String> {
    let screens = Monitor::enumerate().map_err(|e| e.to_string())?;
    if !source.starts_with("monitor:") {
        return Err(
            "Для нескольких мониторов выберите нужный экран в режиме совместимости.".into(),
        );
    }
    let handle = screens
        .iter()
        .map(|m| m.as_raw_hmonitor() as usize)
        .find(|h| source == format!("monitor:{h:x}"))
        .ok_or("Монитор недоступен")?;
    Ok((handle, monitor_rect(handle)?))
}
fn monitor_rect(handle: usize) -> Result<RECT, String> {
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !unsafe { GetMonitorInfoW(HMONITOR(handle as _), &mut info) }.as_bool() {
        return Err("Монитор недоступен".into());
    }
    Ok(info.rcMonitor)
}
fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Только из основного окна Sombra".into());
    }
    Ok(())
}
static OPENING: AtomicBool = AtomicBool::new(false);
struct Opening;
impl Drop for Opening {
    fn drop(&mut self) {
        OPENING.store(false, Ordering::Release);
    }
}
#[tauri::command]
pub async fn remote_allow(
    window: WebviewWindow,
    state: tauri::State<'_, Access>,
    source: String,
    capture_id: String,
) -> Result<String, String> {
    main_only(&window)?;
    if !window.is_focused().unwrap_or(false) {
        return Err("Вернитесь в окно звонка.".into());
    }
    if stop_pressed() {
        return Err("Release the local stop key before granting control".into());
    }
    OPENING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .map_err(|_| "Control indicator is opening")?;
    let _opening = Opening;
    let (display, rect) = {
        let access = state.0.lock().map_err(|_| "Remote control unavailable")?;
        if access
            .as_ref()
            .is_some_and(|grant| grant_valid(&window, grant))
        {
            return Err("Stop the existing grant first".into());
        }
        with_remote_monitor(&window, &capture_id, &source, || screen(&source))?
    };
    let status = tauri::async_runtime::spawn_blocking(move || Status::open(rect))
        .await
        .map_err(|e| e.to_string())??;
    // No grant exists until the visible local revoke control is actually ready.
    let mut access = state.0.lock().map_err(|_| "Remote control unavailable")?;
    if !status.active()
        || stop_pressed()
        || !window.is_focused().unwrap_or(false)
        || with_remote_monitor(&window, &capture_id, &source, || screen(&source)).ok()
            != Some((display, rect))
    {
        return Err("Presentation changed or local control cancelled".into());
    }
    let token = uuid::Uuid::new_v4().to_string();
    let since = Instant::now();
    *access = Some(Grant {
        token: token.clone(),
        source,
        capture_id,
        display,
        rect,
        since,
        rate: InputRate::new(since),
        status,
    });
    drop(access);
    let watch_token = token.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let active = {
                let state = window.state::<Access>();
                let Ok(mut access) = state.0.lock() else {
                    break;
                };
                let Some(grant) = access.as_ref().filter(|grant| grant.token == watch_token) else {
                    break;
                };
                if !grant_valid(&window, grant) {
                    *access = None;
                    false
                } else {
                    true
                }
            };
            if !active {
                break;
            }
            tokio::time::sleep(Duration::from_millis(16)).await;
        }
    });
    Ok(token)
}
#[tauri::command]
pub fn remote_stop(
    window: WebviewWindow,
    state: tauri::State<Access>,
    token: String,
) -> Result<(), String> {
    main_only(&window)?;
    let mut access = state.0.lock().map_err(|_| "Remote control unavailable")?;
    if access.as_ref().is_some_and(|g| g.token == token) {
        *access = None
    }
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    Pointer { x: f64, y: f64, button: String },
    Key { key: String },
}

fn point(rect: RECT, x: f64, y: f64) -> Option<POINT> {
    if !(0.0..=1.0).contains(&x) || !(0.0..=1.0).contains(&y) {
        return None;
    }
    Some(POINT {
        x: rect.left + (x * f64::from(rect.right - rect.left - 1)).round() as i32,
        y: rect.top + (y * f64::from(rect.bottom - rect.top - 1)).round() as i32,
    })
}
fn key_pair(key: &str) -> Option<[INPUT; 2]> {
    let (vk, scan, flags) = match key {
        "Backspace" => (VK_BACK, 0, KEYBD_EVENT_FLAGS(0)),
        "Enter" => (VK_RETURN, 0, KEYBD_EVENT_FLAGS(0)),
        "ArrowLeft" => (VK_LEFT, 0, KEYEVENTF_EXTENDEDKEY),
        "ArrowRight" => (VK_RIGHT, 0, KEYEVENTF_EXTENDEDKEY),
        "ArrowUp" => (VK_UP, 0, KEYEVENTF_EXTENDEDKEY),
        "ArrowDown" => (VK_DOWN, 0, KEYEVENTF_EXTENDEDKEY),
        _ if key.encode_utf16().count() == 1 && !key.chars().any(|c| c.is_control()) => (
            VIRTUAL_KEY(0),
            key.encode_utf16().next()?,
            KEYEVENTF_UNICODE,
        ),
        _ => return None,
    };
    Some([flags, flags | KEYEVENTF_KEYUP].map(|dw_flags| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: scan,
                dwFlags: dw_flags,
                ..Default::default()
            },
        },
    }))
}
fn pressed(k: VIRTUAL_KEY) -> bool {
    unsafe { GetAsyncKeyState(i32::from(k.0)) < 0 }
}
fn stop_pressed() -> bool {
    pressed(VK_F8) || pressed(VK_ESCAPE)
}

fn grant_valid(window: &WebviewWindow, grant: &Grant) -> bool {
    grant.status.active()
        && !stop_pressed()
        && grant.since.elapsed() < Duration::from_secs(600)
        && with_remote_monitor(window, &grant.capture_id, &grant.source, || {
            (monitor_rect(grant.display)? == grant.rect)
                .then_some(())
                .ok_or("Presentation monitor changed".into())
        })
        .is_ok()
}

// Fail closed if a selected window or its owner belongs to Sombra (including
// native overlay and WebView worker tree). Never inject into consent/settings UI.
fn allowed_target(hwnd: HWND) -> bool {
    if hwnd.is_invalid() {
        return false;
    }
    unsafe {
        let root = GetAncestor(hwnd, GA_ROOT);
        let owner = GetAncestor(hwnd, GA_ROOTOWNER);
        let mut verified = std::collections::HashSet::new();
        [hwnd, root, owner].into_iter().all(|target| {
            if target.is_invalid() {
                return false;
            }
            let mut pid = 0;
            GetWindowThreadProcessId(target, Some(&mut pid)) != 0
                && pid != 0
                && (!verified.insert(pid) || outside_own_tree(pid))
        })
    }
}

fn input_blocked() -> bool {
    [
        VK_ESCAPE, VK_F8, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN, VK_SHIFT,
    ]
    .into_iter()
    .any(pressed)
}

// Watch only during a local grant, including when another program has focus.
#[tauri::command]
pub async fn remote_wait_stop(
    window: WebviewWindow,
    state: tauri::State<'_, Access>,
    token: String,
) -> Result<(), String> {
    main_only(&window)?;
    loop {
        {
            let mut access = state.0.lock().map_err(|_| "Remote control unavailable")?;
            let Some(grant) = access.as_ref().filter(|g| g.token == token) else {
                return Ok(());
            };
            if !grant_valid(&window, grant) {
                *access = None;
                return Ok(());
            }
        }
        tokio::time::sleep(Duration::from_millis(16)).await;
    }
}
#[tauri::command]
pub fn remote_input(
    window: WebviewWindow,
    state: tauri::State<Access>,
    token: String,
    action: Action,
) -> Result<(), String> {
    main_only(&window)?;
    let mut access = state.0.lock().map_err(|_| "Remote control unavailable")?;
    let grant = access
        .as_mut()
        .filter(|g| g.token == token)
        .ok_or("Доступ завершён")?;
    if !grant_valid(&window, grant) {
        *access = None;
        return Err("Remote control ended".into());
    }
    if !grant.rate.allow(Instant::now()) {
        return Ok(());
    }
    if input_blocked() {
        return Ok(());
    }
    let result = with_remote_monitor(&window, &grant.capture_id, &grant.source, || {
        let (display, rect) = screen(&grant.source)?;
        if display != grant.display || rect != grant.rect {
            return Err("Presentation monitor changed".into());
        }
        unsafe {
            let (inputs, target) = match action {
                Action::Pointer { x, y, button } => {
                    let p = point(rect, x, y).ok_or("Координаты вне экрана")?;
                    let mouse = |flags, data| INPUT {
                        r#type: INPUT_MOUSE,
                        Anonymous: INPUT_0 {
                            mi: MOUSEINPUT {
                                dwFlags: flags,
                                mouseData: data,
                                ..Default::default()
                            },
                        },
                    };
                    let events = match button.as_str() {
                        "move" => vec![],
                        "left" => {
                            vec![mouse(MOUSEEVENTF_LEFTDOWN, 0), mouse(MOUSEEVENTF_LEFTUP, 0)]
                        }
                        "right" => vec![
                            mouse(MOUSEEVENTF_RIGHTDOWN, 0),
                            mouse(MOUSEEVENTF_RIGHTUP, 0),
                        ],
                        "up" => vec![mouse(MOUSEEVENTF_WHEEL, 120)],
                        "down" => vec![mouse(MOUSEEVENTF_WHEEL, (-120i32) as u32)],
                        _ => return Err("Недопустимая кнопка".into()),
                    };
                    let target = WindowFromPoint(p);
                    if !allowed_target(target) {
                        return Ok(());
                    }
                    if stop_pressed() || !grant.status.active() {
                        return Err("Remote control ended".into());
                    }
                    if input_blocked() {
                        return Ok(());
                    }
                    if !grant.status.active() {
                        return Err("Remote control ended".into());
                    }
                    SetCursorPos(p.x, p.y).map_err(|e| e.to_string())?;
                    let mut actual = POINT::default();
                    if events.is_empty() || GetCursorPos(&mut actual).is_err() || actual != p {
                        return Ok(());
                    }
                    (events, Some((target, Some(p))))
                }
                Action::Key { key } => {
                    let target = GetForegroundWindow();
                    if !allowed_target(target)
                        || MonitorFromWindow(target, MONITOR_DEFAULTTONULL).0 as usize != display
                    {
                        return Ok(());
                    }
                    (
                        key_pair(&key).ok_or("Unsupported key")?.to_vec(),
                        Some((target, None)),
                    )
                }
            };
            let Some((target, point)) = target else {
                return Ok(());
            };
            let current = match point {
                Some(p) => {
                    let mut actual = POINT::default();
                    if GetCursorPos(&mut actual).is_err() || actual != p {
                        return Ok(());
                    }
                    WindowFromPoint(actual)
                }
                None => GetForegroundWindow(),
            };
            if target != current || !allowed_target(current) {
                return Ok(());
            }
            if stop_pressed() || !grant.status.active() {
                return Err("Remote control ended".into());
            }
            if input_blocked() {
                return Ok(());
            }
            if !grant.status.active() {
                return Err("Remote control ended".into());
            }
            if SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) != inputs.len() as u32 {
                return Err("Windows не разрешила ввод".into());
            }
        }
        Ok(())
    });
    if result.is_err() {
        *access = None;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rate_limit_is_per_grant_and_recovers_next_second() {
        let now = Instant::now();
        let mut rate = InputRate::new(now);
        for _ in 0..INPUT_BURST {
            assert!(rate.allow(now));
        }
        assert!(!rate.allow(now + Duration::from_millis(1)));
        assert!(rate.allow(now + Duration::from_millis(12)));
        assert!(rate.allow(now + Duration::from_secs(1)));
    }
    #[test]
    fn own_process_and_invalid_windows_are_denied() {
        assert!(!outside_own_tree(std::process::id()));
        assert!(!allowed_target(HWND::default()));
    }
    #[test]
    fn confines_coordinates() {
        let r = RECT {
            left: -1920,
            top: 0,
            right: 0,
            bottom: 1080,
        };
        assert_eq!(point(r, 1., 1.).unwrap(), POINT { x: -1, y: 1079 });
        assert_eq!(point(r, 0., 0.).unwrap().x, -1920);
        assert!(point(r, -0.01, 0.).is_none());
        assert!(point(r, f64::NAN, 1.).is_none());
    }
    #[test]
    fn no_remote_modifiers_or_stop_key() {
        for key in [
            "F8", "Escape", "Control", "Meta", "Alt", "Shift", "\n", "abc", "",
        ] {
            assert!(key_pair(key).is_none())
        }
        for key in ["я", " ", "Enter", "ArrowLeft"] {
            assert!(key_pair(key).is_some())
        }
    }
}
