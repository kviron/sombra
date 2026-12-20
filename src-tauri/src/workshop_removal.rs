use crate::{wallpaper_catalog, wallpapers, workshop_ownership::{self as ownership, MARKER}, workshop_video};
use crate::workshop_tree::{self, PAYLOAD};
use std::{fs, io, path::Path};
use tauri::WebviewWindow;

pub(crate) mod prepared;
pub(crate) mod retirement;

const UNAVAILABLE: &str = "Удалить можно только подтверждённую копию, скачанную в Sombra.";
const IN_USE: &str = "workshop-in-use";

#[derive(serde::Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum RemovalOutcome { Removed, CleanupPending }

#[tauri::command]
pub async fn remove_managed_workshop_item(window: WebviewWindow, id: String) -> Result<RemovalOutcome, String> {
    let cache = wallpapers::root(&window)?;
    tauri::async_runtime::spawn_blocking(move || remove(&cache, &id, |path| fs::remove_file(path)))
        .await.map_err(|_| UNAVAILABLE)?
}

/// Hold an owned, canonical directory against replacement while inspecting it
/// and unlinking direct files. No directory is ever removed recursively.
pub(crate) fn hold_directory(path: &Path) -> Result<fs::File, String> {
    if !ownership::regular(path, true) || path.canonicalize().ok().as_deref() != Some(path) {
        return Err(UNAVAILABLE.into());
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // BACKUP_SEMANTICS | OPEN_REPARSE_POINT, share read and write, not delete.
        options.custom_flags(0x0200_0000 | 0x0020_0000).share_mode(0x1 | 0x2);
    }
    let handle = options.open(path).map_err(|_| UNAVAILABLE)?;
    if !handle.metadata().map_err(|_| UNAVAILABLE)?.file_type().is_dir() ||
        !ownership::regular(path, true) || path.canonicalize().ok().as_deref() != Some(path)
    {
        return Err(UNAVAILABLE.into());
    }
    Ok(handle)
}

fn hold_parent_chain(root: &Path, path: &Path) -> Result<Vec<fs::File>, String> {
    if !crate::workshop_tree::local_name(path) { return Err(UNAVAILABLE.into()); }
    let mut held = vec![hold_directory(root)?];
    let mut current = root.to_path_buf();
    if let Some(parent) = path.parent() {
        for part in parent.components() {
            current.push(part.as_os_str());
            held.push(hold_directory(&current)?);
        }
    }
    Ok(held)
}

fn finish_hidden_tree(dir: &Path, id: &str) -> Result<(), String> {
    let payload = dir.join(PAYLOAD);
    let idx = ownership::index_path(dir);
    if dir.read_dir().map_err(|_| UNAVAILABLE)?.any(|entry| !entry.is_ok_and(|entry|
        matches!(entry.file_name().to_str(), Some(MARKER | ".sombra-tree-index.json" | PAYLOAD))))
    {
        return Err(UNAVAILABLE.into());
    }
    // The only index-free retry is a fully cleaned, still identity-bound wrapper.
    if workshop_tree::index::absent(&payload) {
        if !workshop_tree::index::absent(&idx) {
            ownership::visit_tree(dir, id, |_| Ok(()))?;
            fs::remove_file(&idx).map_err(|_| UNAVAILABLE)?;
        }
        return Ok(());
    }
    let payload_hold = hold_directory(&payload)?;
    let identity = ownership::payload_identity(dir, id)?;
    if crate::workshop_file::value_from_handle(&payload_hold, &payload)? != identity {
        return Err(UNAVAILABLE.into());
    }
    let mut present = 0u64;
    ownership::visit_tree(dir, id, |entry| {
        if workshop_tree::check_record(&payload, &entry)? {
            present = present.checked_add(1).ok_or(UNAVAILABLE)?;
        }
        Ok(())
    })?;
    let observed = workshop_tree::stream(&payload, |_, _| Ok(()))?;
    if observed != present { return Err(UNAVAILABLE.into()); }

    // The ledger was written in postorder. Each unlink authorizes the same
    // physical handle; no name-based fallback after a successful open.
    ownership::visit_tree(dir, id, |entry| {
        if !workshop_tree::check_record(&payload, &entry)? { return Ok(()); }
        let _parents = hold_parent_chain(&payload, &entry.path)?;
        crate::workshop_file::delete_exact(&payload.join(&entry.path), entry.identity, entry.directory)
    })?;
    drop(payload_hold);
    crate::workshop_file::delete_exact(&payload, identity, true)?;
    fs::remove_file(&idx).map_err(|_| UNAVAILABLE)?;
    Ok(())
}

