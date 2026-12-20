//! Experimental WGC data path. Not an authority for choosing a window.
use std::{sync::{Arc,Condvar,Mutex},time::Duration};
use windows_capture::{capture::{CaptureControl,Context,GraphicsCaptureApiHandler},
    frame::Frame,graphics_capture_api::InternalCaptureControl,
    settings::{ColorFormat,CursorCaptureSettings,DirtyRegionSettings,DrawBorderSettings,
        MinimumUpdateIntervalSettings,SecondaryWindowSettings,Settings},window::Window};

mod identity;
use identity::{Identity,VerifiedWindow};
#[derive(Default)]
struct Slot { data:Option<Vec<u8>>, closed:bool }
type Queue=Arc<(Mutex<Slot>,Condvar)>;
struct Sink { queue:Queue, source:Arc<VerifiedWindow>, scratch:Vec<u8>, width:i32, height:i32, bytes:usize }
impl GraphicsCaptureApiHandler for Sink {
    type Flags=(Queue,Arc<VerifiedWindow>,i32,i32,usize);
    type Error=String;
    fn new(ctx:Context<Self::Flags>)->Result<Self,String>{
        Ok(Self{queue:ctx.flags.0,source:ctx.flags.1,scratch:Vec::new(),width:ctx.flags.2,height:ctx.flags.3,bytes:ctx.flags.4})
    }
    fn on_frame_arrived(&mut self,frame:&mut Frame,control:InternalCaptureControl)->Result<(),String>{
        if !self.source.is_current(self.width,self.height) ||
            frame.width()!=self.width as u32 || frame.height()!=self.height as u32 {
            self.close();control.stop();return Err("unexpected source identity or extent".into());
        }
        let buffer=frame.buffer().map_err(|e|e.to_string())?;
        let pixels=buffer.as_nopadding_buffer(&mut self.scratch);
        if pixels.len()!=self.bytes {self.close();control.stop();return Err("unexpected source bytes".into());}
        let mut slot=self.queue.0.lock().map_err(|_|"frame lock")?;
        if slot.closed {control.stop();return Ok(());}
        let data=slot.data.get_or_insert_with(||Vec::with_capacity(self.bytes));
        data.clear();data.extend_from_slice(pixels);
        self.queue.1.notify_one();Ok(())
    }
    fn on_closed(&mut self)->Result<(),String>{self.close();Ok(())}
}
impl Sink {
    fn close(&self){if let Ok(mut slot)=self.queue.0.lock(){slot.closed=true;slot.data=None;self.queue.1.notify_all();}}
}
pub(super) struct Capture {
    control:Option<CaptureControl<Sink,String>>,
    queue:Queue, source:Arc<VerifiedWindow>, width:i32, height:i32,
}
impl Capture {
    pub(super) fn next(&self)->Result<Vec<u8>,String>{
        if !self.source.is_current(self.width,self.height){return Err("WGC identity changed".into());}
        let slot=self.queue.0.lock().map_err(|_|"frame lock")?;
        let(mut slot,_)=self.queue.1.wait_timeout_while(slot,Duration::from_secs(3),|s|!s.closed&&s.data.is_none())
            .map_err(|_|"frame wait")?;
        if slot.closed || !self.source.is_current(self.width,self.height){return Err("WGC source stopped".into());}
        slot.data.take().ok_or_else(||"WGC first-frame timeout".into())
    }
}
impl Drop for Capture {
    fn drop(&mut self){if let Some(ctrl)=self.control.take(){tauri::async_runtime::spawn_blocking(move||{let _=ctrl.stop();});}}
}

impl Capture {
    pub(super) fn open(record:&[u8;20],width:u32,height:u32)->Result<Self,String>{
        let width=i32::try_from(width).map_err(|_|"WGC width")?;
        let height=i32::try_from(height).map_err(|_|"WGC height")?;
        let bytes=usize::try_from(i64::from(width)*i64::from(height)*4).map_err(|_|"WGC size")?;
        if bytes==0 || bytes>64*1024*1024 {return Err("WGC surface outside experimental buffer budget".into());}
        let identity=Identity::from_record(record).ok_or("invalid helper record")?;
        let source=Arc::new(VerifiedWindow::new(identity,width,height).ok_or("source identity or extent unverified")?);
        let queue=Queue::default();
        let control=Sink::start_free_threaded(Settings::new(Window::from_raw_hwnd(source.raw_hwnd()),
            CursorCaptureSettings::WithoutCursor,DrawBorderSettings::Default,SecondaryWindowSettings::Exclude,
            MinimumUpdateIntervalSettings::Default,DirtyRegionSettings::Default,ColorFormat::Rgba8,
            (queue.clone(),source.clone(),width,height,bytes))).map_err(|e|e.to_string())?;
        Ok(Self{control:Some(control),queue,source,width,height})
    }
    pub(super) fn current(&self)->bool {self.source.is_current(self.width,self.height)}
    pub(super) fn discard(&self) {
        if let Ok(mut slot)=self.queue.0.lock(){slot.data=None;}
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
async fn in_host<F>(window:tauri::WebviewWindow,doc:u64, f:F)->Result<(),String>
where F:FnOnce(tauri::webview::PlatformWebview)->Result<(),String>+Send+'static{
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
pub(super) async fn post(window:tauri::WebviewWindow,doc:u64,token:String,seq:u32,width:u32,height:u32,
    data:Vec<u8>,active:tokio_util::sync::CancellationToken)->Result<(),String>{
    let count=u64::from(width).checked_mul(u64::from(height)).and_then(|n|n.checked_mul(4)).ok_or("WGC size")?;
    let bytes=usize::try_from(count).map_err(|_|"WGC size")?;
    if bytes!=data.len() || active.is_cancelled() || data.chunks_exact(4).any(|p|p[3]!=255){
        return Err("unsupported WGC extent or opacity".into());
    }
    in_host(window,doc,move|platform|BUFFER.with_borrow_mut(|current|{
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
            std::slice::from_raw_parts_mut(ptr,bytes).copy_from_slice(&data);
            let meta=serde_json::json!({"kind":"sombra-wallpaper-rgba","token":token,"sequence":seq,"width":width,"height":height});
            let wide:Vec<u16>=format!("{meta}\0").encode_utf16().collect();
            core.cast::<ICoreWebView2_17>()?.PostSharedBufferToScript(&frame.buffer,
                COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,PCWSTR(wide.as_ptr()))?;
            frame.pending=true;
            Ok(true)
        })();
        match result {
            Ok(true)=>Ok(()),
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
