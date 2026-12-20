//! Durable native binding for a cached Workshop selection. An item ID and slot
//! are lookup coordinates, not proof that the same download still occupies them.
use crate::{wallpaper_catalog, workshop_file, workshop_ownership};
use std::path::{Path, PathBuf};

const INVALID: &str = "Копия Workshop изменилась или недоступна.";
pub(crate) const MAX_BYTES: u64 = 512;

#[derive(Clone, Debug)]
pub(crate) struct Reference {
    pub(crate) item: String,
    replacement: bool,
    kind: Binding,
}

#[derive(Clone, Debug)]
enum Binding {
    Historic,
    Current { generation: Option<uuid::Uuid>, video: Option<workshop_file::VideoIdentity> },
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Stored {
    version: u8,
    item: String,
    replacement: bool,
    generation: Option<uuid::Uuid>,
    video: Option<workshop_file::VideoIdentity>,
}

fn generation(cache: &Path, item: &str, replacement: bool) -> Result<Option<uuid::Uuid>, String> {
    let dir = wallpaper_catalog::workshop_slot(cache, item, replacement).ok_or(INVALID)?;
    workshop_ownership::current_generation(&dir, item)
}

impl Reference {
    pub(crate) fn decode(bytes: &[u8], stream: bool) -> Result<Self, String> {
        if let Ok(value) = serde_json::from_slice::<Stored>(bytes) {
            if value.version != 2 || !wallpaper_catalog::valid_id(&value.item)
                || value.generation.is_some_and(|generation| generation.get_version_num() != 4)
                || stream != value.video.is_some()
                || (!stream && value.generation.is_none())
            {
                return Err(INVALID.into());
            }
            return Ok(Self {
                item: value.item,
                replacement: value.replacement,
                kind: Binding::Current { generation: value.generation, video: value.video },
            });
        }
        let text = std::str::from_utf8(bytes).map_err(|_| INVALID)?;
        let replacement = text.starts_with("retry:");
        let item = text.strip_prefix("retry:").or_else(|| text.strip_prefix("original:")).unwrap_or(text);
        if !wallpaper_catalog::valid_id(item) { return Err(INVALID.into()); }
        Ok(Self { item: item.into(), replacement, kind: Binding::Historic })
    }

    pub(crate) fn copied(cache: &Path, item: &str, replacement: bool) -> Result<Vec<u8>, String> {
        let path = wallpaper_catalog::workshop_slot(cache, item, replacement).ok_or(INVALID)?;
        let generation = workshop_ownership::current_generation(&path, item)?;
        if let Some(generation) = generation {
            return serde_json::to_vec(&Stored {
                version: 2, item: item.into(), replacement, generation: Some(generation), video: None,
            }).map_err(|_| INVALID.into());
        }
        // V1 receipt recognition is upstream of copying. Do not put an origin on
        // a folder that lost its already-validated receipt; never upgrade it in place.
        if !crate::workshop_retry::confirmed_copy(&path, item) { return Err(INVALID.into()); }
        Ok(format!("{}:{item}", if replacement { "retry" } else { "original" }).into_bytes())
    }

    pub(crate) fn streaming(cache: &Path, item: &str, replacement: bool, path: &Path) -> Result<Vec<u8>, String> {
        let generation = generation(cache, item, replacement)?;
        let video = workshop_file::video_identity(path)?;
        serde_json::to_vec(&Stored {
            version: 2, item: item.into(), replacement, generation, video: Some(video),
        }).map_err(|_| INVALID.into())
    }

    pub(crate) fn matches_owned_copy(&self, cache: &Path, item: &str, replacement: bool) -> bool {
        if self.item != item || self.replacement != replacement { return false; }
        match self.kind {
            // An owned stream binds both the receipt and the selected physical
            // file. Unchanged names and receipt alone do not authorize retirement.
            Binding::Current { generation: Some(_), video: Some(_) } =>
                self.resolve_video(cache).is_ok(),
            Binding::Current { generation: Some(expected), video: None } =>
                generation(cache, item, replacement).ok().flatten() == Some(expected),
            _ => false,
        }
    }

