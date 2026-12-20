//! Opens a previously authorized canonical media path and verifies the opened handle.
use std::{
    fs::{self, File, OpenOptions},
    path::Path,
};
const UNAVAILABLE: &str = "Файл Workshop недоступен.";

pub(crate) fn open(path: &Path) -> Result<File, String> {
    open_inner(path, false)
}

// Only UUID-addressed private cache assets use this policy. An old staged layer
// can finish its fade on the pinned handle after the app unlinks that cache file.
pub(crate) fn open_cached_asset(path: &Path) -> Result<File, String> {
    open_inner(path, true)
}

fn open_inner(path: &Path, _allow_unlink: bool) -> Result<File, String> {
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
        // Never follow a reparse point or share write access; only private cache reads permit unlink.
        options
            .custom_flags(0x0020_0000)
            .share_mode(if _allow_unlink {
                0x0000_0005
            } else {
                0x0000_0001
            });
    }
    let file = options.open(path).map_err(|_| UNAVAILABLE)?;
    let metadata = file.metadata().map_err(|_| UNAVAILABLE)?;
    #[cfg(windows)]
    {
        use std::os::windows::{ffi::OsStringExt, fs::MetadataExt, io::AsRawHandle};
        use windows::Win32::{
            Foundation::HANDLE,
            Storage::FileSystem::{
                GetFileInformationByHandle, GetFinalPathNameByHandleW, BY_HANDLE_FILE_INFORMATION,
                VOLUME_NAME_DOS,
            },
        };
        let mut information = BY_HANDLE_FILE_INFORMATION::default();
        let handle = HANDLE(file.as_raw_handle());
        unsafe { GetFileInformationByHandle(handle, &mut information) }.map_err(|_| UNAVAILABLE)?;
        if information.nNumberOfLinks != 1 {
            return Err(UNAVAILABLE.into());
        }
        let mut final_name = vec![0_u16; 32768];
        // The caller authorized a canonical managed video path. Verify the opened
        // object, not just the pathname inspected before the open.
        let written =
            unsafe { GetFinalPathNameByHandleW(handle, &mut final_name, VOLUME_NAME_DOS) } as usize;
        if written == 0
            || written >= final_name.len()
            || Path::new(&std::ffi::OsString::from_wide(&final_name[..written])) != expected
        {
            return Err(UNAVAILABLE.into());
        }
        if metadata.file_attributes() & 0x400 != 0 {
            return Err(UNAVAILABLE.into());
        }
    }
    #[cfg(not(windows))]
    if path.canonicalize().ok().as_deref() != Some(&expected) {
        return Err(UNAVAILABLE.into());
    }
    if !metadata.is_file() {
        return Err(UNAVAILABLE.into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.nlink() != 1
            || metadata.ino() != path_metadata.ino()
            || metadata.dev() != path_metadata.dev()
        {
            return Err(UNAVAILABLE.into());
        }
    }
    Ok(file)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
pub(crate) struct FileIdentity {
    volume: u64,
    index: u64,
    created: Option<u64>,
}

#[cfg(windows)]
pub(crate) fn value_from_handle(file: &File, path: &Path) -> Result<FileIdentity, String> {
    windows_handle_details(file, path).map(|(identity, _)| identity)
}

#[cfg(windows)]
fn windows_handle_details(
    file: &File,
    path: &Path,
) -> Result<(FileIdentity, windows::Win32::Storage::FileSystem::BY_HANDLE_FILE_INFORMATION), String> {
    use std::os::windows::{ffi::OsStringExt, io::AsRawHandle};
    use windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{
            BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle, GetFinalPathNameByHandleW,
            VOLUME_NAME_DOS,
        },
    };
    let handle = HANDLE(file.as_raw_handle());
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(handle, &mut info) }.map_err(|_| UNAVAILABLE)?;
    if info.dwFileAttributes & 0x400 != 0 { return Err(UNAVAILABLE.into()); }
    let mut final_name = vec![0_u16; 32768];
    let len = unsafe { GetFinalPathNameByHandleW(handle, &mut final_name, VOLUME_NAME_DOS) } as usize;
    if len == 0 || len >= final_name.len()
        || Path::new(&std::ffi::OsString::from_wide(&final_name[..len])) != path
    {
        return Err(UNAVAILABLE.into());
    }
    let index = u64::from(info.nFileIndexHigh) << 32 | u64::from(info.nFileIndexLow);
    let created = u64::from(info.ftCreationTime.dwHighDateTime) << 32
        | u64::from(info.ftCreationTime.dwLowDateTime);
    if index == 0 { return Err(UNAVAILABLE.into()); }
    Ok((FileIdentity { volume: u64::from(info.dwVolumeSerialNumber), index, created: Some(created) }, info))
}

