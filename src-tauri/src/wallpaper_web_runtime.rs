//! Windows renderer bridge. The application opens cache IDs only; a trusted
//! supervisor receives a private copy and never exposes a page-to-app channel.
use tauri::ipc::Response;

#[cfg(all(windows, target_arch = "x86_64"))]
mod win {
    use crate::{wallpaper_web, wallpapers};
    use std::{collections::HashMap, fs::{self, File, OpenOptions}, io::{Read, Write},
        path::{Path, PathBuf}, process::Stdio, sync::Arc, time::Duration};
    use tauri::Manager;
    use tokio::{io::{AsyncReadExt, AsyncWriteExt}, process::{Child, ChildStdin, ChildStdout}, sync::{Mutex, OnceCell}};
    use tokio_util::sync::CancellationToken;

    const UNAVAILABLE: &str = "Изолированный рендерер JavaScript-обоев недоступен. Можно выбрать статичное превью.";
    const IO_WAIT: Duration = Duration::from_secs(14);
    const MAX_RENDER_SIDE: u32 = 4096;
    const MAX_TICKETS: usize = 32; // same native ticket bound as the video transport
    const HELPER: &str = "workshop-web-runtime/SombraWorkshopWeb.exe";
    static JOBS: OnceCell<Mutex<HashMap<String, Arc<Job>>>> = OnceCell::const_new();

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

    async fn jobs() -> &'static Mutex<HashMap<String, Arc<Job>>> {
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

    fn fit_size(width: u32, height: u32) -> (u32, u32) {
        let max_side = width.max(height).max(1);
        let fit = |n: u32| {
            if max_side <= MAX_RENDER_SIDE { n.max(1) }
            else { ((u64::from(n) * u64::from(MAX_RENDER_SIDE) / u64::from(max_side)) as u32).max(1) }
        };
        (fit(width), fit(height))
    }

    fn candidate(window: &tauri::WebviewWindow, id: &str, width: u32, height: u32) -> Result<Job, String> {
        let cache = wallpapers::root(window)?;
        let (helper, locked_helper) = helper(window)?;
        launch(snapshot(&cache, id)?, helper, locked_helper, width, height)
    }

    fn launch(source: Snapshot, helper: PathBuf, locked_helper: File, width: u32, height: u32) -> Result<Job, String> {
        let (width, height) = fit_size(width, height);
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
        let size = window.inner_size().map_err(|_| UNAVAILABLE)?;
        let job = tauri::async_runtime::spawn_blocking(move || candidate(&window, &id, size.width, size.height))
            .await.map_err(|_| UNAVAILABLE)??;
        register(job).await
    }

    async fn register(job: Job) -> Result<String, String> {
        let mut active = jobs().await.lock().await;
        if active.len() >= MAX_TICKETS { return Err(UNAVAILABLE.into()); }
        let token = uuid::Uuid::new_v4().simple().to_string();
        active.insert(token.clone(), Arc::new(job));
        Ok(token)
    }

    async fn lookup(token: &str) -> Result<Arc<Job>, String> {
        jobs().await.lock().await.get(token).cloned().ok_or_else(|| UNAVAILABLE.to_owned())
    }

    fn frame_bound(width: u32, height: u32) -> usize {
        // Max uncompressed RGBA + row/filter/PNG overhead for the actual fitted surface.
        width as usize * height as usize * 5 + 64 * 1024
    }

    fn valid_png(frame: &[u8], width: u32, height: u32) -> bool {
        frame.len() >= 45
            && frame.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
            && frame[16..20] == width.to_be_bytes()
            && frame[20..24] == height.to_be_bytes()
            && frame.ends_with(b"\0\0\0\0IEND\xaeB\x60\x82")
    }

    pub(super) async fn frame(token: String) -> Result<Vec<u8>, String> {
        let job = lookup(&token).await?;
        let read = async {
            let mut stream = job.stream.lock().await;
            stream.stdin.write_all(b"frame\n").await.map_err(|_| UNAVAILABLE)?;
            stream.stdin.flush().await.map_err(|_| UNAVAILABLE)?;
            let n = stream.stdout.read_u32_le().await.map_err(|_| UNAVAILABLE)? as usize;
            if n < 45 || n > frame_bound(job.width, job.height) { return Err(UNAVAILABLE); }
            let mut bytes = vec![0u8; n];
            stream.stdout.read_exact(&mut bytes).await.map_err(|_| UNAVAILABLE)?;
            if !valid_png(&bytes, job.width, job.height) { return Err(UNAVAILABLE); }
            Ok(bytes)
        };
        let result = tokio::select! {
            _ = job.stop.cancelled() => Err(UNAVAILABLE),
            value = tokio::time::timeout(IO_WAIT, read) => value.unwrap_or(Err(UNAVAILABLE)),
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

    pub(super) async fn stop_all() {
        let drained = jobs().await.lock().await.drain().map(|(_, job)| job).collect::<Vec<_>>();
        for job in drained { job.stop.cancel(); }
    }

    pub(super) async fn stop(token: String) {
        let job = jobs().await.lock().await.remove(&token);
        if let Some(job) = job {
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
            let token = register(launch(input, runtime, guard, 96, 64).unwrap()).await.unwrap();
            let a = frame(token.clone()).await.unwrap();
            tokio::time::sleep(Duration::from_millis(320)).await;
            let b = frame(token.clone()).await.unwrap();
            assert_ne!(a, b);
            pause(token.clone(), true).await.unwrap();
            tokio::time::sleep(Duration::from_millis(160)).await;
            assert_eq!(b, frame(token.clone()).await.unwrap());
            pause(token.clone(), false).await.unwrap();
            tokio::time::sleep(Duration::from_millis(320)).await;
            assert_ne!(b, frame(token.clone()).await.unwrap());
            stop(token.clone()).await;
            assert!(lookup(&token).await.is_err());
            assert!(!input_path.exists());
            fs::remove_file(path).unwrap();
            fs::remove_dir(folder).unwrap();
        }
        #[test]
        fn frame_bounds_follow_viewport_and_never_require_a_smaller_monitor() {
            assert_eq!(fit_size(1920, 1080), (1920, 1080));
            assert_eq!(fit_size(5120, 1440), (4096, 1152));
            assert!(frame_bound(4096, 1152) < 24 * 1024 * 1024);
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
    tauri::async_runtime::spawn(win::stop_all());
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
pub async fn read_web_wallpaper_frame(window: tauri::WebviewWindow, token: String) -> Result<Response, String> {
    if window.label() != "main" { return Err("Web-обои доступны только в главном окне.".into()); }
    #[cfg(all(windows, target_arch = "x86_64"))]
    return win::frame(token).await.map(Response::new);
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    { let _ = token; Err("Рендерер недоступен.".into()) }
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
