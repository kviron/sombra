//! Records exactly the files published by the bounded downloader. A numeric
//! folder by itself is not evidence that Sombra may delete it.
use crate::{wallpaper_catalog::valid_id, wallpapers::{direct_file, read_bounded}};
use crate::workshop_tree::{self, PAYLOAD, Record, index::IndexInfo};
use std::{fs, io::Write, path::{Path, PathBuf}};

pub(super) const MARKER: &str = ".sombra-owned-v1.json";
const MAX_FILENAMES: usize = 64;
const MAX_MANIFEST: u64 = 32 * 1024;
const INDEX: &str = ".sombra-tree-index.json";
const INVALID: &str = "Состав копии Workshop не удалось подтвердить.";

#[derive(serde::Serialize, serde::Deserialize)]
struct Ownership {
    version: u8,
    item: String,
    files: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    generation: Option<uuid::Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    directory: Option<crate::workshop_file::FileIdentity>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tree_index: Option<IndexInfo>,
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
            ext.to_ascii_lowercase().as_str(), "mp4" | "webm" | "png" | "jpg" | "jpeg" | "webp" | "gif" | "html" | "htm" | "css" | "js" | "mjs"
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
    let marker = serde_json::to_vec(&Ownership {
        version: 2,
        item: id.to_owned(),
        files,
        generation: Some(uuid::Uuid::new_v4()),
        directory: Some(crate::workshop_file::directory_identity(stage).map_err(|_| INVALID)?),
        tree_index: None,
    }).map_err(|_| INVALID)?;
    fs::OpenOptions::new().create_new(true).write(true).open(stage.join(MARKER))
        .and_then(|mut file| { file.write_all(&marker)?; file.sync_all() })
        .map_err(|_| INVALID.into())
}

/// The trusted wrapper carries the receipt; the payload keeps the original
/// relative tree even when a package contains names Sombra uses internally.
pub(crate) fn mark_full_tree(cache: &Path, stage: &Path, id: &str) -> Result<(), String> {
    let root = stage.join(PAYLOAD);
    if !valid_id(id) || !root.is_dir() || !stage.read_dir().map_err(|_| INVALID)?.all(|entry|
        entry.is_ok_and(|entry| entry.file_name() == PAYLOAD))
    {
        return Err(INVALID.into());
    }
    let generation = Some(uuid::Uuid::new_v4());
    let directory = Some(crate::workshop_file::directory_identity(stage).map_err(|_| INVALID)?);
    let receipt = |info: IndexInfo| serde_json::to_vec(&Ownership {
        version: 3,
        item: id.to_owned(),
        files: Vec::new(),
        generation,
        directory,
        tree_index: Some(info),
    }).map_err(|_| INVALID.to_owned());
    let (written, _reservation) = workshop_tree::index::write(cache, &root, &index_path(stage), |pending|
        Ok(receipt(pending.clone())?.len() as u64))?;
    let marker = receipt(written)?;
    fs::OpenOptions::new().create_new(true).write(true).open(stage.join(MARKER))
        .and_then(|mut file| { file.write_all(&marker)?; file.sync_all() })
        .map_err(|_| INVALID.into())
}

pub(crate) fn index_path(dir: &Path) -> PathBuf { dir.join(INDEX) }

pub(crate) fn owns_full_tree(dir: &Path, id: &str) -> bool {
    read_receipt(dir, id).is_ok_and(|receipt| receipt.version == 3)
}

/// A lightweight listing decision uses only a canonical wrapper identity and
/// the small receipt. Publication and destructive operations verify all files.
pub(crate) fn present_for_catalog(dir: &Path, id: &str) -> bool {
    if let Ok(Ownership { tree_index: Some(info), .. }) = read_receipt(dir, id) {
        return owned_payload(dir, &info).is_ok();
    }
    current_contents_match(dir, id).unwrap_or(false)
}

fn owned_payload(dir: &Path, info: &IndexInfo) -> Result<PathBuf, String> {
    let payload = dir.join(PAYLOAD);
    if !crate::workshop_retry::direct_directory(dir, &payload) ||
        crate::workshop_file::directory_identity(&payload).ok() != Some(info.payload)
    {
        return Err(INVALID.into());
    }
    Ok(payload)
}