#[cfg(unix)]
pub(crate) fn value_from_handle(file: &File, path: &Path) -> Result<FileIdentity, String> {
    use std::{os::unix::fs::MetadataExt, time::UNIX_EPOCH};
    let actual = file.metadata().map_err(|_| UNAVAILABLE)?;
    let named = fs::symlink_metadata(path).map_err(|_| UNAVAILABLE)?;
    if named.file_type().is_symlink() || actual.dev() != named.dev() || actual.ino() != named.ino()
        || path.canonicalize().ok().as_deref() != Some(path)
    {
        return Err(UNAVAILABLE.into());
    }
    let created = actual.created().ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .and_then(|time| time.as_nanos().try_into().ok());
    if actual.ino() == 0 { return Err(UNAVAILABLE.into()); }
    Ok(FileIdentity { volume: actual.dev(), index: actual.ino(), created })
}

#[cfg(not(any(windows, unix)))]
pub(crate) fn value_from_handle(_: &File, _: &Path) -> Result<FileIdentity, String> {
    Err(UNAVAILABLE.into())
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
pub(crate) struct VideoIdentity {
    file: FileIdentity,
    bytes: u64,
    modified: Option<u64>,
}

pub(crate) fn video_identity(path: &Path) -> Result<VideoIdentity, String> {
    video_identity_for_open(&open(path)?, path)
}

pub(crate) fn video_identity_for_open(file: &File, path: &Path) -> Result<VideoIdentity, String> {
    let metadata = file.metadata().map_err(|_| UNAVAILABLE)?;
    let modified = metadata.modified().ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .and_then(|time| time.as_nanos().try_into().ok());
    Ok(VideoIdentity { file: value_from_handle(file, path)?, bytes: metadata.len(), modified })
}

/// Directory identity persists across the staged publish rename, but not a copy.
pub(crate) fn directory_identity(path: &Path) -> Result<FileIdentity, String> {
    if path.canonicalize().ok().as_deref() != Some(path)
        || !fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_dir())
    {
        return Err(UNAVAILABLE.into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // BACKUP_SEMANTICS | OPEN_REPARSE_POINT; identity can outlive a rename.
        options.custom_flags(0x0200_0000 | 0x0020_0000).share_mode(0x1 | 0x2 | 0x4);
    }
    let dir = options.open(path).map_err(|_| UNAVAILABLE)?;
    if !dir.metadata().map_err(|_| UNAVAILABLE)?.file_type().is_dir() { return Err(UNAVAILABLE.into()); }
    value_from_handle(&dir, path)
}

/// Dispose only the canonical, authorized entry on the handle that proves its identity.
///
/// The caller holds the parent tree in place. This neither grants recursive removal
/// nor authorizes another entry at the same name.
#[cfg(windows)]
pub(crate) fn delete_exact(path: &Path, expected: FileIdentity, directory: bool) -> Result<(), String> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{
            FileDispositionInfo, SetFileInformationByHandle, DELETE, FILE_ATTRIBUTE_DIRECTORY,
            FILE_DISPOSITION_INFO, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
            FILE_READ_ATTRIBUTES,
        },
    };

    if path.canonicalize().ok().as_deref() != Some(path)
        || !path.file_name().is_some_and(|name| !name.to_string_lossy().contains(':'))
    {
        return Err(UNAVAILABLE.into());
    }
    // No write, rename/delete sharing, or following a leaf reparse point.
    // Existing active file leases remain in force; a sharing conflict fails closed.
    let file = OpenOptions::new()
        .access_mode(DELETE.0 | FILE_READ_ATTRIBUTES.0)
        .share_mode(0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0)
        .open(path)
        .map_err(|_| UNAVAILABLE)?;
    let (identity, information) = windows_handle_details(&file, path)?;
    if identity != expected
        || information.nNumberOfLinks != 1
        || (information.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY.0 != 0) != directory
    {
        return Err(UNAVAILABLE.into());
    }
    let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
    unsafe {
        SetFileInformationByHandle(
            HANDLE(file.as_raw_handle()),
            FileDispositionInfo,
            (&disposition as *const FILE_DISPOSITION_INFO).cast(),
            std::mem::size_of::<FILE_DISPOSITION_INFO>() as u32,
        )
    }
    .map_err(|_| UNAVAILABLE.into())
}

