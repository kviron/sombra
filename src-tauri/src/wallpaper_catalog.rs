mod import_plan;

use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use tauri::{ipc::Response, path::BaseDirectory, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::wallpapers::{
    direct_file, media_type, read_bounded, root, Asset, FILE_LIMIT,
};

const LINK: &str = ".catalog-directory.json";
const LIBRARY_LINK: &str = ".library-directory.json";
const PREVIEW_LIMIT: u64 = 1024 * 1024;
static GIF_DECODE: std::sync::Mutex<()> = std::sync::Mutex::new(());
static LIVE_VIDEO_READ: std::sync::Mutex<()> = std::sync::Mutex::new(());
const MAX_ENTRIES: usize = 1200;
const MAX_ITEMS: usize = 400;
const BAD_FOLDER: &str = "Папка обоев недоступна. Выберите папку Workshop или DSH заново.";
const BAD_ITEM: &str = "Этот проект недоступен. Обновите список обоев.";

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogItem {
    id: String,
    title: String,
    kind: String,
    tags: Vec<String>,
    import_kind: Option<&'static str>,
    preview_mime: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    added_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rotation_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    managed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    legacy: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) retry_download: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    video_issue: Option<VideoIssue>,
}

#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "reason", rename_all = "camelCase")]
enum VideoIssue {
    TooLarge { bytes: u64, limit: u64 },
    Missing,
    Unsupported,
}

#[derive(serde::Serialize)]
pub struct Catalog {
    folder: String,
    items: Vec<CatalogItem>,
    limited: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    external: Option<bool>,
}

struct Project {
    item: CatalogItem,
    media: Option<PathBuf>,
    preview: Option<PathBuf>,
    gif_preview: bool,
    accent: Option<String>,
}

pub(crate) fn valid_id(id: &str) -> bool {
    id.len() <= 20
        && id
            .as_bytes()
            .first()
            .is_some_and(|c| matches!(c, b'1'..=b'9'))
        && id.bytes().all(|c| c.is_ascii_digit())
        && id.parse::<u64>().is_ok()
}

fn directory(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_dir())
}

fn selected_path(cache: &Path, link: &str) -> Result<Option<PathBuf>, String> {
    let path = cache.join(link);
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.file_type().is_file() => {
            let bytes = read_bounded(&path, 8192)?;
            let dir: PathBuf = serde_json::from_slice(&bytes).map_err(|_| BAD_FOLDER)?;
            if !dir.is_absolute()
                || !directory(&dir)
                || dir.canonicalize().ok().as_deref() != Some(&dir)
            {
                return Err(BAD_FOLDER.into());
            }
            Ok(Some(dir))
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        _ => Err(BAD_FOLDER.into()),
    }
}

fn remember(cache: &Path, path: &Path, link: &str) -> Result<(), String> {
    let data = serde_json::to_vec(path).map_err(|_| BAD_FOLDER)?;
    let temp = cache.join(format!(".catalog-{}.tmp", uuid::Uuid::new_v4().simple()));
    let result = (|| {
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temp)?;
        file.write_all(&data)?;
        drop(file);
        fs::rename(&temp, cache.join(link))
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result.map_err(|_| BAD_FOLDER.into())
}

fn tidy(text: &str, max: usize) -> String {
    text.trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect()
}

fn probe(dir: &Path, name: &str, limit: u64, family: &str) -> Option<(PathBuf, &'static str)> {
    if !direct_file(name) {
        return None;
    }
    let path = dir.join(name);
    let meta = fs::symlink_metadata(&path).ok()?;
    if !meta.file_type().is_file() || meta.len() == 0 || meta.len() > limit {
        return None;
    }
    let mut head = Vec::new();
    File::open(&path)
        .ok()?
        .take(16)
        .read_to_end(&mut head)
        .ok()?;
    let mime = media_type(&head)?;
    mime.starts_with(family).then_some((path, mime))
}

fn gif_preview(dir: &Path, name: &str) -> Option<PathBuf> {
    if !direct_file(name) {
        return None;
    }
    let path = dir.join(name);
    let meta = fs::symlink_metadata(&path).ok()?;
    if !meta.file_type().is_file() || meta.len() < 13 || meta.len() > PREVIEW_LIMIT {
        return None;
    }
    let mut header = [0; 10];
    File::open(&path).ok()?.read_exact(&mut header).ok()?;
    valid_gif_header(&header).then_some(path)
}

fn valid_gif_header(head: &[u8]) -> bool {
    if head.len() < 10 || !(head.starts_with(b"GIF87a") || head.starts_with(b"GIF89a")) {
        return false;
    }
    let width = u16::from_le_bytes([head[6], head[7]]);
    let height = u16::from_le_bytes([head[8], head[9]]);
    width > 0 && height > 0 && width <= 4096 && height <= 4096
        && u32::from(width) * u32::from(height) <= 8_000_000
}

fn static_gif_poster(path: &Path) -> Result<Vec<u8>, String> {
    use image::{codecs::jpeg::JpegEncoder, ImageFormat, ImageReader, Limits};
    let _operation = GIF_DECODE.lock().map_err(|_| BAD_ITEM)?;
    let raw = read_bounded(path, PREVIEW_LIMIT)?;
    if !valid_gif_header(&raw) {
        return Err(BAD_ITEM.into());
    }
    let mut reader = ImageReader::with_format(std::io::Cursor::new(raw), ImageFormat::Gif);
    let mut limits = Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    let frame = reader.decode().map_err(|_| BAD_ITEM)?.thumbnail(960, 540).into_rgb8();
    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, 82)
        .encode_image(&frame)
        .map_err(|_| BAD_ITEM)?;
    if bytes.len() as u64 > PREVIEW_LIMIT {
        return Err(BAD_ITEM.into());
    }
    Ok(bytes)
}

// Local creation is a reasonable acquisition date for Steam/DSH folders.
// Avoid dependency on source asset mtime or Steam's remote publish metadata.
// Passive metadata only; this never loads Scene/Web code or remote media.
fn author_accent(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let rgb: Vec<_> = raw.split_whitespace().map(str::parse::<f64>).collect::<Result<_, _>>().ok()?;
    if rgb.len() != 3 || rgb.iter().any(|v| !v.is_finite() || !(0.0..=1.0).contains(v)) { return None; }
    accent_rgb([rgb[0], rgb[1], rgb[2]].map(|v| (v * 255.0).round() as u8))
}

fn accent_rgb(rgb: [u8; 3]) -> Option<String> {
    let lo = *rgb.iter().min()?;
    let hi = *rgb.iter().max()?;
    (hi.saturating_sub(lo) >= 24 && hi >= 36).then(|| format!("#{:02x}{:02x}{:02x}", rgb[0], rgb[1], rgb[2]))
}

fn passive_accent(entry: &Project) -> Option<String> {
    if entry.accent.is_some() { return entry.accent.clone(); }
    let bytes = project_preview(entry, false).ok()?;
    let mut reader = image::ImageReader::new(std::io::Cursor::new(&bytes)).with_guessed_format().ok()?;
    if !matches!(reader.format(), Some(image::ImageFormat::Png | image::ImageFormat::Jpeg | image::ImageFormat::WebP)) {
        return None;
    }
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(2048);
    limits.max_image_height = Some(2048);
    limits.max_alloc = Some(32 * 1024 * 1024);
    reader.limits(limits);
    let pixels = reader.decode().ok()?.thumbnail(32, 32).to_rgba8();
    let mut bins = std::collections::BTreeMap::<[u8; 3], (u32, [u32; 3])>::new();
    for pixel in pixels.pixels().filter(|p| p[3] >= 192) {
        let rgb = [pixel[0], pixel[1], pixel[2]];
        let lo = *rgb.iter().min()?;
        let hi = *rgb.iter().max()?;
        if hi.saturating_sub(lo) < 24 || hi < 36 { continue; }
        let (weight, sum) = bins.entry(rgb.map(|v| v / 48)).or_default();
        *weight += 1;
        for (total, value) in sum.iter_mut().zip(rgb) { *total += u32::from(value); }
    }
    let (count, sum) = bins.into_values().max_by_key(|(count, _)| *count)?;
    if count < 3 { return None; }
    accent_rgb(sum.map(|value| (value / count) as u8))
}

fn local_added_at(path: &Path) -> Option<u64> {
    let metadata = fs::symlink_metadata(path).ok()?;
    if metadata.file_type().is_symlink() { return None; }
    u64::try_from(metadata.created().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis()).ok()
}

// Stable opaque source binding. Rotation stores no folder path and cannot
// silently select another project's files when the same Workshop ID is reused.
fn rotation_key(path: &Path, kind: Option<&str>) -> Option<String> {
    let kind = kind.filter(|kind| matches!(*kind, "image" | "video" | "scene"))?;
    rotation_key_for_open(path, kind, &crate::workshop_file::open(path).ok()?)
}

fn rotation_key_for_open(path: &Path, kind: &str, file: &File) -> Option<String> {
    // The existing held-file helper is format-agnostic: it binds physical
    // file identity, length and mtime, and rejects links and reparse points.
    let identity = crate::workshop_file::video_identity_for_open(file, path).ok()?;
    let identity = serde_json::to_vec(&identity).ok()?;
    let mut stamp = ring::digest::Context::new(&ring::digest::SHA256);
    stamp.update(path.as_os_str().as_encoded_bytes());
    stamp.update(&[0]);
    stamp.update(kind.as_bytes());
    stamp.update(&identity);
    if let Some((directory, id)) = path.parent().and_then(|dir| dir.file_name()?.to_str().map(|id| (dir, id))) {
        if let Ok(Some(generation)) = crate::workshop_ownership::current_generation(directory, id) {
            stamp.update(generation.as_bytes());
        }
    }
    Some(stamp.finish().as_ref().iter().map(|byte| format!("{byte:02x}")).collect())
}

fn project(base: &Path, id: &str) -> Option<Project> {
    project_at(base, id, FILE_LIMIT)
}

