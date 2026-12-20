//! Windows renderer bridge. The application opens cache IDs only; a trusted
//! supervisor receives a private copy and never exposes a page-to-app channel.
use tauri::ipc::Response;

#[cfg(all(windows,target_arch="x86_64"))]
mod wgc;

#[cfg(any(test, all(windows, target_arch = "x86_64")))]
mod media_lease;

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WebPointer { x: u16, y: u16, #[serde(default)] click: bool }

impl WebPointer {
    fn bounded(self) -> bool { self.x <= 1023 && self.y <= 1023 }
}

#[derive(Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct WgcProducerSample {
    epoch: u64,
    sequence: u64,
    received_us: u64,
    readback_us: u32,
}

/// Bounded, content-free durations emitted only for an active diagnostics subscriber.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WgcStageTiming {
    pointer_us: u32,
    capture_us: u32,
    post_us: u32,
    alpha_us: u32,
    dispatch_us: u32,
    copy_us: u32,
    script_post_us: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    producer: Option<WgcProducerSample>,
}

#[derive(serde::Serialize)]
#[serde(untagged)]
pub enum WgcReadResult {
    Frame(Option<WgcStageTiming>),
    Idle { idle: bool },
}

#[cfg(all(windows, target_arch = "x86_64"))]
mod win {
    use super::{WebPointer,WgcReadResult,WgcStageTiming,media_lease::MediaLease,wgc};
    use crate::{wallpaper_web, wallpapers};
    use std::{collections::HashMap, fs::{self, File, OpenOptions}, io::{Read, Write},
        path::{Path, PathBuf}, process::Stdio, sync::{Arc, atomic::{AtomicU64, Ordering}}, time::{Duration,Instant}};
    use tauri::Manager;
    use tokio::{io::{AsyncReadExt, AsyncWriteExt}, process::{Child, ChildStdin, ChildStdout}, sync::{Mutex, OnceCell}};
    use tokio_util::sync::CancellationToken;

    const UNAVAILABLE: &str = "Изолированный рендерер JavaScript-обоев недоступен. Можно выбрать статичное превью.";
    const FRAME_FAILED: &str = "Изолированный веб-рендерер не выдал кадр.";
    const FRAME_TIMEOUT: &str = "Истекло время ожидания кадра от изолированного веб-рендерера.";
    const IO_WAIT: Duration = Duration::from_secs(14);
    const MAX_TICKETS: usize = 32; // same native ticket bound as the video transport
    const HELPER: &str = "workshop-web-runtime/SombraWorkshopWeb.exe";
    type Registry = HashMap<String, (u64, Arc<Job>)>;
    static JOBS: OnceCell<Mutex<Registry>> = OnceCell::const_new();
    static DOCUMENT: AtomicU64 = AtomicU64::new(0);
    static AUDIO_LEASE: Mutex<Option<(String, u64)>> = Mutex::const_new(None);
    const AUDIO_LEASE_MS: u64 = 1800;
    static MEDIA_LEASE: Mutex<MediaLease> = Mutex::const_new(MediaLease::new());

    #[link(name = "kernel32")]
    unsafe extern "system" { fn GetTickCount64() -> u64; }

    struct Snapshot(PathBuf);
    impl Drop for Snapshot {
        fn drop(&mut self) { let _ = fs::remove_file(&self.0); }
    }

    struct Stream {
        child: Child,
        stdin: ChildStdin,
        stdout: ChildStdout,
        _snapshot: Snapshot,
    }

    struct Job {
        stop: CancellationToken,
        audio_revision: AtomicU64,
        media_revision: AtomicU64,
        media_paused: std::sync::atomic::AtomicBool,
        stream: Mutex<Stream>,
        width: u32,
        height: u32,
    }

