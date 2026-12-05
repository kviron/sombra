//! Device-wide cache location. Copy first, commit the pointer, then remove only copied cache files.
use crate::attachment_cache::{atomic, bounded_read, safe};
use serde_json::json;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

const DIRECTORY: &str = "Sombra Cache";
const SETTINGS: &str = "attachment-cache-location.json";
const MAX_FILE: usize = 20 * 1024 * 1024;

fn settings(default: &Path) -> PathBuf {
    default.parent().unwrap_or(default).join(SETTINGS)
}
fn absolute(path: &Path) -> bool {
    path.is_absolute()
        && !path
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
        && safe(path)
}
pub fn load(default: &Path) -> PathBuf {
    let custom = bounded_read(&settings(default), 16384)
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|value| value["directory"].as_str().map(PathBuf::from))
        .filter(|path| {
            absolute(path) && (path == default || path.file_name().is_some_and(|s| s == DIRECTORY))
        });
    custom.unwrap_or_else(|| default.to_owned())
}

fn hex_name(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}
fn digest(bytes: &[u8]) -> ring::digest::Digest {
    ring::digest::digest(&ring::digest::SHA256, bytes)
}
struct Copy {
    source: PathBuf,
    target: PathBuf,
    digest: Vec<u8>,
}

fn files(root: &Path) -> Result<Vec<PathBuf>, String> {
    let mut files = vec![];
    for account in fs::read_dir(root).map_err(|_| "Не удалось прочитать текущую папку кэша.")?
    {
        let account = account.map_err(|_| "Не удалось прочитать папку аккаунта.")?;
        let path = account.path();
        if !account.file_name().to_str().is_some_and(hex_name) {
            continue;
        }
        if !safe(&path)
            || !account
                .file_type()
                .map_err(|_| "Папка кэша недоступна.")?
                .is_dir()
        {
            return Err("Папка кэша содержит недопустимую ссылку.".into());
        }
        for entry in fs::read_dir(path).map_err(|_| "Не удалось прочитать файлы кэша.")?
        {
            let entry = entry.map_err(|_| "Не удалось прочитать файл кэша.")?;
            let path = entry.path();
            let known = path.file_name().is_some_and(|s| s == "settings.json")
                || (path.extension().is_some_and(|s| s == "bin")
                    && path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .is_some_and(|stem| hex_name(stem.strip_suffix("-preview").unwrap_or(stem))));
            if known {
                if !safe(&path)
                    || !entry
                        .file_type()
                        .map_err(|_| "Файл кэша недоступен.")?
                        .is_file()
                {
                    return Err("Папка кэша содержит недопустимую ссылку.".into());
                }
                files.push(path);
            }
        }
    }
    Ok(files)
}

fn rollback(copies: &[Copy], directories: &[PathBuf], target: &Path) {
    for copy in copies.iter().rev() {
        if copy.target.starts_with(target) && safe(&copy.target) {
            let _ = fs::remove_file(&copy.target);
            if let Some(parent) = copy.target.parent() {
                let _ = fs::remove_dir(parent);
            }
        }
    }
    for path in directories.iter().rev() {
        if path.starts_with(target) && safe(path) {
            let _ = fs::remove_dir(path);
        }
    }
}