fn finish_hidden(dir: &Path, id: &str, mut unlink: impl FnMut(&Path) -> io::Result<()>) -> Result<(), String> {
    let hold = hold_directory(dir)?;
    if ownership::owns_full_tree(dir, id) {
        finish_hidden_tree(dir, id)?;
        fs::remove_file(dir.join(MARKER)).map_err(|_| UNAVAILABLE)?;
        drop(hold);
        return fs::remove_dir(dir).map_err(|_| UNAVAILABLE.into());
    }
    let owned = ownership::owned_files(dir, id)?;
    let remaining = ownership::contents(dir, true)?;
    if remaining.iter().any(|name| owned.binary_search(name).is_err()) {
        return Err(UNAVAILABLE.into());
    }
    for name in remaining {
        let path = dir.join(name);
        if !ownership::regular(&path, false) { return Err(UNAVAILABLE.into()); }
        unlink(&path).map_err(|_| UNAVAILABLE)?;
    }
    // Preserve the receipt until every owned payload has been cleaned. A
    // partially cleaned directory never becomes visible again.
    fs::remove_file(dir.join(MARKER)).map_err(|_| UNAVAILABLE)?;
    drop(hold);
    fs::remove_dir(dir).map_err(|_| UNAVAILABLE.into())
}

pub(crate) fn remove(cache: &Path, id: &str, unlink: impl FnMut(&Path) -> io::Result<()>) -> Result<RemovalOutcome, String> {
    if !wallpaper_catalog::valid_id(id) { return Err(UNAVAILABLE.into()); }
    let _operation = workshop_video::MANAGED_MEDIA.lock().map_err(|_| UNAVAILABLE)?;
    prepared::expire()?;
    let base = wallpaper_catalog::managed_workshop(cache)?;
    let _base = hold_directory(&base)?;
    let target = wallpaper_catalog::managed_project_path(&base, id).ok_or(UNAVAILABLE)?;
    let _replacement_parent = if target.parent() == Some(base.as_path()) { None } else {
        Some(hold_directory(target.parent().ok_or(UNAVAILABLE)?)?)
    };
    let hold = held_owned_target(&target, id)?;
    if wallpapers::has_workshop_reference(cache, id)? || workshop_video::has_open_file_in(&target) {
        return Err(IN_USE.into());
    }
    // App-level lock covers publication/apply/preview/removal. Release the
    // directory handle before the atomic rename it intentionally prevented.
    drop(hold);
    move_to_hidden(&base, &target, id, unlink)
}

fn held_owned_target(target: &Path, id: &str) -> Result<fs::File, String> {
    let hold = hold_directory(target)?;
    if !ownership::current_contents_match(target, id).map_err(|_| UNAVAILABLE)? {
        return Err(UNAVAILABLE.into());
    }
    Ok(hold)
}

fn move_to_hidden(
    base: &Path,
    target: &Path,
    id: &str,
    unlink: impl FnMut(&Path) -> io::Result<()>,
) -> Result<RemovalOutcome, String> {
    let hidden = base.join(format!(".remove-{id}-{}", uuid::Uuid::new_v4().simple()));
    fs::rename(target, &hidden).map_err(|_| UNAVAILABLE)?;
    Ok(if finish_hidden(&hidden, id, unlink).is_ok() { RemovalOutcome::Removed } else { RemovalOutcome::CleanupPending })
}