    async fn jobs() -> &'static Mutex<Registry> {
        JOBS.get_or_init(|| async { Mutex::new(HashMap::new()) }).await
    }

    pub(super) fn helper(window: &tauri::WebviewWindow) -> Result<(PathBuf, File), String> {
        let expected = option_env!("SOMBRA_WORKSHOP_WEB_SHA256").ok_or(UNAVAILABLE)?;
        let installed = window.path().resource_dir().map_err(|_| UNAVAILABLE)?.join(HELPER);
        #[cfg(debug_assertions)]
        let selected = if installed.is_file() { installed }
        else { Path::new(env!("CARGO_MANIFEST_DIR")).join("resources").join(HELPER) };
        #[cfg(not(debug_assertions))]
        let selected = installed;
        let path = selected.canonicalize().map_err(|_| UNAVAILABLE)?;
        if path.file_name().and_then(|n| n.to_str()) != Some("SombraWorkshopWeb.exe") { return Err(UNAVAILABLE.into()); }
        let file = crate::workshop_file::open(&path).map_err(|_| UNAVAILABLE)?;
        const MAX_EXE: u64 = 128 * 1024 * 1024;
        let size = file.metadata().map_err(|_| UNAVAILABLE)?.len();
        if size == 0 || size > MAX_EXE { return Err(UNAVAILABLE.into()); }
        let mut reader = (&file).take(size + 1);
        let mut digest = ring::digest::Context::new(&ring::digest::SHA256);
        let mut block = [0u8; 64 * 1024];
        loop {
            let count = reader.read(&mut block).map_err(|_| UNAVAILABLE)?;
            if count == 0 { break; }
            digest.update(&block[..count]);
        }
        let actual: String = digest.finish().as_ref().iter().map(|n| format!("{n:02x}")).collect();
        if actual != expected.to_ascii_lowercase() { return Err(UNAVAILABLE.into()); }
        Ok((path, file))
    }

    fn snapshot(root: &Path, id: &str) -> Result<Snapshot, String> {
        let source = wallpapers::path_in_cache(root, id)?;
        let payload = wallpapers::read_cached_asset(&source)?;
        if !wallpaper_web::has_package_header(&payload) { return Err(UNAVAILABLE.into()); }
        let target = root.join(format!("{}.web_runtime", uuid::Uuid::new_v4().simple()));
        let mut file = OpenOptions::new().create_new(true).write(true).open(&target).map_err(|_| UNAVAILABLE)?;
        let owned = Snapshot(target);
        file.write_all(&payload).and_then(|_| file.sync_all()).map_err(|_| UNAVAILABLE)?;
        Ok(owned)
    }

    fn candidate(window: &tauri::WebviewWindow, id: &str, width: u32, height: u32) -> Result<Job, String> {
        let cache = wallpapers::root(window)?;
        let (helper, locked_helper) = helper(window)?;
        launch(snapshot(&cache, id)?, helper, locked_helper, width, height)
    }

    fn launch(source: Snapshot, helper: PathBuf, locked_helper: File, width: u32, height: u32) -> Result<Job, String> {
        launch_mode(source,helper,locked_helper,width,height,false)
    }

    fn launch_mode(source: Snapshot, helper: PathBuf, locked_helper: File, width: u32, height: u32, raw:bool) -> Result<Job, String> {
        let (width, height) = (width.max(1), height.max(1));
        frame_bound(width, height)?;
        let mut command = tokio::process::Command::new(helper);
        // The helper inherits no arbitrary app/session/environment variables.
        command.env_clear();
        for name in ["SystemRoot", "WINDIR", "LOCALAPPDATA", "TEMP", "TMP", "USERPROFILE"] {
            if let Some(value) = std::env::var_os(name) { command.env(name, value); }
        }
        command.arg(if raw{"--supervise-wgc-probe"}else{"--supervise"}).arg(&source.0).arg(width.to_string()).arg(height.to_string())
            .stdout(Stdio::piped()).stdin(Stdio::piped()).stderr(Stdio::null())
            .creation_flags(0x0800_0000).kill_on_drop(true);
        let mut child = command.spawn().map_err(|_| UNAVAILABLE)?;
        drop(locked_helper);
        let stdin = child.stdin.take().ok_or(UNAVAILABLE)?;
        let stdout = child.stdout.take().ok_or(UNAVAILABLE)?;
        Ok(Job { stop: CancellationToken::new(), audio_revision: AtomicU64::new(0), media_revision: AtomicU64::new(0), media_paused: false.into(), stream: Mutex::new(Stream { child, stdin, stdout, _snapshot: source }), width, height })
    }

    pub(super) async fn start(window: tauri::WebviewWindow, id: String) -> Result<String, String> {
        if window.label() != "main" { return Err(UNAVAILABLE.into()); }
        let document = DOCUMENT.load(Ordering::Acquire);
        let size = window.inner_size().map_err(|_| UNAVAILABLE)?;
        let job = tauri::async_runtime::spawn_blocking(move || candidate(&window, &id, size.width, size.height))
            .await.map_err(|_| UNAVAILABLE)??;
        register(job, document).await
    }

    async fn register(job: Job, document: u64) -> Result<String, String> {
        let mut active = jobs().await.lock().await;
        let current = DOCUMENT.load(Ordering::Acquire);
        prune_documents(&mut active, current);
        if document != current || active.len() >= MAX_TICKETS { return Err(UNAVAILABLE.into()); }
        let token = uuid::Uuid::new_v4().simple().to_string();
        active.insert(token.clone(), (document, Arc::new(job)));
        Ok(token)
    }

    async fn lookup(token: &str) -> Result<Arc<Job>, String> {

        let active = jobs().await.lock().await;
        active.get(token).filter(|(document, _)| *document == DOCUMENT.load(Ordering::Acquire))
            .map(|(_, job)| job.clone()).ok_or_else(|| UNAVAILABLE.to_owned())
    }

    fn frame_bound(width: u32, height: u32) -> Result<usize, &'static str> {
        // Same checked signed buffer limit as .NET. No fixed monitor-side cutoff.
        let width = i32::try_from(width).map_err(|_| UNAVAILABLE)?;
        let height = i32::try_from(height).map_err(|_| UNAVAILABLE)?;
        if width <= 0 || height <= 0 { return Err(UNAVAILABLE); }
        width.checked_mul(height).and_then(|pixels| pixels.checked_mul(8))
            .and_then(|bytes| bytes.checked_add(64 * 1024)).map(|n| n as usize).ok_or(UNAVAILABLE)
    }

    fn valid_png(frame: &[u8], width: u32, height: u32) -> bool {
        frame.len() >= 45
            && frame.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
            && frame[16..20] == width.to_be_bytes()
            && frame[20..24] == height.to_be_bytes()
            && frame.ends_with(b"\0\0\0\0IEND\xaeB\x60\x82")
    }

    pub(super) async fn frame(token: String, pointer: Option<WebPointer>) -> Result<Vec<u8>, String> {
        if pointer.is_some_and(|sample| !sample.bounded()) { return Err(UNAVAILABLE.into()); }
        let command = pointer.map_or_else(|| "frame\n".to_owned(), |p| format!("{} {} {}\n", if p.click {"frameclick"} else {"frame"}, p.x, p.y));
        let job = lookup(&token).await?;
        let read = async {
            let mut stream = job.stream.lock().await;
            stream.stdin.write_all(command.as_bytes()).await.map_err(|_| FRAME_FAILED)?;
            stream.stdin.flush().await.map_err(|_| FRAME_FAILED)?;
            let n = stream.stdout.read_u32_le().await.map_err(|_| FRAME_FAILED)? as usize;
            if n < 45 || n > frame_bound(job.width, job.height)? { return Err(FRAME_FAILED); }
            let mut bytes = vec![0u8; n];
            stream.stdout.read_exact(&mut bytes).await.map_err(|_| FRAME_FAILED)?;
            if !valid_png(&bytes, job.width, job.height) { return Err(FRAME_FAILED); }
            Ok(bytes)
        };
        let result = tokio::select! {
            _ = job.stop.cancelled() => Err(FRAME_FAILED),
            value = tokio::time::timeout(IO_WAIT, read) => value.unwrap_or(Err(FRAME_TIMEOUT)),
        };
        if result.is_err() { stop(token).await; }
        result.map_err(|error| error.to_owned())
    }

    pub(super) async fn pause(token: String, paused: bool) -> Result<(), String> {
        let job = lookup(&token).await?;
        if paused { job.media_paused.store(true, Ordering::Release); }
        let write = async {
            let mut stream = job.stream.lock().await;
            stream.stdin.write_all(if paused { b"pause\n" } else { b"resume\n" }).await?;
            stream.stdin.flush().await
        };
        let success = tokio::select! {
            _ = job.stop.cancelled() => false,
            value = tokio::time::timeout(IO_WAIT, write) => value.is_ok_and(|io| io.is_ok()),
        };
        if !success { stop(token).await; return Err(UNAVAILABLE.into()); }
        if !paused { job.media_paused.store(false, Ordering::Release); }
        Ok(())
    }


    fn prune_documents(active: &mut Registry, current: u64) {
        active.retain(|_, (document, job)| {
            if *document < current {
                job.stop.cancel();
                false
            } else { true }
        });
    }

    /// Invalidate immediately so delayed or in-flight IPC from the old document cannot resurrect jobs.
    pub(super) fn invalidate_document() {
        DOCUMENT.fetch_add(1, Ordering::AcqRel);
        tauri::async_runtime::spawn(async { close_wgc(None, true).await; });
        tauri::async_runtime::spawn(async {
            let mut active = jobs().await.lock().await;
            prune_documents(&mut active, DOCUMENT.load(Ordering::Acquire));
        });
    }

    pub(super) async fn stop(token: String) {
        let job = jobs().await.lock().await.remove(&token);
        if let Some((_, job)) = job {
            job.stop.cancel();
            let graceful = async {
                let mut stream = job.stream.lock().await;
                let _ = stream.stdin.write_all(b"stop\n").await;
                let _ = stream.stdin.flush().await;
                let _ = stream.child.wait().await;
            };
            // Dropping the child handle trips kill-on-drop if it doesn't stop.
            let _ = tokio::time::timeout(Duration::from_secs(2), graceful).await;
        }
    }

    struct RawJob {
        window:tauri::WebviewWindow,
        token:String,
        doc:u64,
        job:Job,
        capture:Arc<wgc::Capture>,
        paused:std::sync::atomic::AtomicBool,
        pending:std::sync::atomic::AtomicBool,
    }
    static RAW:OnceCell<Mutex<Option<Arc<RawJob>>>>=OnceCell::const_new();
    async fn raw_slot()->&'static Mutex<Option<Arc<RawJob>>>{RAW.get_or_init(||async{Mutex::new(None)}).await}

    pub(super) fn document_matches(doc:u64)->bool{DOCUMENT.load(Ordering::Acquire)==doc}
    pub(super) fn trusted_host(window:&tauri::WebviewWindow)->bool{
        window.label()=="main" && window.url().is_ok_and(|url|{
            url.username().is_empty() && url.password().is_none() && url.query().is_none() && url.path()=="/" &&
                matches!((url.scheme(),url.host_str(),url.port()),
                    ("http",Some("tauri.localhost"),None)|("https",Some("tauri.localhost"),None)|
                    ("tauri",Some("localhost"),None)|("http",Some("127.0.0.1"),Some(1420)))
        })
    }
    pub(super) async fn start_wgc(window:tauri::WebviewWindow,id:String,frame_rate:u32)->Result<Option<String>,String>{
        if !cfg!(debug_assertions) || std::env::var("SOMBRA_DEV_WGC_WEB").ok().as_deref()==Some("0") ||
            !trusted_host(&window){return Ok(None);}
        let mut active=raw_slot().await.lock().await;
        if active.is_some(){return Err("WGC_SLOT_BUSY".into());}
        let doc=DOCUMENT.load(Ordering::Acquire);
        let size=window.inner_size().map_err(|_|UNAVAILABLE)?;
        let source_window=window.clone();
        let job=tauri::async_runtime::spawn_blocking(move||{
            let cache=wallpapers::root(&source_window)?;
            let (path,locked)=helper(&source_window)?;
            launch_mode(snapshot(&cache,&id)?,path,locked,size.width,size.height,true)
        }).await.map_err(|_|UNAVAILABLE)??;
        let record=tokio::time::timeout(IO_WAIT,async{
            let mut pipe=job.stream.lock().await;
            pipe.stdin.write_all(b"window\n").await?;
            pipe.stdin.flush().await?;
            let mut record=[0;20];
            pipe.stdout.read_exact(&mut record).await?;
            Ok::<_,std::io::Error>(record)
        }).await.map_err(|_|FRAME_TIMEOUT)?.map_err(|_|FRAME_FAILED)?;
        if !document_matches(doc)||!trusted_host(&window){return Err(UNAVAILABLE.into());}
        let capture=tauri::async_runtime::spawn_blocking(move||wgc::Capture::open(&record,size.width,size.height,frame_rate))
            .await.map_err(|_|UNAVAILABLE)??;
        if !document_matches(doc)||!trusted_host(&window){return Err(UNAVAILABLE.into());}
        let token=uuid::Uuid::new_v4().simple().to_string();
        *active=Some(Arc::new(RawJob{window,token:token.clone(),doc,job,capture:Arc::new(capture),paused:false.into(),pending:false.into()}));
        Ok(Some(token))
    }
    async fn raw_lookup(window:&tauri::WebviewWindow,token:&str)->Result<Arc<RawJob>,String>{
        if !trusted_host(window){return Err(UNAVAILABLE.into());}
        let active=raw_slot().await.lock().await;
        active.as_ref().filter(|raw|raw.token==token&&document_matches(raw.doc)&&!raw.job.stop.is_cancelled())
            .cloned().ok_or_else(||UNAVAILABLE.into())
    }
    pub(super) async fn read_wgc(window:tauri::WebviewWindow,token:String,seq:u32,pointer:Option<WebPointer>,measure:bool,frame_rate:Option<u32>)->Result<WgcReadResult,String>{
        let raw=raw_lookup(&window,&token).await?;
        if raw.paused.load(Ordering::Acquire) || raw.pending.swap(true,Ordering::AcqRel){
            return Err(UNAVAILABLE.into());
        }
        struct Flight<'a>(&'a std::sync::atomic::AtomicBool,bool);
        impl Drop for Flight<'_>{fn drop(&mut self){if !self.1 {self.0.store(false,Ordering::Release);}}}
        let mut flight=Flight(&raw.pending,false);
        let epoch = raw.capture.set_measurement(measure);
        let mut clock=measure.then(Instant::now);
        let mut stage=||clock.as_mut().map_or(0, |before|{
            let now=Instant::now();
            let elapsed=now.duration_since(*before).as_micros().min(60_000_000) as u32;
            *before=now;
            elapsed
        });
        if let Some(sample)=pointer.filter(|p|p.bounded()&&window.is_visible().unwrap_or(false)&&window.is_focused().unwrap_or(false)){
            let request=format!("{} {} {}\n",if sample.click {"pointerclick"} else {"pointer"},sample.x,sample.y);
            write_wgc(&raw,request.as_bytes()).await?;
        }
        let pointer_us=stage();
        let capture=raw.capture.clone();
        let read=tauri::async_runtime::spawn_blocking(move||capture.next(frame_rate,seq==0));
        let data=tokio::select!{
            _=raw.job.stop.cancelled()=>return Err(UNAVAILABLE.into()),
            value=read=>value.map_err(|_|FRAME_FAILED)?,
        };
        let capture_us=stage();
        if raw.paused.load(Ordering::Acquire)||!raw.capture.current(){return Err(UNAVAILABLE.into());}
        let Some(data) = data? else {
            // Nothing changed in the source. No shared buffer and no ACK sequence
            // are consumed, and the next request can forward fresh pointer input.
            return Ok(WgcReadResult::Idle{idle:true});
        };
        let producer = data.producer().filter(|sample| measure && sample.epoch == epoch);
        // Capture belongs to the isolated helper, not the resizable host viewport.
        // The browser covers the viewport with this fixed source without restarting it.
        let host=wgc::post(window,raw.doc,token,seq,raw.job.width,raw.job.height,data,raw.job.stop.clone(),measure).await?;
        // Permit one newer Auto frame while the trusted browser releases and ACKs this one.
        if !raw.paused.load(Ordering::Acquire) { raw.capture.prefetch_auto(); }
        flight.1=true;
        let post_us=stage();
        Ok(WgcReadResult::Frame(measure.then_some(WgcStageTiming{pointer_us,capture_us,post_us,
            alpha_us:host.alpha_us,dispatch_us:host.dispatch_us,copy_us:host.copy_us,script_post_us:host.script_post_us,producer})))
    }
    pub(super) async fn ack_wgc(window:tauri::WebviewWindow,token:String,seq:u32)->Result<(),String>{
        let raw=raw_lookup(&window,&token).await?;
        if !raw.pending.load(Ordering::Acquire){return Err(UNAVAILABLE.into());}
        wgc::acknowledge(window,raw.doc,token,seq).await?;
        raw.pending.store(false,Ordering::Release);
        Ok(())
    }
    async fn write_wgc(raw:&RawJob,bytes:&[u8])->Result<(),String>{
        let write=async{
            let mut pipe=raw.job.stream.lock().await;
            pipe.stdin.write_all(bytes).await?;
            pipe.stdin.flush().await
        };
        tokio::select!{
            _=raw.job.stop.cancelled()=>Err(UNAVAILABLE.into()),
            value=tokio::time::timeout(IO_WAIT,write)=>value.map_err(|_|FRAME_TIMEOUT)?.map_err(|_|FRAME_FAILED.into()),
        }
    }
    pub(super) async fn audio(
        window: tauri::WebviewWindow, token: String, raw: bool, enabled: bool, revision: u64,
    ) -> Result<(), String> {
        if !trusted_host(&window) { return Err(UNAVAILABLE.into()); }
        let doc = DOCUMENT.load(Ordering::Acquire);
        let raw_job;
        let png_job;
        let job = if raw {
            raw_job = raw_lookup(&window, &token).await?;
            &raw_job.job
        } else {
            png_job = lookup(&token).await?;
            png_job.as_ref()
        };
        // Apply only a current intent; never sit on the frame lock waiting for a renew.
        let mut pipe = tokio::time::timeout(Duration::from_millis(180), job.stream.lock())
            .await.map_err(|_| UNAVAILABLE)?;
        if !document_matches(doc) || job.stop.is_cancelled() || !trusted_host(&window) ||
            revision <= job.audio_revision.load(Ordering::Acquire) {
            return Ok(());
        }
        let visible = window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true);
        job.audio_revision.store(revision, Ordering::Release);
        let deadline = if enabled && visible {
            let mut active = AUDIO_LEASE.lock().await;
            let now = unsafe { GetTickCount64() };
            // Do not hand the default output to two owners during a crossfade,
            // even if the previous renderer never reads its explicit revoke.
            if active.as_ref().is_some_and(|(owner, until)| owner != &token && *until > now) {
                return Ok(());
            }
            let deadline = now.saturating_add(AUDIO_LEASE_MS);
            *active = Some((token, deadline));
            deadline
        } else { 0 };
        let request = format!("audio {deadline}\n");
        pipe.stdin.write_all(request.as_bytes()).await.map_err(|_| UNAVAILABLE)?;
        pipe.stdin.flush().await.map_err(|_| UNAVAILABLE.into())
    }

    pub(super) async fn media(
        window: tauri::WebviewWindow, token: String, raw: bool, enabled: bool, revision: u64,
    ) -> Result<(), String> {
        if !trusted_host(&window) { return Err(UNAVAILABLE.into()); }
        let doc = DOCUMENT.load(Ordering::Acquire);
        let raw_job;
        let png_job;
        let job = if raw {
            raw_job = raw_lookup(&window, &token).await?;
            &raw_job.job
        } else {
            png_job = lookup(&token).await?;
            png_job.as_ref()
        };
        // Record even a revoke waiting behind a frame, so an earlier queued renew cannot win.
        if revision <= job.media_revision.fetch_max(revision, Ordering::AcqRel) {
            return Ok(());
        }
        let current = || document_matches(doc) && !job.stop.is_cancelled() &&
            trusted_host(&window) && job.media_revision.load(Ordering::Acquire) == revision;
        let mut pipe = tokio::time::timeout(Duration::from_millis(180), job.stream.lock())
            .await.map_err(|_| UNAVAILABLE)?;
        if !current() { return Ok(()); }
        let deadline = {
            let mut active = MEDIA_LEASE.lock().await;
            if !current() { return Ok(()); }
            let eligible = enabled && !job.media_paused.load(Ordering::Acquire) &&
                window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true);
            let Some(deadline) = active.deadline(&token, eligible, unsafe { GetTickCount64() }) else {
                return Ok(());
            };
            deadline
        };
        // This channel carries only permission and expiry. Media data never enters Rust/Tauri.
        let request = format!("media {deadline}\n");
        pipe.stdin.write_all(request.as_bytes()).await.map_err(|_| UNAVAILABLE)?;
        pipe.stdin.flush().await.map_err(|_| UNAVAILABLE.into())
    }

    pub(super) async fn pause_wgc(window:tauri::WebviewWindow,token:String,paused:bool)->Result<(),String>{
        let raw=raw_lookup(&window,&token).await?;
        if paused {
            raw.paused.store(true,Ordering::Release);
            raw.job.media_paused.store(true,Ordering::Release);
            raw.capture.set_measurement(false);
        }
        raw.capture.discard();
        write_wgc(&raw,if paused{b"pause\n"}else{b"resume\n"}).await?;
        if !paused {
            raw.paused.store(false,Ordering::Release);
            raw.job.media_paused.store(false,Ordering::Release);
        }
        Ok(())
    }
    pub(super) async fn close_wgc(token:Option<String>,stale_only:bool){
        let raw={
            let mut active=raw_slot().await.lock().await;
            let matches=active.as_ref().is_some_and(|raw|
                token.as_ref().is_none_or(|t|t==&raw.token)&&(!stale_only || !document_matches(raw.doc)));
            if matches{active.take()}else{None}
        };
        if let Some(raw)=raw{
            raw.job.stop.cancel();
            wgc::release(&raw.window,raw.token.clone());
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[tokio::test]
        #[ignore = "Requires the locally built isolated Windows helper and Evergreen WebView2"]
        async fn native_pipe_reads_real_isolated_webgl_and_releases_the_snapshot() {
            let runtime = PathBuf::from(std::env::var_os("SOMBRA_WEB_TEST_HELPER").expect("test helper")).canonicalize().unwrap();
            let guard = crate::workshop_file::open(&runtime).unwrap();
            let folder = std::env::temp_dir().join(format!("sombra-test-web-{}", uuid::Uuid::new_v4().simple()));
            fs::create_dir(&folder).unwrap();
            let cache = folder.canonicalize().unwrap();
            let id = uuid::Uuid::new_v4().simple().to_string();
            let project = serde_json::json!({
                "version": 1, "styles": [], "images": [],
                "html": "<style>body{margin:0}canvas{display:block;width:100vw;height:100vh}</style><canvas width='96' height='64'></canvas><script src='paint.js'></script>",
                "scripts": [{"name":"paint.js","text":"const gl=document.querySelector('canvas').getContext('webgl');let x=0;setInterval(()=>{gl.clearColor(((++x)%200)/200,.25,.75,1);gl.clear(gl.COLOR_BUFFER_BIT)},40);"}]
            });
            let path = wallpapers::path_in_cache(&cache, &id).unwrap();
            fs::write(&path, format!("SOMBRA-WEB/1\n{project}")).unwrap();
            let input = snapshot(&cache, &id).unwrap();
            let input_path = input.0.clone();
            let token = register(launch(input, runtime, guard, 96, 64).unwrap(), DOCUMENT.load(Ordering::Acquire)).await.unwrap();
            let a = frame(token.clone(), None).await.unwrap();
            tokio::time::sleep(Duration::from_millis(320)).await;
            let b = frame(token.clone(), None).await.unwrap();
            assert_ne!(a, b);
            pause(token.clone(), true).await.unwrap();
            tokio::time::sleep(Duration::from_millis(160)).await;
            assert_eq!(b, frame(token.clone(), None).await.unwrap());
            pause(token.clone(), false).await.unwrap();
            tokio::time::sleep(Duration::from_millis(320)).await;
            assert_ne!(b, frame(token.clone(), None).await.unwrap());

            // Leaving the owning document while paused must cancel the process and its snapshot
            // even when the old WebView did not execute React cleanup.
            pause(token.clone(), true).await.unwrap();
            let generation = DOCUMENT.fetch_add(1, Ordering::AcqRel) + 1;
            {
                let mut active = jobs().await.lock().await;
                prune_documents(&mut active, generation);
            }
            assert!(lookup(&token).await.is_err());
            assert!(!input_path.exists());
            let late_input = snapshot(&cache, &id).unwrap();
            let late_path = late_input.0.clone();
            let guard = crate::workshop_file::open(&PathBuf::from(std::env::var_os("SOMBRA_WEB_TEST_HELPER").unwrap()).canonicalize().unwrap()).unwrap();
            let runtime = PathBuf::from(std::env::var_os("SOMBRA_WEB_TEST_HELPER").unwrap()).canonicalize().unwrap();
            assert!(register(launch(late_input, runtime, guard, 96, 64).unwrap(), generation - 1).await.is_err());
            assert!(!late_path.exists());
            // The exact same native bridge can send a single optional movement with its frame.
            let reactive = serde_json::json!({
                "version": 1,"styles":[],"images":[],
                "html":"<style>body{margin:0}canvas{display:block;width:100vw;height:100vh}</style><canvas width='96' height='64'></canvas><script src='move.js'></script>",
                "scripts":[{"name":"move.js","text":"const gl=document.querySelector('canvas').getContext('webgl');window.onmousemove=e=>{gl.clearColor(e.clientX>innerWidth/2 ? 1 : .1,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT)};"}]
            });
            fs::write(&path,format!("SOMBRA-WEB/1\n{reactive}")).unwrap();
            let runtime = PathBuf::from(std::env::var_os("SOMBRA_WEB_TEST_HELPER").unwrap()).canonicalize().unwrap();
            let guard = crate::workshop_file::open(&runtime).unwrap();
            let selection = register(launch(snapshot(&cache,&id).unwrap(),runtime,guard,96,64).unwrap(),generation).await.unwrap();
            frame(selection.clone(),Some(WebPointer {x:50,y:50,click:false})).await.unwrap();
            let left = frame(selection.clone(),None).await.unwrap();
            frame(selection.clone(),Some(WebPointer {x:950,y:50,click:false})).await.unwrap();
            let right = frame(selection.clone(),None).await.unwrap();
            assert_ne!(left,right);
            assert!(frame(selection.clone(),Some(WebPointer {x:1024,y:0,click:false})).await.is_err());
            assert_eq!(right,frame(selection.clone(),None).await.unwrap());
            stop(selection).await;
            fs::remove_file(path).unwrap();
            fs::remove_dir(folder).unwrap();
        }
        #[test]
        fn frame_bounds_follow_viewport_and_never_require_a_smaller_monitor() {

            assert_eq!(frame_bound(1920, 1080), Ok(1920 * 1080 * 8 + 65536));
            assert_eq!(frame_bound(5120, 2880), Ok(5120 * 2880 * 8 + 65536));
            assert_eq!(frame_bound(7680, 4320), Ok(7680 * 4320 * 8 + 65536));
            assert!(frame_bound(0, 4096).is_err());
            assert!(frame_bound(u32::MAX, 4096).is_err());
            assert!(frame_bound(50_000, 50_000).is_err());
        }
        #[test]
        fn requires_png_framing_and_exact_renderer_dimensions() {
            let mut fake = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
            fake.extend_from_slice(&u32::to_be_bytes(16));
            fake.extend_from_slice(&u32::to_be_bytes(32));
            fake.extend_from_slice(&[0; 9]);
            fake.extend_from_slice(b"\0\0\0\0IEND\xaeB\x60\x82");
            assert!(valid_png(&fake, 16, 32));
            assert!(!valid_png(&fake, 32, 16));
            fake.pop();
            assert!(!valid_png(&fake, 16, 32));
        }
    }
}

