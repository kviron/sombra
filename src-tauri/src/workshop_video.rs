//! Private, bounded Range transport. Requests name a random ticket, never a path.
//! Only the native wallpaper resolver may register an already authorized file.
use axum::{
    body::{Body, Bytes},
    extract::{Path as RoutePath, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use futures_util::stream;
use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom},
    net::SocketAddr,
    path::Path,
    sync::{Arc, Mutex, Weak},
};
use tokio::sync::{OnceCell, OwnedSemaphorePermit, Semaphore};

pub(crate) const MAX_WORKSHOP_VIDEO: u64 = 512 * 1024 * 1024;
const BUFFER: usize = 64 * 1024;
const LIMIT_TICKETS: usize = 32;
const LIMIT_STREAMS: usize = 8;
const UNAVAILABLE: &str = "Видео недоступно.";

#[derive(serde::Serialize)]
pub struct VideoTicket {
    url: String,
    token: String,
}

struct OpenVideo {
    path: std::path::PathBuf,
    file: Mutex<File>,
    bytes: u64,
    mime: &'static str,
}

impl OpenVideo {
    fn new(path: &Path) -> Result<Self, String> {
        let expected = path.to_path_buf();
        if path.canonicalize().ok().as_deref() != Some(path) {
            return Err(UNAVAILABLE.into());
        }
        let path_metadata = fs::symlink_metadata(path).map_err(|_| UNAVAILABLE)?;
        if !path_metadata.file_type().is_file() {
            return Err(UNAVAILABLE.into());
        }
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            // Do not follow a reparse point or share replace/write access while in use.
            options.custom_flags(0x0020_0000).share_mode(0x0000_0001);
        }
        let mut file = options.open(path).map_err(|_| UNAVAILABLE)?;
        let metadata = file.metadata().map_err(|_| UNAVAILABLE)?;
        #[cfg(windows)]
        {
            use std::os::windows::{ffi::OsStringExt, fs::MetadataExt, io::AsRawHandle};
            use windows::Win32::{Foundation::HANDLE, Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle, GetFinalPathNameByHandleW, VOLUME_NAME_DOS}};
            let mut information = BY_HANDLE_FILE_INFORMATION::default();
            let handle = HANDLE(file.as_raw_handle());
            unsafe { GetFileInformationByHandle(handle, &mut information) }.map_err(|_| UNAVAILABLE)?;
            if information.nNumberOfLinks != 1 { return Err(UNAVAILABLE.into()); }
            let mut final_name = vec![0_u16; 32768];
            // The caller authorized a canonical managed video path. Verify the opened
            // object, not just the pathname inspected before the open.
            let written = unsafe {
                GetFinalPathNameByHandleW(handle, &mut final_name, VOLUME_NAME_DOS)
            } as usize;
            if written == 0 || written >= final_name.len()
                || Path::new(&std::ffi::OsString::from_wide(&final_name[..written])) != expected
            {
                return Err(UNAVAILABLE.into());
            }
            if metadata.file_attributes() & 0x400 != 0 {
                return Err(UNAVAILABLE.into());
            }
        }
        #[cfg(not(windows))]
        if path.canonicalize().ok().as_deref() != Some(&expected) { return Err(UNAVAILABLE.into()); }
        let bytes = metadata.len();
        if !metadata.is_file() || bytes < 12 || bytes > MAX_WORKSHOP_VIDEO {
            return Err(UNAVAILABLE.into());
        }
        let mut start = [0; 12];
        file.read_exact(&mut start).map_err(|_| UNAVAILABLE)?;
        let mime = match crate::wallpapers::media_type(&start) {
            Some(mime @ ("video/mp4" | "video/webm")) => mime,
            _ => return Err(UNAVAILABLE.into()),
        };
        Ok(Self { path: expected, file: Mutex::new(file), bytes, mime })
    }
}

struct Transport {
    address: SocketAddr,
    files: Mutex<Registry>,
    slots: Arc<Semaphore>,
}

