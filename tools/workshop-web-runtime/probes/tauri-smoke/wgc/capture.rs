use crate::{HEIGHT,LEN,WIDTH,identity::{Identity,VerifiedWindow}};
use std::{fs::OpenOptions,io::{Read,Write},os::windows::{fs::OpenOptionsExt,process::CommandExt},
    path::Path,process::{Child,Command,Stdio},sync::{Arc,Condvar,Mutex},time::{Duration,Instant}};
use windows_capture::{capture::{CaptureControl,Context,GraphicsCaptureApiHandler},
    frame::Frame,graphics_capture_api::InternalCaptureControl,
    settings::{ColorFormat,CursorCaptureSettings,DirtyRegionSettings,DrawBorderSettings,
        MinimumUpdateIntervalSettings,SecondaryWindowSettings,Settings},window::Window};

struct Helper(Child);
impl Drop for Helper {
    fn drop(&mut self) {
        if let Some(mut input)=self.0.stdin.take(){ let _=input.write_all(b"stop\n"); }
        let until=Instant::now()+Duration::from_secs(2);
        while Instant::now()<until {
            if self.0.try_wait().ok().flatten().is_some(){ return; }
            std::thread::sleep(Duration::from_millis(20));
        }
        let _=self.0.kill();
        let _=self.0.wait();
    }
}

