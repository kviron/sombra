use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{ipc::{InvokeBody, Request, Response}, Manager};
use tauri_plugin_dialog::DialogExt;

pub(crate) const FILE_LIMIT: u64 = 32 * 1024 * 1024;
const CACHE_LIMIT: u64 = 256 * 1024 * 1024;
pub(crate) const MANIFEST_LIMIT: u64 = 256 * 1024;
const STALE_AGE: Duration = Duration::from_secs(86_400);
const UNAVAILABLE: &str = "Кэш обоев недоступен.";
static CACHE: Mutex<()> = Mutex::new(());

#[derive(serde::Serialize)]
pub struct Asset {
    id: String,
    mime: &'static str,
    source: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    stream: Option<bool>,
    #[serde(rename = "workshopId", skip_serializing_if = "Option::is_none")]
    workshop_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) accent: Option<String>,
    #[serde(rename = "rotationKey", skip_serializing_if = "Option::is_none")]
    pub(crate) rotation_key: Option<String>,
}

pub(crate) fn path_in_cache(root: &Path, id: &str) -> Result<PathBuf, String> {
    if id.len() != 32
        || !id
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    {
        return Err("Недопустимый идентификатор фона.".into());
    }
    Ok(root.join(format!("{id}.asset")))
}

pub(crate) fn save_stream_reference(root: &Path, item: &str, mime: &'static str, expected: &Path) -> Result<Asset, String> {
    if !crate::wallpaper_catalog::valid_id(item) || !matches!(mime, "video/mp4" | "video/webm") {
        return Err(UNAVAILABLE.into());
    }
    let _operation = crate::workshop_video::MANAGED_MEDIA.lock().map_err(|_| UNAVAILABLE)?;
    let replacement = [false, true].into_iter().find(|&variant| {
        crate::wallpaper_catalog::referenced_large_video(root, item, variant)
            .is_some_and(|(path, checked_mime)| path == expected && checked_mime == mime)
    }).ok_or(UNAVAILABLE)?;
    let value = crate::workshop_reference::Reference::streaming(root, item, replacement, expected)?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let path = path_in_cache(root, &id)?.with_extension("video_ref");
    write_workshop_reference(&path, &value)?;
    Ok(Asset { id, mime, source: "desktop", stream: Some(true), workshop_id: Some(item.into()), accent: None, rotation_key: None })
}

fn workshop_reference(
    root: &Path, id: &str, extension: &str,
) -> Result<crate::workshop_reference::Reference, String> {
    let path = path_in_cache(root, id)?.with_extension(extension);
    let bytes = read_bounded(&path, crate::workshop_reference::MAX_BYTES)?;
    crate::workshop_reference::Reference::decode(&bytes, extension == "video_ref")
}

fn write_workshop_reference(path: &Path, contents: &[u8]) -> Result<(), String> {
    let mut file = OpenOptions::new().create_new(true).write(true).open(path).map_err(|_| UNAVAILABLE)?;
    let written = file.write_all(contents).and_then(|_| file.sync_all());
    drop(file);
    if written.is_err() { let _ = fs::remove_file(path); }
    written.map_err(|_| UNAVAILABLE.into())
}

pub(crate) fn track_workshop_copy(root: &Path, mut asset: Asset, item: &str, replacement: bool) -> Result<Asset, String> {
    if !crate::wallpaper_catalog::valid_id(item) { return Err(UNAVAILABLE.into()); }
    let path = path_in_cache(root, &asset.id)?;
    let marker = path.with_extension("workshop_ref");
    let stored = crate::workshop_reference::Reference::copied(root, item, replacement)
        .and_then(|reference| write_workshop_reference(&marker, &reference));
    if stored.is_err() {
        let _ = fs::remove_file(if asset.mime == crate::workshop_scene::MIME { path.with_extension("scene") } else { path });
        return Err(UNAVAILABLE.into());
    }
    asset.workshop_id = Some(item.into());
    Ok(asset)
}

