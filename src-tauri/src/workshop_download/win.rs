use super::{protocol::Output, wallpaper_catalog, Download, DownloadError, Event};
use tauri::{ipc::Channel, WebviewWindow};
use ring::digest::{Context, SHA256};
use std::{
    os::windows::fs::MetadataExt,
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Mutex,
    time::Duration,
};
use tauri::{Manager, path::BaseDirectory};
use tokio::{io::AsyncReadExt, process::Command};
use tokio_util::sync::CancellationToken;

pub const UNAVAILABLE: &str = "Не удалось подготовить загрузчик Workshop.";
const FAILED: &str = "Steam не завершил загрузку. Проверьте доступ к обоям и попробуйте ещё раз.";
const LIMIT: &str = "Размер загрузки Workshop превысил 512 МиБ.";
const MAX_HELPER_BYTES: u64 = 128 * 1024 * 1024;
const HELPER_SHA: Option<&str> = option_env!("SOMBRA_WORKSHOP_HELPER_SHA256");
const MAX_ITEM_BYTES: u64 = 512 * 1024 * 1024;
const NO_WINDOW: u32 = 0x0800_0000;
static ACTIVE: Mutex<Option<(String, CancellationToken)>> = Mutex::new(None);

struct Attempt;
impl Drop for Attempt {
    fn drop(&mut self) {
        if let Ok(mut active) = ACTIVE.lock() {
            if let Some((_, cancel)) = active.take() {
                cancel.cancel();
            }
        }
    }
}