#[derive(Default)]
struct Slot { data:Option<Vec<u8>>, closed:bool }
type Queue=Arc<(Mutex<Slot>,Condvar)>;
struct Sink { queue:Queue, source:Arc<VerifiedWindow>, scratch:Vec<u8> }
impl GraphicsCaptureApiHandler for Sink {
    type Flags=(Queue,Arc<VerifiedWindow>);
    type Error=String;
    fn new(ctx:Context<Self::Flags>)->Result<Self,String>{
        Ok(Self{queue:ctx.flags.0,source:ctx.flags.1,scratch:Vec::new()})
    }
    fn on_frame_arrived(&mut self,frame:&mut Frame,control:InternalCaptureControl)->Result<(),String>{
        if !self.source.is_current(WIDTH as i32,HEIGHT as i32) ||
            frame.width()!=WIDTH as u32 || frame.height()!=HEIGHT as u32 {
            self.close();control.stop();return Err("unexpected source identity or extent".into());
        }
        let buffer=frame.buffer().map_err(|e|e.to_string())?;
        let pixels=buffer.as_nopadding_buffer(&mut self.scratch);
        if pixels.len()!=LEN {self.close();control.stop();return Err("unexpected source bytes".into());}
        let mut slot=self.queue.0.lock().map_err(|_|"frame lock")?;
        if slot.closed {control.stop();return Ok(());}
        let data=slot.data.get_or_insert_with(||Vec::with_capacity(LEN));
        data.clear();data.extend_from_slice(pixels);
        self.queue.1.notify_one();Ok(())
    }
    fn on_closed(&mut self)->Result<(),String>{self.close();Ok(())}
}
impl Sink {
    fn close(&self){if let Ok(mut slot)=self.queue.0.lock(){slot.closed=true;slot.data=None;self.queue.1.notify_all();}}
}
pub struct Live {
    control:Option<CaptureControl<Sink,String>>,
    queue:Queue, pub source:Arc<VerifiedWindow>, _helper:Helper,
}
impl Live {
    pub fn next(&self)->Result<Vec<u8>,String>{
        if !self.source.is_current(WIDTH as i32,HEIGHT as i32){return Err("WGC identity changed".into());}
        let slot=self.queue.0.lock().map_err(|_|"frame lock")?;
        let(mut slot,_)=self.queue.1.wait_timeout_while(slot,Duration::from_secs(3),|s|!s.closed&&s.data.is_none())
            .map_err(|_|"frame wait")?;
        if slot.closed || !self.source.is_current(WIDTH as i32,HEIGHT as i32){return Err("WGC source stopped".into());}
        slot.data.take().ok_or_else(||"WGC first-frame timeout".into())
    }
}
impl Drop for Live {
    fn drop(&mut self){if let Some(ctrl)=self.control.take(){let _=ctrl.stop();}}
}
fn fixed_source(path:&Path)->Result<(),String>{
    let js="const c=document.querySelector('canvas'),g=c.getContext('2d');c.width=1280;c.height=720;function f(t){const rev=Math.floor(t/700)%2;g.fillStyle=rev?'white':'black';g.fillRect(0,0,640,720);g.fillStyle=rev?'black':'white';g.fillRect(640,0,640,720);g.fillStyle='hsl('+Math.floor(t/10)%360+' 90% 50%)';g.fillRect(24,24,24,24);requestAnimationFrame(f)}requestAnimationFrame(f);";
    let p=serde_json::json!({"version":1,"html":"<style>body{margin:0}canvas{width:100vw;height:100vh;display:block}</style><canvas></canvas><script src=\"animation.js\"></script>","styles":[],"images":[],"scripts":[{"name":"animation.js","text":js}]});
    std::fs::write(path,format!("SOMBRA-WEB/1\n{p}")).map_err(|e|e.to_string())
}
pub fn start(path:&Path,expected:&str,folder:&Path)->Result<Live,String>{
    if expected.len()!=64 || !expected.bytes().all(|c|c.is_ascii_hexdigit()) ||
        path.file_name().and_then(|s|s.to_str())!=Some("SombraWorkshopWeb.exe"){return Err("unexpected helper identity".into());}
    let path=path.canonicalize().map_err(|e|e.to_string())?;
    let mut locked=OpenOptions::new().read(true).share_mode(1).open(&path).map_err(|e|e.to_string())?;
    let bytes=locked.metadata().map_err(|e|e.to_string())?.len();
    if bytes==0 || bytes>128*1024*1024 {return Err("unexpected helper size".into());}
    let mut digest=ring::digest::Context::new(&ring::digest::SHA256);
    let mut chunk=[0;64*1024];
    loop {let n=locked.read(&mut chunk).map_err(|e|e.to_string())?;if n==0{break;}digest.update(&chunk[..n]);}
    let actual:String=digest.finish().as_ref().iter().map(|n|format!("{n:02x}")).collect();
    if actual!=expected.to_ascii_lowercase(){return Err("helper digest mismatch".into());}
    let envelope=folder.join("synthetic-worker.bin");
    fixed_source(&envelope)?;
    let mut cmd=Command::new(path);
    cmd.env_clear();
    for key in ["SystemRoot","WINDIR","LOCALAPPDATA","TEMP","TMP","USERPROFILE"]{
        if let Some(value)=std::env::var_os(key){cmd.env(key,value);}
    }
    let mut helper=Helper(cmd.arg("--supervise-wgc-probe").arg(&envelope).args(["1920","1080"])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .creation_flags(0x0800_0000).spawn().map_err(|e|e.to_string())?);
    drop(locked);
    helper.0.stdin.as_mut().ok_or("no helper stdin")?.write_all(b"window\n").map_err(|e|e.to_string())?;
    let mut record=[0;20];
    helper.0.stdout.as_mut().ok_or("no helper stdout")?.read_exact(&mut record).map_err(|e|e.to_string())?;
    let identity=Identity::from_record(&record).ok_or("invalid helper record")?;
    let source=Arc::new(VerifiedWindow::new(identity,WIDTH as i32,HEIGHT as i32).ok_or("source identity or extent unverified")?);
    let queue=Queue::default();
    let control=Sink::start_free_threaded(Settings::new(Window::from_raw_hwnd(source.raw_hwnd()),
        CursorCaptureSettings::WithoutCursor,DrawBorderSettings::Default,SecondaryWindowSettings::Exclude,
        MinimumUpdateIntervalSettings::Default,DirtyRegionSettings::Default,ColorFormat::Rgba8,
        (queue.clone(),source.clone()))).map_err(|e|e.to_string())?;
    Ok(Live{control:Some(control),queue,source,_helper:helper})
}