pub(crate) fn payload_identity(dir: &Path, id: &str) -> Result<crate::workshop_file::FileIdentity, String> {
    let info = read_receipt(dir, id)?.tree_index.ok_or(INVALID)?;
    Ok(info.payload)
}

pub(crate) fn visit_tree(dir: &Path, id: &str, visit: impl FnMut(Record) -> Result<(), String>) -> Result<(), String> {
    let receipt = read_receipt(dir, id)?;
    let info = receipt.tree_index.ok_or(INVALID)?;
    workshop_tree::index::visit(&index_path(dir), &info, visit)
}

pub(crate) fn current_contents_match(dir: &Path, id: &str) -> Result<bool, String> {
    let receipt = read_receipt(dir, id)?;
    if let Some(info) = receipt.tree_index {
        let entries = dir.read_dir().map_err(|_| INVALID)?;
        if !entries.into_iter().all(|entry| entry.is_ok_and(|entry|
            matches!(entry.file_name().to_str(), Some(MARKER | INDEX | PAYLOAD))))
        {
            return Ok(false);
        }
        let payload = owned_payload(dir, &info)?;
        let _hold = crate::workshop_removal::hold_directory(&payload)?;
        let count = workshop_tree::stream(&payload, |_record, _| Ok(()))?;
        if count != info.records { return Ok(false); }
        let mut complete = true;
        workshop_tree::index::visit(&index_path(dir), &info, |record| {
            complete &= workshop_tree::check_record(&payload, &record)?;
            Ok(())
        })?;
        return Ok(complete);
    }
    Ok(contents(dir, true)? == receipt.files)
}

fn read_receipt(dir: &Path, id: &str) -> Result<Ownership, String> {
    let marker = dir.join(MARKER);
    if !valid_id(id) || !regular(&marker, false) { return Err(INVALID.into()); }
    let raw = read_bounded(&marker, MAX_MANIFEST)?;
    let document: Ownership = serde_json::from_slice(&raw).map_err(|_| INVALID)?;
    let identity_valid = match (document.version, document.generation, document.directory) {
        (1, None, None) => true, // Read-compatible, never considered a generation.
        (2 | 3, Some(generation), Some(identity)) => generation.get_version_num() == 4
            && crate::workshop_file::directory_identity(dir).ok() == Some(identity),
        _ => false,
    };
    let layout_valid = if document.version == 3 {
        document.files.is_empty() && document.tree_index.as_ref()
            .is_some_and(IndexInfo::looks_valid)
    } else {
        document.tree_index.is_none() && !document.files.is_empty()
            && document.files.len() <= MAX_FILENAMES && document.files.iter().all(|name| eligible(name))
            && document.files.windows(2).all(|pair| pair[0] < pair[1])
    };
    if !identity_valid || document.item != id || !layout_valid { return Err(INVALID.into()); }
    Ok(document)
}

pub(super) fn owned_files(dir: &Path, id: &str) -> Result<Vec<String>, String> {
    read_receipt(dir, id).map(|document| document.files)
}

/// A validated receipt keeps its generation while hidden payloads are cleaned.
pub(crate) fn receipt_generation(dir: &Path, id: &str) -> Result<Option<uuid::Uuid>, String> {
    Ok(read_receipt(dir, id)?.generation)
}

/// The original slot may still have an unmarked legacy project. Never add a
/// generation to it in place, and never treat corrupt/foreign receipts as legacy.
pub(crate) fn current_generation(dir: &Path, id: &str) -> Result<Option<uuid::Uuid>, String> {
    match fs::symlink_metadata(dir.join(MARKER)) {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(INVALID.into()),
        Ok(_) => {
            let document = read_receipt(dir, id)?;
            if let Some(ref info) = document.tree_index { owned_payload(dir, info)?; }
            else if !current_contents_match(dir, id)? { return Err(INVALID.into()); }
            Ok(document.generation)
        }
    }
}
