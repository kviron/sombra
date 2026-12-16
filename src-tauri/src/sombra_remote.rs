use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::WebviewWindow;
use windows::Win32::{
    Foundation::{POINT, RECT},
    Graphics::Gdi::*,
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};
use windows_capture::monitor::Monitor;

struct Grant {
    token: String,
    source: String,
    display: usize,
    rect: RECT,
    since: Instant,
}
#[derive(Default)]
pub struct Access(Mutex<Option<Grant>>);

fn screen(source: &str) -> Result<(usize, RECT), String> {
    let screens = Monitor::enumerate().map_err(|e| e.to_string())?;
    if source == "system" && screens.len() != 1 {
        return Err(
            "Для нескольких мониторов выберите нужный экран в режиме совместимости.".into(),
        );
    }
    let handle = screens
        .iter()
        .map(|m| m.as_raw_hmonitor() as usize)
        .find(|h| source == "system" || source == format!("monitor:{h:x}"))
        .ok_or("Монитор недоступен")?;
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !unsafe { GetMonitorInfoW(HMONITOR(handle as _), &mut info) }.as_bool() {
        return Err("Монитор недоступен".into());
    }
    Ok((handle, info.rcMonitor))
}
fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Только из основного окна Sombra".into());
    }
    Ok(())
}
#[tauri::command]
pub fn remote_allow(
    window: WebviewWindow,
    state: tauri::State<Access>,
    source: String,
) -> Result<String, String> {
    main_only(&window)?;
    if !window.is_focused().unwrap_or(false) {
        return Err("Вернитесь в окно звонка.".into());
    }
    let (display, rect) = screen(&source)?;
    let token = uuid::Uuid::new_v4().to_string();
    *state.0.lock().unwrap() = Some(Grant {
        token: token.clone(),
        source,
        display,
        rect,
        since: Instant::now(),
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
    let mut access = state.0.lock().unwrap();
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
fn input_blocked() -> bool {
    [VK_F8, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN, VK_SHIFT]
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
            let mut access = state.0.lock().unwrap();
            let Some(grant) = access.as_ref().filter(|g| g.token == token) else {
                return Ok(());
            };
            if pressed(VK_F8) || grant.since.elapsed() >= Duration::from_secs(600) {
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
    let mut access = state.0.lock().unwrap();
    let grant = access
        .as_ref()
        .filter(|g| g.token == token)
        .ok_or("Доступ завершён")?;
    if grant.since.elapsed() > Duration::from_secs(600) {
        *access = None;
        return Err("Сеанс завершён".into());
    }
    if input_blocked() {
        return Ok(());
    }
    let (display, rect) = screen(&grant.source)?;
    if display != grant.display || rect != grant.rect {
        *access = None;
        return Err("Монитор изменился".into());
    }
    unsafe {
        let inputs = match action {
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
                    "left" => vec![mouse(MOUSEEVENTF_LEFTDOWN, 0), mouse(MOUSEEVENTF_LEFTUP, 0)],
                    "right" => vec![
                        mouse(MOUSEEVENTF_RIGHTDOWN, 0),
                        mouse(MOUSEEVENTF_RIGHTUP, 0),
                    ],
                    "up" => vec![mouse(MOUSEEVENTF_WHEEL, 120)],
                    "down" => vec![mouse(MOUSEEVENTF_WHEEL, (-120i32) as u32)],
                    _ => return Err("Недопустимая кнопка".into()),
                };
                if input_blocked() {
                    return Ok(());
                }
                SetCursorPos(p.x, p.y).map_err(|e| e.to_string())?;
                let mut actual = POINT::default();
                if events.is_empty() || GetCursorPos(&mut actual).is_err() || actual != p {
                    return Ok(());
                }
                events
            }
            Action::Key { key } => {
                let target = GetForegroundWindow();
                if target.is_invalid()
                    || MonitorFromWindow(target, MONITOR_DEFAULTTONULL).0 as usize != display
                {
                    return Ok(());
                }
                key_pair(&key).ok_or("Недопустимая клавиша")?.to_vec()
            }
        };
        if !input_blocked()
            && SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) != inputs.len() as u32
        {
            return Err("Windows не разрешила ввод".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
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
        for key in ["F8", "Control", "Meta", "Alt", "Shift", "\n", "abc", ""] {
            assert!(key_pair(key).is_none())
        }
        for key in ["я", " ", "Enter", "ArrowLeft"] {
            assert!(key_pair(key).is_some())
        }
    }
}
