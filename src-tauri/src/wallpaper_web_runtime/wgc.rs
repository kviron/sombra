//! Experimental WGC data path. Not an authority for choosing a window.
use super::WgcProducerSample;
use std::{
    sync::{atomic::{AtomicU32, AtomicU64, Ordering}, Arc},
    time::{Duration, Instant},
};
use windows_capture::{capture::{CaptureControl,Context,GraphicsCaptureApiHandler},
    frame::Frame,graphics_capture_api::InternalCaptureControl,
    settings::{ColorFormat,CursorCaptureSettings,DirtyRegionSettings,DrawBorderSettings,
        MinimumUpdateIntervalSettings,SecondaryWindowSettings,Settings},window::Window};

mod copy_budget;
mod frame_slot;
mod identity;
mod opacity;
mod readback_admission;
use copy_budget::CopyBudget;
use frame_slot::{FrameLease, FrameSlot, FRAME_IDLE};
use identity::{Identity,VerifiedWindow};
use readback_admission::ReadbackAdmission;
type Queue=Arc<FrameSlot>;
struct Sink {
    queue: Queue,
    source: Arc<VerifiedWindow>,
    scratch: Vec<u8>,
    width: i32,
    height: i32,
    bytes: usize,
    measurement: Arc<AtomicU64>,
    cadence: Option<(u64, Instant, u64)>,
    copy_budget: Option<(u64, CopyBudget)>,
    budget_enabled: bool,
    admission: Arc<ReadbackAdmission>,
}
impl GraphicsCaptureApiHandler for Sink {
    type Flags=(Queue,Arc<VerifiedWindow>,i32,i32,usize,Arc<AtomicU64>,bool,Arc<ReadbackAdmission>);
    type Error=String;
    fn new(ctx:Context<Self::Flags>)->Result<Self,String>{
        let (queue, source, width, height, bytes, measurement, budget_enabled, admission) = ctx.flags;
        Ok(Self {
            queue, source, scratch: Vec::new(), width, height, bytes, measurement, cadence: None,
            copy_budget: None, budget_enabled, admission,
        })
    }
    fn on_frame_arrived(&mut self,frame:&mut Frame,control:InternalCaptureControl)->Result<(),String>{
        let epoch = self.measurement.load(Ordering::Relaxed);
        let received = (epoch & 1 != 0).then(Instant::now);
        // Count source callbacks independently of demand and copy admission.
        let mut producer = received.map(|received| {
            let cadence = self.cadence.get_or_insert((epoch, received, 0));
            if cadence.0 != epoch {
                *cadence = (epoch, received, 0);
            }
            cadence.2 += 1;
            WgcProducerSample {
                epoch,
                sequence: cadence.2,
                received_us: received.duration_since(cadence.1).as_micros() as u64,
                readback_us: 0,
            }
        });
        let Some(permit) = self.admission.admit() else { return Ok(()); };
        let lookahead_at = permit.lookahead().then(Instant::now);
        if !self.source.is_current(self.width,self.height) ||
            frame.width()!=self.width as u32 || frame.height()!=self.height as u32 {
            self.queue.close();control.stop();return Err("unexpected source identity or extent".into());
        }
        if permit.producer() && self.budget_enabled {
            if self.copy_budget.as_ref().is_none_or(|(generation, _)| *generation != permit.generation()) {
                self.copy_budget = Some((permit.generation(), CopyBudget::new()));
            }
            let (_, budget) = self.copy_budget.as_mut().expect("copy budget initialized");
            let timestamp = frame.timestamp().ok().map(|value| value.Duration);
            if !budget.admit(timestamp, received.unwrap_or_else(Instant::now)) {
                return Ok(());
            }
        }
        let readback_start = producer.is_some().then(Instant::now);
        let buffer=frame.buffer().map_err(|e|e.to_string())?;
        if let Some(sample) = producer.as_mut() {
            sample.readback_us = elapsed_us(readback_start);
        }
        let pixels=buffer.as_nopadding_buffer(&mut self.scratch);
        if pixels.len()!=self.bytes {self.queue.close();control.stop();return Err("unexpected source bytes".into());}
        if !self.queue.publish_if(pixels, producer, lookahead_at, || self.admission.current(&permit))? {control.stop();}
        Ok(())
    }
    fn on_closed(&mut self)->Result<(),String>{self.queue.close();Ok(())}
}
pub(super) struct Capture {
    control:Option<CaptureControl<Sink,String>>,
    queue:Queue, source:Arc<VerifiedWindow>, width:i32, height:i32,
    measurement: Arc<AtomicU64>,
    admission: Arc<ReadbackAdmission>,
    frame_rate: AtomicU32,
}
impl Capture {
    pub(super) fn next(&self, desired: Option<u32>, first: bool)->Result<Option<FrameLease>,String>{
        if !self.current(){return Err("WGC identity changed".into());}
        let frame_rate = match desired {
            Some(rate @ (15 | 30 | 60)) => rate,
            Some(_) => 0,
            None => self.frame_rate.load(Ordering::Acquire),
        };
        if self.frame_rate.swap(frame_rate, Ordering::AcqRel) != frame_rate {
            self.discard();
        }
        let frame = self.queue.take_or_request(
            if first { Duration::from_secs(3) } else { FRAME_IDLE },
            || self.admission.prepare(frame_rate == 60),
        )?;
        if !self.current(){return Err("WGC source stopped".into());}
        if frame.is_none() && (first || self.control.as_ref().is_none_or(|control| control.is_finished())) {
            return Err("WGC first-frame timeout or capture closed".into());
        }
        Ok(frame)
    }
}
impl Drop for Capture {
    fn drop(&mut self){if let Some(ctrl)=self.control.take(){tauri::async_runtime::spawn_blocking(move||{let _=ctrl.stop();});}}
}

