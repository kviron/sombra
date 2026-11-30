use super::{detector, LABEL};
use serde_json::{json, Value};
use std::cell::Cell;
use tauri::{AppHandle, Manager};
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows::{
    core::HSTRING,
    Win32::{
        Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM},
        UI::{
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, GetKeyState, GetKeyboardLayout, ToUnicodeEx,
            },
            WindowsAndMessaging::{
                CallNextHookEx, GetWindowLongPtrW, GetWindowThreadProcessId, PostMessageW,
                SetWindowsHookExW, UnhookWindowsHookEx, GWLP_HINSTANCE, HHOOK, KBDLLHOOKSTRUCT,
                LLKHF_ALTDOWN, LLKHF_UP, WH_KEYBOARD_LL, WM_APP,
            },
        },
    },
};

pub(super) const MESSAGE: u32 = WM_APP + 0x347;
pub(super) const CLOSE_MESSAGE: u32 = WM_APP + 0x348;

const ALT: u8 = 1;
const CONTROL: u8 = 2;
const META: u8 = 4;
const SHIFT: u8 = 8;
const UP: u8 = 16;
const CAPS_LOCK: u8 = 32;
const NUM_LOCK: u8 = 64;

thread_local! {
    static TARGET: Cell<Option<(HWND, HWND)>> = const { Cell::new(None) };
    static ESCAPE_HELD: Cell<bool> = const { Cell::new(false) };
}

#[derive(Default)]
pub(super) struct KeyboardBridge {
    hook: Cell<Option<HHOOK>>,
}

impl KeyboardBridge {
    pub fn update(&self, app: &AppHandle, overlay: HWND, game: Option<HWND>) -> bool {
        if let Some(game) = game {
            if self.hook.get().is_none() {
                let module = HINSTANCE(unsafe { GetWindowLongPtrW(overlay, GWLP_HINSTANCE) } as _);
                self.hook.set(unsafe {
                    SetWindowsHookExW(WH_KEYBOARD_LL, Some(route_key), Some(module), 0).ok()
                });
                if self.hook.get().is_some() {
                    devtools(
                        app,
                        "Emulation.setFocusEmulationEnabled",
                        json!({"enabled":true}),
                    );
                }
            }
            if self.hook.get().is_some() {
                TARGET.set(Some((overlay, game)));
            }
        } else if self.stop() {
            devtools(
                app,
                "Emulation.setFocusEmulationEnabled",
                json!({"enabled":false}),
            );
        }
        self.hook.get().is_some()
    }

    pub fn stop(&self) -> bool {
        TARGET.set(None);
        ESCAPE_HELD.set(false);
        self.hook.take().is_some_and(|hook| {
            let _ = unsafe { UnhookWindowsHookEx(hook) };
            true
        })
    }

    pub fn dispatch(&self, app: &AppHandle, key_and_scan: WPARAM, flags: LPARAM) {
        let Some((_, game)) = TARGET
            .get()
            .filter(|(_, game)| *game == detector::foreground())
        else {
            return;
        };
        let vk = (key_and_scan.0 & 0xffff) as u32;
        let scan = (key_and_scan.0 >> 16) as u32;
        let flags = flags.0 as u8;
        if !forwards(vk, flags) {
            return;
        }
        let up = flags & UP != 0;
        let translated = translate(vk, scan, flags, game);
        let text = if up || flags & CONTROL != 0 {
            ""
        } else {
            &translated
        };
        let friendly_key = match vk {
            0x08 => "Backspace",
            0x09 => "Tab",
            0x0d => "Enter",
            0x21 => "PageUp",
            0x22 => "PageDown",
            0x23 => "End",
            0x24 => "Home",
            0x25 => "ArrowLeft",
            0x26 => "ArrowUp",
            0x27 => "ArrowRight",
            0x28 => "ArrowDown",
            0x2d => "Insert",
            0x2e => "Delete",
            _ => &translated,
        };
        let mut event = json!({
            "type": if up { "keyUp" } else if text.is_empty() { "rawKeyDown" } else { "keyDown" },
            "modifiers": flags & 0xf,
            "key": friendly_key,
            "windowsVirtualKeyCode": vk,
            "nativeVirtualKeyCode": vk,
        });
        if !text.is_empty() {
            event["text"] = json!(text);
        }
        devtools(app, "Input.dispatchKeyEvent", event);
    }
}