#[cfg(not(windows))]
pub(crate) fn delete_exact(_: &Path, _: FileIdentity, _: bool) -> Result<(), String> {
    // A pathname unlink is not equivalent to verified, same-handle disposition.
    Err(UNAVAILABLE.into())
}

#[cfg(all(test, windows))]
mod disposal_tests {
    use super::*;

    fn scratch() -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("sombra-disposal-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        path.canonicalize().unwrap()
    }

    fn identity(path: &Path) -> FileIdentity {
        value_from_handle(&open(path).unwrap(), path).unwrap()
    }

    #[test]
    fn exact_file_disposition_does_not_delete_another_file_at_same_name() {
        let root = scratch();
        let entry = root.join("wallpaper.mp4");
        let original = root.join("original.mp4");
        fs::write(&entry, b"first fixture").unwrap();
        let first = identity(&entry);
        fs::rename(&entry, &original).unwrap();
        fs::write(&entry, b"ordinary replacement fixture").unwrap();
        assert!(delete_exact(&entry, first, false).is_err());
        assert_eq!(fs::read(&entry).unwrap(), b"ordinary replacement fixture");
        assert_eq!(fs::read(&original).unwrap(), b"first fixture");

        let actual = identity(&entry);
        assert!(delete_exact(&entry, actual, true).is_err());
        delete_exact(&entry, actual, false).unwrap();
        assert!(!entry.exists());
        assert!(original.is_file());
        fs::remove_file(original).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn may_dispose_exact_nested_empty_directory_but_never_its_parent_or_contents() {
        let root = scratch();
        let dir = root.join("nested");
        let leaf = dir.join("payload.bin");
        fs::create_dir(&dir).unwrap();
        let expected = directory_identity(&dir).unwrap();
        fs::write(&leaf, b"temporary fixture").unwrap();
        assert!(delete_exact(&dir, expected, true).is_err());
        assert!(leaf.is_file());
        let guard = open(&leaf).unwrap();
        let expected_leaf = value_from_handle(&guard, &leaf).unwrap();
        assert!(delete_exact(&leaf, expected_leaf, false).is_err());
        assert!(leaf.is_file());
        drop(guard);
        delete_exact(&leaf, expected_leaf, false).unwrap();
        assert!(delete_exact(&dir, expected, false).is_err());
        delete_exact(&dir, expected, true).unwrap();
        assert!(!dir.exists());
        assert!(root.is_dir());
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn even_a_matching_identity_is_refused_when_there_is_another_named_link() {
        let root = scratch();
        let first = root.join("first.bin");
        let second = root.join("second.bin");
        fs::write(&first, b"ordinary shared file fixture").unwrap();
        let expected = identity(&first);
        if fs::hard_link(&first, &second).is_ok() {
            assert!(delete_exact(&first, expected, false).is_err());
            assert!(first.is_file() && second.is_file());
            fs::remove_file(second).unwrap();
        }
        delete_exact(&first, expected, false).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