pub fn relocate(
    current: &Path,
    default: &Path,
    selected_parent: Option<&Path>,
) -> Result<PathBuf, String> {
    relocate_with(current, default, selected_parent, |destination| {
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(destination)
    })
}
fn relocate_with(
    current: &Path,
    default: &Path,
    selected_parent: Option<&Path>,
    mut open: impl FnMut(&Path) -> std::io::Result<fs::File>,
) -> Result<PathBuf, String> {
    if !absolute(current) || !absolute(default) {
        return Err("Текущая папка кэша недоступна.".into());
    }
    let target = match selected_parent {
        Some(parent) if absolute(parent) && parent.is_dir() => parent.join(DIRECTORY),
        Some(_) => {
            return Err("Выберите доступную локальную папку без символических ссылок.".into())
        }
        None => default.to_owned(),
    };
    fs::create_dir_all(current).map_err(|_| "Текущая папка кэша недоступна.")?;
    let source_real = current
        .canonicalize()
        .map_err(|_| "Текущая папка кэша недоступна.")?;
    let parent = target.parent().ok_or("Новая папка кэша недоступна.")?;
    fs::create_dir_all(parent).map_err(|_| "Новая папка кэша недоступна.")?;
    if !absolute(&target) {
        return Err("Новая папка кэша содержит символическую ссылку.".into());
    }
    let target_real = if target.exists() {
        target.canonicalize()
    } else {
        parent
            .canonicalize()
            .map(|p| p.join(target.file_name().unwrap()))
    }
    .map_err(|_| "Новая папка кэша недоступна.")?;
    if source_real == target_real {
        return Ok(current.to_owned());
    }
    if target_real.starts_with(&source_real) || source_real.starts_with(&target_real) {
        return Err(
            "Новая папка кэша не должна находиться внутри текущей или содержать её.".into(),
        );
    }
    fs::create_dir_all(&target).map_err(|_| "Не удалось создать папку кэша.")?;
    if fs::read_dir(&target)
        .map_err(|_| "Новая папка кэша недоступна.")?
        .next()
        .is_some()
    {
        return Err("Подпапка «Sombra Cache» уже содержит файлы. Выберите другую папку.".into());
    }
    let mut copies: Vec<Copy> = vec![];
    let mut directories = vec![];
    let result = (|| {
        for source in files(current)? {
            let relative = source
                .strip_prefix(current)
                .map_err(|_| "Некорректный путь кэша.")?;
            let destination = target.join(relative);
            let max = if source.file_name().is_some_and(|s| s == "settings.json") {
                1024
            } else {
                MAX_FILE
            };
            let bytes =
                bounded_read(&source, max).ok_or("Не удалось прочитать файл кэша для переноса.")?;
            let directory = destination.parent().unwrap();
            if !directory.exists() {
                fs::create_dir(directory).map_err(|_| "Не удалось создать папку аккаунта.")?;
                directories.push(directory.to_owned());
            }
            if !safe(&destination) {
                return Err("Новая папка кэша содержит недопустимую ссылку.".into());
            }
            let mut file = open(&destination).map_err(|_| {
                "Не удалось записать кэш в новую папку. Проверьте права и свободное место."
            })?;
            copies.push(Copy {
                source: source.clone(),
                target: destination,
                digest: digest(&bytes).as_ref().to_vec(),
            });
            file.write_all(&bytes)
                .and_then(|_| file.sync_all())
                .map_err(|_| "Не удалось перенести кэш. Проверьте свободное место.")?;
            if let Ok(modified) = fs::metadata(&source).and_then(|m| m.modified()) {
                let _ = file.set_times(fs::FileTimes::new().set_modified(modified));
            }
        }
        atomic(
            &settings(default),
            &serde_json::to_vec(&json!({"directory":target})).unwrap(),
        )?;
        Ok::<(), String>(())
    })();
    if let Err(error) = result {
        rollback(&copies, &directories, &target);
        return Err(error);
    }
    // Never delete files which another process changed during the copy, or unrelated files.
    for copy in &copies {
        if copy.source.starts_with(current)
            && bounded_read(&copy.source, MAX_FILE)
                .is_some_and(|bytes| digest(&bytes).as_ref() == copy.digest.as_slice())
        {
            let _ = fs::remove_file(&copy.source);
            if let Some(parent) = copy.source.parent() {
                let _ = fs::remove_dir(parent);
            }
        }
    }
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            Self(
                std::env::temp_dir()
                    .join(format!("sombra-cache-location-{}", uuid::Uuid::new_v4())),
            )
        }
        fn default(&self) -> PathBuf {
            self.0.join("app/attachment-cache")
        }
        fn destination(&self) -> PathBuf {
            self.0.join("chosen")
        }
        fn seed(&self) {
            for account in ["a", "b"] {
                let dir = self.default().join(account.repeat(64));
                fs::create_dir_all(&dir).unwrap();
                fs::write(
                    dir.join(format!("{}.bin", "c".repeat(64))),
                    b"encrypted cache",
                )
                .unwrap();
                fs::write(dir.join("settings.json"), br#"{"limitMiB":256}"#).unwrap();
            }
            fs::create_dir_all(self.destination()).unwrap();
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            assert!(
                self.0.is_absolute()
                    && self.0.starts_with(std::env::temp_dir())
                    && self
                        .0
                        .file_name()
                        .unwrap()
                        .to_string_lossy()
                        .starts_with("sombra-cache-location-")
            );
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn move_all_accounts_persist_and_restore_default_without_losing_limits() {
        let f = Fixture::new();
        f.seed();
        let thumbnail = PathBuf::from("a".repeat(64)).join(format!("{}-preview.bin", "d".repeat(64)));
        fs::write(f.default().join(&thumbnail), b"encrypted preview").unwrap();
        let target = relocate(&f.default(), &f.default(), Some(&f.destination())).unwrap();
        assert_eq!(files(&target).unwrap().len(), 5);
        assert!(files(&f.default()).unwrap().is_empty());
        assert_eq!(load(&f.default()), target);
        let restored = relocate(&target, &f.default(), None).unwrap();
        assert_eq!(restored, f.default());
        assert_eq!(files(&restored).unwrap().len(), 5);
        assert_eq!(fs::read(restored.join(&thumbnail)).unwrap(), b"encrypted preview");
        assert_eq!(
            fs::read(restored.join("a".repeat(64)).join("settings.json")).unwrap(),
            br#"{"limitMiB":256}"#
        );
        assert_eq!(load(&f.default()), restored);
    }
    #[test]
    fn refuses_nonempty_destination_without_touching_user_files_or_source() {
        let f = Fixture::new();
        f.seed();
        let target = f.destination().join(DIRECTORY);
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("keep.txt"), b"user file").unwrap();
        assert!(relocate(&f.default(), &f.default(), Some(&f.destination())).is_err());
        assert_eq!(fs::read(target.join("keep.txt")).unwrap(), b"user file");
        assert_eq!(files(&f.default()).unwrap().len(), 4);
        assert_eq!(load(&f.default()), f.default());
    }
    #[test]
    fn config_failure_rolls_back_copies_and_keeps_source() {
        let f = Fixture::new();
        f.seed();
        fs::create_dir(settings(&f.default())).unwrap();
        assert!(relocate(&f.default(), &f.default(), Some(&f.destination())).is_err());
        assert_eq!(files(&f.default()).unwrap().len(), 4);
        assert!(fs::read_dir(f.destination().join(DIRECTORY))
            .unwrap()
            .next()
            .is_none());
    }
    #[test]
    fn first_file_open_failure_cleans_account_directory_and_allows_retry() {
        let f = Fixture::new();
        f.seed();
        assert!(
            relocate_with(&f.default(), &f.default(), Some(&f.destination()), |_| Err(
                std::io::ErrorKind::PermissionDenied.into()
            ))
            .is_err()
        );
        assert!(fs::read_dir(f.destination().join(DIRECTORY))
            .unwrap()
            .next()
            .is_none());
        assert_eq!(files(&f.default()).unwrap().len(), 4);
        assert!(relocate(&f.default(), &f.default(), Some(&f.destination())).is_ok());
    }
    #[test]
    fn rejects_nested_and_relative_destinations() {
        let f = Fixture::new();
        f.seed();
        assert!(relocate(&f.default(), &f.default(), Some(&f.default())).is_err());
        assert!(relocate(&f.default(), &f.default(), Some(Path::new("relative"))).is_err());
        assert_eq!(files(&f.default()).unwrap().len(), 4);
    }
    #[test]
    fn leaves_unrecognized_source_files_untouched() {
        let f = Fixture::new();
        f.seed();
        fs::write(f.default().join("keep.txt"), b"unrelated").unwrap();
        relocate(&f.default(), &f.default(), Some(&f.destination())).unwrap();
        assert_eq!(
            fs::read(f.default().join("keep.txt")).unwrap(),
            b"unrelated"
        );
    }
    #[test]
    fn malformed_or_unsafe_saved_location_uses_default() {
        let f = Fixture::new();
        f.seed();
        for directory in ["relative", "C:/not-a-sombra-cache"] {
            fs::write(
                settings(&f.default()),
                serde_json::to_vec(&json!({"directory":directory})).unwrap(),
            )
            .unwrap();
            assert_eq!(load(&f.default()), f.default());
        }
    }
}
