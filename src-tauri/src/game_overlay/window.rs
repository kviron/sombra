use super::{cursor, detector, emit_status, ipc, keyboard, main_hwnd, mouse, Mode, Overlay, LABEL};
use serde::Deserialize;
use std::{
    cell::Cell,
    time::{Duration, Instant},
};
use tauri::{webview::PageLoadEvent, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
    UI::{
        HiDpi::GetDpiForWindow,
        Input::KeyboardAndMouse::{
            RegisterHotKey, UnregisterHotKey, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, VK_ESCAPE,
            VK_SPACE,
        },
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{
            GetWindow, GetWindowLongPtrW, GetWindowRect, IsWindowVisible, KillTimer, SetTimer,
            SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, GW_HWNDPREV, HWND_TOPMOST, MA_NOACTIVATE,
            SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE,
            SWP_NOZORDER, SWP_SHOWWINDOW, WM_HOTKEY, WM_INPUT, WM_MOUSEACTIVATE, WM_NCDESTROY,
            WM_TIMER, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
        },
    },
};

const TIMER: usize = 0x5347;
const HOTKEY: i32 = 0x5347;
const ESCAPE_HOTKEY: i32 = 0x5348;

#[derive(Clone, Copy, Deserialize)]
pub(crate) struct HitRegion {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl HitRegion {
    pub fn valid(self) -> bool {
        [self.x, self.y, self.width, self.height]
            .iter()
            .all(|value| value.is_finite())
            && self.width > 0.0
            && self.height > 0.0
    }

    pub(super) fn contains(self, x: f64, y: f64) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.width && y < self.y + self.height
    }
}

struct NativeWindow {
    app: AppHandle,
    hotkey_registered: Cell<bool>,
    escape_registered: Cell<bool>,
    keyboard: keyboard::KeyboardBridge,
    mouse: mouse::MouseBridge,
    last_hotkey_attempt: Cell<Option<Instant>>,
    last_cursor: Cell<Option<cursor::CursorPoint>>,
}

pub(super) fn setup(app: &tauri::App) -> tauri::Result<()> {
    let overlay =
        WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("game-overlay.html".into()))
            .title("Игровой оверлей Sombra")
            .inner_size(640.0, 480.0)
            .visible(false)
            .focused(false)
            .focusable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .disable_drag_drop_handler()
            .on_navigation(|url| {
                matches!(url.host_str(), Some("tauri.localhost" | "127.0.0.1"))
                    && url.path() == "/game-overlay.html"
            })
            .on_page_load(|webview, payload| {
                if payload.event() == PageLoadEvent::Started {
                    super::clear_ready(webview.app_handle());
                }
            })
            .build()?;
    let hwnd = overlay.hwnd()?;
    configure_input_window(hwnd);
    let native = Box::new(NativeWindow {
        app: app.handle().clone(),
        hotkey_registered: Cell::new(false),
        escape_registered: Cell::new(false),
        keyboard: keyboard::KeyboardBridge::default(),
        mouse: mouse::MouseBridge::default(),
        last_hotkey_attempt: Cell::new(None),
        last_cursor: Cell::new(None),
    });
    let native = Box::into_raw(native);
    if !unsafe { SetWindowSubclass(hwnd, Some(subclass), TIMER, native as usize) }.as_bool() {
        unsafe {
            drop(Box::from_raw(native));
        }
        let _ = overlay.destroy();
        return Err(tauri::Error::Anyhow(
            windows::core::Error::from_thread().into(),
        ));
    }
    if unsafe { SetTimer(Some(hwnd), TIMER, 25, None) } == 0 {
        let _ = overlay.destroy();
        return Err(tauri::Error::Anyhow(
            windows::core::Error::from_thread().into(),
        ));
    }
    Ok(())
}