#[tauri::command]
pub async fn wallpaper_workshop_origin(window: tauri::WebviewWindow, id: String) -> Result<Option<String>, String> {
    let cache = root(&window)?;
    path_in_cache(&cache, &id)?;
    tauri::async_runtime::spawn_blocking(move || {
        workshop_reference(&cache, &id, "workshop_ref").or_else(|_| workshop_reference(&cache, &id, "video_ref")).ok().map(|reference| reference.item)
    }).await.map_err(|_| UNAVAILABLE.into())
}

// A reference can belong to a different app/group/lock-screen selection. Conservatively
// preserve its source until applying another wallpaper removes that reference.
pub(crate) fn has_workshop_reference(root: &Path, item: &str) -> Result<bool, String> {
    has_other_workshop_reference(root, item, None)
}

/// Excluding a single UUID is only available to prepared deletion after verifying
/// its native origin against the exact target. All remaining references deny deletion.
pub(crate) fn has_other_workshop_reference(root: &Path, item: &str, excluding: Option<&str>) -> Result<bool, String> {
    for (count, entry) in fs::read_dir(root).map_err(|_| UNAVAILABLE)?.enumerate() {
        if count >= 8192 { return Err(UNAVAILABLE.into()); }
        let path = entry.map_err(|_| UNAVAILABLE)?.path();
        let Some(extension @ ("video_ref" | "workshop_ref")) = path.extension().and_then(|ext| ext.to_str()) else { continue; };
        let Some(id) = path.file_stem().and_then(|id| id.to_str()) else { continue; };
        if excluding == Some(id) { continue; }
        if workshop_reference(root, id, extension).ok().is_some_and(|reference| reference.item == item) {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(crate) fn is_exact_workshop_reference(root: &Path, asset: &str, item: &str, replacement: bool) -> bool {
    let Ok(path) = path_in_cache(root, asset) else { return false; };
    let exists = |extension| match fs::symlink_metadata(path.with_extension(extension)) {
        Ok(_) => Some(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Some(false),
        Err(_) => None,
    };
    let extension = match (exists("video_ref"), exists("workshop_ref")) {
        (Some(true), Some(false)) => "video_ref",
        (Some(false), Some(true)) => "workshop_ref",
        _ => return false,
    };
    workshop_reference(root, asset, extension).ok()
        .is_some_and(|reference| reference.matches_owned_copy(root, item, replacement))
}

#[tauri::command]
pub async fn wallpaper_video_url(window: tauri::WebviewWindow, id: String) -> Result<crate::workshop_video::VideoTicket, String> {
    let root = root(&window)?;
    crate::workshop_video::register_resolved(move || {
        require_available_asset(&root, &id)?;
        workshop_reference(&root, &id, "video_ref")?.resolve_video(&root)
    }).await
}

#[tauri::command]
pub fn release_wallpaper_video(window: tauri::WebviewWindow, token: String) -> Result<(), String> {
    if window.label() != "main" || token.len() != 32 || uuid::Uuid::parse_str(&token).is_err() {
        return Err(UNAVAILABLE.into());
    }
    crate::workshop_video::release(&token);
    Ok(())
}

pub(crate) fn media_type(head: &[u8]) -> Option<&'static str> {
    if head.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if head.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if head.starts_with(b"RIFF") && head.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else if head.len() >= 12 && head.get(4..8) == Some(b"ftyp") {
        Some("video/mp4")
    } else if head.starts_with(b"\x1a\x45\xdf\xa3") {
        Some("video/webm")
    } else {
        None
    }
}

pub(crate) fn root(window: &tauri::WebviewWindow) -> Result<PathBuf, String> {
    if window.label() != "main" {
        return Err("Фоны доступны только в главном окне.".into());
    }
    let root = window
        .path()
        .app_local_data_dir()
        .map_err(|_| UNAVAILABLE)?
        .join("wallpapers");
    fs::create_dir_all(&root).map_err(|_| UNAVAILABLE)?;
    if !fs::symlink_metadata(&root)
        .map_err(|_| UNAVAILABLE)?
        .file_type()
        .is_dir()
    {
        return Err(UNAVAILABLE.into());
    }
    Ok(root)
}

pub(crate) fn read_bounded(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let metadata = fs::symlink_metadata(path).map_err(|_| UNAVAILABLE)?;
    if !metadata.file_type().is_file() || metadata.len() > limit {
        return Err("Выберите обычный файл не больше 32 МиБ.".into());
    }
    let file = File::open(path).map_err(|_| UNAVAILABLE)?;
    if !file.metadata().map_err(|_| UNAVAILABLE)?.is_file() {
        return Err(UNAVAILABLE.into());
    }
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| UNAVAILABLE)?;
    if bytes.is_empty() || bytes.len() as u64 > limit {
        return Err("Выберите файл не больше 32 МиБ.".into());
    }
    Ok(bytes)
}

pub(crate) fn save(root: &Path, selected: &Path) -> Result<Asset, String> {
    let bytes = read_bounded(selected, FILE_LIMIT)?;
    save_bytes(root, &bytes)
}

pub(crate) fn save_bytes(root: &Path, bytes: &[u8]) -> Result<Asset, String> {
    let mime = media_type(bytes).ok_or("Поддерживаются PNG, JPEG, WebP, MP4 и WebM.")?;
    save_typed_bytes(root, bytes, mime)
}

pub(crate) fn scene_asset_path(root: &Path, id: &str) -> Result<PathBuf, String> {
    let canonical = root.canonicalize().map_err(|_| UNAVAILABLE)?;
    let legacy = path_in_cache(&canonical, id)?;
    require_available_asset(&canonical, id)?;
    let indexed = legacy.with_extension("scene");
    match fs::symlink_metadata(&indexed) {
        Ok(_) => Ok(indexed),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(legacy),
        Err(_) => Err(UNAVAILABLE.into()),
    }
}

pub(crate) fn save_scene(
    root: &Path, source: crate::workshop_scene::DiskScene,
    control: Option<&crate::workshop_scene_copy::SceneCopy>,
) -> Result<Asset, String> {
    use crate::workshop_scene_copy::{copy_result, DiskReservation};
    let _reservation = DiskReservation::reserve(root, source.extent())?;
    let stop = || control.is_some_and(|request| request.canceled());
    let id = uuid::Uuid::new_v4().simple().to_string();
    let ready = path_in_cache(root, &id)?.with_extension("scene");
    let pending = ready.with_extension("scene_tmp");
    let result = (|| {
        let mut file = OpenOptions::new().create_new(true).write(true).open(&pending)?;
        source.copy_into(&mut file, stop)?;
        if stop() { return Err(std::io::ErrorKind::Interrupted.into()); }
        file.sync_all()?;
        drop(file);
        if stop() { return Err(std::io::ErrorKind::Interrupted.into()); }
        fs::rename(&pending, ready)
    })();
    copy_result(result, &pending)?;
    Ok(Asset {id, mime: crate::workshop_scene::MIME, source:"desktop", stream:None, workshop_id:None, accent: None, rotation_key: None})
}

pub(crate) fn discard_unpublished_scene(root: &Path, asset: &Asset) {
    if asset.mime == crate::workshop_scene::MIME {
        if let Ok(path) = path_in_cache(root, &asset.id) {
            let _ = fs::remove_file(path.with_extension("scene"));
        }
    }
}

pub(crate) fn save_web(root: &Path, bytes: &[u8]) -> Result<Asset, String> {
    if !crate::wallpaper_web::has_package_header(bytes) {
        return Err(UNAVAILABLE.into());
    }
    save_typed_bytes(root, bytes, crate::wallpaper_web::MIME)
}

fn save_typed_bytes(root: &Path, bytes: &[u8], mime: &'static str) -> Result<Asset, String> {
    let _operation = CACHE.lock().map_err(|_| UNAVAILABLE)?;
    if bytes.is_empty() || bytes.len() as u64 > FILE_LIMIT {
        return Err("Выберите файл не больше 32 МиБ.".into());
    }
    let used = fs::read_dir(root)
        .map_err(|_| UNAVAILABLE)?
        .try_fold(0_u64, |sum, entry| {
            let path = entry?.path();
            if matches!(path.extension().and_then(|ext| ext.to_str()), Some("scene" | "scene_tmp")) { return Ok(sum); }
            let meta = fs::symlink_metadata(path)?;
            Ok::<u64, std::io::Error>(sum.saturating_add(if meta.is_file() {
                meta.len()
            } else {
                0
            }))
        })
        .map_err(|_| UNAVAILABLE)?;
    if used.saturating_add(bytes.len() as u64) > CACHE_LIMIT {
        return Err(
            "Кэш обоев заполнен. Удалите несколько настроенных фонов или очистите кэш.".into(),
        );
    }
    let id = uuid::Uuid::new_v4().simple().to_string();
    let ready = path_in_cache(root, &id)?;
    let pending = root.join(format!("{id}.tmp"));
    let written = (|| {
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&pending)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&pending, &ready)
    })();
    if written.is_err() {
        let _ = fs::remove_file(pending);
        return Err(UNAVAILABLE.into());
    }
    Ok(Asset {
        id,
        mime,
        source: "desktop",
        stream: None,
        workshop_id: None,
        accent: None,
        rotation_key: None,
    })
}

