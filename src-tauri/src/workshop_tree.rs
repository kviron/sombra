//! A complete inert Workshop payload is separate from its app-owned wrapper.
//! This only inventories physical files and directories; it grants no renderer access.
pub(crate) mod index;

use std::{
    fs::{self, ReadDir},
    path::{Component, Path, PathBuf},
};

const INVALID: &str = "Не удалось подтвердить целостность папок и файлов обоев.";
pub(crate) const PAYLOAD: &str = ".sombra-payload";

pub(crate) fn local_name(path: &Path) -> bool {
    fn normal(part: &std::ffi::OsStr) -> bool {
        let Some(name) = part.to_str() else {
            return false;
        };
        if name.is_empty()
            || name.encode_utf16().count() > 255
            || name == "."
            || name == ".."
            || name.ends_with(['.', ' '])
            || name.chars().any(|c| {
                c < '\u{20}' || matches!(c, ':' | '/' | '\\' | '*' | '?' | '"' | '<' | '>' | '|')
            })
        {
            return false;
        }
        let base = name
            .split('.')
            .next()
            .unwrap_or("")
            .trim_end()
            .to_uppercase();
        if matches!(
            base.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        ) {
            return false;
        }
        !(base
            .strip_prefix("COM")
            .or_else(|| base.strip_prefix("LPT"))
            .is_some_and(|suffix| suffix.chars().count() == 1 && "0123456789¹²³".contains(suffix)))
    }
    path.components().next().is_some()
        && path
            .components()
            .all(|c| matches!(c, Component::Normal(part) if normal(part)))
}

/// A pathname alone is never sufficient to authorize file deletion.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct Record {
    pub path: PathBuf,
    pub directory: bool,
    pub identity: crate::workshop_file::FileIdentity,
}

struct Frame {
    dir: PathBuf,
    scan: ReadDir,
    hold: fs::File,
}

fn frame(dir: PathBuf) -> Result<Frame, String> {
    let hold = crate::workshop_removal::hold_directory(&dir)?;
    let scan = dir.read_dir().map_err(|_| INVALID)?;
    Ok(Frame { dir, scan, hold })
}

fn relative<'a>(root: &Path, path: &'a Path) -> Result<&'a Path, String> {
    let path = path.strip_prefix(root).map_err(|_| INVALID)?;
    if !local_name(path) {
        return Err(INVALID.into());
    }
    Ok(path)
}

/// Walk in postorder with pinned directories. Memory grows with path depth,
/// not the number of files. Children are recorded before an empty parent.
pub(crate) fn stream(
    root: &Path,
    mut record: impl FnMut(Record, u64) -> Result<(), String>,
) -> Result<u64, String> {
    let mut stack = vec![frame(root.to_path_buf())?];
    let mut count = 0u64;
    while let Some(top) = stack.last_mut() {
        if let Some(entry) = top.scan.next() {
            let path = entry.map_err(|_| INVALID)?.path();
            let name = relative(root, &path)?;
            if crate::workshop_ownership::regular(&path, true) {
                stack.try_reserve(1).map_err(|_| INVALID)?;
                stack.push(frame(path)?);
                continue;
            }
            let file = crate::workshop_file::open(&path)?;
            let identity = crate::workshop_file::value_from_handle(&file, &path)?;
            let bytes = file.metadata().map_err(|_| INVALID)?.len();
            record(
                Record {
                    path: name.to_owned(),
                    directory: false,
                    identity,
                },
                bytes,
            )?;
        } else {
            let done = stack.pop().ok_or(INVALID)?;
            if done.dir == root {
                break;
            }
            let identity = crate::workshop_file::value_from_handle(&done.hold, &done.dir)?;
            record(
                Record {
                    path: relative(root, &done.dir)?.to_owned(),
                    directory: true,
                    identity,
                },
                0,
            )?;
        }
        count = count.checked_add(1).ok_or(INVALID)?;
    }
    Ok(count)
}

/// Count staged payload bytes without collecting one record per entry.
pub(crate) fn payload_size(root: &Path) -> Result<u64, String> {
    let mut total = 0u64;
    stream(root, |_, bytes| {
        total = total.checked_add(bytes).ok_or(INVALID)?;
        Ok(())
    })?;
    Ok(total)
}

/// Checks the physical object, not just a pathname from an old receipt.
pub(crate) fn check_record(root: &Path, record: &Record) -> Result<bool, String> {
    if !local_name(&record.path) {
        return Err(INVALID.into());
    }
    let path = root.join(&record.path);
    match fs::symlink_metadata(&path) {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(_) => return Err(INVALID.into()),
        Ok(_) => {}
    }
    let handle = if record.directory {
        crate::workshop_removal::hold_directory(&path)?
    } else {
        crate::workshop_file::open(&path)?
    };
    if crate::workshop_file::value_from_handle(&handle, &path)? != record.identity {
        return Err(INVALID.into());
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inventory_includes_inert_opaque_files_and_empty_directories() {
        let tmp = std::env::temp_dir().join(format!("sombra-tree-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("css/empty")).unwrap();
        fs::create_dir_all(tmp.join("bin")).unwrap();
        fs::write(tmp.join("css/site.css"), b"fixture").unwrap();
        fs::write(
            tmp.join("bin/future.exe"),
            b"opaque test data, not an executable",
        )
        .unwrap();
        fs::write(tmp.join("bin/empty"), []).unwrap();
        let canonical = tmp.canonicalize().unwrap();
        let mut records = Vec::new();
        stream(&canonical, |record, _| {
            records.push((record.path, record.directory));
            Ok(())
        }).unwrap();
        assert!(records.contains(&(PathBuf::from("bin").join("future.exe"), false)));
        assert!(records.contains(&(PathBuf::from("bin").join("empty"), false)));
        assert!(records.contains(&(PathBuf::from("css").join("empty"), true)));
        assert_eq!(payload_size(&canonical).unwrap(), 42);
        fs::remove_dir_all(tmp).unwrap();
    }

    #[test]
    fn verified_inventory_rejects_multiply_linked_payloads() {
        let tmp = std::env::temp_dir().join(format!("sombra-tree-links-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        fs::write(tmp.join("original"), b"fixture").unwrap();
        fs::hard_link(tmp.join("original"), tmp.join("unexpected")).unwrap();
        assert!(payload_size(&tmp.canonicalize().unwrap()).is_err());
        fs::remove_dir_all(tmp).unwrap();
    }
}