unsafe extern "system" fn subclass(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    data: usize,
) -> LRESULT {
    let native = unsafe { &*(data as *const NativeWindow) };
    match message {
        WM_TIMER if wparam.0 == TIMER => {
            let mode = refresh(&native.app, hwnd);
            update_hotkey(native, hwnd, mode);
            return LRESULT(0);
        }
        WM_HOTKEY if wparam.0 == HOTKEY as usize => {
            if refresh(&native.app, hwnd) == Mode::Interactive {
                let _ = close(&native.app, hwnd);
            } else {
                let _ = open(&native.app, hwnd);
            }
            return LRESULT(0);
        }
        WM_HOTKEY if wparam.0 == ESCAPE_HOTKEY as usize => {
            if refresh(&native.app, hwnd) == Mode::Interactive {
                let _ = close(&native.app, hwnd);
            }
            return LRESULT(0);
        }
        keyboard::CLOSE_MESSAGE => {
            if refresh(&native.app, hwnd) == Mode::Interactive {
                let _ = close(&native.app, hwnd);
            }
            return LRESULT(0);
        }
        WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
        keyboard::MESSAGE => {
            native.keyboard.dispatch(&native.app, wparam, lparam);
            return LRESULT(0);
        }
        mouse::MESSAGE => {
            native.mouse.dispatch(&native.app);
            return LRESULT(0);
        }
        WM_INPUT => native.mouse.raw_motion(lparam),
        WM_NCDESTROY => unsafe {
            let _ = KillTimer(Some(hwnd), TIMER);
            native.keyboard.stop();
            native.mouse.stop();
            if native.hotkey_registered.get() {
                let _ = UnregisterHotKey(Some(hwnd), HOTKEY);
            }
            if native.escape_registered.get() {
                let _ = UnregisterHotKey(Some(hwnd), ESCAPE_HOTKEY);
            }
            let _ = RemoveWindowSubclass(hwnd, Some(subclass), id);
            drop(Box::from_raw(data as *mut NativeWindow));
        },
        _ => {}
    }
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}

fn update_hotkey(native: &NativeWindow, hwnd: HWND, mode: Mode) {
    let foreground = detector::foreground();
    let target = native
        .app
        .state::<Overlay>()
        .lock()
        .ok()
        .and_then(|session| {
            let active = session
                .active
                .as_ref()
                .filter(|active| active.target.key.hwnd() == foreground)?;
            let region = match mode {
                Mode::Interactive => None,
                Mode::Passive => Some(session.hit_region?),
                Mode::Hidden => return None,
            };
            Some(mouse::Target {
                overlay: hwnd,
                game: foreground,
                bounds: active.bounds,
                dpi: unsafe { GetDpiForWindow(hwnd) },
                region,
            })
        });
    let focused_game = target
        .filter(|_| mode == Mode::Interactive)
        .map(|target| target.game);
    let keyboard_routes_escape = native.keyboard.update(&native.app, hwnd, focused_game);
    let cursor = native.mouse.update(&native.app, target);
    if native.last_cursor.replace(cursor) != cursor {
        let _ = ipc::emit(&native.app, LABEL, "game-overlay-cursor", &cursor);
    }
    let escape_for_game = focused_game.is_some() && !keyboard_routes_escape;
    if escape_for_game && !native.escape_registered.get() {
        native.escape_registered.set(unsafe {
            RegisterHotKey(
                Some(hwnd),
                ESCAPE_HOTKEY,
                MOD_NOREPEAT,
                u32::from(VK_ESCAPE.0),
            )
            .is_ok()
        });
    } else if !escape_for_game && native.escape_registered.replace(false) {
        let _ = unsafe { UnregisterHotKey(Some(hwnd), ESCAPE_HOTKEY) };
    }

    if mode == Mode::Hidden {
        if native.hotkey_registered.replace(false) {
            let _ = unsafe { UnregisterHotKey(Some(hwnd), HOTKEY) };
        }
        native.last_hotkey_attempt.set(None);
    } else if !native.hotkey_registered.get()
        && native
            .last_hotkey_attempt
            .get()
            .is_none_or(|last| last.elapsed() > Duration::from_secs(2))
    {
        native.last_hotkey_attempt.set(Some(Instant::now()));
        native.hotkey_registered.set(unsafe {
            RegisterHotKey(
                Some(hwnd),
                HOTKEY,
                MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT,
                u32::from(VK_SPACE.0),
            )
            .is_ok()
        });
    }
}

