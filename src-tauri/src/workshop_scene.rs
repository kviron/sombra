//! Accepts only direct, bounded unencrypted package input. Never extracts entries or opens
//! any path named inside the package. The browser renderer owns decoding/rendering.
use std::{
    io::{Read, Seek, SeekFrom},
    path::Path,
};

pub(crate) const MIME: &str = "application/x-sombra-workshop-scene";
const MAX_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ENTRIES: usize = 1024;
const MAX_SCENE_JSON: usize = 1024 * 1024;
const INVALID: &str = "Сцена недоступна или её пакет не поддерживается.";

fn magic(head: &[u8]) -> bool {
    head.get(..4) == Some(&8_u32.to_le_bytes())
        && head.get(4..8) == Some(b"PKGV")
        && head
            .get(8..12)
            .is_some_and(|version| version.iter().all(u8::is_ascii_digit))
}

pub(crate) fn probe(dir: &Path, name: &str) -> Option<std::path::PathBuf> {
    if !crate::wallpapers::direct_file(name)
        || !name
            .rsplit_once('.')
            .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("pkg"))
    {
        return None;
    }
    let path = dir.join(name);
    let mut file = crate::workshop_file::open(&path).ok()?;
    if !(16..=MAX_BYTES).contains(&file.metadata().ok()?.len()) {
        return None;
    }
    let mut head = [0; 12];
    file.read_exact(&mut head).ok()?;
    magic(&head).then_some(path)
}

pub(crate) fn read(path: &Path) -> Result<Vec<u8>, String> {
    let file = crate::workshop_file::open(path)?;
    if !(16..=MAX_BYTES).contains(&file.metadata().map_err(|_| INVALID)?.len()) {
        return Err(INVALID.into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| INVALID)?;
    if !is_package(&bytes) {
        return Err(INVALID.into());
    }
    Ok(bytes)
}

pub(crate) fn is_package(bytes: &[u8]) -> bool {
    check_layout(bytes).is_some()
}

fn check_layout(bytes: &[u8]) -> Option<()> {
    if bytes.len() as u64 > MAX_BYTES || !magic(bytes) {
        return None;
    }
    let mut cursor = std::io::Cursor::new(bytes);
    cursor.seek(SeekFrom::Start(12)).ok()?;
    let count = u32_at(&mut cursor)?;
    if !(1..=MAX_ENTRIES).contains(&count) {
        return None;
    }
    let mut names = std::collections::BTreeSet::new();
    let mut items = Vec::with_capacity(count);
    let mut scene = None;
    for _ in 0..count {
        let length = u32_at(&mut cursor)?;
        if !(1..=512).contains(&length) {
            return None;
        }
        let start = usize::try_from(cursor.position()).ok()?;
        let name = std::str::from_utf8(bytes.get(start..start.checked_add(length)?)?).ok()?;
        if name.contains(['\\', ':'])
            || name.chars().any(char::is_control)
            || name
                .split('/')
                .any(|part| part.is_empty() || part == "." || part == "..")
            || !names.insert(name.to_ascii_lowercase())
        {
            return None;
        }
        cursor.seek(SeekFrom::Current(length as i64)).ok()?;
        let offset = u32_at(&mut cursor)?;
        let size = u32_at(&mut cursor)?;
        let end = offset.checked_add(size)?;
        if name == "scene.json" {
            if !(1..=MAX_SCENE_JSON).contains(&size) {
                return None;
            }
            scene = Some((offset, end));
        }
        items.push((offset, end));
    }
    let base = usize::try_from(cursor.position()).ok()?;
    let size = bytes.len().checked_sub(base)?;
    items.sort_unstable();
    if items.iter().any(|&(_, end)| end > size) || items.windows(2).any(|p| p[0].1 > p[1].0) {
        return None;
    }
    let (start, end) = scene?;
    let json: serde_json::Value =
        serde_json::from_slice(bytes.get(base.checked_add(start)?..base.checked_add(end)?)?)
            .ok()?;
    (json.get("objects")?.as_array()?.len() <= 256).then_some(())
}

fn u32_at(cursor: &mut std::io::Cursor<&[u8]>) -> Option<usize> {
    let mut bytes = [0; 4];
    cursor.read_exact(&mut bytes).ok()?;
    usize::try_from(u32::from_le_bytes(bytes)).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn scene(name: &str, count: u32) -> Vec<u8> {
        let json = br#"{"objects":[{"id":1,"particle":"assets/particles.json"}]}"#;
        let mut bytes = vec![];
        bytes.extend(8_u32.to_le_bytes());
        bytes.extend(b"PKGV0012");
        bytes.extend(count.to_le_bytes());
        bytes.extend((name.len() as u32).to_le_bytes());
        bytes.extend(name.as_bytes());
        bytes.extend(0_u32.to_le_bytes());
        bytes.extend((json.len() as u32).to_le_bytes());
        bytes.extend(json);
        bytes
    }

    #[test]
    fn scenes_are_bounded_data_not_file_operations() {
        let valid = scene("scene.json", 1);
        assert!(is_package(&valid));
        assert!(!is_package(&scene("../scene.json", 1)));
        assert!(!is_package(&scene("scene.json", 1025)));
        assert!(!is_package(&valid[..valid.len() - 1]));
        // An empty secondary entry must still name a position inside the data region.
        let table_end = 16 + 4 + "scene.json".len() + 8;
        let with_empty = |offset: u32| {
            let mut bytes = valid[..table_end].to_vec();
            bytes[12..16].copy_from_slice(&2_u32.to_le_bytes());
            bytes.extend(5_u32.to_le_bytes());
            bytes.extend(b"empty");
            bytes.extend(offset.to_le_bytes());
            bytes.extend(0_u32.to_le_bytes());
            bytes.extend(&valid[table_end..]);
            bytes
        };
        assert!(is_package(&with_empty(0)));
        assert!(!is_package(&with_empty(u32::MAX)));
        let tmp = std::env::temp_dir().join(format!("sombra-scene-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        let base = tmp.canonicalize().unwrap();
        let path = base.join("scene.pkg");
        fs::write(&path, &valid).unwrap();
        assert_eq!(probe(&base, "scene.pkg"), Some(path.clone()));
        assert_eq!(read(&path).unwrap(), valid);
        let asset = crate::wallpapers::save_scene(&base, &valid).unwrap();
        let data = serde_json::to_value(asset).unwrap();
        assert_eq!(data["mime"], MIME);
        let cached = base.join(format!("{}.asset", data["id"].as_str().unwrap()));
        assert_eq!(
            crate::wallpapers::read_cached_asset(&cached).unwrap(),
            valid
        );
        assert!(probe(&base, "../scene.pkg").is_none());
        let link = base.join("alias.pkg");
        fs::hard_link(&path, &link).unwrap();
        assert!(probe(&base, "alias.pkg").is_none());
        assert!(read(&path).is_err());
        fs::remove_dir_all(base).unwrap();
    }
}
