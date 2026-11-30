use super::{
    cursor::{CursorPoint, RelativeMouse},
    detector,
    keyboard::devtools,
    window::HitRegion,
};
use serde_json::json;
use std::{
    cell::{Cell, RefCell},
    collections::VecDeque,
};
use tauri::AppHandle;
use windows::Win32::{
    Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, POINT, WPARAM},
    UI::{
        Input::KeyboardAndMouse::GetAsyncKeyState,
        WindowsAndMessaging::{
            CallNextHookEx, GetCursorPos, GetWindowLongPtrW, PostMessageW, SetWindowsHookExW,
            UnhookWindowsHookEx, GWLP_HINSTANCE, HHOOK, MSLLHOOKSTRUCT, WH_MOUSE_LL, WM_APP,
            WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MOUSEHWHEEL,
            WM_MOUSEWHEEL, WM_RBUTTONDOWN, WM_RBUTTONUP,
        },
    },
};

pub(super) const MESSAGE: u32 = WM_APP + 0x349;

#[derive(Clone, Copy)]
pub(super) struct Target {
    pub overlay: HWND,
    pub game: HWND,
    pub bounds: detector::Bounds,
    pub dpi: u32,
    pub region: Option<HitRegion>,
}

impl Target {
    fn scale(self) -> f64 {
        96.0 / f64::from(self.dpi.max(96))
    }

    fn coordinates(self, point: POINT) -> (f64, f64) {
        let scale = self.scale();
        (
            (f64::from(point.x) - f64::from(self.bounds.x)) * scale,
            (f64::from(point.y) - f64::from(self.bounds.y)) * scale,
        )
    }

    fn contains(self, point: POINT) -> bool {
        let (x, y) = self.coordinates(point);
        let scale = self.scale();
        x >= 0.0
            && y >= 0.0
            && x < f64::from(self.bounds.width) * scale
            && y < f64::from(self.bounds.height) * scale
            && self.region.is_none_or(|region| region.contains(x, y))
    }

    fn clamp(self, (x, y): (f64, f64)) -> (f64, f64) {
        let scale = self.scale();
        (
            x.clamp(0.0, (f64::from(self.bounds.width) * scale - 1.0).max(0.0)),
            y.clamp(0.0, (f64::from(self.bounds.height) * scale - 1.0).max(0.0)),
        )
    }

    fn move_by(self, (x, y): (f64, f64), dx: i32, dy: i32) -> (f64, f64) {
        let scale = self.scale();
        self.clamp((x + f64::from(dx) * scale, y + f64::from(dy) * scale))
    }
}

#[derive(Clone, Copy)]
struct Event {
    position: (f64, f64),
    message: u32,
    delta: i16,
}

thread_local! {
    static TARGET: Cell<Option<Target>> = const { Cell::new(None) };
    static EVENTS: RefCell<VecDeque<Event>> = const { RefCell::new(VecDeque::new()) };
    static BUTTONS: Cell<u8> = const { Cell::new(0) };
    static VIRTUAL_POSITION: Cell<Option<(f64, f64)>> = const { Cell::new(None) };
}

#[derive(Default)]
pub(super) struct MouseBridge {
    hook: Cell<Option<HHOOK>>,
    last_move: Cell<Option<(f64, f64)>>,
    relative: RefCell<Option<RelativeMouse>>,
}

impl MouseBridge {
    pub fn update(&self, app: &AppHandle, target: Option<Target>) -> Option<CursorPoint> {
        let Some(target) = target else {
            self.stop();
            return None;
        };
        if self.hook.get().is_none() {
            let module =
                HINSTANCE(unsafe { GetWindowLongPtrW(target.overlay, GWLP_HINSTANCE) } as _);
            self.hook.set(unsafe {
                SetWindowsHookExW(WH_MOUSE_LL, Some(route_mouse), Some(module), 0).ok()
            });
        }
        if self.hook.get().is_none() {
            return None;
        }
        TARGET.set(Some(target));
        let system_position = || {
            let mut point = POINT::default();
            unsafe { GetCursorPos(&mut point) }
                .ok()
                .map(|()| target.coordinates(point))
        };
        let position = if target.region.is_none() {
            let existing = VIRTUAL_POSITION.get();
            let system = system_position();
            let initial = || {
                system
                    .filter(|position| target.clamp(*position) == *position)
                    .unwrap_or_else(|| {
                        (
                            f64::from(target.bounds.width) * target.scale() / 2.0,
                            f64::from(target.bounds.height) * target.scale() / 2.0,
                        )
                    })
            };
            if existing.is_none() {
                self.relative.replace(RelativeMouse::start(target.overlay));
            }
            let new_position = existing
                .map(|position| {
                    if self.relative.borrow().is_some() {
                        position
                    } else {
                        system.unwrap_or(position)
                    }
                })
                .unwrap_or_else(initial);
            let position = target.clamp(new_position);
            VIRTUAL_POSITION.set(Some(position));
            Some(position)
        } else {
            self.release_virtual_pointer();
            system_position()
        };
        if let Some(position) = position {
            if self.last_move.replace(Some(position)) != Some(position) {
                devtools(
                    app,
                    "Input.dispatchMouseEvent",
                    json!({
                        "type":"mouseMoved", "x":position.0, "y":position.1, "buttons":BUTTONS.get(), "modifiers":modifiers()
                    }),
                );
            }
        }
        VIRTUAL_POSITION.get().map(|(x, y)| CursorPoint { x, y })
    }

    pub fn stop(&self) {
        TARGET.set(None);
        self.release_virtual_pointer();
        BUTTONS.set(0);
        self.last_move.set(None);
        EVENTS.with_borrow_mut(VecDeque::clear);
        if let Some(hook) = self.hook.take() {
            let _ = unsafe { UnhookWindowsHookEx(hook) };
        }
    }