/// Retry previously committed removals on a later catalog read. Only a
/// bounded number of receipts in the app-owned directory are inspected.
pub(crate) fn retry_pending(cache: &Path) {
    if !ownership::regular(&cache.join("workshop-downloads"), true) { return; }
    let Ok(_operation) = workshop_video::MANAGED_MEDIA.lock() else { return };
    let Ok(base) = wallpaper_catalog::managed_workshop(cache) else { return };
    let Ok(_base) = hold_directory(&base) else { return };
    let Ok(entries) = fs::read_dir(&base) else { return };
    for entry in entries.take(4096).filter_map(Result::ok) {
        let name = entry.file_name();
        if let Some(name) = name.to_str().filter(|name| name.starts_with(retirement::PREFIX)) {
            retirement::retry(cache, &base, name);
            continue;
        }
        let Some((id, nonce)) = name.to_str().and_then(|n| n.strip_prefix(".remove-")).and_then(|n| n.split_once('-')) else {
            continue;
        };
        if !wallpaper_catalog::valid_id(id) || nonce.len() != 32 || uuid::Uuid::parse_str(nonce).is_err() { continue; }
        let _ = finish_hidden(&entry.path(), id, |path| fs::remove_file(path));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_removes_a_marked_owned_copy_and_refuses_a_selected_or_nested_item() {
        let tmp = std::env::temp_dir().join(format!("sombra-workshop-removal-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("cache")).unwrap();
        fs::create_dir_all(tmp.join("external/47")).unwrap();
        let cache = tmp.join("cache");
        let base = wallpaper_catalog::managed_workshop(&cache).unwrap();
        let reference = cache.join(format!("{}.video_ref", "a".repeat(32)));
        fs::write(tmp.join("external/47/keep.mp4"), b"external fixture").unwrap();
        assert!(remove(&cache, "47", |p| fs::remove_file(p)).is_err());
        assert!(remove(&cache, "../external/47", |p| fs::remove_file(p)).is_err());
        fs::create_dir(base.join("47")).unwrap();
        fs::write(base.join("47/owned.mp4"), b"local fixture").unwrap();
        assert!(remove(&cache, "47", |p| fs::remove_file(p)).is_err(), "legacy and manually copied data lack receipt");
        ownership::mark_published(&base.join("47"), "47").unwrap();
        fs::write(&reference, b"47").unwrap();
        assert_eq!(remove(&cache, "47", |p| fs::remove_file(p)), Err(IN_USE.into()));
        assert!(base.join("47/owned.mp4").exists());
        fs::remove_file(&reference).unwrap();
        fs::create_dir(base.join("47/nested")).unwrap();
        assert!(remove(&cache, "47", |p| fs::remove_file(p)).is_err());
        fs::remove_dir(base.join("47/nested")).unwrap();
        assert_eq!(remove(&cache, "47", |p| fs::remove_file(p)).unwrap(), RemovalOutcome::Removed);
        assert!(!base.join("47").exists());
        assert!(tmp.join("external/47/keep.mp4").exists());
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn partially_cleaned_item_stays_hidden_until_retry_succeeds() {
        let tmp = std::env::temp_dir().join(format!("sombra-workshop-delete-retry-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        let base = wallpaper_catalog::managed_workshop(&tmp).unwrap();
        let item = base.join("48");
        fs::create_dir(&item).unwrap();
        fs::write(item.join("a.jpg"), b"first").unwrap();
        fs::write(item.join("b.mp4"), b"second").unwrap();
        ownership::mark_published(&item, "48").unwrap();
        let verdict = remove(&tmp, "48", |path| {
            if path.file_name().unwrap() == "b.mp4" { Err(io::Error::other("simulated sharing failure")) }
            else { fs::remove_file(path) }
        }).unwrap();
        assert_eq!(verdict, RemovalOutcome::CleanupPending);
        assert!(!item.exists());
        let hidden = fs::read_dir(&base).unwrap().next().unwrap().unwrap().path();
        assert!(!hidden.join("a.jpg").exists());
        assert!(hidden.join("b.mp4").is_file() && hidden.join(MARKER).is_file());
        retry_pending(&tmp);
        assert!(!hidden.exists() && !item.exists());
        fs::remove_dir_all(&tmp).unwrap();
    }
}