#[derive(Default)]
struct Registry {
    tickets: HashMap<String, Arc<OpenVideo>>,
    in_use: Vec<Weak<OpenVideo>>,
}

// Serializes creating a selection reference/open media handle with removing
// its managed Workshop copy. It is never held across an async wait.
pub(crate) static MANAGED_MEDIA: Mutex<()> = Mutex::new(());

pub(crate) fn has_open_file_in(dir: &Path) -> bool {
    TRANSPORT.get().is_some_and(|transport| {
        let Ok(files) = transport.files.lock() else { return true };
        files.in_use.iter().any(|weak| weak.upgrade().is_some_and(|video| video.path.parent() == Some(dir)))
    })
}

static TRANSPORT: OnceCell<Arc<Transport>> = OnceCell::const_new();

async fn transport() -> Result<&'static Arc<Transport>, String> {
    TRANSPORT.get_or_try_init(|| async {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await
            .map_err(|_| UNAVAILABLE)?;
        let address = listener.local_addr().map_err(|_| UNAVAILABLE)?;
        let state = Arc::new(Transport {
            address, files: Mutex::new(Registry::default()), slots: Arc::new(Semaphore::new(LIMIT_STREAMS)),
        });
        let app = Router::new().route("/video/{token}", get(serve).head(serve)).with_state(state.clone());
        tauri::async_runtime::spawn(async move { let _ = axum::serve(listener, app).await; });
        Ok(state)
    }).await
}

/// The sole caller is the native catalog resolver, never an IPC path argument.
pub(crate) async fn register(path: std::path::PathBuf) -> Result<VideoTicket, String> {
    let transport = transport().await?.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _access = MANAGED_MEDIA.lock().map_err(|_| UNAVAILABLE)?;
        let video = Arc::new(OpenVideo::new(&path)?);
        let token = uuid::Uuid::new_v4().simple().to_string();
        let mut files = transport.files.lock().map_err(|_| UNAVAILABLE)?;
        if files.tickets.len() >= LIMIT_TICKETS || files.tickets.contains_key(&token) {
            return Err(UNAVAILABLE.into());
        }
        files.in_use.retain(|entry| entry.strong_count() != 0);
        files.in_use.push(Arc::downgrade(&video));
        files.tickets.insert(token.clone(), video);
        Ok(VideoTicket { url: format!("http://{}/video/{token}", transport.address), token })
    }).await.map_err(|_| UNAVAILABLE)?
}

