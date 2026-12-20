//! Records exactly the files published by the bounded downloader. A numeric
//! folder by itself is not evidence that Sombra may delete it.
use crate::{wallpaper_catalog::valid_id, wallpapers::{direct_file, read_bounded}};
use std::{fs, io::Write, path::Path};

pub(super) const MARKER: &str = ".sombra-owned-v1.json";
const MAX_FILENAMES: usize = 64;
const MAX_MANIFEST: u64 = 32 * 1024;
const INVALID: &str = "Состав копии Workshop не удалось подтвердить.";

#[derive(serde::Serialize, serde::Deserialize)]
struct Ownership {
    version: u8,
    item: String,
    files: Vec<String>,
}

pub(super) fn regular(path: &Path, directory: bool) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else { return false };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 { return false; }
    }
    if directory { meta.file_type().is_dir() } else { meta.file_type().is_file() }
}

fn eligible(name: &str) -> bool {
    name.len() <= 255 && direct_file(name) && (
        name.eq_ignore_ascii_case("project.json") || name.eq_ignore_ascii_case("scene.pkg") ||
        name.rsplit_once('.').is_some_and(|(_, ext)| matches!(
            ext.to_ascii_lowercase().as_str(), "mp4" | "webm" | "png" | "jpg" | "jpeg" | "webp" | "gif" | "html" | "htm" | "css"
        ))
    )
}

pub(super) fn contents(dir: &Path, allow_marker: bool) -> Result<Vec<String>, String> {
    let mut list = Vec::new();
    for entry in fs::read_dir(dir).map_err(|_| INVALID)?.take(MAX_FILENAMES + 2) {
        let entry = entry.map_err(|_| INVALID)?;
        if !regular(&entry.path(), false) { return Err(INVALID.into()); }
        let name = entry.file_name().into_string().map_err(|_| INVALID)?;
        if allow_marker && name == MARKER { continue; }
        if !eligible(&name) || list.len() >= MAX_FILENAMES { return Err(INVALID.into()); }
        list.push(name);
    }
    list.sort();
    Ok(list)
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum HelperStagingError { UnexpectedLayout, CleanupFailed }
impl HelperStagingError {
    pub(crate) fn message(&self) -> &'static str {
        match self {
            Self::UnexpectedLayout => "Unexpected downloader work files. The original wallpaper was not changed.",
            Self::CleanupFailed => "The downloader's temporary folder could not be finalized. The original wallpaper was not changed.",
        }
    }
}

/// A successful bounded depot download leaves these two empty work directories.
pub(crate) fn clear_helper_staging_metadata(stage: &Path) -> Result<(), HelperStagingError> {
    const CONFIG: &str = ".DepotDownloader";
    const STAGING: &str = "staging";
    use HelperStagingError::{UnexpectedLayout as UNSAFE, CleanupFailed as CLEANUP};
    if !regular(stage, true) || stage.canonicalize().ok().as_deref() != Some(stage) {
        return Err(UNSAFE);
    }
    let control = stage.join(CONFIG);
    match fs::symlink_metadata(&control) {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(CLEANUP),
        Ok(_) => {}
    }
    if !regular(&control, true) || control.canonicalize().ok().as_deref() != Some(control.as_path()) {
        return Err(UNSAFE);
    }
    let mut entries = fs::read_dir(&control).map_err(|_| CLEANUP)?;
    if let Some(entry) = entries.next() {
        let entry = entry.map_err(|_| CLEANUP)?;
        if entry.file_name() != STAGING || entries.next().is_some() { return Err(UNSAFE); }
        let staging = entry.path();
        if !regular(&staging, true) || staging.canonicalize().ok().as_deref() != Some(staging.as_path())
            || fs::read_dir(&staging).map_err(|_| CLEANUP)?.next().is_some() {
            return Err(UNSAFE);
        }
        // Never empty or recurse into a folder; remove_dir itself refuses any new entry.
        fs::remove_dir(staging).map_err(|_| CLEANUP)?;
    }
    drop(entries);
    fs::remove_dir(control).map_err(|_| CLEANUP)
}

pub(crate) fn mark_published(stage: &Path, id: &str) -> Result<(), String> {
    let files = contents(stage, false)?;
    if files.is_empty() || !valid_id(id) { return Err(INVALID.into()); }
    let marker = serde_json::to_vec(&Ownership { version: 1, item: id.to_owned(), files }).map_err(|_| INVALID)?;
    fs::OpenOptions::new().create_new(true).write(true).open(stage.join(MARKER))
        .and_then(|mut file| { file.write_all(&marker)?; file.sync_all() })
        .map_err(|_| INVALID.into())
}

pub(super) fn owned_files(dir: &Path, id: &str) -> Result<Vec<String>, String> {
    let marker = dir.join(MARKER);
    if !valid_id(id) || !regular(&marker, false) { return Err(INVALID.into()); }
    let raw = read_bounded(&marker, MAX_MANIFEST)?;
    let document: Ownership = serde_json::from_slice(&raw).map_err(|_| INVALID)?;
    if document.version != 1 || document.item != id || document.files.is_empty() ||
        document.files.len() > MAX_FILENAMES || !document.files.iter().all(|name| eligible(name)) ||
        !document.files.windows(2).all(|pair| pair[0] < pair[1])
    {
        return Err(INVALID.into());
    }
    Ok(document.files)
}