fn project_at(base: &Path, id: &str, video_limit: u64) -> Option<Project> {
    if !valid_id(id) {
        return None;
    }
    let dir = base.join(id);
    if !directory(&dir) || dir.canonicalize().ok()?.parent() != Some(base) {
        return None;
    }
    read_project(&dir, id, video_limit)
}

fn video_issue(dir: &Path, name: Option<&str>, limit: u64) -> VideoIssue {
    let Some(name) = name else { return VideoIssue::Missing; };
    if !direct_file(name) {
        return VideoIssue::Unsupported;
    }
    match fs::symlink_metadata(dir.join(name)) {
        Ok(meta) if meta.file_type().is_file() && meta.len() > limit => {
            VideoIssue::TooLarge { bytes: meta.len(), limit }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => VideoIssue::Missing,
        _ => VideoIssue::Unsupported,
    }
}

fn read_project(dir: &Path, id: &str, video_limit: u64) -> Option<Project> {
    let data: crate::workshop_manifest::CatalogProject =
        crate::workshop_manifest::read(&dir.join("project.json"))?;
    let kind = data.kind.as_deref().unwrap_or("unknown").to_ascii_lowercase();
    let title = data.title.filter(|value| !value.is_empty()).unwrap_or_else(|| id.to_owned());
    let tags = data.tags;
    let file = data.file.as_deref();
    let preview = data.preview.as_deref();
    let family = match kind.as_str() {
        "video" => Some("video/"),
        "image" | "picture" => Some("image/"),
        _ => None,
    };
    let limit = if family == Some("video/") { video_limit } else { FILE_LIMIT };
    let actual = family
        .zip(file)
        .and_then(|(family, name)| probe(dir, name, limit, family));
    let scene = (kind == "scene").then(|| crate::workshop_scene::project_package(dir, file)).flatten();
    let video_issue = (kind == "video" && actual.is_none()).then(|| video_issue(dir, file, limit));
    let image = preview
        .and_then(|name| probe(dir, name, PREVIEW_LIMIT, "image/"))
        .or_else(|| {
            if family != Some("image/") {
                return None;
            }
            file.and_then(|name| probe(dir, name, PREVIEW_LIMIT, "image/"))
        });
    let gif = if image.is_none() {
        preview.and_then(|name| gif_preview(dir, name))
    } else {
        None
    };
    let web = (kind == "web")
        .then(|| file.and_then(|name| crate::wallpaper_web::candidate(dir, name)))
        .flatten();
    let import_kind = actual
        .as_ref()
        .map(|(_, mime)| {
            if mime.starts_with("video/") {
                "video"
            } else {
                "image"
            }
        })
        .or_else(|| scene.as_ref().map(|_| "scene"))
        .or_else(|| web.as_ref().map(|_| "web"))
        .or_else(|| (image.is_some() || gif.is_some()).then_some("preview"));
    let preview_mime = image.as_ref().map(|(_, mime)| *mime).or_else(|| gif.as_ref().map(|_| "image/jpeg"));
    let gif_preview = gif.is_some();
    let preview = image.map(|(path, _)| path).or(gif);
    let media = actual.map(|(path, _)| path).or(scene).or(web).or_else(|| preview.clone());
    Some(Project {
        item: CatalogItem {
            id: id.to_owned(),
            title,
            kind,
            tags,
            import_kind,
            preview_mime,
            added_at: local_added_at(dir),
            rotation_key: media.as_deref().and_then(|path| rotation_key(path, import_kind)),
            managed: None,
            legacy: None,
            retry_download: None,
            video_issue,
        },
        media,
        preview,
        gif_preview,
        accent: data.accent.as_deref().and_then(author_accent),
    })
}

fn scan(base: &Path) -> Result<Catalog, String> {
    let mut items = Vec::new();
    let mut limited = false;
    for (count, entry) in fs::read_dir(base).map_err(|_| BAD_FOLDER)?.enumerate() {
        if count >= MAX_ENTRIES || items.len() >= MAX_ITEMS {
            limited = true;
            break;
        }
        let Ok(entry) = entry else {
            continue;
        };
        let name = entry.file_name();
        if let Some(item) = name.to_str().and_then(|id| project(base, id)) {
            items.push(item.item);
        }
    }
    items.sort_by(|a, b| {
        a.title
            .to_lowercase()
            .cmp(&b.title.to_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });
    let folder = base
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Workshop");
    Ok(Catalog {
        folder: tidy(folder, 85),
        items,
        limited,
        external: None,
    })
}

fn ensure_library_path(cache: &Path, dir: &Path) -> Result<(), String> {
    let cache = cache.canonicalize().map_err(|_| BAD_FOLDER)?;
    if dir.starts_with(cache) {
        return Err("Папка библиотеки и кэш обоев должны быть разными.".into());
    }
    Ok(())
}

fn library_path(cache: &Path) -> Result<PathBuf, String> {
    let dir = match selected_path(cache, LIBRARY_LINK) {
        Ok(Some(path)) => path,
        Ok(None) => {
            let path = cache.with_file_name("wallpaper-library");
            fs::create_dir_all(&path).map_err(|_| BAD_FOLDER)?;
            if !directory(&path) {
                return Err(BAD_FOLDER.into());
            }
            path.canonicalize().map_err(|_| BAD_FOLDER)?
        }
        Err(_) => return Err("Папка библиотеки недоступна. Выберите другую папку или восстановите стандартную.".into()),
    };
    ensure_library_path(cache, &dir)?;
    Ok(dir)
}

fn library_project(base: &Path, name: &str) -> Option<Project> {
    if name.len() > 1024 || !direct_file(name) {
        return None;
    }
    let extension = Path::new(name).extension()?.to_str()?.to_ascii_lowercase();
    let expected = match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        _ => return None,
    };
    let (path, mime) = probe(base, name, FILE_LIMIT, expected)?;
    if path.canonicalize().ok()?.parent() != Some(base) {
        return None;
    }
    let image = mime.starts_with("image/");
    Some(Project {
        item: CatalogItem {
            id: name.to_owned(),
            title: tidy(name, 120),
            kind: if image { "image" } else { "video" }.into(),
            tags: vec![],
            import_kind: Some(if image { "image" } else { "video" }),
            preview_mime: Some(mime),
            added_at: local_added_at(&path),
            rotation_key: None,
            managed: None,
            legacy: None,
            retry_download: None,
            video_issue: None,
        },
        gif_preview: false, accent: None,
        preview: Some(path.clone()),
        media: Some(path),
    })
}

fn scan_library(base: &Path) -> Result<Catalog, String> {
    let mut items = Vec::new();
    let mut limited = false;
    for (count, entry) in fs::read_dir(base).map_err(|_| "Папка библиотеки недоступна.")?.enumerate() {
        if count >= MAX_ENTRIES || items.len() >= MAX_ITEMS {
            limited = true;
            break;
        }
        if let Some(item) = entry.ok().and_then(|entry| entry.file_name().to_str().and_then(|name| library_project(base, name))) {
            items.push(item.item);
        }
    }
    items.sort_by_cached_key(|item| item.title.to_lowercase());
    Ok(Catalog { folder: tidy(&base.to_string_lossy(), 4096), items, limited, external: None })
}

fn managed_path(cache: &Path) -> PathBuf {
    cache.join("workshop-downloads")
}

pub(crate) fn managed_workshop(cache: &Path) -> Result<PathBuf, String> {
    let dir = managed_path(cache);
    let _ = fs::create_dir(&dir);
    if !directory(&dir) {
        return Err(BAD_FOLDER.into());
    }
    let dir = dir.canonicalize().map_err(|_| BAD_FOLDER)?;
    if dir.parent() != cache.canonicalize().ok().as_deref() {
        return Err(BAD_FOLDER.into());
    }
    Ok(dir)
}

/// Resolve only a previously named, already present storage slot. Do not
/// select a fresher alternative while resolving a persisted reference.
pub(crate) fn workshop_slot(cache: &Path, id: &str, replacement: bool) -> Option<PathBuf> {
    if !valid_id(id) { return None; }
    let raw_base = managed_path(cache);
    if !crate::workshop_ownership::regular(&raw_base, true) { return None; }
    let base = raw_base.canonicalize().ok()?;
    if base.parent() != cache.canonicalize().ok().as_deref() { return None; }
    let slot = if replacement { crate::workshop_retry::directory(&base, false)? } else { base };
    let dir = slot.join(id);
    crate::workshop_retry::direct_directory(&slot, &dir).then_some(dir)
}

fn managed_video_limit() -> u64 {
    // A managed Windows video above FILE_LIMIT stays on disk and uses the
    // pinned Range transport. Other catalogs still use the buffered import.
    if cfg!(windows) { u64::MAX } else { FILE_LIMIT }
}

pub(crate) fn managed_large_video(cache: &Path, id: &str) -> Option<(PathBuf, &'static str)> {
    managed_video_candidate(cache, id, None)
}

pub(crate) fn referenced_large_video(cache: &Path, id: &str, replacement: bool) -> Option<(PathBuf, &'static str)> {
    managed_video_candidate(cache, id, Some(replacement))
}

fn managed_video_candidate(cache: &Path, id: &str, replacement: Option<bool>) -> Option<(PathBuf, &'static str)> {
    if !cfg!(windows) || !valid_id(id) {
        return None;
    }
    let base = managed_workshop(cache).ok()?;
    let entry = match replacement {
        None => managed_project(&base, id)?,
        Some(false) => read_managed_project(&base, id)?,
        Some(true) => {
            let folder = crate::workshop_retry::directory(&base, false)?;
            if !crate::workshop_retry::confirmed_copy(&folder.join(id), id) { return None; }
            read_managed_project(&folder, id)?
        }
    };
    let item_dir = entry.media.as_deref()?.parent()?.to_path_buf();
    if !directory(&item_dir) || item_dir.canonicalize().ok()?.as_path() != item_dir {
        return None;
    }
    if entry.item.import_kind != Some("video") { return None; }
    let media = entry.media?;
    let (path, mime) = probe(&item_dir, media.file_name()?.to_str()?, managed_video_limit(), "video/")?;
    let metadata = fs::symlink_metadata(&path).ok()?;
    if metadata.len() <= FILE_LIMIT || path != path.canonicalize().ok()? {
        return None;
    }
    Some((path, mime))
}

fn resolved_large_video(cache: &Path, id: &str) -> Option<(PathBuf, &'static str)> {
    let entry = catalog_project(cache, id, false).ok()?;
    stream_for_project(cache, id, &entry)
}

fn stream_for_project(cache: &Path, id: &str, entry: &Project) -> Option<(PathBuf, &'static str)> {
    let (path, mime) = managed_large_video(cache, id)?;
    (entry.item.import_kind == Some("video") && entry.media.as_ref() == Some(&path)).then_some((path, mime))
}

#[tauri::command]
pub async fn workshop_catalog_video_url(window: WebviewWindow, id: String) -> Result<crate::workshop_video::VideoTicket, String> {
    let cache = root(&window)?;
    let path = tauri::async_runtime::spawn_blocking(move || resolved_large_video(&cache, &id).map(|(path, _)| path))
        .await.map_err(|_| BAD_ITEM)?.ok_or(BAD_ITEM)?;
    crate::workshop_video::register(path).await
}

fn managed_project(base: &Path, id: &str) -> Option<Project> {
    let target = managed_project_path(base, id)?;
    let mut entry = read_managed_project(target.parent()?, id)?;
    if crate::workshop_retry::confirmed_copy(&target, id) {
        entry.item.managed = Some(true);
        if entry.item.kind == "web" && !crate::workshop_ownership::owns_full_tree(&target, id) {
            entry.item.retry_download = Some(true);
        }
        entry.item.added_at = local_added_at(&target.join(crate::workshop_ownership::MARKER)).or(entry.item.added_at);
    } else {
        entry.item.legacy = Some(true);
        entry.item.retry_download = (availability_rank(&entry.item) < 2).then_some(true);
    }
    Some(entry)
}

/// One path decision for listing, previewing, applying and removing. A replacement must have
/// a valid receipt and the exact recorded contents. The old project is never renamed or adopted.
pub(crate) fn managed_project_path(base: &Path, id: &str) -> Option<PathBuf> {
    if !valid_id(id) { return None; }
    if let Some(replacement) = crate::workshop_retry::directory(base, false).map(|dir| dir.join(id)) {
        if crate::workshop_retry::confirmed_copy(&replacement, id) { return Some(replacement); }
    }
    let original = base.join(id);
    crate::workshop_retry::direct_directory(base, &original).then_some(original)
}

fn read_managed_project(base: &Path, id: &str) -> Option<Project> {
    let target = base.join(id);
    let complete = crate::workshop_ownership::owns_full_tree(&target, id);
    read_managed_project_layout(base, id, complete)
}

fn read_managed_project_layout(base: &Path, id: &str, complete: bool) -> Option<Project> {
    if !valid_id(id) {
        return None;
    }
    let dir = base.join(id);
    if !directory(&dir) || dir.canonicalize().ok()?.parent() != Some(base) {
        return None;
    }
    let dir = if complete {
        let content = dir.join(crate::workshop_tree::PAYLOAD);
        if !crate::workshop_retry::direct_directory(&dir, &content) { return None; }
        content
    } else { dir };
    if let Some(item) = read_project(&dir, id, managed_video_limit()) { return Some(item); }
    // A legacy Workshop entry can be a single direct media file without a manifest.
    // Do not guess if the folder contains multiple media files or execute any project.
    let mut candidates = fs::read_dir(&dir).ok()?
        .take(MAX_ENTRIES + 1)
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().to_str()?.to_owned();
            let ty = match name.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
                "mp4" | "webm" => ("video", "video/"),
                "png" | "jpg" | "jpeg" | "webp" => ("image", "image/"),
                _ => return None,
            };
            let (path, mime) = probe(&dir, &name, if ty.0 == "video" { managed_video_limit() } else { FILE_LIMIT }, ty.1)?;
            Some((name, path, ty.0, mime))
        });
    let candidate = candidates.next();
    if candidates.next().is_some() {
        return None;
    }
    let Some((name, path, kind, mime)) = candidate else {
        // A completed but unsupported transfer is not the same as a missing transfer.
        // An empty staging folder is never eligible for publication.
        let has_direct_file = fs::read_dir(&dir).ok()?.take(MAX_ENTRIES).filter_map(Result::ok)
            .any(|entry| entry.file_type().is_ok_and(|ty| ty.is_file()));
        return has_direct_file.then(|| Project {
            item: CatalogItem {
                id: id.into(), title: id.into(), kind: "unknown".into(),
                tags: Vec::new(), import_kind: None, preview_mime: None, added_at: local_added_at(&dir), rotation_key: None, managed: None, legacy: None, retry_download: None, video_issue: None,
            },
            media: None, preview: None, gif_preview: false, accent: None,
        });
    };
    let preview = (kind == "image").then(|| path.clone());
    Some(Project {
        item: CatalogItem {
            id: id.into(), title: tidy(&name, 120), kind: kind.into(), tags: Vec::new(),
            import_kind: Some(kind), preview_mime: preview.as_ref().map(|_| mime), added_at: local_added_at(&dir), rotation_key: rotation_key(&path, Some(kind)), managed: None, legacy: None, retry_download: None, video_issue: None,
        },
        media: Some(path), preview, gif_preview: false, accent: None,
    })
}