pub(crate) fn release(token: &str) {
    if let Some(transport) = TRANSPORT.get() {
        if let Ok(mut files) = transport.files.lock() {
            files.tickets.remove(token);
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Range {
    All,
    Part { first: u64, last: u64 },
    Invalid,
}

fn select_range(value: &str, size: u64) -> Range {
    let Some((unit, interval)) = value.split_once('=') else { return Range::Invalid };
    // A server can ignore unknown range units or disjoint ranges.
    if !unit.eq_ignore_ascii_case("bytes") || interval.contains(',') { return Range::All; }
    let Some((first, last)) = interval.split_once('-') else { return Range::Invalid };
    let integer = |s: &str| {
        (!s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())).then(|| s.parse::<u64>().ok()).flatten()
    };
    if first.is_empty() {
        return match integer(last) {
            Some(n) if n != 0 && size != 0 => Range::Part { first: size.saturating_sub(n), last: size - 1 },
            _ => Range::Invalid,
        };
    }
    let Some(first) = integer(first).filter(|n| *n < size) else { return Range::Invalid };
    let end = if last.is_empty() { Some(size - 1) } else { integer(last).map(|n| n.min(size - 1)) };
    match end {
        Some(last) if last >= first => Range::Part { first, last },
        _ => Range::Invalid,
    }
}

fn trusted_origin(value: &HeaderValue) -> bool {
    matches!(value.to_str().ok(), Some("http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost" |
        "http://localhost:1420" | "http://127.0.0.1:1420"))
}

struct Window {
    video: Arc<OpenVideo>,
    left: u64,
    offset: u64,
    _permit: OwnedSemaphorePermit,
}

async fn serve(
    State(state): State<Arc<Transport>>,
    RoutePath(token): RoutePath<String>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    if headers.get(header::HOST).and_then(|v| v.to_str().ok()) != Some(state.address.to_string().as_str())
        || headers.get(header::ORIGIN).is_some_and(|origin| !trusted_origin(origin))
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let video = state.files.lock().ok().and_then(|files| files.tickets.get(&token).cloned());
    let Some(video) = video else { return StatusCode::NOT_FOUND.into_response() };
    let range = if method == Method::HEAD || headers.contains_key(header::IF_RANGE) {
        Range::All
    } else {
        headers.get(header::RANGE).map(|v| v.to_str().map_or(Range::Invalid, |v| select_range(v, video.bytes)))
            .unwrap_or(Range::All)
    };
    let mut reply = Response::builder()
        .header(header::CONTENT_TYPE, video.mime)
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::VARY, "Origin");
    if let Some(origin) = headers.get(header::ORIGIN) {
        reply = reply.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin.clone());
    }
    let (status, first, length) = match range {
        Range::All => (StatusCode::OK, 0, video.bytes),
        Range::Part { first, last } => {
            reply = reply.header(header::CONTENT_RANGE, format!("bytes {first}-{last}/{}", video.bytes));
            (StatusCode::PARTIAL_CONTENT, first, last - first + 1)
        }
        Range::Invalid => {
            return reply.status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{}", video.bytes))
                .body(Body::empty()).unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
        }
    };
    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        let Ok(permit) = state.slots.clone().try_acquire_owned() else {
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        };
        let cursor = Window { video, left: length, offset: first, _permit: permit };
        Body::from_stream(stream::try_unfold(cursor, |mut cursor| async move {
            if cursor.left == 0 { return Ok::<_, io::Error>(None); }
            let size = cursor.left.min(BUFFER as u64) as usize;
            let position = cursor.offset;
            let video = cursor.video.clone();
            let bytes = tokio::task::spawn_blocking(move || {
                let mut file = video.file.lock().map_err(|_| io::Error::other("video handle unavailable"))?;
                file.seek(SeekFrom::Start(position))?;
                let mut bytes = vec![0; size];
                file.read_exact(&mut bytes)?;
                Ok::<Bytes, io::Error>(Bytes::from(bytes))
            }).await.map_err(io::Error::other)??;
            cursor.left -= size as u64;
            cursor.offset += size as u64;
            Ok(Some((bytes, cursor)))
        }))
    };
    reply.status(status).header(header::CONTENT_LENGTH, length)
        .body(body).unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn conventional_byte_ranges() {
        assert_eq!(select_range("bytes=2-4", 10), Range::Part { first: 2, last: 4 });
        assert_eq!(select_range("bytes=8-", 10), Range::Part { first: 8, last: 9 });
        assert_eq!(select_range("bytes=-2", 10), Range::Part { first: 8, last: 9 });
        assert_eq!(select_range("bytes=8-20", 10), Range::Part { first: 8, last: 9 });
        assert_eq!(select_range("bytes=-20", 10), Range::Part { first: 0, last: 9 });
        assert_eq!(select_range("bytes=10-", 10), Range::Invalid);
        assert_eq!(select_range("bytes=8-7", 10), Range::Invalid);
        assert_eq!(select_range("bytes=-0", 10), Range::Invalid);
        assert_eq!(select_range("bytes=0-1,4-8", 10), Range::All);
    }

    #[cfg(windows)]
    #[test]
    fn refuses_multiple_links_even_for_the_expected_canonical_name() {
        let dir = std::env::temp_dir().join(format!("sombra-video-links-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let original = dir.join("video.mp4");
        fs::write(&original, b"\0\0\0\x18ftypisom").unwrap();
        let approved = original.canonicalize().unwrap();
        assert!(OpenVideo::new(&approved).is_ok());
        let alias = dir.join("alias.mp4");
        fs::hard_link(&original, &alias).unwrap();
        assert!(OpenVideo::new(&approved).is_err());
        fs::remove_file(alias).unwrap();
        fs::remove_file(original).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[tokio::test]
    async fn private_stream_reads_a_range_of_a_large_file_and_rejects_bad_requests() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let temp = std::env::temp_dir().join(format!("sombra-video-{}.mp4", uuid::Uuid::new_v4()));
        fs::write(&temp, b"\0\0\0\x18ftypisom").unwrap();
        let size = 208_377_344;
        let mut file = OpenOptions::new().write(true).open(&temp).unwrap();
        file.set_len(size).unwrap();
        file.seek(SeekFrom::End(-4)).unwrap();
        std::io::Write::write_all(&mut file, b"done").unwrap();
        drop(file);
        let video = Arc::new(OpenVideo::new(&temp.canonicalize().unwrap()).unwrap());
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let address = listener.local_addr().unwrap();
        let state = Arc::new(Transport {
            address, files: Mutex::new(Registry { in_use: vec![Arc::downgrade(&video)], tickets: HashMap::from([("known".into(), video)]) }),
            slots: Arc::new(Semaphore::new(1)),
        });
        let app = Router::new().route("/video/{token}", get(serve).head(serve)).with_state(state);
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let request = |method: &'static str, path: &'static str, headers: &'static str| async move {
            let mut socket = tokio::net::TcpStream::connect(address).await.unwrap();
            socket.write_all(format!("{method} {path} HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n{headers}\r\n").as_bytes()).await.unwrap();
            let mut bytes = Vec::new();
            socket.take(8192).read_to_end(&mut bytes).await.unwrap();
            String::from_utf8_lossy(&bytes).into_owned()
        };
        let suffix = request("GET", "/video/known", "Range: bytes=-4\r\nOrigin: http://tauri.localhost\r\n").await;
        assert!(suffix.starts_with("HTTP/1.1 206"));
        assert!(suffix.to_ascii_lowercase().contains("content-range: bytes 208377340-208377343/208377344"));
        assert!(suffix.ends_with("\r\n\r\ndone"));
        let head = request("HEAD", "/video/known", "").await;
        assert!(head.starts_with("HTTP/1.1 200"));
        assert!(head.to_ascii_lowercase().contains("content-length: 208377344"));
        assert!(head.ends_with("\r\n\r\n"));
        assert!(request("GET", "/video/known", "Range: bytes=999999999-\r\n").await.starts_with("HTTP/1.1 416"));
        assert!(request("GET", "/video/no", "").await.starts_with("HTTP/1.1 404"));
        assert!(request("GET", "/video/known", "Origin: https://unrelated.invalid\r\n").await.starts_with("HTTP/1.1 404"));
        server.abort();
        let _ = server.await;
        fs::remove_file(temp).unwrap();
    }

    #[tokio::test]
    #[ignore = "manual Chromium fixture with a disposable synthetic MP4"]
    async fn chromium_synthetic_workshop_media() {
        let path = std::env::var_os("SOMBRA_WORKSHOP_VIDEO_FIXTURE").expect("synthetic fixture directory");
        let dir = std::path::PathBuf::from(path);
        assert!(dir.is_absolute());
        assert_eq!(dir.file_name().and_then(|name| name.to_str()), Some("synthetic-video-fixture"));
        let selected = dir.join("synthetic-fixture.mp4");
        let ticket = register(selected.canonicalize().unwrap()).await.unwrap();
        fs::write(dir.join("ticket.json"), serde_json::to_vec(&ticket).unwrap()).unwrap();
        let finished = dir.join("done");
        let timeout = tokio::time::Instant::now() + std::time::Duration::from_secs(90);
        while !finished.is_file() {
            assert!(tokio::time::Instant::now() < timeout, "Chromium fixture did not finish");
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        release(&ticket.token);
    }
}
