//! Recover the exact selected asset's retirement across a process restart.
//! Only a durable committed record or its matching quarantine proves removal.
use super::{finish_hidden, RemovalOutcome, UNAVAILABLE};
use crate::{wallpaper_catalog, wallpapers, workshop_ownership};
use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub(crate) const SUFFIX: &str = "workshop_retirement";
pub(super) const PREFIX: &str = ".retire-";

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Retirement {
    asset: String,
    item: String,
    generation: Uuid,
    nonce: Uuid,
    committed: bool,
}

fn uuid(value: &str) -> bool {
    value.len() == 32
        && value.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
        && Uuid::parse_str(value).is_ok()
}

fn path(cache: &Path, asset: &str) -> PathBuf {
    cache.join(format!("{asset}.{SUFFIX}"))
}

fn read(cache: &Path, asset: &str) -> Option<Retirement> {
    if !uuid(asset) { return None; }
    let bytes = wallpapers::read_bounded(&path(cache, asset), 512).ok()?;
    let value: Retirement = serde_json::from_slice(&bytes).ok()?;
    (value.asset == asset
        && wallpaper_catalog::valid_id(&value.item)
        && value.generation.get_version_num() == 4
        && value.nonce.get_version_num() == 4).then_some(value)
}

impl Retirement {
    fn hidden(&self, base: &Path) -> PathBuf {
        base.join(format!("{PREFIX}{}-{}-{}", self.item, self.asset, self.nonce.simple()))
    }

    fn quarantine_proves_commit(&self, base: &Path) -> bool {
        workshop_ownership::receipt_generation(&self.hidden(base), &self.item)
            .ok().flatten() == Some(self.generation)
    }

    fn write(&self, cache: &Path) -> Result<(), String> {
        let temp = cache.join(format!("{}.tmp", Uuid::new_v4().simple()));
        let data = serde_json::to_vec(self).map_err(|_| UNAVAILABLE)?;
        let output = path(cache, &self.asset);
        let write = || -> io::Result<()> {
            let mut file = OpenOptions::new().create_new(true).write(true).open(&temp)?;
            file.write_all(&data)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&temp, output)
        };
        if write().is_err() {
            let _ = fs::remove_file(temp);
            return Err(UNAVAILABLE.into());
        }
        Ok(())
    }

    pub(super) fn begin(cache: &Path, asset: &str, item: &str, target: &Path) -> Result<Self, String> {
        if !uuid(asset) || !wallpaper_catalog::valid_id(item) {
            return Err(UNAVAILABLE.into());
        }
        let generation = workshop_ownership::current_generation(target, item)?.ok_or(UNAVAILABLE)?;
        let existing = path(cache, asset);
        match fs::symlink_metadata(&existing) {
            Ok(_) => {
                return read(cache, asset)
                    .filter(|value| !value.committed && value.item == item && value.generation == generation)
                    .ok_or_else(|| UNAVAILABLE.into());
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(_) => return Err(UNAVAILABLE.into()),
        }
        let value = Self { asset: asset.into(), item: item.into(), generation, nonce: Uuid::new_v4(), committed: false };
        value.write(cache)?;
        Ok(value)
    }

    /// Called after the prepared token is consumed, under the managed-media lock.
    pub(super) fn hide(
        self, cache: &Path, base: &Path, target: &Path,
        unlink: impl FnMut(&Path) -> io::Result<()>,
    ) -> Result<RemovalOutcome, String> {
        fs::rename(target, self.hidden(base)).map_err(|_| UNAVAILABLE)?;
        // The rename is the irrevocable operation. Keep its positive evidence
        // even if persisting completion or cleaning files now fails.
        Ok(self.finalize(cache, base, unlink))
    }

    fn finalize(mut self, cache: &Path, base: &Path, unlink: impl FnMut(&Path) -> io::Result<()>) -> RemovalOutcome {
        if !self.quarantine_proves_commit(base) {
            return RemovalOutcome::CleanupPending;
        }
        if !self.committed {
            self.committed = true;
            if self.write(cache).is_err() { return RemovalOutcome::CleanupPending; }
        }
        if finish_hidden(&self.hidden(base), &self.item, unlink).is_ok() {
            RemovalOutcome::Removed
        } else {
            RemovalOutcome::CleanupPending
        }
    }
}

/// A pending record cannot mask a working wallpaper before the atomic rename.
/// After a restart, the matching quarantined receipt is enough even if cleanup
/// did not yet write the durable committed record.
pub(crate) fn blocks(cache: &Path, asset: &str) -> bool {
    let Some(value) = read(cache, asset) else { return false; };
    value.committed || wallpaper_catalog::managed_workshop(cache)
        .is_ok_and(|base| value.quarantine_proves_commit(&base))
}

