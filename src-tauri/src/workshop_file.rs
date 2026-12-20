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