    /// Historic streams can still play from their original slot while it has
    /// an older receipt-backed copy, but never a new or unmarked source. All new
    /// streams are also pinned to the exact media file, including unstamped ones.
    pub(crate) fn resolve_video(&self, cache: &Path) -> Result<PathBuf, String> {
        let actual = generation(cache, &self.item, self.replacement)?;
        let (file, _) = wallpaper_catalog::referenced_large_video(cache, &self.item, self.replacement)
            .ok_or(INVALID)?;
        match self.kind {
            Binding::Historic if actual.is_none() && file.parent().is_some_and(|parent|
                crate::workshop_retry::confirmed_copy(parent, &self.item)) => Ok(file),
            Binding::Current { generation, video: Some(expected) }
                if generation == actual && workshop_file::video_identity(&file).ok() == Some(expected) => Ok(file),
            _ => Err(INVALID.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{wallpapers, workshop_retry};
    use std::fs;

    struct Scratch(PathBuf);
    impl Scratch {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("sombra-source-generation-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path.canonicalize().unwrap())
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    fn set_up() -> (Scratch, PathBuf) {
        let scratch = Scratch::new();
        let base = wallpaper_catalog::managed_workshop(&scratch.0).unwrap();
        (scratch, base)
    }
    fn poster(root: &Path) {
        fs::create_dir(root).unwrap();
        fs::write(root.join("cover.png"), b"\x89PNG\r\n\x1a\ntrace").unwrap();
    }
    fn copy_asset(cache: &Path, id: &str, replacement: bool) -> String {
        let asset = wallpapers::save_bytes(cache, b"\x89PNG\r\n\x1a\ntrace").unwrap();
        let linked = wallpapers::track_workshop_copy(cache, asset, id, replacement).unwrap();
        serde_json::to_value(linked).unwrap()["id"].as_str().unwrap().to_owned()
    }

    #[test]
    fn exact_references_follow_a_valid_rename_but_never_a_republished_or_copied_receipt() {
        let (scratch, base) = set_up();
        let cache = &scratch.0;
        for (replacement, id) in [(false, "51"), (true, "52")] {
            let slot = if replacement { workshop_retry::directory(&base, true).unwrap() } else { base.clone() };
            let target = slot.join(id);
            let stage = slot.join(format!(".stage-{id}"));
            poster(&stage);
            workshop_ownership::mark_published(&stage, id).unwrap();
            let original_generation = workshop_ownership::current_generation(&stage, id).unwrap().unwrap();
            fs::rename(&stage, &target).unwrap();
            assert_eq!(workshop_ownership::current_generation(&target, id).unwrap(), Some(original_generation));
            let original = copy_asset(cache, id, replacement);
            assert!(wallpapers::is_exact_workshop_reference(cache, &original, id, replacement));
            assert!(!wallpapers::is_exact_workshop_reference(cache, &original, id, !replacement));
            let duplicate = cache.join(format!("{original}.video_ref"));
            fs::write(&duplicate, b"invalid").unwrap();
            assert!(!wallpapers::is_exact_workshop_reference(cache, &original, id, replacement));
            fs::remove_file(duplicate).unwrap();

            let retired = slot.join(format!(".retired-{id}"));
            fs::rename(&target, &retired).unwrap();
            poster(&target);
            let receipt = target.join(workshop_ownership::MARKER);
            fs::copy(retired.join(workshop_ownership::MARKER), &receipt).unwrap();
            assert!(!workshop_retry::confirmed_copy(&target, id), "copying a valid receipt does not claim another directory");
            assert!(!wallpapers::is_exact_workshop_reference(cache, &original, id, replacement));
            fs::remove_file(&receipt).unwrap();
            workshop_ownership::mark_published(&target, id).unwrap();
            assert_ne!(workshop_ownership::current_generation(&target, id).unwrap(), Some(original_generation));
            let new = copy_asset(cache, id, replacement);
            assert!(!wallpapers::is_exact_workshop_reference(cache, &original, id, replacement));
            assert!(wallpapers::is_exact_workshop_reference(cache, &new, id, replacement));
            assert!(wallpapers::has_other_workshop_reference(cache, id, Some(&new)).unwrap());
        }
    }

    #[test]
    fn old_receipt_stays_usable_but_does_not_authorize_prepared_deletion() {
        let (scratch, base) = set_up();
        let cache = &scratch.0;
        let target = base.join("51");
        poster(&target);
        let receipt = target.join(workshop_ownership::MARKER);
        let v1 = br#"{"version":1,"item":"51","files":["cover.png"]}"#;
        fs::write(&receipt, v1).unwrap();
        assert!(workshop_retry::confirmed_copy(&target, "51"));
        let asset = copy_asset(cache, "51", false);
        assert!(!wallpapers::is_exact_workshop_reference(cache, &asset, "51", false));
        assert_eq!(fs::read(receipt).unwrap(), v1);
        assert!(wallpapers::has_workshop_reference(cache, "51").unwrap());
    }

    #[cfg(windows)]
    #[test]
    fn old_stream_and_new_pin_cannot_follow_a_regenerated_slot() {
        const ID: &str = "53";
        let (scratch, base) = set_up();
        let cache = &scratch.0;
        let target = base.join(ID);
        let video = target.join("main.mp4");
        let populate = || {
            fs::create_dir(&target).unwrap();
            fs::write(target.join("project.json"), br#"{"type":"video","file":"main.mp4"}"#).unwrap();
            fs::write(&video, b"\0\0\0\x18ftypisom padded test").unwrap();
            fs::OpenOptions::new().write(true).open(&video).unwrap().set_len(wallpapers::FILE_LIMIT + 10).unwrap();
        };
        populate();
        let historical = Reference::decode(ID.as_bytes(), true).unwrap();
        assert!(historical.resolve_video(cache).is_err(), "ambiguous legacy unmarked stream needs re-apply");
        let pin = Reference::decode(&Reference::streaming(cache, ID, false, &video).unwrap(), true).unwrap();
        assert_eq!(pin.resolve_video(cache).unwrap(), video);
        fs::rename(&target, base.join(".retired-unmarked")).unwrap();
        populate();
        assert!(pin.resolve_video(cache).is_err(), "new pin cannot switch to another unmarked file");

        fs::write(target.join(workshop_ownership::MARKER),
            br#"{"version":1,"item":"53","files":["main.mp4","project.json"]}"#).unwrap();
        assert_eq!(historical.resolve_video(cache).unwrap(), video, "receipt-backed v1 stays playable");
        fs::rename(&target, base.join(".retired-v1")).unwrap();
        populate();
        workshop_ownership::mark_published(&target, ID).unwrap();
        let first = Reference::decode(&Reference::streaming(cache, ID, false, &video).unwrap(), true).unwrap();
        assert!(historical.resolve_video(cache).is_err());
        assert_eq!(first.resolve_video(cache).unwrap(), video);
        fs::rename(&target, base.join(".retired-v2")).unwrap();
        populate();
        workshop_ownership::mark_published(&target, ID).unwrap();
        assert!(first.resolve_video(cache).is_err(), "same ID, filename and slot are not the same generation");
        let next = Reference::decode(&Reference::streaming(cache, ID, false, &video).unwrap(), true).unwrap();
        assert_eq!(next.resolve_video(cache).unwrap(), video);
        assert!(next.matches_owned_copy(cache, ID, false));

        let unchanged_generation = workshop_ownership::current_generation(&target, ID).unwrap();
        fs::rename(&video, base.join(".previous-video")).unwrap();
        fs::write(&video, b"\0\0\0\x18ftypisom second media fixture").unwrap();
        fs::OpenOptions::new().write(true).open(&video).unwrap().set_len(wallpapers::FILE_LIMIT + 10).unwrap();
        assert_eq!(workshop_ownership::current_generation(&target, ID).unwrap(), unchanged_generation);
        assert!(next.resolve_video(cache).is_err());
        assert!(!next.matches_owned_copy(cache, ID, false), "same-slot file replacement is not the selected stream");
        assert!(Reference::decode(&Reference::streaming(cache, ID, false, &video).unwrap(), true).unwrap()
            .matches_owned_copy(cache, ID, false));
    }
}
