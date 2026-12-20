//! Windows scratch verifier for the exact generation issued by a pinned supervisor.
//! This executable never captures a window and has no Tauri commands.
use windows::Win32::{
    Foundation::{CloseHandle, FILETIME, HANDLE, HWND, RECT, WAIT_TIMEOUT},
    System::Threading::{GetProcessId, GetProcessTimes, OpenProcess, WaitForSingleObject,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE},
    UI::WindowsAndMessaging::{GetAncestor, GetClientRect, GetWindowThreadProcessId, GA_ROOT},
};
struct Process(HANDLE);
impl Drop for Process {
    fn drop(&mut self) { unsafe { let _ = CloseHandle(self.0); } }
}
#[derive(Clone,Copy)]
struct Identity { hwnd: HWND, pid: u32, create_time: u64 }
impl Identity {
    fn from_record(bytes: &[u8]) -> Option<Self> {
        if bytes.len()!=20 { return None; }
        let hwnd=usize::try_from(u64::from_le_bytes(bytes[..8].try_into().ok()?)).ok()?;
        let pid=u32::from_le_bytes(bytes[8..12].try_into().ok()?);
        let create_time=u64::from_le_bytes(bytes[12..20].try_into().ok()?);
        (hwnd!=0 && pid!=0 && create_time!=0).then_some(Self {hwnd: HWND(hwnd as _),pid,create_time})
    }
}
struct VerifiedWindow { id: Identity, owner: Process, thread: u32 }
impl VerifiedWindow {
    fn new(id: Identity, width: i32, height: i32) -> Option<Self> {
        if width<=0 || height<=0 { return None; }
        let owner=Process(unsafe {OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|PROCESS_SYNCHRONIZE,false,id.pid)}.ok()?);
        let mut actual_pid=0;
        let thread=unsafe {GetWindowThreadProcessId(id.hwnd,Some(&mut actual_pid))};
        if thread==0 || actual_pid!=id.pid {return None;}
        let result=Self {id,owner,thread};
        result.is_current(width,height).then_some(result)
    }
    fn is_current(&self,width:i32,height:i32) -> bool {
        unsafe {
            if WaitForSingleObject(self.owner.0,0)!=WAIT_TIMEOUT || GetProcessId(self.owner.0)!=self.id.pid ||
                GetAncestor(self.id.hwnd,GA_ROOT)!=self.id.hwnd {return false;}
            let (mut created,mut exited,mut kernel,mut user)=(FILETIME::default(),FILETIME::default(),FILETIME::default(),FILETIME::default());
            if GetProcessTimes(self.owner.0,&mut created,&mut exited,&mut kernel,&mut user).is_err() {return false;}
            let time=(u64::from(created.dwHighDateTime)<<32)|u64::from(created.dwLowDateTime);
            let mut owner=0;
            let mut size=RECT::default();
            if time!=self.id.create_time || GetClientRect(self.id.hwnd,&mut size).is_err() ||
                size.right-size.left!=width || size.bottom-size.top!=height {return false;}
            GetWindowThreadProcessId(self.id.hwnd,Some(&mut owner))==self.thread && owner==self.id.pid &&
                WaitForSingleObject(self.owner.0,0)==WAIT_TIMEOUT
        }
    }
}
fn main() {
    // Decimal fields are accepted *only* by this scratch validator, which doesn't capture.
    let fields=std::env::args().skip(1).map(|s|s.parse::<u64>()).collect::<Result<Vec<_>,_>>().unwrap_or_default();
    let [hwnd,pid,created,width,height]=fields.as_slice() else { std::process::exit(2) };
    let (Ok(pid),Ok(width),Ok(height))=(u32::try_from(*pid),i32::try_from(*width),i32::try_from(*height)) else {std::process::exit(2)};
    let mut record=[0;20];
    record[..8].copy_from_slice(&hwnd.to_le_bytes());
    record[8..12].copy_from_slice(&pid.to_le_bytes());
    record[12..].copy_from_slice(&created.to_le_bytes());
    let Some(id)=Identity::from_record(&record) else {std::process::exit(2)};
    let Some(known)=VerifiedWindow::new(id,width,height) else {std::process::exit(1)};
    assert!(known.is_current(width,height));
    let mut stale=id;
    stale.create_time^=1;
    assert!(VerifiedWindow::new(stale,width,height).is_none());
    assert!(!known.is_current(width,height+1));
    eprintln!("Verified exact live process incarnation and window extent; rejected stale creation time and wrong extent.");
}
