use std::{cell::RefCell, sync::{atomic::{AtomicU64, Ordering}, mpsc}, time::Duration};
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, webview::PageLoadEvent};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment12, ICoreWebView2SharedBuffer, ICoreWebView2_2, ICoreWebView2_17,
    COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
};
use windows::core::{Interface, PCWSTR};

const LABEL: &str = "sombra-trusted-canvas-probe";
const WIDTH: usize = 1920;
const HEIGHT: usize = 1080;
const LEN: usize = WIDTH * HEIGHT * 4;
static DOCUMENT: AtomicU64 = AtomicU64::new(0);
thread_local! {
    static STREAM: RefCell<Option<Stream>> = const { RefCell::new(None) };
}
struct Stream {
    buffer: ICoreWebView2SharedBuffer,
    document: u64,
    seq: u32,
    in_flight: bool,
}
impl Drop for Stream {
    fn drop(&mut self) { unsafe { let _ = self.buffer.Close(); } }
}
fn trusted(url: &tauri::Url) -> bool {
    matches!(url.as_str(), "http://tauri.localhost/probe.html" | "tauri://localhost/probe.html")
}
fn allowed(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == LABEL && window.url().as_ref().is_ok_and(trusted) { Ok(()) }
    else { Err("unexpected WebView or document".into()) }
}
async fn on_webview<F>(window: WebviewWindow, f: F) -> Result<(), String>
where F: FnOnce(tauri::webview::PlatformWebview, u64) -> Result<(), String> + Send + 'static {
    allowed(&window)?;
    let document = DOCUMENT.load(Ordering::Acquire);
    let verify = window.clone();
    let (tx, rx) = mpsc::sync_channel(1);
    window.with_webview(move |webview| {
        let result = if document == 0 || document != DOCUMENT.load(Ordering::Acquire) {
            Err("document changed".into())
        } else {
            allowed(&verify).and_then(|_| f(webview, document))
        };
        let _ = tx.send(result);
    }).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move ||
        rx.recv_timeout(Duration::from_secs(5)).map_err(|e| e.to_string())?
    ).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn probe_frame(window: WebviewWindow, seq: u32) -> Result<(), String> {
    if seq > 1 { return Err("invalid frame".into()); }
    on_webview(window, move |platform, document| STREAM.with_borrow_mut(|current| {
        let result: windows::core::Result<bool> = (|| unsafe {
            let core = platform.controller().CoreWebView2()?;
            if current.is_none() && seq == 0 {
                let env: ICoreWebView2Environment12 = core.cast::<ICoreWebView2_2>()?.Environment()?.cast()?;
                let buffer = env.CreateSharedBuffer(LEN as u64)?;
                *current = Some(Stream { buffer, document, seq, in_flight: false });
            }
            let Some(stream) = current.as_mut() else { return Ok(false); };
            if stream.in_flight || stream.document != document || stream.seq != seq { return Ok(false); }
            let mut size = 0;
            let mut ptr = std::ptr::null_mut();
            stream.buffer.Size(&mut size)?;
            stream.buffer.Buffer(&mut ptr)?;
            if size != LEN as u64 || ptr.is_null() { return Ok(false); }
            // Only fixed synthetic RGBA enters this view; no capture or untrusted source.
            let bytes = std::slice::from_raw_parts_mut(ptr, LEN);
            for (i,pixel) in bytes.chunks_exact_mut(4).enumerate() {
                let shade = if (i % WIDTH >= WIDTH / 2) != (seq == 1) { 255 } else { 0 };
                pixel.copy_from_slice(&[shade, shade, shade, 255]);
            }
            let json: Vec<u16> = format!("{seq}\0").encode_utf16().collect();
            core.cast::<ICoreWebView2_17>()?.PostSharedBufferToScript(
                &stream.buffer, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY, PCWSTR(json.as_ptr()))?;
            stream.in_flight = true;
            Ok(true)
        })();
        match result {
            Ok(true) => Ok(()),
            Ok(false) => Err("unexpected frame state".into()),
            Err(e) => { *current = None; Err(e.to_string()) },
        }
    })).await
}
#[tauri::command]
async fn probe_ack(window: WebviewWindow, seq: u32, pixel: u8, blur: bool) -> Result<(), String> {
    if !blur || seq > 1 || pixel != if seq == 0 {255} else {0} {
        return Err("trusted canvas failed".into());
    }
    let app = window.app_handle().clone();
    on_webview(window, move |_, document| STREAM.with_borrow_mut(|current| {
        if let Some(stream) = current.as_mut() {
            if stream.in_flight && stream.seq == seq && stream.document == document {
                stream.in_flight = false;
                stream.seq += 1;
                if seq == 1 { *current = None; }
                return Ok(());
            }
        }
        Err("unexpected frame acknowledgement".into())
    })).await?;
    if seq == 1 {
        println!("PASS synthetic Tauri main-frame read-only SharedBuffer, two canvas pixels and CSS blur configured");
        app.exit(0);
    }
    Ok(())
}
fn main() {
    let dir = tempfile::Builder::new().prefix("sombra-tauri-probe-").tempdir().unwrap();
    // Never use inherited WebView configuration or a normal Sombra profile.
    for key in ["WEBVIEW2_USER_DATA_FOLDER","WEBVIEW2_BROWSER_EXECUTABLE_FOLDER","WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] {
        std::env::remove_var(key);
    }
    let profile = dir.path().to_path_buf();
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![probe_frame,probe_ack])
        .on_window_event(|window, event| {
            if window.label()==LABEL && matches!(event, tauri::WindowEvent::Destroyed) {
                STREAM.with_borrow_mut(|slot| *slot = None);
            }
        })
        .setup(move |app| {
            WebviewWindowBuilder::new(app,LABEL,WebviewUrl::App("probe.html".into()))
                .title("SombraScratchSharedCanvas")
                .data_directory(profile.clone())
                .position(-16000.0,-16000.0)
                .inner_size(1920.0,1080.0)
                .focused(false).skip_taskbar(true)
                .decorations(false)
                .on_navigation(trusted)
                .on_page_load(|_, payload| {
                    if payload.event()==PageLoadEvent::Started {
                        DOCUMENT.fetch_add(1,Ordering::AcqRel);
                        STREAM.with_borrow_mut(|slot| *slot = None);
                    }
                })
                .build()?;
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(20));
                eprintln!("synthetic Tauri probe timed out");
                handle.exit(2);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("disposable Tauri probe");
}
