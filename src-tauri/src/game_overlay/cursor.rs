use serde::Serialize;
use std::mem::size_of;
use windows::Win32::{
    Foundation::{HWND, LPARAM},
    UI::Input::{
        GetRawInputData, GetRegisteredRawInputDevices, RegisterRawInputDevices, HRAWINPUT,
        MOUSE_MOVE_ABSOLUTE, RAWINPUT, RAWINPUTDEVICE, RAWINPUTHEADER, RIDEV_INPUTSINK,
        RIDEV_REMOVE, RID_INPUT, RIM_TYPEMOUSE,
    },
};

#[derive(Clone, Copy, PartialEq, Serialize)]
pub(super) struct CursorPoint {
    pub x: f64,
    pub y: f64,
}

const DEVICE_SIZE: u32 = size_of::<RAWINPUTDEVICE>() as u32;

pub(super) struct RelativeMouse {
    registration: RAWINPUTDEVICE,
    previous: Option<RAWINPUTDEVICE>,
}

impl RelativeMouse {
    pub fn start(window: HWND) -> Option<Self> {
        let previous = mouse_registration().ok()?;
        let registration = RAWINPUTDEVICE {
            usUsagePage: 1,
            usUsage: 2,
            dwFlags: RIDEV_INPUTSINK,
            hwndTarget: window,
        };
        unsafe { RegisterRawInputDevices(&[registration], DEVICE_SIZE) }.ok()?;
        Some(Self {
            registration,
            previous,
        })
    }

    pub fn movement(&self, parameter: LPARAM) -> Option<(i32, i32)> {
        let mut input = RAWINPUT::default();
        let mut size = size_of::<RAWINPUT>() as u32;
        let read = unsafe {
            GetRawInputData(
                HRAWINPUT(parameter.0 as _),
                RID_INPUT,
                Some((&mut input as *mut RAWINPUT).cast()),
                &mut size,
                size_of::<RAWINPUTHEADER>() as u32,
            )
        };
        if read != size_of::<RAWINPUT>() as u32 || input.header.dwType != RIM_TYPEMOUSE.0 {
            return None;
        }
        let mouse = unsafe { input.data.mouse };
        (mouse.usFlags.0 & MOUSE_MOVE_ABSOLUTE.0 == 0).then_some((mouse.lLastX, mouse.lLastY))
    }
}

impl Drop for RelativeMouse {
    fn drop(&mut self) {
        // Tao also registers mouse input. Restore its target only if ours is still installed.
        if mouse_registration().ok().flatten() == Some(self.registration) {
            let restore = self.previous.unwrap_or(RAWINPUTDEVICE {
                dwFlags: RIDEV_REMOVE,
                hwndTarget: HWND::default(),
                ..self.registration
            });
            let _ = unsafe { RegisterRawInputDevices(&[restore], DEVICE_SIZE) };
        }
    }
}

fn mouse_registration() -> Result<Option<RAWINPUTDEVICE>, ()> {
    let mut count = 0;
    if unsafe { GetRegisteredRawInputDevices(None, &mut count, DEVICE_SIZE) } == u32::MAX
        || count > 128
    {
        return Err(());
    }
    if count == 0 {
        return Ok(None);
    }
    let mut devices = vec![RAWINPUTDEVICE::default(); count as usize];
    let read = unsafe {
        GetRegisteredRawInputDevices(Some(devices.as_mut_ptr()), &mut count, DEVICE_SIZE)
    };
    if read == u32::MAX || read as usize > devices.len() {
        return Err(());
    }
    Ok(devices
        .into_iter()
        .take(read as usize)
        .find(|device| device.usUsagePage == 1 && device.usUsage == 2))
}