struct Staging(PathBuf);
impl Staging {
    fn new(base: &Path) -> Result<Self, String> {
        let path = base.join(format!(".stage-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir(&path).map_err(|_| UNAVAILABLE)?;
        Ok(Self(path))
    }
}
impl Drop for Staging {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn digest_is(ctx: Context, expected: &str) -> bool {
    ctx.finish().as_ref().iter().zip(expected.as_bytes().chunks_exact(2)).all(|(byte, pair)| {
        u8::from_str_radix(std::str::from_utf8(pair).unwrap_or(""), 16).ok() == Some(*byte)
    })
}

pub(super) fn verified_exe(path: &Path, expected: &str) -> bool {
    let mut ctx = Context::new(&SHA256);
    let mut input = [0; 65536];
    let result: std::io::Result<bool> = (|| {
        let meta = fs::symlink_metadata(path)?;
        if !meta.file_type().is_file() || meta.file_attributes() & 0x400 != 0 ||
            meta.len() == 0 || meta.len() > MAX_HELPER_BYTES
        {
            return Ok(false);
        }
        let mut file = File::open(path)?.take(meta.len() + 1);
        let mut remaining = meta.len();
        loop {
            let len = file.read(&mut input)?;
            if len == 0 {
                return Ok(remaining == 0 && digest_is(ctx, expected));
            }
            if len as u64 > remaining {
                return Ok(false);
            }
            remaining -= len as u64;
            ctx.update(&input[..len]);
        }
    })();
    result.unwrap_or(false)
}

pub fn helper(window: &WebviewWindow) -> Option<(PathBuf, &'static str)> {
    let expected = HELPER_SHA.filter(|sha| sha.len() == 64 && sha.bytes().all(|b| b.is_ascii_hexdigit()))?;
    let path = window.path().resolve("workshop-helper/DepotDownloader.exe", BaseDirectory::Resource).ok()?;
    path.is_file().then_some((path, expected))
}

fn silent(executable: &Path) -> Command {
    let mut command = Command::new(executable);
    command.creation_flags(NO_WINDOW).kill_on_drop(true).stdin(Stdio::null()).stderr(Stdio::null());
    command
}

pub fn cancel(attempt: &str) {
    if let Ok(guard) = ACTIVE.lock() {
        if let Some((id, cancel)) = guard.as_ref() {
            if id == attempt {
                cancel.cancel();
            }
        }
    }
}

fn within_budget(dir: &Path) -> bool {
    let mut todo = vec![dir.to_path_buf()];
    let mut bytes = 0_u64;
    let mut seen = 0;
    while let Some(dir) = todo.pop() {
        let Ok(entries) = fs::read_dir(dir) else { return false; };
        for entry in entries {
            seen += 1;
            if seen > 4096 {
                return false;
            }
            let Ok(entry) = entry else { return false; };
            let Ok(meta) = fs::symlink_metadata(entry.path()) else { continue; };
            if meta.file_attributes() & 0x400 != 0 {
                return false; // Never follow a junction, symlink or another reparse point.
            }
            if meta.is_dir() {
                todo.push(entry.path());
            } else if meta.is_file() {
                bytes = bytes.saturating_add(meta.len());
                if bytes > MAX_ITEM_BYTES {
                    return false;
                }
            } else {
                return false;
            }
        }
    }
    true
}

pub async fn download(
    root: &Path,
    session: &Path,
    exe: PathBuf,
    expected: &'static str,
    id: &str,
    attempt: &str,
    updates: Channel<Event>,
    retry: bool,
) -> Download {
    let cancel = CancellationToken::new();
    {
        let mut active = ACTIVE.lock().map_err(|_| FAILED)?;
        if active.is_some() {
            return Err("Другая загрузка Workshop уже идёт.".into());
        }
        *active = Some((attempt.to_owned(), cancel.clone()));
    }
    let _guard = Attempt;
    let base = wallpaper_catalog::managed_workshop(root)?;
    if let Some(item) = wallpaper_catalog::managed_item(&base, id) {
        if !retry || item.retry_download != Some(true) { return Ok(item); }
    }
    let probe = exe.clone();
    let verified = tauri::async_runtime::spawn_blocking(move || verified_exe(&probe, expected)).await.map_err(|_| UNAVAILABLE)?;
    if !verified {
        return Err("Проверка защищённого помощника Workshop не прошла.".into());
    }
    let stage = Staging::new(&base)?;
    // Keep the separately protected helper credential out of the media tree.
    let _ = fs::create_dir(session);
    let folder = stage.0.join(id);
    fs::create_dir(&folder).map_err(|_| UNAVAILABLE)?;
    updates.send(Event::Preparing).map_err(|_| DownloadError::canceled())?;
    let mut command = silent(&exe);
    let mut child = command.args(["-workshop-safe", "-app", "431960", "-pubfile", id, "-qr", "-dir"])
        .arg(&folder).args(["-max-downloads", "4", "-session-dir"]).arg(session)
        .current_dir(&stage.0).stdout(Stdio::piped()).spawn().map_err(|_| UNAVAILABLE)?;
    let mut out = child.stdout.take().ok_or(UNAVAILABLE)?;
    let transfer = async {
        let mut parser = Output::default();
        let mut buffer = [0; 4096];
        let mut line = Vec::new();
        let mut dropped = false;
        let mut budget = tokio::time::interval(Duration::from_secs(1));
        loop {
            let count = tokio::select! {
                _ = cancel.cancelled() => return Err(DownloadError::canceled()),
                _ = budget.tick() => {
                    if !within_budget(&folder) { return Err(LIMIT.into()); }
                    continue;
                }
                count = out.read(&mut buffer) => count.map_err(|_| FAILED)?,
            };
            if count == 0 {
                break;
            }
            for &byte in &buffer[..count] {
                if byte == b'\n' || byte == b'\r' {
                    if !dropped && !line.is_empty() {
                        if let Some(update) = parser.line(&line) {
                            updates.send(update).map_err(|_| DownloadError::canceled())?;
                        }
                    }
                    line.clear();
                    dropped = false;
                } else if !dropped {
                    if line.len() >= 1024 {
                        line.clear();
                        dropped = true;
                    } else {
                        line.push(byte);
                    }
                }
            }
        }
        let status = child.wait().await.map_err(|_| FAILED)?;
        if !status.success() || !parser.completed {
            return Err(FAILED.into());
        }
        if !within_budget(&folder) {
            return Err(LIMIT.into());
        }
        Ok(())
    };
    let success = tokio::select! {
        _ = cancel.cancelled() => Err(DownloadError::canceled()),
        result = tokio::time::timeout(Duration::from_secs(15 * 60), transfer) => {
            result.unwrap_or(Err("Время загрузки Workshop истекло.".into()))
        }
    };
    if let Err(reason) = success {
        let _ = child.kill().await;
        return Err(reason);
    }
    if cancel.is_cancelled() {
        return Err(DownloadError::canceled());
    }
    wallpaper_catalog::publish_workshop_download(&base, &folder, id, retry).map_err(Into::into)
}
