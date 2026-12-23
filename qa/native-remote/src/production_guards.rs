use std::{time::{Duration,Instant},os::windows::io::{AsRawHandle,FromRawHandle,OwnedHandle}};use windows::Win32::{Foundation::{HANDLE,HWND,POINT,RECT},System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot,Process32FirstW,Process32NextW,PROCESSENTRY32W,TH32CS_SNAPPROCESS},UI::{WindowsAndMessaging::*,Input::KeyboardAndMouse::*}};
const MAX_INPUT_PER_SECOND: f64 = 90.0;
const INPUT_BURST: u32 = 12;
pub(super) struct InputRate {
    last: Instant,
    tokens: f64,
}
impl InputRate {
    pub(super) fn new(now: Instant) -> Self {
        Self {
            last: now,
            tokens: f64::from(INPUT_BURST),
        }
    }
    pub(super) fn allow(&mut self, now: Instant) -> bool {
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
pub(super) fn key_pair(key: &str) -> Option<[INPUT; 2]> {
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

pub(super) fn allowed_target(hwnd: HWND) -> bool {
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

pub(super) fn input_blocked() -> bool {
    [
        VK_ESCAPE, VK_F8, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN, VK_SHIFT,
    ]
    .into_iter()
    .any(pressed)
}

pub(crate) fn outside_own_tree(pid: u32) -> bool {
    use std::collections::{HashMap, HashSet};
    let own = std::process::id();
    if pid == own {
        return false;
    }
    let Ok(snapshot) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
        return false;
    };
    let owner = unsafe { OwnedHandle::from_raw_handle(snapshot.0) };
    let snapshot = HANDLE(owner.as_raw_handle());
    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    if unsafe { Process32FirstW(snapshot, &mut entry) }.is_err() {
        return false;
    }
    let mut parents = HashMap::new();
    loop {
        parents.insert(entry.th32ProcessID, entry.th32ParentProcessID);
        if unsafe { Process32NextW(snapshot, &mut entry) }.is_err() {
            break;
        }
    }
    if !parents.contains_key(&pid) {
        return false;
    }
    let mut current = pid;
    let mut seen = HashSet::new();
    while seen.insert(current) {
        if current == own {
            return false;
        }
        let Some(&parent) = parents.get(&current) else {
            break;
        };
        if parent == 0 {
            break;
        }
        current = parent;
    }
    true
}

pub(super) fn remote_monitor_matches(
    id: &str,
    source: &str,
    active_id: &str,
    active_source: &str,
    age: Duration,
    live: bool,
) -> bool {
    live && age < Duration::from_secs(5)
        && source.starts_with("monitor:")
        && id == active_id
        && source == active_source
}

