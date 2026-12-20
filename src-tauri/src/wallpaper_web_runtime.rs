//! Windows renderer bridge. The application opens cache IDs only; a trusted
//! supervisor receives a private copy and never exposes a page-to-app channel.
use tauri::ipc::Response;

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WebPointer { x: u16, y: u16 }

impl WebPointer {
    fn bounded(self) -> bool { self.x <= 1023 && self.y <= 1023 }
}

#[cfg(all(windows, target_arch = "x86_64"))]
mod win {
    use super::WebPointer;
    use crate::{wallpaper_web, wallpapers};
    use std::{collections::HashMap, fs::{self, File, OpenOptions}, io::{Read, Write},
        path::{Path, PathBuf}, process::Stdio, sync::{Arc, atomic::{AtomicU64, Ordering}}, time::Duration};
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
        let (width, height) = (width.max(1), height.max(1));
        frame_bound(width, height)?;
        let mut command = tokio::process::Command::new(helper);
        // The helper inherits no arbitrary app/session/environment variables.
        command.env_clear();
        for name in ["SystemRoot", "WINDIR", "LOCALAPPDATA", "TEMP", "TMP", "USERPROFILE"] {
            if let Some(value) = std::env::var_os(name) { command.env(name, value); }
        }
        command.arg("--supervise").arg(&source.0).arg(width.to_string()).arg(height.to_string())
            .stdout(Stdio::piped()).stdin(Stdio::piped()).stderr(Stdio::null())
            .creation_flags(0x0800_0000).kill_on_drop(true);
        let mut child = command.spawn().map_err(|_| UNAVAILABLE)?;
        drop(locked_helper);
        let stdin = child.stdin.take().ok_or(UNAVAILABLE)?;
        let stdout = child.stdout.take().ok_or(UNAVAILABLE)?;
        Ok(Job { stop: CancellationToken::new(), stream: Mutex::new(Stream { child, stdin, stdout, _snapshot: source }), width, height })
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
        let command = pointer.map_or_else(|| "frame\n".to_owned(), |p| format!("frame {} {}\n", p.x, p.y));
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
            frame(selection.clone(),Some(WebPointer {x:50,y:50})).await.unwrap();
            let left = frame(selection.clone(),None).await.unwrap();
            frame(selection.clone(),Some(WebPointer {x:950,y:50})).await.unwrap();
            let right = frame(selection.clone(),None).await.unwrap();
            assert_ne!(left,right);
            assert!(frame(selection.clone(),Some(WebPointer {x:1024,y:0})).await.is_err());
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