impl Capture {
    pub(super) fn open(record:&[u8;20],width:u32,height:u32,frame_rate:u32)->Result<Self,String>{
        let width=i32::try_from(width).map_err(|_|"WGC width")?;
        let height=i32::try_from(height).map_err(|_|"WGC height")?;
        let bytes=usize::try_from(i64::from(width)*i64::from(height)*4).map_err(|_|"WGC size")?;
        if bytes==0 || bytes>64*1024*1024 {return Err("WGC surface outside experimental buffer budget".into());}
        let identity=Identity::from_record(record).ok_or("invalid helper record")?;
        let source=Arc::new(VerifiedWindow::new(identity,width,height).ok_or("source identity or extent unverified")?);
        let measurement = Arc::new(AtomicU64::new(0));
        let admission = Arc::new(ReadbackAdmission::new());
        admission.reset(frame_rate == 60);
        let start = |interval, budget_enabled| {
            let queue = Queue::default();
            let control = Sink::start_free_threaded(Settings::new(Window::from_raw_hwnd(source.raw_hwnd()),
                CursorCaptureSettings::WithoutCursor,DrawBorderSettings::Default,SecondaryWindowSettings::Exclude,
                interval,DirtyRegionSettings::Default,ColorFormat::Rgba8,
                (queue.clone(),source.clone(),width,height,bytes,measurement.clone(),budget_enabled,admission.clone()))).map_err(|e|e.to_string())?;
            Ok::<_, String>((control, queue))
        };
        // A single native session spans all FPS choices. Auto needs Zero to
        // avoid stacking a native throttle on its demand-driven reads; older
        // Windows keeps Default. Explicit 60 retains its proven copy budget
        // only when Zero is available. The gate runs before GPU readback.
        let (control, queue) = start(MinimumUpdateIntervalSettings::Custom(Duration::ZERO), true).or_else(|_| {
            if !source.is_current(width,height) { return Err("WGC identity changed".into()); }
            start(MinimumUpdateIntervalSettings::Default, false)
        })?;
        Ok(Self{control:Some(control),queue,source,width,height,measurement,admission,frame_rate: frame_rate.into()})
    }
    pub(super) fn prefetch_auto(&self) {
        if self.frame_rate.load(Ordering::Acquire) == 0 {
            self.admission.prepare_lookahead();
        }
    }

    /// The low bit enables clocks; a new epoch prevents a pending pre-toggle frame from being reported.
    pub(super) fn set_measurement(&self, measure: bool) -> u64 {
        match self.measurement.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |epoch| {
            ((epoch & 1 != 0) != measure).then(|| epoch.wrapping_add(1))
        }) {
            Ok(previous) => previous.wrapping_add(1),
            Err(current) => current,
        }
    }

    pub(super) fn current(&self)->bool {self.source.is_current(self.width,self.height)}
    pub(super) fn discard(&self) {
        self.admission.suspend();
        self.queue.discard();
    }
}

use std::cell::RefCell;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment12,ICoreWebView2SharedBuffer,ICoreWebView2_2,ICoreWebView2_17,
    COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
};
use windows::core::{Interface,PCWSTR};

