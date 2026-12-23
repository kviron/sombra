//! Runner-only guard. No alternate desktop, no elevation, no input bypass.
use windows::Win32::{
    Foundation::HANDLE,
    System::{StationsAndDesktops::*,Threading::GetCurrentThreadId},
    UI::WindowsAndMessaging::WSF_VISIBLE,
};
pub fn require_hosted_input()->Result<(),String>{
    for (name,expected) in [
        ("GITHUB_ACTIONS","true"),("RUNNER_ENVIRONMENT","github-hosted"),
        ("RUNNER_OS","Windows"),("SOMBRA_REMOTE_QA","isolated-synthetic-only")
    ] {
        if std::env::var(name).ok().as_deref()!=Some(expected) {return Err(format!("hosted runner guard: {name}"));}
    }
    let workspace=std::env::var("GITHUB_WORKSPACE").map_err(|_|"missing GITHUB_WORKSPACE")?;
    let path=std::fs::canonicalize(workspace).map_err(|_|"invalid runner workspace")?;
    let exe=std::fs::canonicalize(std::env::current_exe().map_err(|_|"no executable path")?).map_err(|_|"invalid executable path")?;
    let lower=path.to_string_lossy().to_ascii_lowercase();
    if !(lower.starts_with(r"\\?\d:\a\") || lower.starts_with(r"d:\a\")) || !exe.starts_with(&path) {
        return Err("Not the normal isolated hosted runner workspace".into());
    }
    unsafe {
        let station=GetProcessWindowStation().map_err(|_|"no window station")?;
        let station=HANDLE(station.0);
        let mut flags=USEROBJECTFLAGS::default();
        GetUserObjectInformationW(station,UOI_FLAGS,Some((&mut flags as *mut USEROBJECTFLAGS).cast()),std::mem::size_of::<USEROBJECTFLAGS>() as u32,None).map_err(|_|"window station flags unavailable")?;
        if flags.dwFlags & WSF_VISIBLE as u32==0 || name(station)?!="WinSta0" {
            return Err("window station is noninteractive".into());
        }
        let current=GetThreadDesktop(GetCurrentThreadId()).map_err(|_|"no thread desktop")?;
        let current=name(HANDLE(current.0))?;
        let input=OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0),false,DESKTOP_READOBJECTS).map_err(|_|"input desktop not accessible")?;
        let input_name=name(HANDLE(input.0));
        let _=CloseDesktop(input);
        if current!="Default" || input_name? != current {return Err("current desktop is not visible Default input desktop".into());}
    }
    Ok(())
}
unsafe fn name(handle:HANDLE)->Result<String,String>{
    let mut buffer=[0u16;256];
    GetUserObjectInformationW(handle,UOI_NAME,Some(buffer.as_mut_ptr().cast()),(buffer.len()*2) as u32,None).map_err(|_|"cannot identify desktop/window station")?;
    let end=buffer.iter().position(|v|*v==0).unwrap_or(buffer.len());
    String::from_utf16(&buffer[..end]).map_err(|_|"desktop name invalid".into())
}
pub const BLOCKED:i32=77;
pub fn guard_or_exit(){
    if let Err(reason)=require_hosted_input(){eprintln!("BLOCKED_NATIVE_QA: {reason}");std::process::exit(BLOCKED);}
}
