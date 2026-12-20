//! Store a fresh, explicitly retrieved copy next to legacy Workshop data without
//! adopting or overwriting the old directory.
use crate::workshop_ownership;
use std::{fs, path::{Path, PathBuf}};

const NAME: &str = ".verified-retries";

pub(crate) fn direct_directory(base: &Path, dir: &Path) -> bool {
    dir.parent() == Some(base)
        && workshop_ownership::regular(dir, true)
        && dir.canonicalize().ok().as_deref() == Some(dir)
}

pub(crate) fn directory(base: &Path, create: bool) -> Option<PathBuf> {
    let path = base.join(NAME);
    if create && fs::symlink_metadata(&path).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
        fs::create_dir(&path).ok()?;
    }
    direct_directory(base, &path).then_some(path)
}

pub(crate) fn is_replacement_media(cache: &Path, id: &str, media: Option<&Path>) -> bool {
    let Some(base) = crate::wallpaper_catalog::managed_workshop(cache).ok() else { return false; };
    let Some(replacements) = directory(&base, false) else { return false; };
    let target = replacements.join(id);
    media.and_then(Path::parent) == Some(target.as_path()) && confirmed_copy(&target, id)
}

pub(crate) fn confirmed_copy(path: &Path, id: &str) -> bool {
    let Some(parent) = path.parent() else { return false; };
    if !direct_directory(parent, path) { return false; }
    workshop_ownership::owned_files(path, id).ok()
        .zip(workshop_ownership::contents(path, true).ok())
        .is_some_and(|(receipt, actual)| receipt == actual)
}

// Add coverage for presence of an unowned alternative, or an unexpected file after a receipt.
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn an_unmarked_or_changed_copy_is_never_confirmed() {
        let dir = std::env::temp_dir().join(format!("sombra-retry-verify-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        let base = directory(&dir, true).unwrap();
        let item = base.join("123");
        fs::create_dir(&item).unwrap();
        fs::write(item.join("project.json"), b"fixture").unwrap();
        assert!(!confirmed_copy(&item, "123"));
        workshop_ownership::mark_published(&item, "123").unwrap();
        assert!(confirmed_copy(&item, "123"));
        assert!(!confirmed_copy(&item, "124"));
        fs::write(item.join("unrecorded.jpg"), b"fixture").unwrap();
        assert!(!confirmed_copy(&item, "123"));
        fs::remove_dir_all(dir).unwrap();
    }
}