struct FrameBuffer {
    token:String, doc:u64, next:u32, pending:bool,
    buffer:ICoreWebView2SharedBuffer,
}
impl Drop for FrameBuffer {
    fn drop(&mut self){unsafe {let _=self.buffer.Close();}}
}
thread_local! {
    static BUFFER:RefCell<Option<FrameBuffer>>=const{RefCell::new(None)};
}
async fn in_host<T,F>(window:tauri::WebviewWindow,doc:u64, f:F)->Result<T,String>
where T:Send+'static, F:FnOnce(tauri::webview::PlatformWebview)->Result<T,String>+Send+'static{
    if !super::win::trusted_host(&window) || !super::win::document_matches(doc){return Err("stale WGC document".into());}
    let current=window.clone();
    let (send,recv)=tokio::sync::oneshot::channel();
    window.with_webview(move |platform|{
        let result=if super::win::document_matches(doc)&&super::win::trusted_host(&current){
            f(platform)
        }else{Err("stale WGC document".into())};
        let _=send.send(result);
    }).map_err(|e|e.to_string())?;
    tokio::time::timeout(Duration::from_secs(3),recv).await.map_err(|_|"WGC host timeout")?
        .map_err(|_|"WGC host closed")?
}
#[derive(Default)]
pub(super) struct WgcHostTiming {
    pub(super) alpha_us:u32,
    pub(super) dispatch_us:u32,
    pub(super) copy_us:u32,
    pub(super) script_post_us:u32,
}
fn elapsed_us(start:Option<Instant>)->u32 {
    start.map_or(0, |time|time.elapsed().as_micros().min(60_000_000) as u32)
}
pub(super) async fn post(window:tauri::WebviewWindow,doc:u64,token:String,seq:u32,width:u32,height:u32,
    data:FrameLease,active:tokio_util::sync::CancellationToken,measure:bool)->Result<WgcHostTiming,String>{
    let count=u64::from(width).checked_mul(u64::from(height)).and_then(|n|n.checked_mul(4)).ok_or("WGC size")?;
    let bytes=usize::try_from(count).map_err(|_|"WGC size")?;
    let alpha_start=measure.then(Instant::now);
    if bytes!=data.pixels().len() || active.is_cancelled() || !opacity::all_opaque(data.pixels()){
        return Err("unsupported WGC extent or opacity".into());
    }
    let alpha_us=elapsed_us(alpha_start);
    let dispatch_start=measure.then(Instant::now);
    in_host(window,doc,move|platform|BUFFER.with_borrow_mut(|current|{
        let mut timing=WgcHostTiming{alpha_us,dispatch_us:elapsed_us(dispatch_start),..Default::default()};
        if active.is_cancelled(){return Err("stale WGC stream".into());}
        let result:windows::core::Result<bool>=(||unsafe{
            let core=platform.controller().CoreWebView2()?;
            if current.as_ref().is_some_and(|s|s.token!=token||s.doc!=doc){*current=None;}
            if current.is_none() && seq==0 {
                let env:ICoreWebView2Environment12=core.cast::<ICoreWebView2_2>()?.Environment()?.cast()?;
                let buffer=env.CreateSharedBuffer(bytes as u64)?;
                *current=Some(FrameBuffer{token:token.clone(),doc,next:0,pending:false,buffer});
            }
            let Some(frame)=current.as_mut() else {return Ok(false)};
            if frame.pending || frame.next!=seq{return Ok(false);}
            let mut size=0;
            let mut ptr=std::ptr::null_mut();
            frame.buffer.Size(&mut size)?;
            frame.buffer.Buffer(&mut ptr)?;
            if size!=bytes as u64 || ptr.is_null(){return Ok(false);}
            let copy_start=measure.then(Instant::now);
            std::slice::from_raw_parts_mut(ptr,bytes).copy_from_slice(data.pixels());
            timing.copy_us=elapsed_us(copy_start);
            let meta=serde_json::json!({"kind":"sombra-wallpaper-rgba","token":token,"sequence":seq,"width":width,"height":height});
            let wide:Vec<u16>=format!("{meta}\0").encode_utf16().collect();
            let script_post_start=measure.then(Instant::now);
            core.cast::<ICoreWebView2_17>()?.PostSharedBufferToScript(&frame.buffer,
                COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,PCWSTR(wide.as_ptr()))?;
            timing.script_post_us=elapsed_us(script_post_start);
            frame.pending=true;
            Ok(true)
        })();
        match result {
            Ok(true)=>Ok(timing),
            Ok(false)=>Err("unexpected WGC buffer state".into()),
            Err(e)=>{*current=None;Err(e.to_string())},
        }
    })).await
}
pub(super) async fn acknowledge(window:tauri::WebviewWindow,doc:u64,token:String,seq:u32)->Result<(),String>{
    in_host(window,doc,move|_| BUFFER.with_borrow_mut(|current|{
        if let Some(frame)=current.as_mut(){
            if frame.token==token && frame.doc==doc && frame.next==seq && frame.pending{
                frame.pending=false;
                frame.next=seq.checked_add(1).ok_or("WGC sequence exhausted")?;
                return Ok(());
            }
        }
        Err("unexpected WGC acknowledgement".into())
    })).await
}
pub(super) fn release(window:&tauri::WebviewWindow,token:String){
    let _=window.with_webview(move|_| BUFFER.with_borrow_mut(|current|{
        if current.as_ref().is_some_and(|frame|frame.token==token){*current=None;}
    }));
}