pub(crate) fn orphaned(cache: &Path, asset: &str) -> bool {
    let Some(value) = read(cache, asset) else { return false; };
    let missing = |path: &Path| fs::symlink_metadata(path).is_err_and(|error| error.kind() == io::ErrorKind::NotFound);
    let managed = cache.join("workshop-downloads");
    missing(&value.hidden(&managed)) && ["asset", "scene", "video_ref", "workshop_ref"]
        .iter().all(|extension| missing(&cache.join(format!("{asset}.{extension}"))))
}

pub(super) fn retry(cache: &Path, base: &Path, name: &str) {
    let Some((_, rest)) = name.strip_prefix(PREFIX).and_then(|value| value.split_once('-')) else { return; };
    let Some((asset, _)) = rest.split_once('-') else { return; };
    let Some(value) = read(cache, asset) else { return; };
    if value.hidden(base).file_name().and_then(|name| name.to_str()) != Some(name) { return; }
    let _ = value.finalize(cache, base, |file| fs::remove_file(file));
}
#[cfg(test)]
mod tests {
    use super::*;

    struct Scratch(PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    #[test]
    fn only_a_proven_quarantine_retires_the_selected_cache_across_restart() {
        let scratch = Scratch(std::env::temp_dir().join(format!("sombra-retirement-{}", Uuid::new_v4())));
        fs::create_dir(&scratch.0).unwrap();
        let cache = scratch.0.canonicalize().unwrap();
        let base = wallpaper_catalog::managed_workshop(&cache).unwrap();
        let item = "51";
        let target = base.join(item);
        fs::create_dir(&target).unwrap();
        fs::write(target.join("poster.png"), b"owned fixture").unwrap();
        workshop_ownership::mark_published(&target, item).unwrap();

        let asset = "a".repeat(32);
        let fresh = "b".repeat(32);
        let cached = cache.join(format!("{asset}.asset"));
        let scene = cache.join(format!("{asset}.scene"));
        let other = cache.join(format!("{fresh}.asset"));
        for file in [&cached, &other] {
            fs::write(file, b"\x89PNG\r\n\x1a\nfixture").unwrap();
        }
        fs::write(&scene, b"test archive path").unwrap();
        let pending = Retirement::begin(&cache, &asset, item, &target).unwrap();

        // Pending record is durable, but a crash/cancel before rename must not
        // change the selected cache. A missing pathname alone proves nothing.
        assert!(!blocks(&cache, &asset));
        assert!(wallpapers::read_cached_asset(&cached).is_ok());
        assert_eq!(wallpapers::scene_asset_path(&cache, &asset).unwrap(), scene);
        let misplaced = base.join(".private-test-other-place");
        fs::rename(&target, &misplaced).unwrap();
        assert!(!blocks(&cache, &asset));
        fs::rename(&misplaced, &target).unwrap();

        let hidden = pending.hidden(&base);
        fs::create_dir(&hidden).unwrap();
        fs::write(hidden.join("poster.png"), b"unrelated copy").unwrap();
        workshop_ownership::mark_published(&hidden, item).unwrap();
        assert!(!blocks(&cache, &asset), "an unrelated generation cannot activate the marker");
        fs::remove_dir_all(&hidden).unwrap();

        // Stand in for a process restart after rename but before the completion
        // write. All checks now use fresh reads, not the held transaction object.
        fs::rename(&target, &hidden).unwrap();
        assert!(!read(&cache, &asset).unwrap().committed);
        assert!(blocks(&cache, &asset));
        assert!(wallpapers::read_cached_asset(&cached).is_err());
        assert!(wallpapers::scene_asset_path(&cache, &asset).is_err());
        assert!(wallpapers::read_cached_asset(&other).is_ok());
        assert!(!orphaned(&cache, &asset));

        crate::workshop_removal::retry_pending(&cache);
        assert!(read(&cache, &asset).unwrap().committed);
        assert!(!hidden.exists());
        assert!(blocks(&cache, &asset), "confirmed proof survives quarantine cleanup");
        assert!(!blocks(&cache, &fresh), "a newer private UUID is never masked");
        assert!(!orphaned(&cache, &asset), "a persisted payload still needs the notice");
        fs::remove_file(cached).unwrap();
        fs::remove_file(scene).unwrap();
        assert!(orphaned(&cache, &asset));
    }
}
