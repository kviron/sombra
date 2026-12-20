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
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, process::Command};
use crate::workshop_scene_copy::DiskReservation;
use tokio_util::sync::CancellationToken;

pub const UNAVAILABLE: &str = "Не удалось подготовить загрузчик Workshop.";
const FAILED: &str = "Steam не завершил загрузку. Проверьте доступ к обоям и попробуйте ещё раз.";
const LIMIT: &str = "Недостаточно места для загрузки Workshop.";
const MAX_HELPER_BYTES: u64 = 128 * 1024 * 1024;
const HELPER_SHA: Option<&str> = option_env!("SOMBRA_WORKSHOP_HELPER_SHA256");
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

struct Staging(PathBuf, bool);
impl Staging {
    fn new(base: &Path) -> Result<Self, String> {
        let path = base.join(format!(".stage-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir(&path).map_err(|_| UNAVAILABLE)?;
        Ok(Self(path, true))
    }
}
impl Drop for Staging {
    fn drop(&mut self) {
        if self.1 { let _ = fs::remove_dir_all(&self.0); }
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

fn within_budget(dir: &Path, granted: u64) -> Result<(), DownloadError> {
    let invalid = || DownloadError::from("Загрузчик оставил файлы неподдерживаемой структуры.");
    let mut todo = vec![dir.to_path_buf()];
    let mut bytes = 0_u64;
    let mut seen = 0;
    while let Some(dir) = todo.pop() {
        let Ok(entries) = fs::read_dir(dir) else { return Err(invalid()); };
        for entry in entries {
            seen += 1;
            if seen > 4096 {
                return Err(invalid());
            }
            let Ok(entry) = entry else { return Err(invalid()); };
            let Ok(meta) = fs::symlink_metadata(entry.path()) else { continue; };
            if meta.file_attributes() & 0x400 != 0 {
                return Err(invalid()); // Never follow a junction, symlink or another reparse point.
            }
            if meta.is_dir() {
                todo.push(entry.path());
            } else if meta.is_file() {
                let Some(total) = bytes.checked_add(meta.len()) else { return Err(invalid()); };
                bytes = total;
                if bytes > granted {
                    return Err(LIMIT.into());
                }
            } else {
                return Err(invalid());
            }
        }
    }
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
enum StorageSignal {
    Request(Option<u64>),
    Failed,
}

fn storage_signal(line: &[u8], nonce: &str) -> Option<StorageSignal> {
    let line = std::str::from_utf8(line).ok()?;
    let mut fields = line.split(' ');
    let kind = fields.next()?;
    if fields.next()? != nonce { return None; }
    match kind {
        "SOMBRA_SPACE_REQUEST" => {
            let count = fields.next()?;
            if !count.bytes().all(|byte| byte.is_ascii_digit()) || fields.next().is_some() { return None; }
            let count = count.parse().ok()?;
            Some(StorageSignal::Request((count != 0).then_some(count)))
        }
        "SOMBRA_SPACE_FAILED" if fields.next().is_none() => Some(StorageSignal::Failed),
        _ => None,
    }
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
    let attempt_guard = Attempt;
    let base = wallpaper_catalog::managed_workshop(root)?;
    if let Some(item) = wallpaper_catalog::managed_item(&base, id) {
        if !retry || item.retry_download != Some(true) { return Ok(item); }
    }
    let probe = exe.clone();
    let verified = tauri::async_runtime::spawn_blocking(move || verified_exe(&probe, expected)).await.map_err(|_| UNAVAILABLE)?;
    if !verified {
        return Err("Проверка защищённого помощника Workshop не прошла.".into());
    }
    // Keep the separately protected helper credential out of the media tree.
    let _ = fs::create_dir(session);
    let artifact = staged_transfer(root, &base, id, &cancel, updates, Some(attempt_guard), |stage, folder, nonce| {
        silent(&exe).args(["-workshop-safe", "-app", "431960", "-pubfile", id, "-qr", "-dir"])
            .arg(folder).args(["-max-downloads", "4", "-session-dir"]).arg(session)
            .current_dir(stage)
            .stdout(Stdio::piped()).stdin(Stdio::piped())
            .env("SOMBRA_WORKSHOP_SPACE_NONCE", nonce).spawn()
    }).await?;
    wallpaper_catalog::publish_workshop_download_unless(&base, &artifact.folder, id, retry, || cancel.is_cancelled())
        .map_err(|error| match error {
            wallpaper_catalog::WorkshopPublicationError::Canceled => DownloadError::canceled(),
            wallpaper_catalog::WorkshopPublicationError::Failed(error) => error.into(),
        })
}

struct StagedArtifact {
    folder: PathBuf,
    // Field order keeps reservation alive during cleanup and publication.
    _stage: Staging,
    _reservation: DiskReservation,
    _attempt: Option<Attempt>,
}

async fn staged_transfer(
    root: &Path,
    base: &Path,
    id: &str,
    cancel: &CancellationToken,
    updates: Channel<Event>,
    attempt: Option<Attempt>,
    launch: impl FnOnce(&Path, &Path, &str) -> std::io::Result<tokio::process::Child>,
) -> Result<StagedArtifact, DownloadError> {
    let mut reservation: Option<DiskReservation> = None;
    let mut stage = Staging::new(base)?;
    let folder = stage.0.join(id);
    fs::create_dir(&folder).map_err(|_| UNAVAILABLE)?;
    updates.send(Event::Preparing).map_err(|_| DownloadError::canceled())?;
    let nonce = uuid::Uuid::new_v4().simple().to_string();
    let mut child = launch(&stage.0, &folder, &nonce).map_err(|_| UNAVAILABLE)?;
    // Staging cannot be deleted while the child may still have a writer.
    stage.1 = false;
    let mut input = child.stdin.take();
    let transfer = async {
        let mut out = child.stdout.take().ok_or(UNAVAILABLE)?;
        let mut parser = Output::default();
        let mut buffer = [0; 4096];
        let mut line = Vec::new();
        let mut dropped = false;
        let mut budget = tokio::time::interval(Duration::from_secs(1));
        loop {
            let count = tokio::select! {
                _ = cancel.cancelled() => return Err(DownloadError::canceled()),
                _ = budget.tick() => {
                    within_budget(&folder, reservation.as_ref().map_or(0, DiskReservation::amount))?;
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
                        match storage_signal(&line, &nonce) {
                            Some(StorageSignal::Request(expected)) => {
                                // A single, nonce-bound request from the verified helper. The
                                // grant pipe is closed before the first payload write.
                                let mut pipe = input.take().ok_or(FAILED)?;
                                let root = root.to_path_buf();
                                let stage_folder = folder.clone();
                                let grant = tauri::async_runtime::spawn_blocking(move ||
                                    DiskReservation::reserve_download(&root, &stage_folder, expected))
                                    .await.map_err(|_| FAILED)?.map_err(|_| LIMIT)?;
                                let response = format!("{}\n", grant.amount());
                                reservation = Some(grant);
                                pipe.write_all(response.as_bytes()).await.map_err(|_| FAILED)?;
                                pipe.shutdown().await.map_err(|_| FAILED)?;
                            }
                            Some(StorageSignal::Failed) => return Err(LIMIT.into()),
                            None => {}
                        }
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
        let granted = reservation.as_ref().ok_or(FAILED)?.amount();
        within_budget(&folder, granted)?;
        Ok(())
    };
    let success = tokio::select! {
        _ = cancel.cancelled() => Err(DownloadError::canceled()),
        result = tokio::time::timeout(Duration::from_secs(15 * 60), transfer) => {
            result.unwrap_or(Err("Время загрузки Workshop истекло.".into()))
        }
    };
    if let Err(reason) = success {
        if child.kill().await.is_ok() {
            stage.1 = true;
        } else {
            // Quarantine on an uncertain kill; keep the account/download guard
            // and reservation until no live child can write the stage.
            let _reaper = quarantine_until_child_stops(child, stage, reservation, attempt);
        }
        return Err(reason);
    }
    stage.1 = true;
    if cancel.is_cancelled() {
        return Err(DownloadError::canceled());
    }
    Ok(StagedArtifact { folder, _stage: stage, _reservation: reservation.ok_or(FAILED)?, _attempt: attempt })
}

fn quarantine_until_child_stops(
    mut child: tokio::process::Child,
    mut stage: Staging,
    reservation: Option<DiskReservation>,
    attempt: Option<Attempt>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let (_reservation, _attempt) = (reservation, attempt);
        loop {
            let stopped = tokio::time::timeout(Duration::from_secs(5), child.wait()).await;
            if matches!(stopped, Ok(Ok(_))) || child.kill().await.is_ok() { break; }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        stage.1 = true;
        drop(stage);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(
        nonce: &str,
        folder: &Path,
        mode: &str,
    ) -> std::io::Result<tokio::process::Child> {
        // The shell is a benign fake child; it never invokes Steam or this app.
        let system = std::env::var_os("SystemRoot").unwrap();
        let ps = PathBuf::from(system).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        let source = r#"
            $ErrorActionPreference='Stop'
            $length = if ($env:SCENARIO -eq 'known') { '681574400' } else { '0' }
            [Console]::WriteLine("SOMBRA_SPACE_REQUEST ${env:NONCE} $length")
            $grant = [Console]::ReadLine()
            if ($env:SCENARIO -eq 'known' -and $grant -ne $length) { exit 6 }
            if ([UInt64]::Parse($grant) -lt 4) { exit 7 }
            [IO.File]::WriteAllText((Join-Path $env:STAGE 'project.json'), 'test')
            if ($env:SCENARIO -eq 'disk') {
                [Console]::WriteLine("SOMBRA_SPACE_FAILED ${env:NONCE}")
                exit 8
            }
            if ($env:SCENARIO -eq 'cancel') {
                [Console]::WriteLine("54%")
                Start-Sleep -Seconds 30
            }
            [Console]::WriteLine('Download complete:')
        "#;
        silent(&ps).args(["-NoProfile", "-NonInteractive", "-Command", source])
            .env("SCENARIO", mode).env("NONCE", nonce).env("STAGE", folder)
            .stdout(Stdio::piped()).stdin(Stdio::piped()).spawn()
    }

    #[test]
    fn staged_child_exchanges_space_messages_and_cleans_partial_data() {
        tauri::async_runtime::block_on(async {
            for mode in ["known", "unknown", "disk", "cancel"] {
                let temp = Staging::new(&std::env::temp_dir()).unwrap();
                let root = temp.0.as_path();
                fs::write(root.join("old"), "unchanged").unwrap();
                let cancel = CancellationToken::new();
                let mark = cancel.clone();
                let events = Channel::<Event>::new(move |body| {
                    if mode == "cancel" && format!("{body:?}").contains("54") { mark.cancel(); }
                    Ok(())
                });
                let result = staged_transfer(root, root, "42", &cancel, events, None,
                    |_, folder, nonce| fixture(nonce, folder, mode)).await;
                match mode {
                    "known" | "unknown" => {
                        let staged = result.unwrap_or_else(|error| panic!("valid {mode} grant failed: {}", error.message));
                        assert!(DiskReservation::applies_in(root));
                        assert!(staged.folder.join("project.json").is_file());
                        drop(staged);
                    }
                    "disk" => assert!(matches!(result, Err(error) if error.message == LIMIT)),
                    "cancel" => assert!(cancel.is_cancelled() && result.is_err()),
                    _ => unreachable!(),
                }
                assert!(!DiskReservation::applies_in(root));
                assert_eq!(fs::read_dir(root).unwrap().count(), 1);
                assert_eq!(fs::read(root.join("old")).unwrap(), b"unchanged");
            }
        });
    }

    #[test]
    fn uncertain_child_is_quarantined_until_the_writer_is_reaped() {
        tauri::async_runtime::block_on(async {
            let tmp = Staging::new(&std::env::temp_dir()).unwrap();
            let mut stage = Staging::new(&tmp.0).unwrap();
            let path = stage.0.clone();
            let child = fixture("1", &path, "unknown").unwrap();
            let reservation = DiskReservation::reserve_download(&tmp.0, &path, Some(10)).unwrap();
            stage.1 = false;
            let reaper = quarantine_until_child_stops(child, stage, Some(reservation), None);
            assert!(path.is_dir() && DiskReservation::applies_in(&tmp.0));
            reaper.await.unwrap();
            assert!(!path.exists() && !DiskReservation::applies_in(&tmp.0));
        });
    }

    #[test]
    fn only_a_matching_nonce_and_decimal_size_cross_the_storage_protocol() {
        let nonce = "d01234abcdef530b49bbd48c1aa07e93";
        let line = |suffix: &str| format!("SOMBRA_SPACE_REQUEST {nonce} {suffix}").into_bytes();
        assert_eq!(storage_signal(&line("681574400"), nonce), Some(StorageSignal::Request(Some(681574400))));
        assert_eq!(storage_signal(&line("0"), nonce), Some(StorageSignal::Request(None)));
        assert_eq!(storage_signal(format!("SOMBRA_SPACE_FAILED {nonce}").as_bytes(), nonce), Some(StorageSignal::Failed));
        for input in [line(""), line("+1"), line("1 extra"), line("18446744073709551616")] {
            assert_eq!(storage_signal(&input, nonce), None);
        }
        assert_eq!(storage_signal(&line("8"), "other-attempt"), None);
    }
}