pub(crate) fn close_all() {
    #[cfg(all(windows, target_arch = "x86_64"))]
    win::invalidate_document();
}

#[tauri::command]
pub async fn start_web_wallpaper_runtime(window: tauri::WebviewWindow, id: String) -> Result<String, String> {
    #[cfg(all(windows, target_arch = "x86_64"))]
    return win::start(window, id).await;
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    {
        let _ = (window, id);
        Err("Изолированный рендерер JavaScript-обоев недоступен.".into())
    }
}

#[tauri::command]
pub async fn read_web_wallpaper_frame(window: tauri::WebviewWindow, token: String, pointer: Option<WebPointer>) -> Result<Response, String> {
    if window.label() != "main" { return Err("Web-обои доступны только в главном окне.".into()); }
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        let pointer = pointer.filter(|_| window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false));
        return win::frame(token, pointer).await.map(Response::new);
    }
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    { let _ = (token, pointer); Err("Рендерер недоступен.".into()) }
}

#[tauri::command]
pub async fn pause_web_wallpaper_runtime(window: tauri::WebviewWindow, token: String, paused: bool) -> Result<(), String> {
    if window.label() != "main" { return Err("Web-обои доступны только в главном окне.".into()); }
    #[cfg(all(windows, target_arch = "x86_64"))]
    return win::pause(token, paused).await;
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    { let _ = (token, paused); Err("Рендерер недоступен.".into()) }
}