pub(crate) fn managed_item(base: &Path, id: &str) -> Option<CatalogItem> {
    managed_project(base, id).map(|p| p.item)
}

#[derive(Debug)]
pub(crate) enum WorkshopPublicationError { Canceled, Failed(String) }

impl From<&str> for WorkshopPublicationError {
    fn from(error: &str) -> Self { Self::Failed(error.into()) }
}

impl From<String> for WorkshopPublicationError {
    fn from(error: String) -> Self { Self::Failed(error) }
}

#[cfg(test)]
fn publish_workshop_download(base: &Path, stage: &Path, id: &str, retry: bool) -> Result<CatalogItem, WorkshopPublicationError> {
    publish_workshop_download_unless(base, stage, id, retry, false, || false)
}

pub(crate) fn publish_workshop_download_unless(
    base: &Path, stage: &Path, id: &str, retry: bool, complete: bool, canceled: impl Fn() -> bool,
) -> Result<CatalogItem, WorkshopPublicationError> {
    if !valid_id(id) || stage.file_name().and_then(|n| n.to_str()) != Some(id)
        || stage.parent().and_then(Path::parent) != Some(base)
    {
        return Err(BAD_ITEM.into());
    }
    let _operation = crate::workshop_video::MANAGED_MEDIA.lock().map_err(|_| BAD_ITEM)?;
    if canceled() { return Err(WorkshopPublicationError::Canceled); }
    let entry = read_managed_project_layout(stage.parent().ok_or(BAD_ITEM)?, id, complete)
        .ok_or("Steam не вернул файлы этой загрузки.")?;
    let mut item = entry.item;
    let verified = || {
        let path = entry.media.as_deref()?;
        match item.import_kind {
            Some("scene") => crate::workshop_scene::DiskScene::open(path).ok().map(|_| ()),
            Some("web") => crate::wallpaper_web::verify_local_entry(path).ok(),
            Some("video" | "image") => Some(()),
            _ => None,
        }
    };
    if retry && !complete && verified().is_none() {
        return Err("Steam не передал файл живых обоев. Исходная копия осталась без изменений.".into());
    }
    let original = base.join(id);
    let target = if fs::symlink_metadata(&original).is_ok() {
        let current = managed_item(base, id).ok_or(BAD_ITEM)?;
        if !retry || current.retry_download != Some(true) { return Ok(current); }
        crate::workshop_retry::directory(base, true).ok_or(BAD_FOLDER)?.join(id)
    } else {
        original
    };
    let _parent = crate::workshop_removal::hold_directory(target.parent().ok_or(BAD_ITEM)?)?;
    if fs::symlink_metadata(&target).is_ok() { return Err(BAD_ITEM.into()); }
    let receipt = if complete {
        crate::workshop_ownership::mark_full_tree(base.parent().ok_or(BAD_ITEM)?, stage, id)
    } else {
        crate::workshop_ownership::clear_helper_staging_metadata(stage).map_err(|reason| reason.message())?;
        crate::workshop_ownership::mark_published(stage, id)
    };
    if (complete || retry) && receipt.is_err() { return Err("Загруженные файлы не прошли проверку. Исходная копия не изменена.".into()); }
    let marked = receipt.is_ok();
    // The under-gate rename is the irreversible publication boundary.
    if canceled() { return Err(WorkshopPublicationError::Canceled); }
    fs::rename(stage, &target).map_err(|_| "Не удалось сохранить загруженные обои.")?;
    item.managed = marked.then_some(true);
    item.rotation_key = entry.media.as_deref().and_then(Path::file_name)
        .and_then(|name| rotation_key(&if complete { target.join(crate::workshop_tree::PAYLOAD).join(name) } else { target.join(name) }, item.import_kind));
    if marked {
        item.added_at = local_added_at(&target.join(crate::workshop_ownership::MARKER)).or(item.added_at);
    }
    item.legacy = (!marked).then_some(true);
    item.retry_download = (!marked && availability_rank(&item) < 2).then_some(true);
    Ok(item)
}

fn availability_rank(item: &CatalogItem) -> u8 {
    match item.import_kind {
        Some("video" | "image" | "scene" | "web") => 2,
        Some("preview") => 1,
        _ => 0,
    }
}

fn prefer_managed(external: &CatalogItem, managed: &CatalogItem) -> bool {
    let current = availability_rank(external);
    let local = availability_rank(managed);
    local > current
        || (local == current && (managed.managed == Some(true) || managed.retry_download == Some(true)))
}