#[derive(serde::Deserialize)]
struct WorkshopProject {
    #[serde(rename = "type")]
    kind: String,
    file: Option<String>,
    preview: Option<String>,
}

pub(crate) fn direct_file(name: &str) -> bool {
    let mut parts = Path::new(name).components();
    matches!(parts.next(), Some(Component::Normal(_)))
        && parts.next().is_none()
        && !name.contains(['/', '\\', ':'])
}

fn read_project(dir: &Path) -> Result<PathBuf, String> {
    let bad_project = "Выберите папку проекта Wallpaper Engine с файлом project.json.";
    let dir = dir.canonicalize().map_err(|_| bad_project)?;
    let manifest =
        read_bounded(&dir.join("project.json"), MANIFEST_LIMIT).map_err(|_| bad_project)?;
    let project: WorkshopProject = serde_json::from_slice(&manifest).map_err(|_| bad_project)?;
    let family = match project.kind.to_ascii_lowercase().as_str() {
        "video" => Some("video/"),
        "image" | "picture" => Some("image/"),
        _ => None,
    };
    for (name, family) in [
        project.file.zip(family),
        project.preview.zip(Some("image/")),
    ]
    .into_iter()
    .flatten()
    {
        if !direct_file(&name) {
            continue;
        }
        let path = dir.join(name);
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.file_type().is_file() || meta.len() == 0 || meta.len() > FILE_LIMIT {
            continue;
        }
        let Ok(file) = File::open(&path) else {
            continue;
        };
        let mut head = Vec::new();
        if file.take(16).read_to_end(&mut head).is_err() {
            continue;
        }
        if media_type(&head).is_some_and(|mime| mime.starts_with(family)) {
            return Ok(path);
        }
    }
    Err("В проекте нет поддерживаемого видео или статичного превью до 32 МиБ. Сцены и веб-страницы не запускаются.".into())
}

