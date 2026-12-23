//! Only this sibling synthetic window can receive the QA action.
use sombra_remote_hosted_qa::safety::guard_or_exit;
use std::sync::atomic::{AtomicUsize,Ordering};
use windows::{core::w,Win32::{
    Foundation::{HINSTANCE,HWND,LPARAM,LRESULT,WPARAM},
    Graphics::Gdi::{GetSysColorBrush,COLOR_WINDOW},
    System::LibraryLoader::GetModuleHandleW,
    UI::WindowsAndMessaging::*,
}};
const QUERY:u32=WM_APP+10;
static RECEIVED:AtomicUsize=AtomicUsize::new(0);
unsafe extern "system" fn wnd(hwnd:HWND,msg:u32,w:WPARAM,l:LPARAM)->LRESULT{
    match msg {
        WM_CHAR if w.0==b'x' as usize => {RECEIVED.fetch_add(1,Ordering::SeqCst);LRESULT(0)}
        QUERY => LRESULT(RECEIVED.load(Ordering::SeqCst) as isize),
        WM_TIMER | WM_CLOSE => {let _=DestroyWindow(hwnd);LRESULT(0)}
        WM_DESTROY => {PostQuitMessage(0);LRESULT(0)}
        _ => DefWindowProcW(hwnd,msg,w,l),
    }
}
fn main(){
    guard_or_exit();
    unsafe {
        let instance=HINSTANCE(GetModuleHandleW(None).expect("module").0);
        let class=w!("SombraRemoteHostedSyntheticTarget");
        let registration=WNDCLASSW{lpfnWndProc:Some(wnd),hInstance:instance,lpszClassName:class,hbrBackground:GetSysColorBrush(COLOR_WINDOW),..Default::default()};
        assert_ne!(RegisterClassW(&registration),0);
        let hwnd=CreateWindowExW(WINDOW_EX_STYLE(0),class,w!("Sombra Remote QA synthetic target"),
            WS_OVERLAPPEDWINDOW,100,100,480,220,None,None,Some(instance),None).expect("create synthetic target");
        assert_ne!(SetTimer(Some(hwnd),1,30_000,None),0);
        let _=ShowWindow(hwnd,SW_SHOW);
        let _=ShowWindow(hwnd,SW_SHOW);
        let _=SetForegroundWindow(hwnd);
        println!("SYNTHETIC_TARGET_READY pid={}",std::process::id());
        let mut msg=MSG::default();
        loop{
            if GetMessageW(&mut msg,None,0,0).0<=0{break;}
            let _=TranslateMessage(&msg);DispatchMessageW(&msg);
        }
        let _=UnregisterClassW(class,Some(instance));
    }
}
