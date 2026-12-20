//! Windows scratch verifier for the exact generation issued by a pinned supervisor.
//! This executable never captures a window and has no Tauri commands.
use windows::Win32::{
    Foundation::{FILETIME, HANDLE, HWND, RECT, WAIT_TIMEOUT},
    System::Threading::{GetProcessId, GetProcessTimes, OpenProcess, WaitForSingleObject,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE},
    UI::WindowsAndMessaging::{GetAncestor, GetClientRect, GetWindowThreadProcessId, GA_ROOT},
};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
struct Process(OwnedHandle);
impl Process { fn raw(&self) -> HANDLE { HANDLE(self.0.as_raw_handle()) } }
#[derive(Clone,Copy)]
pub struct Identity { hwnd: usize, pid: u32, create_time: u64 }
impl Identity {
    pub fn from_record(bytes: &[u8]) -> Option<Self> {
        if bytes.len()!=20 { return None; }
        let hwnd=usize::try_from(u64::from_le_bytes(bytes[..8].try_into().ok()?)).ok()?;
        let pid=u32::from_le_bytes(bytes[8..12].try_into().ok()?);
        let create_time=u64::from_le_bytes(bytes[12..20].try_into().ok()?);
        (hwnd!=0 && pid!=0 && create_time!=0).then_some(Self {hwnd,pid,create_time})
    }
}
pub struct VerifiedWindow { id: Identity, owner: Process, thread: u32 }
impl VerifiedWindow {
    pub fn raw_hwnd(&self) -> *mut std::ffi::c_void { self.id.hwnd as _ }
    pub fn new(id: Identity, width: i32, height: i32) -> Option<Self> {
        if width<=0 || height<=0 { return None; }
        let raw=unsafe {OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|PROCESS_SYNCHRONIZE,false,id.pid)}.ok()?;
        let owner=Process(unsafe {OwnedHandle::from_raw_handle(raw.0)});
        let mut actual_pid=0;
        let thread=unsafe {GetWindowThreadProcessId(HWND(id.hwnd as _),Some(&mut actual_pid))};
        if thread==0 || actual_pid!=id.pid {return None;}
        let result=Self {id,owner,thread};
        result.is_current(width,height).then_some(result)
    }
    pub fn is_current(&self,width:i32,height:i32) -> bool {
        unsafe {
            if WaitForSingleObject(self.owner.raw(),0)!=WAIT_TIMEOUT || GetProcessId(self.owner.raw())!=self.id.pid ||
                GetAncestor(HWND(self.id.hwnd as _),GA_ROOT)!=HWND(self.id.hwnd as _) {return false;}
            let (mut created,mut exited,mut kernel,mut user)=(FILETIME::default(),FILETIME::default(),FILETIME::default(),FILETIME::default());
            if GetProcessTimes(self.owner.raw(),&mut created,&mut exited,&mut kernel,&mut user).is_err() {return false;}
            let time=(u64::from(created.dwHighDateTime)<<32)|u64::from(created.dwLowDateTime);
            let mut owner=0;
            let mut size=RECT::default();
            if time!=self.id.create_time || GetClientRect(HWND(self.id.hwnd as _),&mut size).is_err() ||
                size.right-size.left!=width || size.bottom-size.top!=height {return false;}
            GetWindowThreadProcessId(HWND(self.id.hwnd as _),Some(&mut owner))==self.thread && owner==self.id.pid &&
                WaitForSingleObject(self.owner.raw(),0)==WAIT_TIMEOUT
        }
    }
}
