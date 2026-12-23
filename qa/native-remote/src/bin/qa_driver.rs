//! Nothing runs here unless both the runner and exact synthetic input target are verified.
use sombra_remote_hosted_qa::safety::{guard_or_exit,require_hosted_input,BLOCKED};
use std::{thread,time::{Duration,Instant}};
use windows::{core::w,Win32::{Foundation::{HWND,LPARAM,RECT,WPARAM},UI::{WindowsAndMessaging::*,Input::KeyboardAndMouse::*}}};
#[path="../remote_status.rs"] mod remote_status;
#[path="../production_guards.rs"] mod production_guards;
use remote_status::Status;
use production_guards::{allowed_target,input_blocked,key_pair,remote_monitor_matches,InputRate};
const QUERY:u32=WM_APP+10;
fn blocked(reason:&str)->!{eprintln!("BLOCKED_NATIVE_QA: {reason}");std::process::exit(BLOCKED)}
unsafe fn pid(hwnd:HWND)->u32 {let mut pid=0;GetWindowThreadProcessId(hwnd,Some(&mut pid));pid}
unsafe fn count(hwnd:HWND,expected:u32)->usize{
    assert_eq!(pid(hwnd),expected);
    let mut result=0;
    assert_ne!(SendMessageTimeoutW(hwnd,QUERY,WPARAM(0),LPARAM(0),SMTO_ABORTIFHUNG,500,Some(&mut result)).0,0);
    result
}
unsafe fn attempt(status:&Status, hwnd:HWND, expected:u32, rate:&mut InputRate)->Result<(),&'static str>{
    // Exact fixture target. Same production checks are reproduced from source;
    // no actual Tauri Grant or monitor/video is fabricated.
    if !remote_monitor_matches("qa","monitor:fixture","qa","monitor:fixture",Duration::ZERO,true){return Err("binding");}
    if !status.active(){return Err("revoked");}
    if require_hosted_input().is_err(){return Err("guard");}
    if !rate.allow(Instant::now()) || input_blocked(){return Err("input blocked");}
    if pid(hwnd)!=expected || GetForegroundWindow()!=hwnd || !allowed_target(hwnd){return Err("target");}
    let pair=key_pair("x").expect("fixed predefined action");
    if input_blocked() || GetForegroundWindow()!=hwnd || pid(hwnd)!=expected {return Err("target changed");}
    if !status.active(){return Err("revoked");}
    if SendInput(&pair,std::mem::size_of::<INPUT>() as i32)!=pair.len() as u32{return Err("Windows denied input");}
    Ok(())
}
fn main(){
    guard_or_exit();
    let expected=std::env::args().nth(1).and_then(|v|v.parse::<u32>().ok()).expect("synthetic target PID");
    assert_ne!(expected,std::process::id());
    unsafe {
        let until=Instant::now()+Duration::from_secs(8);
        let target=loop{
            if let Ok(hwnd)=FindWindowW(w!("SombraRemoteHostedSyntheticTarget"),w!("Sombra Remote QA synthetic target")){
                if pid(hwnd)==expected {break hwnd;}
            }
            if Instant::now()>=until{blocked("synthetic target not visible");}
            thread::sleep(Duration::from_millis(50));
        };
        if !IsWindowVisible(target).as_bool() || !allowed_target(target){blocked("synthetic target not allowed");}
        if GetForegroundWindow()!=target {
            let _=SetForegroundWindow(target); // normal API only; no focus bypass
            thread::sleep(Duration::from_millis(100));
        }
        if GetForegroundWindow()!=target{blocked("unable to focus exact synthetic target");}
        let mut rect=RECT::default();GetWindowRect(target,&mut rect).expect("target rectangle");
        let status=Status::open(rect).expect("actual local indicator creation");
        assert!(status.active());
        let indicator=FindWindowW(w!("SombraAttendedControlStatus"),w!("Sombra Remote")).expect("actual native indicator");
        assert_eq!(pid(indicator),std::process::id());
        assert!(IsWindowVisible(indicator).as_bool());
        assert!(!allowed_target(indicator));
        assert_eq!(GetForegroundWindow(),target,"indicator stole activation");
        let initial=count(target,expected);
        assert_eq!(initial,0,"unexpected pre-existing synthetic input");
        let mut rate=InputRate::new(Instant::now());
        match attempt(&status,target,expected,&mut rate){
            Ok(())=>{},
            Err(reason)=>blocked(reason),
        }
        let until=Instant::now()+Duration::from_secs(2);
        while count(target,expected)==0 && Instant::now()<until {thread::sleep(Duration::from_millis(20));}
        assert_eq!(count(target,expected),1,"real predefined input not delivered");
        // Programmatic local button click, targeted only at the actual indicator's button.
        // This is not a global mouse injection and does not simulate physical input.
        let button=FindWindowExW(Some(indicator),None,w!("BUTTON"),None).expect("native revoke button");
        assert_eq!(pid(button),std::process::id());
        assert_eq!(GetParent(button).expect("button parent"),indicator);
        let mut result=0;
        assert_ne!(SendMessageTimeoutW(button,BM_CLICK,WPARAM(0),LPARAM(0),SMTO_ABORTIFHUNG,1000,Some(&mut result)).0,0);
        let until=Instant::now()+Duration::from_secs(2);
        while status.active() && Instant::now()<until {thread::sleep(Duration::from_millis(20));}
        assert!(!status.active(),"actual button did not revoke");
        assert_eq!(attempt(&status,target,expected,&mut rate),Err("revoked"));
        thread::sleep(Duration::from_millis(100));
        assert_eq!(count(target,expected),1,"input occurred after revocation");
        assert!(!IsWindow(Some(indicator)).as_bool(),"indicator survived revoke");
        println!("PASS_NATIVE_QA: exact synthetic HWND received one x; native revoke button ended status; post-revoke gate denied");
    }
}