fn read_workshop_catalog(cache: &Path, external: Option<PathBuf>) -> Result<Option<Catalog>, String> {
    let mut catalog = external.as_ref().map(|path| scan(path)).transpose()?.unwrap_or_else(|| Catalog {
        folder: "Загрузки Sombra".into(), items: Vec::new(), limited: false, external: Some(false),
    });
    catalog.external = Some(external.is_some());
    if directory(&managed_path(cache)) {
        let base = managed_workshop(cache)?;
        let original_entries = fs::read_dir(&base).map_err(|_| BAD_FOLDER)?;
        let retry_entries = crate::workshop_retry::directory(&base, false).and_then(|path| fs::read_dir(path).ok());
        // Scan both sources, including confirmed replacements whose legacy originals were moved by the user.
        for (index, entry) in original_entries.chain(retry_entries.into_iter().flatten()).enumerate() {
            if index >= MAX_ENTRIES {
                catalog.limited = true;
                break;
            }
            if let Some(item) = entry.ok().and_then(|entry| entry.file_name().to_str().and_then(|id| managed_item(&base, id))) {
                if let Some(old) = catalog.items.iter_mut().find(|old| old.id == item.id) {
                    if prefer_managed(old, &item) {
                        *old = item;
                    }
                } else if catalog.items.len() < MAX_ITEMS {
                    catalog.items.push(item);
                } else {
                    catalog.limited = true;
                }
            }
        }
        catalog.items.sort_by_cached_key(|item| item.title.to_lowercase());
    }
    if catalog.items.is_empty() && external.is_none() {
        return Ok(None);
    }
    Ok(Some(catalog))
}

fn catalog_project(cache: &Path, id: &str, library: bool) -> Result<Project, String> {
    if library {
        return library_project(&library_path(cache)?, id).ok_or_else(|| BAD_ITEM.into());
    }
    let external = selected_path(cache, LINK).ok().flatten().and_then(|path| project(&path, id));
    let managed = directory(&managed_path(cache)).then(|| managed_workshop(cache).ok()).flatten()
        .and_then(|base| managed_project(&base, id));
    match (external, managed) {
        (Some(external), Some(managed)) if prefer_managed(&external.item, &managed.item) => Ok(managed),
        (Some(external), _) => Ok(external),
        (None, Some(managed)) => Ok(managed),
        (None, None) => Err(BAD_ITEM.into()),
    }
}

fn bundled_project(dir: &Path) -> Option<Project> {
    if !directory(dir) {
        return None;
    }
    let dir = dir.canonicalize().ok()?;
    match fs::symlink_metadata(dir.join("project.json")) {
        Ok(_) => read_project(&dir, "default", FILE_LIMIT),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            let catalog = scan_library(&dir).ok()?;
            if catalog.limited || catalog.items.len() != 1 {
                return None;
            }
            library_project(&dir, &catalog.items.first()?.id)
        }
        Err(_) => None,
    }
}

#[tauri::command]
pub async fn open_wallpaper_library(window: WebviewWindow) -> Result<(), String> {
    let cache = root(&window)?;
    let dir = tauri::async_runtime::spawn_blocking(move || library_path(&cache))
        .await.map_err(|_| BAD_FOLDER)??;
    tauri_plugin_opener::open_path(&dir, None::<&str>)
        .map_err(|_| "Не удалось открыть папку библиотеки.".into())
}

#[tauri::command]
pub async fn pick_wallpaper_catalog(window: WebviewWindow, library: Option<bool>) -> Result<Option<Catalog>, String> {
    let cache = root(&window)?;
    let library = library.unwrap_or(false);
    let picker = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title(if library { "Выберите папку с обоями" } else { "Выберите Workshop / 431960 или DSH / uploads" });
    tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = picker.blocking_pick_folder() else {
            return Ok(None);
        };
        let dir = chosen.into_path().map_err(|_| BAD_FOLDER)?;
        let dir = dir.canonicalize().map_err(|_| BAD_FOLDER)?;
        if !directory(&dir) {
            return Err(BAD_FOLDER.into());
        }
        if library {
            ensure_library_path(&cache, &dir)?;
            let catalog = scan_library(&dir)?;
            remember(&cache, &dir, LIBRARY_LINK)?;
            Ok(Some(catalog))
        } else {
            let catalog = read_workshop_catalog(&cache, Some(dir.clone()))?;
            remember(&cache, &dir, LINK)?;
            Ok(catalog)
        }
    })
    .await
    .map_err(|_| BAD_FOLDER)?
}

#[tauri::command]
pub async fn read_wallpaper_catalog(window: WebviewWindow, library: Option<bool>) -> Result<Option<Catalog>, String> {
    let cache = root(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        if library.unwrap_or(false) {
            Ok(Some(scan_library(&library_path(&cache)?)?))
        } else {
            crate::workshop_removal::retry_pending(&cache);
            read_workshop_catalog(&cache, selected_path(&cache, LINK).ok().flatten())
        }
    })
    .await
    .map_err(|_| BAD_FOLDER)?
}

#[tauri::command]
pub async fn forget_wallpaper_catalog(window: WebviewWindow, library: Option<bool>) -> Result<(), String> {
    let link = root(&window)?.join(if library.unwrap_or(false) { LIBRARY_LINK } else { LINK });
    match fs::remove_file(link) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        _ => Err(BAD_FOLDER.into()),
    }
}

fn live_preview(entry: Project) -> Result<Vec<u8>, String> {
    if entry.item.kind != "video" || entry.item.import_kind != Some("video") {
        return Err(BAD_ITEM.into());
    }
    let _operation = LIVE_VIDEO_READ.try_lock().map_err(|_| BAD_ITEM)?;
    let bytes = read_bounded(&entry.media.ok_or(BAD_ITEM)?, FILE_LIMIT)?;
    if !matches!(media_type(&bytes), Some("video/mp4" | "video/webm")) {
        return Err(BAD_ITEM.into());
    }
    Ok(bytes)
}

fn project_preview(entry: &Project, library: bool) -> Result<Vec<u8>, String> {
    let preview = entry.preview.as_ref().ok_or(BAD_ITEM)?;
    let bytes = if entry.gif_preview {
        static_gif_poster(preview)?
    } else {
        read_bounded(preview, if library { FILE_LIMIT } else { PREVIEW_LIMIT })?
    };
    if !media_type(&bytes).is_some_and(|mime| Some(mime) == entry.item.preview_mime) {
        return Err(BAD_ITEM.into());
    }
    Ok(bytes)
}

fn project_media(entry: &Project) -> Result<Vec<u8>, String> {
    let media = entry.media.as_ref().ok_or(BAD_ITEM)?;
    if entry.gif_preview && entry.item.import_kind == Some("preview") {
        static_gif_poster(media)
    } else {
        read_bounded(media, FILE_LIMIT)
    }
}