    fn release_virtual_pointer(&self) {
        VIRTUAL_POSITION.set(None);
        self.relative.replace(None);
    }

    pub fn raw_motion(&self, parameter: LPARAM) {
        let Some(target) = focused_target() else {
            return;
        };
        let Some(position) = VIRTUAL_POSITION.get() else {
            return;
        };
        if let Some((dx, dy)) = self
            .relative
            .borrow()
            .as_ref()
            .and_then(|raw| raw.movement(parameter))
        {
            VIRTUAL_POSITION.set(Some(target.move_by(position, dx, dy)));
        }
    }

    pub fn dispatch(&self, app: &AppHandle) {
        let Some(event) = EVENTS.with_borrow_mut(VecDeque::pop_front) else {
            return;
        };
        if focused_target().is_none() {
            return;
        }
        let (x, y) = event.position;
        let mut params = json!({"x":x, "y":y, "modifiers":modifiers()});
        if let Some((button, mask, down)) = mouse_button(event.message) {
            let buttons = if down {
                BUTTONS.get() | mask
            } else {
                BUTTONS.get() & !mask
            };
            BUTTONS.set(buttons);
            params["type"] = json!(if down {
                "mousePressed"
            } else {
                "mouseReleased"
            });
            params["button"] = json!(button);
            params["buttons"] = json!(buttons);
            params["clickCount"] = json!(1);
        } else {
            params["type"] = json!("mouseWheel");
            let horizontal = event.message == WM_MOUSEHWHEEL;
            params["deltaX"] = json!(if horizontal {
                i32::from(event.delta)
            } else {
                0
            });
            params["deltaY"] = json!(if horizontal {
                0
            } else {
                -i32::from(event.delta)
            });
        }
        devtools(app, "Input.dispatchMouseEvent", params);
    }
}

fn focused_target() -> Option<Target> {
    TARGET
        .get()
        .filter(|target| target.game == detector::foreground())
}

fn modifiers() -> u8 {
    let pressed = |key| u8::from(unsafe { GetAsyncKeyState(key) } < 0);
    pressed(0x12) | pressed(0x11) << 1 | (pressed(0x5b) | pressed(0x5c)) << 2 | pressed(0x10) << 3
}

fn mouse_button(message: u32) -> Option<(&'static str, u8, bool)> {
    match message {
        WM_LBUTTONDOWN | WM_LBUTTONUP => Some(("left", 1, message == WM_LBUTTONDOWN)),
        WM_RBUTTONDOWN | WM_RBUTTONUP => Some(("right", 2, message == WM_RBUTTONDOWN)),
        WM_MBUTTONDOWN | WM_MBUTTONUP => Some(("middle", 4, message == WM_MBUTTONDOWN)),
        _ => None,
    }
}

unsafe extern "system" fn route_mouse(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let message = wparam.0 as u32;
    let button = mouse_button(message);
    if code == 0
        && lparam.0 != 0
        && (button.is_some() || matches!(message, WM_MOUSEWHEEL | WM_MOUSEHWHEEL))
    {
        if let Some(target) = focused_target() {
            let info = unsafe { &*(lparam.0 as *const MSLLHOOKSTRUCT) };
            let release = button.is_some_and(|(_, mask, down)| !down && BUTTONS.get() & mask != 0);
            let virtual_position = VIRTUAL_POSITION.get();
            if (target.contains(info.pt) || release)
                && EVENTS.with_borrow_mut(|events| {
                    if events.len() >= 32
                        || unsafe {
                            PostMessageW(Some(target.overlay), MESSAGE, WPARAM(0), LPARAM(0))
                        }
                        .is_err()
                    {
                        return false;
                    }
                    events.push_back(Event {
                        position: virtual_position.unwrap_or_else(|| target.coordinates(info.pt)),
                        message,
                        delta: (info.mouseData >> 16) as i16,
                    });
                    true
                })
            {
                return LRESULT(1);
            }
        }
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passive_pointer_is_limited_to_the_toast_at_high_dpi() {
        let target = Target {
            overlay: HWND::default(),
            game: HWND::default(),
            bounds: detector::Bounds {
                x: 1920,
                y: 80,
                width: 1500,
                height: 900,
            },
            dpi: 144,
            region: Some(
                serde_json::from_value(json!({"x":800,"y":400,"width":200,"height":120})).unwrap(),
            ),
        };
        assert_eq!(
            target.coordinates(POINT { x: 3120, y: 680 }),
            (800.0, 400.0)
        );
        assert!(target.contains(POINT { x: 3120, y: 680 }));
        assert!(!target.contains(POINT { x: 3119, y: 680 }));
        assert!(!target.contains(POINT { x: 3420, y: 680 }));
        assert!(Target {
            region: None,
            ..target
        }
        .contains(POINT { x: 3119, y: 680 }));
    }

    #[test]
    fn mouse_buttons_have_matching_chromium_events() {
        assert_eq!(mouse_button(WM_LBUTTONDOWN), Some(("left", 1, true)));
        assert_eq!(mouse_button(WM_LBUTTONUP), Some(("left", 1, false)));
        assert_eq!(mouse_button(WM_MOUSEWHEEL), None);
    }

    #[test]
    fn relative_input_moves_the_virtual_position_without_the_system_pointer() {
        let target = Target {
            overlay: HWND::default(),
            game: HWND::default(),
            bounds: detector::Bounds {
                x: 400,
                y: 120,
                width: 1200,
                height: 900,
            },
            dpi: 144,
            region: None,
        };
        assert_eq!(target.move_by((400.0, 300.0), 60, -30), (440.0, 280.0));
        assert_eq!(target.move_by((400.0, 300.0), 1000, -1000), (799.0, 0.0));
    }
}