#[tauri::command]
pub async fn stop_web_wallpaper_runtime(window: tauri::WebviewWindow, token: String) {
    if window.label() != "main" { return; }
    #[cfg(all(windows, target_arch = "x86_64"))]
    win::stop(token).await;
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    let _ = token;
}


#[tauri::command]
pub async fn start_web_wallpaper_wgc(window:tauri::WebviewWindow,id:String,frame_rate:Option<u32>)->Result<Option<String>,String>{
    #[cfg(all(windows,target_arch="x86_64"))] {return win::start_wgc(window,id,frame_rate.unwrap_or(0)).await;}
    #[cfg(not(all(windows,target_arch="x86_64")))] {let _=(window,id,frame_rate);Ok(None)}
}
#[tauri::command]
pub async fn read_web_wallpaper_wgc(window:tauri::WebviewWindow,token:String,seq:u32,pointer:Option<WebPointer>,measure:Option<bool>,frame_rate:Option<u32>)->Result<WgcReadResult,String>{
    #[cfg(all(windows,target_arch="x86_64"))] {return win::read_wgc(window,token,seq,pointer,measure.unwrap_or(false),frame_rate).await;}
    #[cfg(not(all(windows,target_arch="x86_64")))] {let _=(window,token,seq,pointer,measure,frame_rate);Err("WGC unavailable".into())}
}
#[tauri::command]
pub async fn ack_web_wallpaper_wgc(window:tauri::WebviewWindow,token:String,seq:u32)->Result<(),String>{
    #[cfg(all(windows,target_arch="x86_64"))] {return win::ack_wgc(window,token,seq).await;}
    #[cfg(not(all(windows,target_arch="x86_64")))] {let _=(window,token,seq);Err("WGC unavailable".into())}
}
#[tauri::command]
pub async fn pause_web_wallpaper_wgc(window:tauri::WebviewWindow,token:String,paused:bool)->Result<(),String>{
    #[cfg(all(windows,target_arch="x86_64"))] {return win::pause_wgc(window,token,paused).await;}
    #[cfg(not(all(windows,target_arch="x86_64")))] {let _=(window,token,paused);Err("WGC unavailable".into())}
}
#[tauri::command]
pub async fn stop_web_wallpaper_wgc(window:tauri::WebviewWindow,token:String){
    #[cfg(all(windows,target_arch="x86_64"))]
    if win::trusted_host(&window){win::close_wgc(Some(token),false).await;}
    #[cfg(not(all(windows,target_arch="x86_64")))] {let _=(window,token);}
}

#[tauri::command]
pub async fn set_web_wallpaper_audio(
    window: tauri::WebviewWindow, token: String, raw: bool, enabled: bool, revision: u64,
) -> Result<(), String> {
    #[cfg(all(windows, target_arch = "x86_64"))]
    { return win::audio(window, token, raw, enabled, revision).await; }
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    { let _ = (window, token, raw, enabled, revision); Ok(()) }
}


#[tauri::command]
pub async fn set_workshop_web_media(
    window: tauri::WebviewWindow, token: String, raw: bool, enabled: bool, revision: u64,
) -> Result<(), String> {
    #[cfg(all(windows, target_arch = "x86_64"))]
    { return win::media(window, token, raw, enabled, revision).await; }
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    { let _ = (window, token, raw, enabled, revision); Ok(()) }
}