fn bundled_media(dir: &Path, still: bool) -> Result<Vec<u8>, String> {
    let entry = bundled_project(dir).ok_or(BAD_ITEM)?;
    let bytes = if (still && entry.item.import_kind == Some("video"))
        || matches!(entry.item.import_kind, Some("web" | "scene")) {
        project_preview(&entry, false)?
    } else {
        project_media(&entry)?
    };
    if !media_type(&bytes).is_some_and(|mime| !still || mime.starts_with("image/")) {
        return Err(BAD_ITEM.into());
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn read_bundled_wallpaper(window: WebviewWindow, still: bool) -> Result<Response, String> {
    if window.label() != "main" {
        return Err(BAD_ITEM.into());
    }
    let dir = window.path().resolve("wallpapers/default", BaseDirectory::Resource).map_err(|_| BAD_ITEM)?;
    tauri::async_runtime::spawn_blocking(move || bundled_media(&dir, still).map(Response::new))
        .await
        .map_err(|_| BAD_ITEM)?
}

#[tauri::command]
pub async fn preview_wallpaper_catalog(
    window: WebviewWindow,
    id: String,
    library: Option<bool>,
    live: Option<bool>,
    expected_rotation_key: Option<String>,
) -> Result<Response, String> {
    let cache = root(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        catalog_preview(&cache, &id, library.unwrap_or(false), live.unwrap_or(false), expected_rotation_key.as_deref())
            .map(Response::new)
    })
    .await
    .map_err(|_| BAD_ITEM)?
}

fn catalog_preview(cache: &Path, id: &str, library: bool, live: bool, expected: Option<&str>) -> Result<Vec<u8>, String> {
    if let Some(key) = expected {
        if library || live {
            return Err(BAD_ITEM.into());
        }
        let _managed = crate::workshop_video::MANAGED_MEDIA.lock().map_err(|_| BAD_ITEM)?;
        let entry = catalog_project(cache, id, false)?;
        let _held_media = rotation_input(&entry, key)?;
        let bytes = project_preview(&entry, false)?;
        // A same-ID external replacement must not pass even when it does not
        // honor Sombra's managed-catalog gate.
        let current = catalog_project(cache, id, false)?;
        if current.item.rotation_key.as_deref() != Some(key) || current.preview != entry.preview {
            return Err(BAD_ITEM.into());
        }
        return Ok(bytes);
    }
    let entry = catalog_project(cache, id, library)?;
    if live {
        if library { return Err(BAD_ITEM.into()); }
        return live_preview(entry);
    }
    project_preview(&entry, library)
}

fn rotation_input(entry: &Project, expected: &str) -> Result<File, String> {
    let path = entry.media.as_deref().ok_or(BAD_ITEM)?;
    let kind = entry.item.import_kind
        .filter(|kind| matches!(*kind, "image" | "video" | "scene")).ok_or(BAD_ITEM)?;
    let file = crate::workshop_file::open(path)?;
    if rotation_key_for_open(path, kind, &file).as_deref() != Some(expected) {
        return Err(BAD_ITEM.into());
    }
    Ok(file)
}

#[tauri::command]
pub async fn import_wallpaper_catalog(window: WebviewWindow, id: String, library: Option<bool>, scene_copy_request: Option<String>, poster: Option<bool>, expected_rotation_key: Option<String>) -> Result<Asset, String> {
    let cache = root(&window)?;
    let control = scene_copy_request.map(crate::workshop_scene_copy::SceneCopy::register).transpose()?;
    let plan = import_plan::Plan {
        cache, item: id, library: library.unwrap_or(false), poster: poster.unwrap_or(false),
        rotation_key: expected_rotation_key, scene_copy: control,
    };
    tauri::async_runtime::spawn_blocking(move || import_plan::execute(plan))
        .await
        .map_err(|_| BAD_ITEM)?
}

fn open_workshop_item(id: &str, mut open: impl FnMut(&str) -> bool) -> Result<(), String> {
    if !valid_id(id) {
        return Err(BAD_ITEM.into());
    }
    let native = format!("steam://url/CommunityFilePage/{id}");
    let web = format!("https://steamcommunity.com/sharedfiles/filedetails/?id={id}");
    if open(&native) || open(&web) {
        Ok(())
    } else {
        Err("Не удалось открыть карточку Steam.".into())
    }
}

#[tauri::command]
pub fn open_steam_workshop_item(window: WebviewWindow, id: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if window.label() != "main" {
        return Err(BAD_ITEM.into());
    }
    open_workshop_item(&id, |url| window.opener().open_url(url, None::<&str>).is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn author_accent_requires_meaningful_bounded_rgb() {
        assert_eq!(author_accent("0.2 0.4 0.8").as_deref(), Some("#3366cc"));
        for value in ["0.5 0.5 0.5", "2 0 0", "NaN 0 1", "1 0", "0 0 0"] {
            assert!(author_accent(value).is_none());
        }
    }

    #[test]
    fn rotation_keys_bind_playable_copies_not_a_shared_workshop_id() {
        let root = std::env::temp_dir().join(format!("sombra-rotation-{}", uuid::Uuid::new_v4()));
        let original = root.join("first/42");
        let later = root.join("next/42");
        fs::create_dir_all(&original).unwrap();
        fs::create_dir_all(&later).unwrap();
        let a = original.canonicalize().unwrap().join("asset.jpg");
        let b = later.canonicalize().unwrap().join("asset.jpg");
        fs::write(&a, b"\xff\xd8\xffactive").unwrap();
        fs::write(&b, b"\xff\xd8\xffactive").unwrap();
        fs::write(original.join("project.json"), br#"{"type":"image","file":"asset.jpg"}"#).unwrap();
        let entry = read_project(a.parent().unwrap(), "42", FILE_LIMIT).unwrap();
        let stamp = rotation_key(&a, Some("image")).unwrap();
        assert_eq!(rotation_key(&a, Some("image")).as_deref(), Some(stamp.as_str()));
        assert_ne!(rotation_key(&b, Some("image")).as_deref(), Some(stamp.as_str()));
        assert!(rotation_key(&a, Some("preview")).is_none());
        assert!(rotation_key(&a, Some("web")).is_none());
        let held = rotation_input(&entry, &stamp).unwrap();
        #[cfg(windows)]
        assert!(fs::rename(&a, original.join("not-while-held.jpg")).is_err());
        let mut bytes = Vec::new();
        (&held).read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes, b"\xff\xd8\xffactive");
        drop(held);
        let modified = fs::metadata(&a).unwrap().modified().unwrap();
        fs::rename(&a, original.join("previous.jpg")).unwrap();
        fs::write(&a, b"\xff\xd8\xffother!").unwrap();
        File::options().write(true).open(&a).unwrap()
            .set_times(fs::FileTimes::new().set_modified(modified)).unwrap();
        assert_ne!(rotation_key(&a, Some("image")).as_deref(), Some(stamp.as_str()));
        assert!(rotation_input(&entry, &stamp).is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn pinned_catalog_preview_rejects_same_id_with_replaced_media() {
        let root = std::env::temp_dir().join(format!("sombra-pinned-poster-{}", uuid::Uuid::new_v4()));
        let staged = root.join("external/42");
        let cache = root.join("cache");
        fs::create_dir_all(&staged).unwrap();
        fs::create_dir_all(&cache).unwrap();
        fs::write(staged.join("project.json"), br#"{"type":"image","file":"asset.jpg","preview":"preview.jpg"}"#).unwrap();
        fs::write(staged.join("asset.jpg"), b"\xff\xd8\xffold").unwrap();
        fs::write(staged.join("preview.jpg"), b"\xff\xd8\xffold-poster").unwrap();
        remember(&cache, &root.join("external").canonicalize().unwrap(), LINK).unwrap();
        let old = catalog_project(&cache, "42", false).unwrap().item.rotation_key.unwrap();
        assert_eq!(catalog_preview(&cache, "42", false, false, Some(&old)).unwrap(), b"\xff\xd8\xffold-poster");
        fs::rename(staged.join("asset.jpg"), staged.join("previous.jpg")).unwrap();
        fs::write(staged.join("asset.jpg"), b"\xff\xd8\xffnew").unwrap();
        fs::write(staged.join("preview.jpg"), b"\xff\xd8\xffnew-poster").unwrap();
        assert!(catalog_preview(&cache, "42", false, false, Some(&old)).is_err());
        assert_eq!(catalog_preview(&cache, "42", false, false, None).unwrap(), b"\xff\xd8\xffnew-poster");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn recognizes_local_web_as_a_project_not_its_poster() {
        let path = std::env::temp_dir().join(format!("sombra-catalog-web-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        let dir = path.canonicalize().unwrap();
        fs::write(dir.join("project.json"), br#"{"type":"web","file":"index.html","general":{"properties":{"fpsbool":{"type":"bool","value":false},"cmmode":{"type":"combo","value":2}}}}"#).unwrap();
        fs::write(dir.join("index.html"), "<main>CSS wallpaper</main>").unwrap();
        let entry = read_project(&dir, "1234", FILE_LIMIT).unwrap();
        assert_eq!(entry.item.import_kind, Some("web"));
        let bytes = crate::wallpaper_web::bundle(entry.media.as_ref().unwrap()).unwrap();
        assert!(crate::wallpaper_web::has_package_header(&bytes));
        let envelope: serde_json::Value =
            serde_json::from_slice(bytes.strip_prefix(b"SOMBRA-WEB/1\n").unwrap()).unwrap();
        assert_eq!(envelope["property_defaults"]["fpsbool"], false);
        assert_eq!(envelope["property_defaults"]["cmmode"].as_f64(), Some(2.0));
        crate::wallpapers::save_web(&dir, &bytes).unwrap();
        let cached = fs::read_dir(&dir).unwrap().filter_map(Result::ok).find(|entry| {
            entry.path().extension().is_some_and(|ext| ext == "asset")
        }).unwrap().path();
        assert_eq!(crate::wallpapers::read_cached_asset(&cached).unwrap(), bytes);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn legacy_retry_never_touches_unmarked_original_and_uses_same_owned_copy_for_catalog_and_remove() {
        let tmp = std::env::temp_dir().join(format!("sombra-retry-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        let base = managed_workshop(&tmp).unwrap();
        let id = "2981249186";
        let old = base.join(id);
        let stage_parent = base.join(".stage-test");
        let stage = stage_parent.join(id);
        fs::create_dir(&old).unwrap();
        fs::create_dir_all(&stage).unwrap();
        let old_manifest = br#"{"type":"scene","file":"scene.json","preview":"poster.png"}"#;
        fs::write(old.join("project.json"), old_manifest).unwrap();
        let poster = b"\x89PNG\r\n\x1a\nlegacy preview";
        fs::write(old.join("poster.png"), poster).unwrap();
        let initial = managed_item(&base, id).unwrap();
        assert_eq!(initial.legacy, Some(true));
        assert_eq!(initial.retry_download, Some(true));
        assert_eq!(initial.managed, None);
        fs::write(stage.join("project.json"), old_manifest).unwrap();
        fs::write(stage.join("poster.png"), poster).unwrap();
        assert!(publish_workshop_download(&base, &stage, id, true).is_err());
        assert_eq!(managed_project_path(&base, id).as_ref(), Some(&old));
        fs::write(stage.join("project.json"), br#"{"type":"video","file":"live.mp4"}"#).unwrap();
        fs::write(stage.join("live.mp4"), b"\0\0\0\x18ftypisom playable fixture").unwrap();
        assert_eq!(publish_workshop_download(&base, &stage, id, false).unwrap().retry_download, Some(true));
        let repair = publish_workshop_download(&base, &stage, id, true).unwrap();
        assert_eq!(repair.managed, Some(true));
        assert_eq!(repair.import_kind, Some("video"));
        assert_eq!(repair.retry_download, None);
        assert_eq!(fs::read(old.join("project.json")).unwrap(), old_manifest);
        assert_eq!(fs::read(old.join("poster.png")).unwrap(), poster);
        assert!(!old.join(crate::workshop_ownership::MARKER).exists());
        let target = managed_project_path(&base, id).unwrap();
        assert_ne!(target, old);
        assert_eq!(catalog_project(&tmp, id, false).unwrap().media, Some(target.join("live.mp4")));
        let listed = read_workshop_catalog(&tmp, None).unwrap().unwrap().items;
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].managed, Some(true));

        let asset = crate::wallpapers::save_bytes(&tmp, b"\x89PNG\r\n\x1a\nowned cache fixture").unwrap();
        crate::wallpapers::track_workshop_copy(&tmp, asset, id, true).unwrap();
        assert!(crate::wallpapers::has_workshop_reference(&tmp, id).unwrap());
        assert!(crate::workshop_removal::remove(&tmp, id, |p| fs::remove_file(p)).is_err());
        let origin = fs::read_dir(&tmp).unwrap().filter_map(Result::ok)
            .find(|entry| entry.path().extension().is_some_and(|ext| ext == "workshop_ref")).unwrap();
        fs::remove_file(origin.path()).unwrap();
        assert_eq!(crate::workshop_removal::remove(&tmp, id, |p| fs::remove_file(p)).unwrap(), crate::workshop_removal::RemovalOutcome::Removed);
        assert_eq!(fs::read(old.join("project.json")).unwrap(), old_manifest);
        assert_eq!(fs::read(old.join("poster.png")).unwrap(), poster);
        assert!(!target.exists());
        assert_eq!(managed_item(&base, id).unwrap().retry_download, Some(true));
        assert!(crate::workshop_removal::remove(&tmp, id, |p| fs::remove_file(p)).is_err());
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn old_stream_has_its_original_source_even_with_a_confirmed_retry_of_the_same_id() {
        let tmp = std::env::temp_dir().join(format!("sombra-video-origins-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        let base = managed_workshop(&tmp).unwrap();
        let id = "21818";
        let original = base.join(id);
        let retry = crate::workshop_retry::directory(&base, true).unwrap().join(id);
        for (dir, filename) in [(&original, "original.mp4"), (&retry, "retry.mp4")] {
            fs::create_dir(dir).unwrap();
            let manifest = serde_json::json!({"type": "video", "file": filename});
            fs::write(dir.join("project.json"), manifest.to_string()).unwrap();
            fs::write(dir.join(filename), b"\0\0\0\x18ftypisom media fixture").unwrap();
            fs::OpenOptions::new().write(true).open(dir.join(filename)).unwrap().set_len(FILE_LIMIT + 10).unwrap();
            crate::workshop_ownership::mark_published(dir, id).unwrap();
        }
        let old_path = referenced_large_video(&tmp, id, false).unwrap().0;
        let new_path = referenced_large_video(&tmp, id, true).unwrap().0;
        assert_eq!(old_path, original.join("original.mp4"));
        assert_eq!(new_path, retry.join("retry.mp4"));
        assert_eq!(managed_large_video(&tmp, id).unwrap().0, new_path);
        let old = crate::wallpapers::save_stream_reference(&tmp, id, "video/mp4", &old_path).unwrap();
        let new = crate::wallpapers::save_stream_reference(&tmp, id, "video/mp4", &new_path).unwrap();
        let old = serde_json::to_value(old).unwrap();
        let new = serde_json::to_value(new).unwrap();
        let marker = |value: &serde_json::Value| tmp.join(format!("{}.video_ref", value["id"].as_str().unwrap()));
        let owned_ref = |asset| crate::workshop_reference::Reference::decode(&fs::read(marker(asset)).unwrap(), true).unwrap();
        assert_eq!(owned_ref(&old).resolve_video(&tmp).unwrap(), old_path);
        assert_eq!(owned_ref(&new).resolve_video(&tmp).unwrap(), new_path);
        assert!(owned_ref(&old).matches_owned_copy(&tmp, id, false));
        assert!(owned_ref(&new).matches_owned_copy(&tmp, id, true));
        assert!(crate::workshop_removal::remove(&tmp, id, |p| fs::remove_file(p)).is_err());
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn legacy_manifest_scene_json_can_retry_to_a_canonical_pkg_without_deleting_gif() {
        let tmp = std::env::temp_dir().join(format!("sombra-scene-retry-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        let base = managed_workshop(&tmp).unwrap();
        let id = "2981249186";
        let old = base.join(id);
        let stage = base.join(".stage-scene-retry").join(id);
        fs::create_dir(&old).unwrap();
        fs::create_dir_all(&stage).unwrap();
        let manifest = br#"{"type":"scene","file":"scene.json","preview":"poster.png"}"#;
        let poster = b"\x89PNG\r\n\x1a\nlegacy preview";
        fs::write(old.join("project.json"), manifest).unwrap();
        fs::write(old.join("poster.png"), poster).unwrap();
        fs::write(stage.join("project.json"), manifest).unwrap();
        assert_eq!(managed_item(&base, id).unwrap().retry_download, Some(true));

        let mut package = 8_u32.to_le_bytes().to_vec();
        let data = br#"{"objects":[]}"#;
        package.extend(b"PKGV0012");
        package.extend(1_u32.to_le_bytes());
        package.extend(10_u32.to_le_bytes());
        package.extend(b"scene.json");
        package.extend(0_u32.to_le_bytes());
        package.extend((data.len() as u32).to_le_bytes());
        package.extend(data);
        fs::write(stage.join("scene.pkg"), &package[..12]).unwrap();
        assert!(publish_workshop_download(&base, &stage, id, true).is_err());
        assert_eq!(managed_project_path(&base, id).as_ref(), Some(&old));
        fs::write(stage.join("scene.pkg"), package).unwrap();
        let private = stage.join(".DepotDownloader/staging");
        fs::create_dir_all(&private).unwrap();
        fs::write(private.join("unexpected.txt"), b"not ours to remove").unwrap();
        assert!(publish_workshop_download(&base, &stage, id, true).is_err());
        assert!(private.join("unexpected.txt").exists());
        fs::remove_file(private.join("unexpected.txt")).unwrap();
        let result = publish_workshop_download(&base, &stage, id, true).unwrap();
        assert_eq!(result.import_kind, Some("scene"));
        assert_eq!(result.managed, Some(true));
        let project = catalog_project(&tmp, id, false).unwrap();
        let actual = project.media.unwrap();
        assert!(actual.ends_with("scene.pkg"));
        assert!(!actual.with_file_name(".DepotDownloader").exists());
        let scene = crate::workshop_scene::DiskScene::open(&actual).unwrap();
        let asset = crate::wallpapers::save_scene(&tmp, scene, None).unwrap();
        crate::wallpapers::track_workshop_copy(&tmp, asset, id, true).unwrap();
        assert!(crate::wallpapers::has_workshop_reference(&tmp, id).unwrap());
        assert_eq!(fs::read(old.join("poster.png")).unwrap(), poster);
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn steam_item_opens_the_client_then_uses_official_https_if_needed() {
        let mut opened = Vec::new();
        open_workshop_item("9007199254740993", |url| {
            opened.push(url.to_owned());
            url.starts_with("https://")
        })
        .unwrap();
        assert_eq!(
            opened,
            [
                "steam://url/CommunityFilePage/9007199254740993",
                "https://steamcommunity.com/sharedfiles/filedetails/?id=9007199254740993"
            ]
        );
        let mut calls = 0;
        open_workshop_item("1", |_| {
            calls += 1;
            true
        })
        .unwrap();
        assert_eq!(calls, 1);
        for id in ["0", "01", "1/2", "1?x=y", "18446744073709551616"] {
            assert!(open_workshop_item(id, |_| panic!("invalid ID reached opener")).is_err());
        }
    }

    #[test]
    fn bundled_wallpaper_reuses_the_normal_project_and_loose_library() {
        let tmp = std::env::temp_dir().join(format!("sombra-bundled-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("default")).unwrap();
        fs::create_dir_all(tmp.join("12345")).unwrap();
        let base = tmp.canonicalize().unwrap();
        let dir = base.join("default");
        let video = b"\x1a\x45\xdf\xa3fixture";
        let poster = b"\xff\xd8\xfftest";
        for name in ["default", "12345"] {
            let dest = base.join(name);
            fs::write(dest.join("Clouds over Sombra.webm"), video).unwrap();
            fs::write(dest.join("cover original.jpg"), poster).unwrap();
            fs::write(dest.join("project.json"), br#"{"type":"video","file":"Clouds over Sombra.webm","preview":"cover original.jpg"}"#).unwrap();
        }
        let imported = project(&base, "12345").unwrap();
        assert_eq!(bundled_media(&dir, false).unwrap(), project_media(&imported).unwrap());
        assert_eq!(bundled_media(&dir, true).unwrap(), project_preview(&imported, false).unwrap());
        fs::write(dir.join("project.json"), br#"{"type":"web","file":"index.html","preview":"cover original.jpg"}"#).unwrap();
        fs::write(dir.join("index.html"), b"<html>not executed</html>").unwrap();
        assert_eq!(bundled_media(&dir, false).unwrap().as_slice(), &poster[..]);
        fs::write(dir.join("project.json"), br#"{"type":"video","file":"../12345/Clouds over Sombra.webm"}"#).unwrap();
        assert!(bundled_media(&dir, false).is_err());
        fs::remove_file(dir.join("project.json")).unwrap();
        assert!(bundled_media(&dir, false).is_err(), "two loose files are ambiguous");
        fs::remove_file(dir.join("cover original.jpg")).unwrap();
        assert_eq!(bundled_media(&dir, false).unwrap().as_slice(), &video[..]);
        assert!(bundled_media(&dir, true).is_err(), "a plain video has no image preview");
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn web_retry_saves_verified_local_entry_even_when_playback_cannot_package_resources() {
        let tmp = std::env::temp_dir().join(format!("sombra-retry-web-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        let cache = tmp.canonicalize().unwrap();
        let base = managed_workshop(&cache).unwrap();
        let id = "777";
        let old = base.join(id);
        let stage = base.join(".stage-origin").join(id);
        fs::create_dir(&old).unwrap();
        fs::create_dir_all(&stage).unwrap();
        let manifest = br#"{"type":"web","file":"index.html","preview":"poster.png"}"#;
        fs::write(old.join("project.json"), manifest).unwrap();
        fs::write(old.join("poster.png"), b"\x89PNG\r\n\x1a\nlegacy preview").unwrap();
        fs::write(stage.join("project.json"), manifest).unwrap();
        fs::write(stage.join("index.html"), b"<main>fixture</main>").unwrap();
        // An inert regular file in the saved package is not proof of a playable raster.
        let hefty = crate::wallpaper_web::MAX_BYTES + 1;
        fs::File::create(stage.join("optional.png")).unwrap().set_len(hefty).unwrap();
        assert!(crate::wallpaper_web::bundle(&stage.join("index.html")).is_err());
        let published = publish_workshop_download(&base, &stage, id, true).unwrap();
        assert_eq!(published.import_kind, Some("web"));
        let saved = managed_project_path(&base, id).unwrap();
        assert_ne!(saved, old);
        assert!(old.join("poster.png").is_file());
        assert_eq!(fs::metadata(saved.join("optional.png")).unwrap().len(), hefty);
        assert!(crate::wallpaper_web::bundle(&saved.join("index.html")).is_err());
        fs::remove_dir_all(&cache).unwrap();
    }

    #[test]
    fn complete_workshop_tree_preserves_inert_files_and_deletes_only_recorded_copy() {
        let tmp = std::env::temp_dir().join(format!("sombra-complete-tree-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        let cache = tmp.canonicalize().unwrap();
        let base = managed_workshop(&cache).unwrap();
        let stage = base.join(".stage-origin/902");
        let payload = stage.join(crate::workshop_tree::PAYLOAD);
        fs::create_dir_all(payload.join("css")).unwrap();
        fs::create_dir_all(payload.join("assets/empty")).unwrap();
        fs::write(payload.join("project.json"), br#"{"type":"web","file":"index.html"}"#).unwrap();
        fs::write(payload.join("index.html"), b"<main>fixture</main>").unwrap();
        fs::write(payload.join("css/site.css"), b"body{color:blue}").unwrap();
        // Opaque regular content never reaches a renderer or the launcher.
        fs::write(payload.join("assets/original.exe"), b"inert fixture; not an executable").unwrap();
        fs::write(payload.join("assets/zero"), []).unwrap();
        let item = publish_workshop_download_unless(&base, &stage, "902", false, true, || false).unwrap();
        assert_eq!(item.managed, Some(true));
        let wrapper = managed_project_path(&base, "902").unwrap();
        let data = wrapper.join(crate::workshop_tree::PAYLOAD);
        assert_eq!(fs::read(data.join("css/site.css")).unwrap(), b"body{color:blue}");
        assert_eq!(fs::read(data.join("assets/original.exe")).unwrap(), b"inert fixture; not an executable");
        assert!(data.join("assets/empty").is_dir());
        assert_eq!(fs::metadata(data.join("assets/zero")).unwrap().len(), 0);
        assert_eq!(catalog_project(&cache, "902", false).unwrap().media, Some(data.join("index.html")));
        fs::write(data.join("assets/sidecar"), b"not owned").unwrap();
        assert!(crate::workshop_removal::remove(&cache, "902", |path| fs::remove_file(path)).is_err());
        assert_eq!(fs::read(data.join("assets/sidecar")).unwrap(), b"not owned");
        fs::remove_file(data.join("assets/sidecar")).unwrap();
        let original = data.join("assets/original.exe");
        let old = cache.join("original-held-outside");
        fs::rename(&original, &old).unwrap();
        fs::write(&original, b"inert fixture; not an executable").unwrap();
        assert!(crate::workshop_removal::remove(&cache, "902", |path| fs::remove_file(path)).is_err());
        assert_eq!(fs::read(&original).unwrap(), fs::read(&old).unwrap(), "same bytes do not establish ownership");
        fs::remove_file(&original).unwrap();
        fs::rename(&old, &original).unwrap();

        assert_eq!(crate::workshop_removal::remove(&cache, "902", |path| fs::remove_file(path)).unwrap(),
            crate::workshop_removal::RemovalOutcome::Removed);
        assert!(!wrapper.exists());
        fs::remove_dir_all(tmp).unwrap();
    }

    #[test]
    fn canceled_before_or_at_publication_boundary_never_renames_stage() {
        let tmp = std::env::temp_dir().join(format!("sombra-cancel-publication-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        let base = managed_workshop(&tmp).unwrap();
        for on_check in [1, 2] {
            let stage = base.join(format!(".stage-{on_check}/222"));
            fs::create_dir_all(&stage).unwrap();
            fs::write(stage.join("Clouds.webm"), b"\x1a\x45\xdf\xa3fixture").unwrap();
            let checks = std::cell::Cell::new(0);
            let result = publish_workshop_download_unless(&base, &stage, "222", false, false, || {
                let next = checks.get() + 1;
                checks.set(next);
                next == on_check
            });
            assert!(matches!(result, Err(WorkshopPublicationError::Canceled)));
            assert!(stage.is_dir() && managed_item(&base, "222").is_none());
        }
        let stage = base.join(".stage-blocked/223");
        fs::create_dir_all(&stage).unwrap();
        fs::write(stage.join("Clouds.webm"), b"\x1a\x45\xdf\xa3fixture").unwrap();
        let guard = crate::workshop_video::MANAGED_MEDIA.lock().unwrap();
        let start = std::sync::Barrier::new(2);
        let canceled = std::sync::atomic::AtomicBool::new(false);
        std::thread::scope(|scope| {
            let started = scope.spawn(|| {
                start.wait();
                publish_workshop_download_unless(&base, &stage, "223", false, false, || {
                    canceled.load(std::sync::atomic::Ordering::Acquire)
                })
            });
            start.wait();
            canceled.store(true, std::sync::atomic::Ordering::Release);
            drop(guard);
            assert!(matches!(started.join().unwrap(), Err(WorkshopPublicationError::Canceled)));
        });
        assert!(stage.is_dir() && managed_item(&base, "223").is_none());
        fs::remove_dir_all(tmp).unwrap();
    }

    #[test]
    fn managed_download_appears_without_changing_external_folder_or_importing() {
        let tmp = std::env::temp_dir().join(format!("sombra-workshop-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("cache")).unwrap();
        fs::create_dir_all(tmp.join("external/111")).unwrap();
        let cache = tmp.join("cache");
        let external = tmp.join("external").canonicalize().unwrap();
        fs::write(external.join("111/project.json"), br#"{"type":"scene","title":"External item"}"#).unwrap();
        remember(&cache, &external, LINK).unwrap();
        let base = managed_workshop(&cache).unwrap();
        let staging = base.join(".stage-fixture/222");
        fs::create_dir_all(&staging).unwrap();
        assert!(publish_workshop_download(&base, &staging, "222", false).is_err());
        let video = b"\x1a\x45\xdf\xa3fixture";
        fs::write(staging.join("Clouds.webm"), video).unwrap();
        assert!(managed_item(&base, "222").is_none());
        let item = publish_workshop_download(&base, &staging, "222", false).unwrap();
        assert_eq!(item.import_kind, Some("video"));
        assert!(!staging.exists());
        assert_eq!(selected_path(&cache, LINK).unwrap().as_ref(), Some(&external));
        let list = read_workshop_catalog(&cache, Some(external)).unwrap().unwrap();
        assert_eq!(list.external, Some(true));
        let receipt_date = local_added_at(&base.join("222").join(crate::workshop_ownership::MARKER));
        let external_date = local_added_at(&tmp.join("external/111"));
        assert_eq!(item.added_at, receipt_date);
        assert_eq!(list.items[0].added_at, receipt_date);
        assert_eq!(list.items[1].added_at, external_date);
        #[cfg(windows)]
        assert!(receipt_date.unwrap() >= external_date.unwrap());
        assert_eq!(list.items.iter().map(|item| item.id.as_str()).collect::<Vec<_>>(), ["222", "111"]);
        let content = catalog_project(&cache, "222", false).unwrap();
        assert_eq!(project_media(&content).unwrap().as_slice(), video);
        assert!(fs::read_dir(&cache).unwrap().filter_map(Result::ok)
            .all(|entry| entry.path().extension().and_then(|ext| ext.to_str()) != Some("asset")));
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn listed_preview_and_apply_choose_the_same_playable_item_over_an_external_poster() {
        let tmp = std::env::temp_dir().join(format!("sombra-workshop-duplicate-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("cache")).unwrap();
        fs::create_dir_all(tmp.join("external/47")).unwrap();
        let cache = tmp.join("cache");
        let external = tmp.join("external").canonicalize().unwrap();
        fs::write(external.join("47/project.json"), br#"{"type":"scene","title":"Shared ID","preview":"poster.jpg"}"#).unwrap();
        fs::write(external.join("47/poster.jpg"), b"\xff\xd8\xffposter").unwrap();
        remember(&cache, &external, LINK).unwrap();
        for n in 100..100 + MAX_ITEMS - 1 {
            let item = external.join(n.to_string());
            fs::create_dir(&item).unwrap();
            fs::write(item.join("project.json"), br#"{"type":"scene","title":"External fixture"}"#).unwrap();
        }

        let base = managed_workshop(&cache).unwrap();
        fs::create_dir(base.join("47")).unwrap();
        let video = b"\x1a\x45\xdf\xa3fixture";
        fs::write(base.join("47/video.webm"), video).unwrap();

        let list = read_workshop_catalog(&cache, Some(external)).unwrap().unwrap();
        assert_eq!(list.items.len(), MAX_ITEMS);
        let matched = list.items.iter().find(|item| item.id == "47").unwrap();
        assert_eq!(matched.import_kind, Some("video"));
        let resolved = catalog_project(&cache, "47", false).unwrap();
        assert_eq!(resolved.item.import_kind, matched.import_kind);
        assert_eq!(project_media(&resolved).unwrap().as_slice(), video);
        assert_eq!(live_preview(resolved).unwrap().as_slice(), video);
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn preview_and_apply_prefer_the_same_playable_project_with_a_duplicate_id() {
        let tmp = std::env::temp_dir().join(format!("sombra-video-tie-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("cache")).unwrap();
        fs::create_dir_all(tmp.join("external/47")).unwrap();
        let cache = tmp.join("cache");
        let external = tmp.join("external").canonicalize().unwrap();
        fs::write(external.join("47/project.json"), br#"{"type":"video","file":"small.webm"}"#).unwrap();
        let small = b"\x1a\x45\xdf\xa3small";
        fs::write(external.join("47/small.webm"), small).unwrap();
        remember(&cache, &external, LINK).unwrap();

        let base = managed_workshop(&cache).unwrap();
        let item = base.join("47");
        fs::create_dir(&item).unwrap();
        let large = item.join("large.webm");
        fs::write(&large, b"\x1a\x45\xdf\xa3large").unwrap();
        File::options().write(true).open(&large).unwrap().set_len(FILE_LIMIT + 1).unwrap();
        assert!(managed_large_video(&cache, "47").is_some());
        assert!(resolved_large_video(&cache, "47").is_none());
        let chosen = catalog_project(&cache, "47", false).unwrap();
        assert!(stream_for_project(&cache, "47", &chosen).is_none());
        assert_eq!(project_media(&chosen).unwrap(), small);
        assert_eq!(live_preview(chosen).unwrap(), small);
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn managed_large_video_uses_a_bounded_stream_candidate_without_importing() {
        let tmp = std::env::temp_dir().join(format!("sombra-workshop-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let base = managed_workshop(&tmp).unwrap();
        let stage = base.join(".stage-fixture/123");
        fs::create_dir_all(&stage).unwrap();
        let media = stage.join("large.webm");
        fs::write(&media, b"\x1a\x45\xdf\xa3fixture").unwrap();
        File::options().write(true).open(&media).unwrap().set_len(550_000_000).unwrap();
                let item = publish_workshop_download(&base, &stage, "123", false).unwrap();
        if cfg!(windows) {
            assert_eq!(item.import_kind, Some("video"));
            let (path, mime) = managed_large_video(&tmp, "123").unwrap();
            assert_eq!(path, base.join("123/large.webm"));
            assert_eq!(mime, "video/webm");
        } else {
            assert_eq!(item.import_kind, None);
        }
        assert!(base.join("123/large.webm").is_file());
        assert_eq!(read_workshop_catalog(&tmp, None).unwrap().unwrap().external, Some(false));
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn plain_library_scans_supported_direct_files_without_projects() {
        let tmp = std::env::temp_dir().join(format!("sombra-library-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("wallpapers")).unwrap();
        let cache = tmp.join("wallpapers");
        let default = library_path(&cache).unwrap();
        assert_ne!(default, cache.canonicalize().unwrap());
        fs::write(default.join("Dunes.jpg"), b"\xff\xd8\xfftest").unwrap();
        fs::write(default.join("Clouds.mp4"), b"\0\0\0\x18ftypisom").unwrap();
        fs::write(default.join("spoof.webp"), b"\xff\xd8\xfftest").unwrap();
        fs::write(default.join("page.html"), b"<script>bad</script>").unwrap();
        fs::create_dir_all(default.join("private")).unwrap();
        fs::write(default.join("private/hidden.jpg"), b"\xff\xd8\xfftest").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(default.join("Dunes.jpg"), default.join("linked.jpg")).unwrap();
        let list = scan_library(&default).unwrap();
        assert_eq!(list.items.iter().map(|item| item.id.as_str()).collect::<Vec<_>>(), ["Clouds.mp4", "Dunes.jpg"]);
        assert!(library_project(&default, "private/hidden.jpg").is_none());
        assert_eq!(catalog_project(&cache, "Clouds.mp4", true).unwrap().item.preview_mime, Some("video/mp4"));
        let custom = tmp.join("custom");
        fs::create_dir(&custom).unwrap();
        remember(&cache, &custom.canonicalize().unwrap(), LIBRARY_LINK).unwrap();
        assert!(scan_library(&library_path(&cache).unwrap()).unwrap().items.is_empty());
        fs::remove_file(cache.join(LIBRARY_LINK)).unwrap();
        assert_eq!(library_path(&cache).unwrap(), default);
        assert!(default.join("Dunes.jpg").is_file());
        assert!(ensure_library_path(&cache, &cache.canonicalize().unwrap()).is_err());
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn video_fallback_classifies_oversize_missing_and_unsupported_without_reading_large_media() {
        let tmp = std::env::temp_dir().join(format!("sombra-video-reason-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        fs::write(tmp.join("project.json"), br#"{"type":"video","file":"item.mp4","preview":"poster.jpg"}"#).unwrap();
        fs::write(tmp.join("poster.jpg"), b"\xff\xd8\xfftest").unwrap();
        let media = tmp.join("item.mp4");
        let inspect = || read_project(&tmp, "1234", FILE_LIMIT).unwrap().item;
        assert_eq!(inspect().video_issue, Some(VideoIssue::Missing));
        fs::write(&media, b"not a video").unwrap();
        assert_eq!(inspect().video_issue, Some(VideoIssue::Unsupported));
        File::options().write(true).open(&media).unwrap().set_len(FILE_LIMIT + 1).unwrap();
        let item = inspect();
        assert_eq!(item.import_kind, Some("preview"));
        assert_eq!(item.video_issue, Some(VideoIssue::TooLarge { bytes: FILE_LIMIT + 1, limit: FILE_LIMIT }));
        assert_eq!(serde_json::to_value(item).unwrap()["videoIssue"]["reason"], "tooLarge");
        fs::write(&media, b"\0\0\0\x18ftypisom").unwrap();
        assert_eq!(inspect().import_kind, Some("video"));
        assert_eq!(inspect().video_issue, None);
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn workshop_live_preview_reads_only_local_bounded_video_without_importing() {
        let tmp = std::env::temp_dir().join(format!("sombra-live-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("1")).unwrap();
        fs::create_dir_all(tmp.join("2")).unwrap();
        let base = tmp.canonicalize().unwrap();
        let video = b"\x1a\x45\xdf\xa3fixture";
        let source = base.join("1/source.webm");
        fs::write(&source, video).unwrap();
        fs::write(base.join("1/project.json"), br#"{"type":"video","file":"source.webm"}"#).unwrap();
        fs::write(base.join("2/source.webm"), video).unwrap();
        fs::write(base.join("2/poster.jpg"), b"\xff\xd8\xfftest").unwrap();
        fs::write(base.join("2/project.json"), br#"{"type":"scene","file":"source.webm","preview":"poster.jpg"}"#).unwrap();
        assert_eq!(live_preview(project(&base, "1").unwrap()).unwrap().as_slice(), video);
        assert!(live_preview(project(&base, "2").unwrap()).is_err());
        assert!(project(&base, "../1").is_none());
        let entry = project(&base, "1").unwrap();
        fs::write(&source, b"\xff\xd8\xfftest").unwrap();
        assert!(live_preview(entry).is_err());
        fs::write(&source, video).unwrap();
        let entry = project(&base, "1").unwrap();
        File::options().write(true).open(&source).unwrap().set_len(FILE_LIMIT + 1).unwrap();
        assert!(live_preview(entry).is_err());
        assert_eq!(fs::read_dir(base.join("1")).unwrap().count(), 2);
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn gif_posters_are_static_jpegs_and_large_dimensions_are_rejected() {
        let tmp = std::env::temp_dir().join(format!("sombra-gif-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        let data = b"GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff!\xf9\x04\x01\0\0\0\0,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;";
        let poster = tmp.join("preview.gif");
        fs::write(&poster, data).unwrap();
        assert_eq!(gif_preview(&tmp, "preview.gif").as_deref(), Some(poster.as_path()));
        assert_eq!(media_type(&static_gif_poster(&poster).unwrap()), Some("image/jpeg"));
        let mut enlarged = *data;
        enlarged[6] = 255;
        enlarged[7] = 255;
        fs::write(&poster, enlarged).unwrap();
        assert!(gif_preview(&tmp, "preview.gif").is_none());
        assert!(static_gif_poster(&poster).is_err());
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn larger_workshop_posters_remain_bounded() {
        let tmp = std::env::temp_dir().join(format!("sombra-poster-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("1")).unwrap();
        fs::create_dir_all(tmp.join("2")).unwrap();
        let base = tmp.canonicalize().unwrap();
        fs::write(base.join("1/project.json"), br#"{"type":"scene","file":"scene.pkg","preview":"a.jpg"}"#).unwrap();
        fs::write(base.join("2/project.json"), br#"{"type":"video","file":"a.mp4","preview":"a.jpg"}"#).unwrap();
        fs::write(base.join("2/a.mp4"), b"\0\0\0\x18ftypisom").unwrap();
        for (id, size) in [("1", 795_837), ("2", 636_139)] {
            let mut poster = vec![0; size];
            poster[..3].copy_from_slice(b"\xff\xd8\xff");
            fs::write(base.join(id).join("a.jpg"), poster).unwrap();
            let entry = project(&base, id).unwrap();
            assert_eq!(entry.item.preview_mime, Some("image/jpeg"));
            assert_eq!(entry.item.import_kind, Some(if id == "1" { "preview" } else { "video" }));
        }
        let oversized = File::create(base.join("1/a.jpg")).unwrap();
        oversized.set_len(PREVIEW_LIMIT + 1).unwrap();
        drop(oversized);
        assert!(project(&base, "1").unwrap().item.import_kind.is_none());
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn catalogs_direct_numeric_items_and_passive_assets_only() {
        let tmp = std::env::temp_dir().join(format!("sombra-gallery-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("2345678917")).unwrap();
        fs::create_dir_all(tmp.join("3456789128")).unwrap();
        fs::create_dir_all(tmp.join("not-numeric")).unwrap();
        let base = tmp.canonicalize().unwrap();
        let video = base.join("2345678917");
        fs::write(video.join("project.json"), br#"{"title":"Zeta","type":"video","file":"a.mp4","preview":"p.png","tags":["Nature"]}"#).unwrap();
        fs::write(video.join("a.mp4"), b"\0\0\0\x18ftypisom").unwrap();
        fs::write(video.join("p.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        let scene = base.join("3456789128");
        fs::write(
            scene.join("project.json"),
            br#"{"title":"Alfa","type":"scene","file":"../2345678917/a.mp4","preview":"p.png"}"#,
        )
        .unwrap();
        fs::write(scene.join("p.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        fs::write(base.join("not-numeric/project.json"), b"{}").unwrap();
        let list = scan(&base).unwrap();
        assert_eq!(
            list.items
                .iter()
                .map(|item| item.title.as_str())
                .collect::<Vec<_>>(),
            ["Alfa", "Zeta"]
        );
        assert_eq!(list.items[0].import_kind, Some("preview"));
        assert_eq!(list.items[1].import_kind, Some("video"));
        assert_eq!(list.items[1].tags, ["Nature"]);
        assert_eq!(project(&base, "../2345678917").is_none(), true);
        let file = project(&base, "2345678917").unwrap().media.unwrap();
        assert_eq!(fs::read(file).unwrap(), b"\0\0\0\x18ftypisom");
        fs::remove_dir_all(&base).unwrap();
    }
}