#[tauri::command]
pub async fn cache_shared_wallpaper(
    window: tauri::WebviewWindow,
    request: Request<'_>,
) -> Result<Asset, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(UNAVAILABLE.into());
    };
    if bytes.len() > 1024 * 1024 || media_type(bytes) != Some("image/webp") {
        return Err("Недопустимый формат общего фона.".into());
    }
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || save_bytes(&root(&window)?, &bytes))
        .await
        .map_err(|_| UNAVAILABLE.into())
        .and_then(|result| result)
}

#[tauri::command]
pub async fn import_wallpaper(window: tauri::WebviewWindow) -> Result<Option<Asset>, String> {
    let root = root(&window)?;
    let picker = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Выберите фон")
        .add_filter("Фоны", &["png", "jpg", "jpeg", "webp", "mp4", "webm"]);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(selected) = picker.blocking_pick_file() else {
            return Ok(None);
        };
        let path = selected
            .into_path()
            .map_err(|_| "Выберите локальный файл.")?;
        save(&root, &path).map(Some)
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
pub async fn import_workshop_wallpaper(
    window: tauri::WebviewWindow,
) -> Result<Option<Asset>, String> {
    let root = root(&window)?;
    let picker = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Выберите скачанный проект Wallpaper Engine");
    tauri::async_runtime::spawn_blocking(move || {
        let Some(selected) = picker.blocking_pick_folder() else {
            return Ok(None);
        };
        let path = selected
            .into_path()
            .map_err(|_| "Выберите локальную папку.")?;
        save(&root, &read_project(&path)?).map(Some)
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

fn require_available_asset(cache: &Path, id: &str) -> Result<(), String> {
    if crate::workshop_removal::retirement::blocks(cache, id) { return Err(UNAVAILABLE.into()); }
    Ok(())
}

pub(crate) fn read_cached_asset(path: &Path) -> Result<Vec<u8>, String> {
    if let Some((cache, id)) = path.parent().zip(path.file_stem().and_then(|name| name.to_str())) {
        require_available_asset(cache, id)?;
    }
    let _operation = CACHE.lock().map_err(|_| UNAVAILABLE)?;
    let bytes = read_bounded(path, FILE_LIMIT)?;
    if media_type(&bytes).is_none()
        && !crate::workshop_scene::is_package(&bytes)
        && !crate::wallpaper_web::has_package_header(&bytes) {
        return Err(UNAVAILABLE.into());
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn read_wallpaper(window: tauri::WebviewWindow, id: String) -> Result<Response, String> {
    let path = path_in_cache(&root(&window)?, &id)?;
    tauri::async_runtime::spawn_blocking(move || read_cached_asset(&path).map(Response::new))
        .await
        .map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
pub async fn remove_wallpaper(window: tauri::WebviewWindow, id: String) -> Result<(), String> {
    let path = path_in_cache(&root(&window)?, &id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _operation = CACHE.lock().map_err(|_| UNAVAILABLE)?;
        let scene = path.with_extension("scene");
        match fs::remove_file(scene) {
            Ok(()) => {},
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(UNAVAILABLE.into()),
        }
        let descriptor = path.with_extension("video_ref");
        match fs::remove_file(descriptor) {
            Ok(()) => return Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(UNAVAILABLE.into()),
        }
        match fs::remove_file(&path) {
            Ok(()) => (),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err(UNAVAILABLE.into()),
        }
        match fs::remove_file(path.with_extension("workshop_ref")) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(UNAVAILABLE.into()),
        }
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
pub async fn prune_wallpapers(
    window: tauri::WebviewWindow,
    keep: Vec<String>,
) -> Result<usize, String> {
    let root = root(&window)?;
    if keep.len() > 8192 {
        return Err(UNAVAILABLE.into());
    }
    let keep: HashSet<_> = keep.into_iter().collect();
    tauri::async_runtime::spawn_blocking(move || {
        let _operation = CACHE.lock().map_err(|_| UNAVAILABLE)?;
        let mut removed = 0;
        for entry in fs::read_dir(&root).map_err(|_| UNAVAILABLE)? {
            let path = entry.map_err(|_| UNAVAILABLE)?.path();
            let Some((extension @ ("asset" | "scene" | "tmp" | "scene_tmp" | "video_ref" | "workshop_ref" | "web_runtime" | crate::workshop_removal::retirement::SUFFIX), id)) = path
                .extension()
                .and_then(|ext| ext.to_str())
                .zip(path.file_stem().and_then(|id| id.to_str()))
            else {
                continue;
            };
            if keep.contains(id) || path_in_cache(&root, id).is_err() {
                continue;
            }
            let meta = fs::symlink_metadata(&path).map_err(|_| UNAVAILABLE)?;
            if extension == crate::workshop_removal::retirement::SUFFIX
                && !crate::workshop_removal::retirement::orphaned(&root, id)
            {
                continue;
            }
            if extension == "scene_tmp" {
                if meta.file_type().is_file() && !crate::workshop_scene_copy::DiskReservation::applies_in(&root) {
                    fs::remove_file(path).map_err(|_| UNAVAILABLE)?;
                    removed += 1;
                }
                continue;
            }
            if meta.file_type().is_file()
                && meta
                    .modified()
                    .ok()
                    .and_then(|t| t.elapsed().ok())
                    .is_some_and(|age| age >= STALE_AGE)
            {
                fs::remove_file(path).map_err(|_| UNAVAILABLE)?;
                removed += 1;
            }
        }
        Ok(removed)
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
pub fn wallpaper_server_namespace(window: tauri::WebviewWindow) -> Result<String, String> {
    if window.label() != "main" {
        return Err(UNAVAILABLE.into());
    }
    let url = reqwest::Url::parse(crate::remote::API).map_err(|_| UNAVAILABLE)?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(UNAVAILABLE.into());
    }
    Ok(format!(
        "{}{}",
        url.origin().ascii_serialization(),
        url.path().trim_end_matches('/')
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_direct_paths_and_uuid_cache_names() {
        for name in [
            "../bad.mp4",
            "/bad.mp4",
            "C:\\bad.mp4",
            "foo/bar.mp4",
            "..",
            "abc:def.webp",
        ] {
            assert!(!direct_file(name), "{name}");
        }
        assert!(direct_file("Night Sky.mp4"));
        assert!(path_in_cache(Path::new("cached"), "../bad").is_err());
        assert!(path_in_cache(Path::new("cached"), "c53aac7b4cb94fba848977d6c82300af").is_ok());
    }
    #[test]
    fn dispatches_only_known_nonactive_media() {
        assert_eq!(media_type(b"\x89PNG\r\n\x1a\n"), Some("image/png"));
        assert_eq!(media_type(b"\0\0\x00\x18ftypisom"), Some("video/mp4"));
        assert_eq!(media_type(b"<script>alert(1)</script>"), None);
    }
}

#[cfg(test)]
mod workshop_files {
    use super::*;
    #[test]
    fn imports_video_or_image_preview_but_does_not_run_scene_files() {
        let dir = std::env::temp_dir().join(format!("sombra-workshop-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let png = b"\x89PNG\r\n\x1a\n";
        let mp4 = b"\0\0\0\x18ftypisom";
        fs::write(dir.join("cover.png"), png).unwrap();
        fs::write(dir.join("file.mp4"), mp4).unwrap();
        let manifest = dir.join("project.json");
        fs::write(
            &manifest,
            br#"{"type":"video","file":"file.mp4","preview":"cover.png"}"#,
        )
        .unwrap();
        let candidate = read_project(&dir).unwrap();
        assert_eq!(candidate.file_name().unwrap(), "file.mp4");
        let cache = dir.join("cache");
        fs::create_dir(&cache).unwrap();
        let asset = save(&cache, &candidate).unwrap();
        let path = path_in_cache(&cache, &asset.id).unwrap();
        assert_eq!(fs::read(path).unwrap(), mp4);
        fs::write(
            &manifest,
            br#"{"type":"scene","file":"file.mp4","preview":"cover.png"}"#,
        )
        .unwrap();
        assert_eq!(
            read_project(&dir).unwrap().file_name().unwrap(),
            "cover.png"
        );
        fs::write(
            &manifest,
            br#"{"type":"video","file":"../file.mp4","preview":"file.mp4"}"#,
        )
        .unwrap();
        assert!(read_project(&dir).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
