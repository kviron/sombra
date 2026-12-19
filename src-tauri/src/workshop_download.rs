use crate::{wallpaper_catalog, wallpapers};
use tauri::{ipc::Channel, WebviewWindow};

#[derive(serde::Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Event {
    Preparing,
    Qr { rows: Vec<String> },
    Downloading { percent: Option<u8> },
}

pub type Download = Result<wallpaper_catalog::CatalogItem, String>;

#[cfg(not(all(windows, target_arch = "x86_64")))]
const UNSUPPORTED: &str = "Скачивание внутри Sombra пока доступно в Windows x64.";

#[tauri::command]
pub async fn workshop_downloader_status(window: WebviewWindow) -> Result<&'static str, String> {
    wallpapers::root(&window)?;
    #[cfg(all(windows, target_arch = "x86_64"))]
    return Ok(if win::helper(&window).is_some() { "ready" } else { "unsupported" });
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    Ok("unsupported")
}

#[tauri::command]
pub async fn download_workshop_item(
    window: WebviewWindow,
    id: String,
    attempt: String,
    updates: Channel<Event>,
) -> Download {
    let root = wallpapers::root(&window)?;
    if !wallpaper_catalog::valid_id(&id) || uuid::Uuid::parse_str(&attempt).is_err() {
        return Err("Некорректная загрузка Workshop.".into());
    }
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        let (helper, hash) = win::helper(&window).ok_or("В этой сборке нет защищённого помощника Workshop.")?;
        return win::download(&root, helper, hash, &id, &attempt, updates).await;
    }
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    {
        let _ = (root, updates);
        Err(UNSUPPORTED.into())
    }
}

#[tauri::command]
pub fn cancel_workshop_download(window: WebviewWindow, attempt: String) -> Result<(), String> {
    if window.label() != "main" || uuid::Uuid::parse_str(&attempt).is_err() {
        return Err("Некорректная загрузка Workshop.".into());
    }
    #[cfg(all(windows, target_arch = "x86_64"))]
    win::cancel(&attempt);
    Ok(())
}

// DepotDownloader 3.4.0/QRCoder 1.6 draws two blocks (or two spaces)
// per module, including a quiet zone. Only those cells go to the local UI;
// never expose arbitrary subprocess messages, filenames, account names or URLs.
#[cfg(any(test, all(windows, target_arch = "x86_64")))]
fn qr_row(line: &[u8]) -> Option<String> {
    if !(58..=740).contains(&line.len()) {
        return None;
    }
    let mut row = String::new();
    let mut rest = line;
    while !rest.is_empty() {
        let (cell, len) = if rest.starts_with(b"  ") {
            ('0', 2)
        } else if rest.starts_with("██".as_bytes()) {
            ('1', 6)
        } else if rest.starts_with(&[0xdb, 0xdb]) {
            // OEM Windows encodings can use DB for a full block.
            ('1', 2)
        } else {
            return None;
        };
        row.push(cell);
        rest = &rest[len..];
    }
    (row.len() >= 29 && row.len() <= 105 && (row.len() - 29) % 4 == 0).then_some(row)
}

#[cfg(any(test, all(windows, target_arch = "x86_64")))]
#[derive(Default)]
struct Output {
    rows: Option<Vec<String>>,
    downloading: bool,
    completed: bool,
    percent: Option<u8>,
}

#[cfg(any(test, all(windows, target_arch = "x86_64")))]
impl Output {
    fn line(&mut self, line: &[u8]) -> Option<Event> {
        if line == b"Use the Steam Mobile App to sign in with this QR code:" {
            self.rows = Some(Vec::new());
            return None;
        }
        if let Some(mut rows) = self.rows.take() {
            if let Some(row) = qr_row(line) {
                let width = row.len();
                if rows.first().is_none_or(|first| first.len() == width) {
                    rows.push(row);
                    if rows.len() == width {
                        return Some(Event::Qr { rows });
                    }
                    self.rows = Some(rows);
                    return None;
                }
            }
        }
        let line = std::str::from_utf8(line).ok()?.trim();
        if line.starts_with("Total downloaded:") || line.starts_with("Download complete:") {
            self.completed = true;
        }
        if let Some(number) = line.split_once('%').map(|x| x.0).and_then(|n| n.parse::<f32>().ok()) {
            if number.is_finite() && (0.0..=100.0).contains(&number) {
                let percent = Some(number.floor() as u8);
                if self.percent == percent {
                    return None;
                }
                self.percent = percent;
                self.downloading = true;
                return Some(Event::Downloading { percent });
            }
        }
        if !self.downloading && (line.starts_with("Processing depot ") || line.starts_with("Downloading ")) {
            self.downloading = true;
            return Some(Event::Downloading { percent: None });
        }
        None
    }
}

