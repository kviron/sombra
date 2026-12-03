use std::path::PathBuf;
use windows::{
    core::PWSTR,
    Win32::{
        Foundation::{CloseHandle, FILETIME, HWND, POINT, RECT},
        Graphics::Gdi::{
            ClientToScreen, GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONULL,
        },
        System::Threading::{
            GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::WindowsAndMessaging::{
            GetAncestor, GetClientRect, GetDesktopWindow, GetForegroundWindow, GetShellWindow,
            GetWindowLongPtrW, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
            GA_ROOT, GWL_STYLE, WS_CAPTION, WS_THICKFRAME,
        },
    },
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct WindowKey {
    raw: usize,
    pid: u32,
    thread: u32,
}

impl WindowKey {
    #[cfg(test)]
    pub(super) fn fixture() -> Self {
        Self {
            raw: 1,
            pid: 2,
            thread: 3,
        }
    }

    pub fn hwnd(self) -> HWND {
        HWND(self.raw as _)
    }

    fn read(hwnd: HWND) -> Option<Self> {
        if hwnd.is_invalid() {
            return None;
        }
        let mut pid = 0;
        let thread = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        (pid != 0 && thread != 0).then_some(Self {
            raw: hwnd.0 as usize,
            pid,
            thread,
        })
    }

    pub fn is_current(self) -> bool {
        Self::read(self.hwnd()) == Some(self)
    }
}

pub(super) fn foreground() -> HWND {
    unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) }
}

pub(super) fn candidate(hwnd: HWND) -> Option<WindowKey> {
    let key = WindowKey::read(hwnd)?;
    if key.pid == std::process::id()
        || unsafe { hwnd == GetDesktopWindow() || hwnd == GetShellWindow() }
        || client_area(key).is_none()
    {
        return None;
    }
    Some(key)
}

pub(super) struct Process {
    pub image: PathBuf,
    pub creation: u64,
}

pub(super) fn process(key: WindowKey) -> Option<Process> {
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, key.pid) }.ok()?;
    let result = (|| {
        let mut image = vec![0u16; 32768];
        let mut length = image.len() as u32;
        let mut creation = FILETIME::default();
        unsafe {
            QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(image.as_mut_ptr()),
                &mut length,
            )
            .ok()?;
            GetProcessTimes(
                handle,
                &mut creation,
                &mut FILETIME::default(),
                &mut FILETIME::default(),
                &mut FILETIME::default(),
            )
            .ok()?;
        }
        let image = String::from_utf16(&image[..length as usize])
            .ok()?
            .to_lowercase();
        key.is_current().then_some(Process {
            image: PathBuf::from(image),
            creation: (u64::from(creation.dwHighDateTime) << 32)
                | u64::from(creation.dwLowDateTime),
        })
    })();
    let _ = unsafe { CloseHandle(handle) };
    result
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

pub(super) fn client_area(key: WindowKey) -> Option<Bounds> {
    let hwnd = key.hwnd();
    if !key.is_current()
        || unsafe {
            !IsWindow(Some(hwnd)).as_bool()
                || !IsWindowVisible(hwnd).as_bool()
                || IsIconic(hwnd).as_bool()
        }
    {
        return None;
    }
    let mut rect = RECT::default();
    let mut origin = POINT::default();
    unsafe { GetClientRect(hwnd, &mut rect) }.ok()?;
    if !unsafe { ClientToScreen(hwnd, &mut origin) }.as_bool()
        || rect.right <= 0
        || rect.bottom <= 0
    {
        return None;
    }
    Some(Bounds {
        x: origin.x,
        y: origin.y,
        width: rect.right,
        height: rect.bottom,
    })
}

pub(super) fn window_mode(key: WindowKey, area: Bounds) -> &'static str {
    let hwnd = key.hwnd();
    let style = unsafe { GetWindowLongPtrW(hwnd, GWL_STYLE) } as u32;
    if style == 0 {
        return "unknown";
    }
    let monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONULL) };
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
        return "unknown";
    }
    let rect = info.rcMonitor;
    if style & (WS_CAPTION | WS_THICKFRAME).0 == 0
        && (i64::from(area.x) - i64::from(rect.left)).abs() <= 2
        && (i64::from(area.y) - i64::from(rect.top)).abs() <= 2
        && (i64::from(area.x) + i64::from(area.width) - i64::from(rect.right)).abs() <= 2
        && (i64::from(area.y) + i64::from(area.height) - i64::from(rect.bottom)).abs() <= 2
    {
        "borderless"
    } else {
        "windowed"
    }
}