fn configure_input_window(hwnd: HWND) {
    let previous = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) };
    // Keep presentation stable across modes. Mouse input is routed separately.
    let style = previous | (WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_LAYERED).0 as isize;
    unsafe {
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style);
    }
}

fn game_is_above_overlay(game: HWND, overlay: HWND) -> bool {
    if unsafe { GetWindowLongPtrW(game, GWL_EXSTYLE) } & WS_EX_TOPMOST.0 as isize == 0 {
        return false;
    }
    let mut window = overlay;
    // Both windows can be topmost. Check their relative order before asking Windows to raise ours.
    for _ in 0..64 {
        let Ok(previous) = (unsafe { GetWindow(window, GW_HWNDPREV) }) else {
            return false;
        };
        if previous == game {
            return true;
        }
        window = previous;
    }
    false
}

fn place(hwnd: HWND, mode: Mode, placement: Option<(HWND, detector::Bounds)>) {
    let visible = unsafe { IsWindowVisible(hwnd) }.as_bool();
    let Some((game, bounds)) = placement.filter(|_| mode != Mode::Hidden) else {
        if visible {
            let _ = unsafe {
                SetWindowPos(
                    hwnd,
                    None,
                    0,
                    0,
                    0,
                    0,
                    SWP_HIDEWINDOW | SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER,
                )
            };
        }
        return;
    };
    let mut previous = RECT::default();
    let matches = unsafe { GetWindowRect(hwnd, &mut previous) }.is_ok()
        && previous.left == bounds.x
        && previous.top == bounds.y
        && previous.right - previous.left == bounds.width
        && previous.bottom - previous.top == bounds.height;
    if !visible || !matches || game_is_above_overlay(game, hwnd) {
        let _ = unsafe {
            SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                bounds.x,
                bounds.y,
                bounds.width,
                bounds.height,
                SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW,
            )
        };
    }
}

pub(super) fn refresh(app: &AppHandle, hwnd: HWND) -> Mode {
    let foreground = detector::foreground();
    let main = main_hwnd(app);
    let state = app.state::<Overlay>();
    let Ok(mut session) = state.lock() else {
        return Mode::Hidden;
    };
    session.refresh(foreground, hwnd, main);
    let status = session.status();
    let emit = session.last_status.as_ref() != Some(&status);
    if emit {
        session.last_status = Some(status.clone());
    }
    let placement = session
        .active
        .as_ref()
        .map(|active| (active.target.key.hwnd(), active.bounds));
    drop(session);
    place(hwnd, status.mode, placement);
    if emit {
        let mode = status.mode;
        emit_status(app, status);
        return mode;
    }
    status.mode
}

pub(super) fn open(app: &AppHandle, hwnd: HWND) -> Result<(), String> {
    match refresh(app, hwnd) {
        Mode::Interactive => return Ok(()),
        Mode::Hidden => return Err("Игровое окно недоступно".into()),
        Mode::Passive => {}
    }
    app.state::<Overlay>().lock()?.mode = Mode::Interactive;
    if refresh(app, hwnd) == Mode::Interactive {
        Ok(())
    } else {
        Err("Игровое окно недоступно".into())
    }
}

pub(super) fn close(app: &AppHandle, hwnd: HWND) -> Result<(), String> {
    let state = app.state::<Overlay>();
    let mut session = state.lock()?;
    if session.mode != Mode::Interactive {
        return Ok(());
    }
    session.mode = Mode::Passive;
    session.revision = session.revision.wrapping_add(1);
    drop(session);
    refresh(app, hwnd);
    Ok(())
}