fn forwards(vk: u32, modifiers: u8) -> bool {
    if modifiers & (ALT | META) != 0
        || (vk == 0x20 && modifiers & (CONTROL | SHIFT) == CONTROL | SHIFT)
    {
        return false;
    }
    matches!(vk, 0x08 | 0x09 | 0x0d | 0x20..=0x28 | 0x2d..=0x2e | 0x30..=0x39 | 0x41..=0x5a | 0x60..=0x6f | 0xba..=0xc0 | 0xdb..=0xe2)
}

fn escape_shortcut(vk: u32, flags: u8) -> bool {
    vk == 0x1b && flags & (ALT | CONTROL | META | SHIFT) == 0
}

unsafe extern "system" fn route_key(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == 0 && lparam.0 != 0 {
        if let Some((overlay, _)) = TARGET
            .get()
            .filter(|(_, game)| *game == detector::foreground())
        {
            let key = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
            let pressed = |vk| unsafe { GetAsyncKeyState(vk) } < 0;
            let toggled = |vk| (unsafe { GetKeyState(vk) } & 1) != 0;
            let mut flags = 0;
            for (active, flag) in [
                (key.flags.contains(LLKHF_ALTDOWN) || pressed(0x12), ALT),
                (pressed(0x11), CONTROL),
                (pressed(0x5b) || pressed(0x5c), META),
                (pressed(0x10), SHIFT),
                (key.flags.contains(LLKHF_UP), UP),
                (toggled(0x14), CAPS_LOCK),
                (toggled(0x90), NUM_LOCK),
            ] {
                if active {
                    flags |= flag;
                }
            }
            if key.vkCode == 0x1b {
                // Close on release so a held Escape won't repeat into the game.
                if flags & UP == 0 && (ESCAPE_HELD.get() || escape_shortcut(key.vkCode, flags)) {
                    ESCAPE_HELD.set(true);
                    return LRESULT(1);
                }
                if flags & UP != 0
                    && ESCAPE_HELD.replace(false)
                    && unsafe { PostMessageW(Some(overlay), CLOSE_MESSAGE, WPARAM(0), LPARAM(0)) }
                        .is_ok()
                {
                    return LRESULT(1);
                }
            }
            if forwards(key.vkCode, flags)
                && unsafe {
                    PostMessageW(
                        Some(overlay),
                        MESSAGE,
                        WPARAM((key.vkCode | key.scanCode << 16) as usize),
                        LPARAM(flags as isize),
                    )
                }
                .is_ok()
            {
                return LRESULT(1);
            }
        }
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

fn translate(vk: u32, scan: u32, flags: u8, game: HWND) -> String {
    let mut keys = [0; 256];
    keys[vk as usize] = 0x80;
    keys[0x10] = u8::from(flags & SHIFT != 0) << 7;
    keys[0x14] = u8::from(flags & CAPS_LOCK != 0);
    keys[0x90] = u8::from(flags & NUM_LOCK != 0);
    let mut output = [0; 8];
    let count = unsafe {
        let thread = GetWindowThreadProcessId(game, None);
        ToUnicodeEx(
            vk,
            scan,
            &keys,
            &mut output,
            4,
            Some(GetKeyboardLayout(thread)),
        )
    };
    if count > 0 && output[0] >= 32 && output[0] != 127 {
        String::from_utf16_lossy(&output[..(count as usize).min(output.len())])
    } else {
        String::new()
    }
}

pub(super) fn devtools(app: &AppHandle, method: &'static str, params: Value) {
    if let Some(overlay) = app.get_webview_window(LABEL) {
        let _ = overlay.with_webview(move |webview| unsafe {
            if let Ok(core) = webview.controller().CoreWebView2() {
                let handler =
                    CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
                let _ = core.CallDevToolsProtocolMethod(
                    &HSTRING::from(method),
                    &HSTRING::from(params.to_string()),
                    &handler,
                );
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typing_has_a_route_while_system_shortcuts_are_left_to_windows() {
        assert!(forwards(0x41, SHIFT));
        assert!(forwards(0x08, 0));
        assert!(forwards(0x56, CONTROL));
        assert!(!forwards(0x20, SHIFT | CONTROL));
        assert!(!forwards(0x09, ALT));
        assert!(!forwards(0x41, META));
        assert!(!forwards(0x1b, 0));
    }

    #[test]
    fn plain_escape_is_reserved_for_closing_but_system_chords_can_pass() {
        assert!(escape_shortcut(0x1b, 0));
        assert!(escape_shortcut(0x1b, UP | CAPS_LOCK));
        assert!(!escape_shortcut(0x1b, CONTROL));
        assert!(!escape_shortcut(0x1b, UP | ALT));
        assert!(!escape_shortcut(0x0d, 0));
    }
}