#[cfg(all(windows, target_arch = "x86_64"))]
mod win {
    use super::*;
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
    const CANCELED: &str = "Загрузка отменена.";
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

    fn verified_exe(path: &Path, expected: &str) -> bool {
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
        exe: PathBuf,
        expected: &'static str,
        id: &str,
        attempt: &str,
        updates: Channel<Event>,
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
            return Ok(item);
        }
        let probe = exe.clone();
        let verified = tauri::async_runtime::spawn_blocking(move || verified_exe(&probe, expected)).await.map_err(|_| UNAVAILABLE)?;
        if !verified {
            return Err("Проверка защищённого помощника Workshop не прошла.".into());
        }
        let stage = Staging::new(&base)?;
        let folder = stage.0.join(id);
        fs::create_dir(&folder).map_err(|_| UNAVAILABLE)?;
        updates.send(Event::Preparing).map_err(|_| CANCELED)?;
        let mut command = silent(&exe);
        let mut child = command.args(["-workshop-safe", "-app", "431960", "-pubfile", id, "-qr", "-dir"])
            .arg(&folder).args(["-max-downloads", "4", "-session-dir"]).arg(root)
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
                    _ = cancel.cancelled() => return Err(CANCELED),
                    _ = budget.tick() => {
                        if !within_budget(&folder) { return Err(LIMIT); }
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
                                updates.send(update).map_err(|_| CANCELED)?;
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
                return Err(FAILED);
            }
            if !within_budget(&folder) {
                return Err(LIMIT);
            }
            Ok(())
        };
        let success = tokio::select! {
            _ = cancel.cancelled() => Err(CANCELED),
            result = tokio::time::timeout(Duration::from_secs(15 * 60), transfer) => {
                result.unwrap_or(Err("Время загрузки Workshop истекло."))
            }
        };
        if let Err(reason) = success {
            let _ = child.kill().await;
            return Err(reason.into());
        }
        if cancel.is_cancelled() {
            return Err(CANCELED.into());
        }
        wallpaper_catalog::publish_workshop_download(&base, &folder, id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_qr_cells_and_progress_are_forwarded() {
        let mut output = Output::default();
        assert!(output.line(b"account login: never send me").is_none());
        assert!(output.line(b"Use the Steam Mobile App to sign in with this QR code:").is_none());
        let row = format!("{}{}", "  ".repeat(20), "██".repeat(9));
        for _ in 0..28 {
            assert!(output.line(row.as_bytes()).is_none());
        }
        let Some(Event::Qr { rows }) = output.line(row.as_bytes()) else { panic!("missing QR") };
        assert_eq!(rows, vec![format!("{}{}", "0".repeat(20), "1".repeat(9)); 29]);
        assert!(matches!(output.line(b"22.90% private path/account"), Some(Event::Downloading { percent: Some(22) })));
        assert!(output.line(b"22.99% duplicate").is_none());
        assert!(!output.completed);
        output.line(b"Total downloaded: 22 bytes (28 bytes uncompressed) from 1 depots");
        assert!(output.completed);
    }

    #[test]
    fn accepts_oem_blocks_and_rejects_text_or_overlong_rows() {
        assert_eq!(qr_row(&[0xdb; 58]), Some("1".repeat(29)));
        assert!(qr_row(&[b'X'; 58]).is_none());
        assert!(qr_row(&[b' '; 750]).is_none());
    }
}
