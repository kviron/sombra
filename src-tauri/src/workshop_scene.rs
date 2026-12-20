//! Indexed read-only access to ordinary unencrypted scene data from an authorized file handle.
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    fs::File,
    io::{BufReader, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex},
    time::{Duration, Instant},
};
use tauri::ipc::Response;

pub(crate) const MIME: &str = "application/x-sombra-workshop-scene";
const MAX_ENTRIES: usize = 1024;
const MAX_NAME: usize = 512;
const MAX_ALIGNMENT: u64 = 4096;
const MAX_SCENE_JSON: u64 = 1024 * 1024;
const MAX_RESOURCE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_TRANSFER_BYTES: u64 = 384 * 1024 * 1024;
const MAX_REQUESTS: usize = 4096;
const MAX_OPEN_SCENES: usize = 6;
const INVALID: &str = "Сцена недоступна или её пакет не поддерживается.";

fn magic(head: &[u8]) -> bool {
    head.get(..4) == Some(&8_u32.to_le_bytes())
        && head.get(4..8) == Some(b"PKGV")
        && head
            .get(8..12)
            .is_some_and(|version| version.iter().all(u8::is_ascii_digit))
}

/// Prefer the manifest's supported package. Some genuine Workshop manifests
/// name scene.json even when the item was shipped in canonical scene.pkg.
pub(crate) fn project_package(dir: &Path, declared: Option<&str>) -> Option<PathBuf> {
    declared.and_then(|name| probe(dir, name)).or_else(|| {
        matches!(declared, None | Some("scene.json"))
            .then(|| probe(dir, "scene.pkg"))
            .flatten()
    })
}

pub(crate) fn probe(dir: &Path, name: &str) -> Option<PathBuf> {
    if !crate::wallpapers::direct_file(name)
        || !name
            .rsplit_once('.')
            .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("pkg"))
    {
        return None;
    }
    let path = dir.join(name);
    let mut file = crate::workshop_file::open(&path).ok()?;
    let mut head = [0; 12];
    file.read_exact(&mut head).ok()?;
    magic(&head).then_some(path)
}

type Entries = BTreeMap<String, (u64, u64)>;

pub(crate) struct DiskScene {
    file: BufReader<File>,
    len: u64,
    entries: Entries,
    remaining: u64,
    requests: usize,
}

impl DiskScene {
    pub(crate) fn open(path: &Path) -> Result<Self, String> {
        Self::from_handle(crate::workshop_file::open(path)?)
    }

    pub(crate) fn from_handle(handle: File) -> Result<Self, String> {
        let len = handle.metadata().map_err(|_| INVALID)?.len();
        let mut file = BufReader::new(handle);
        let (entries, len) = check_layout(&mut file, len).ok_or(INVALID)?;
        Ok(Self {
            file,
            len,
            entries,
            remaining: MAX_TRANSFER_BYTES,
            requests: MAX_REQUESTS,
        })
    }

    /// Keep a private indexed source after a catalog switch without using a full-file heap buffer.
    pub(crate) fn extent(&self) -> u64 {
        self.len
    }

    pub(crate) fn copy_into(
        mut self,
        dst: &mut File,
        canceled: impl Fn() -> bool,
    ) -> std::io::Result<()> {
        self.file.seek(SeekFrom::Start(0))?;
        let mut bytes = vec![0_u8; 256 * 1024];
        let mut remaining = self.len;
        while remaining != 0 {
            if canceled() {
                return Err(std::io::ErrorKind::Interrupted.into());
            }
            let size = remaining.min(bytes.len() as u64) as usize;
            self.file.read_exact(&mut bytes[..size])?;
            dst.write_all(&bytes[..size])?;
            remaining -= size as u64;
        }
        Ok(())
    }

    fn read_entry(&mut self, name: &str) -> Result<Vec<u8>, String> {
        if !valid_name(name) || self.requests == 0 {
            return Err(INVALID.into());
        }
        self.requests -= 1;
        let key = name.to_ascii_lowercase();
        let Some(&(offset, size)) = self.entries.get(&key) else {
            return Ok(Vec::new());
        };
        if size > MAX_RESOURCE_BYTES || size > self.remaining {
            return Err(INVALID.into());
        }
        self.remaining -= size;
        let mut bytes = vec![0_u8; size as usize];
        self.file
            .seek(SeekFrom::Start(offset))
            .map_err(|_| INVALID)?;
        self.file.read_exact(&mut bytes).map_err(|_| INVALID)?;
        Ok(bytes)
    }
}

/// Keep old cached small scenes readable without treating other bytes as scene assets.
pub(crate) fn is_package(bytes: &[u8]) -> bool {
    check_layout(&mut std::io::Cursor::new(bytes), bytes.len() as u64).is_some()
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_NAME
        && !name.contains(['\\', ':'])
        && !name.chars().any(char::is_control)
        && !name
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
}

fn check_layout(reader: &mut (impl Read + Seek), len: u64) -> Option<(Entries, u64)> {
    let mut head = [0; 12];
    reader.read_exact(&mut head).ok()?;
    if !magic(&head) {
        return None;
    }
    let count = u32_at(reader)? as usize;
    if !(1..=MAX_ENTRIES).contains(&count) {
        return None;
    }
    let mut names = BTreeSet::new();
    let mut entries = BTreeMap::new();
    let mut ranges = Vec::with_capacity(count);
    let mut json = None;
    for _ in 0..count {
        let length = u32_at(reader)? as usize;
        if !(1..=MAX_NAME).contains(&length) {
            return None;
        }
        let mut bytes = [0; MAX_NAME];
        reader.read_exact(&mut bytes[..length]).ok()?;
        let name = std::str::from_utf8(&bytes[..length]).ok()?;
        if !valid_name(name) || !names.insert(name.to_ascii_lowercase()) {
            return None;
        }
        let offset = u32_at(reader)? as u64;
        let size = u32_at(reader)? as u64;
        let end = offset.checked_add(size)?;
        if name == "scene.json" {
            if !(1..=MAX_SCENE_JSON).contains(&size) {
                return None;
            }
            json = Some((offset, size));
        }
        entries.insert(name.to_ascii_lowercase(), (offset, size));
        ranges.push((offset, end));
    }
    let base = reader.stream_position().ok()?;
    let data_size = len.checked_sub(base)?;
    ranges.sort_unstable();
    if ranges.iter().any(|&(_, end)| end > data_size) || ranges.windows(2).any(|p| p[0].1 > p[1].0)
    {
        return None;
    }
    // Real packages pack entries sequentially (allow small alignment); avoid expanding
    // unrelated sparse holes when copying to the private cache.
    let mut previous_end = 0;
    for &(start, end) in &ranges {
        if start.saturating_sub(previous_end) > MAX_ALIGNMENT {
            return None;
        }
        previous_end = end;
    }
    let (offset, size) = json?;
    reader
        .seek(SeekFrom::Start(base.checked_add(offset)?))
        .ok()?;
    let mut data = vec![0_u8; size as usize];
    reader.read_exact(&mut data).ok()?;
    let value: serde_json::Value = serde_json::from_slice(&data).ok()?;
    // The bounded, depth-checked JSON parse above is the admission budget.
    // Object count alone is not a measure of renderer cost or package validity.
    value.get("objects")?.as_array()?;
    for (offset, _) in entries.values_mut() {
        *offset = base.checked_add(*offset)?;
    }
    Some((
        entries,
        base.checked_add(ranges.iter().map(|(_, end)| *end).max()?)?,
    ))
}

fn u32_at(reader: &mut impl Read) -> Option<u32> {
    let mut bytes = [0; 4];
    reader.read_exact(&mut bytes).ok()?;
    Some(u32::from_le_bytes(bytes))
}

struct Lease {
    file: Arc<Mutex<DiskScene>>,
    seen: Instant,
}
type OpenScenes = HashMap<String, Lease>;
static OPEN_SCENES: LazyLock<Mutex<OpenScenes>> = LazyLock::new(|| Mutex::new(HashMap::new()));
const IDLE_LEASE: Duration = Duration::from_secs(120);

fn expire(scenes: &mut OpenScenes, now: Instant) {
    scenes.retain(|_, lease| now.saturating_duration_since(lease.seen) < IDLE_LEASE);
}

fn scene_lease(token: &str) -> Result<Arc<Mutex<DiskScene>>, String> {
    let now = Instant::now();
    let mut scenes = OPEN_SCENES.lock().map_err(|_| INVALID)?;
    expire(&mut scenes, now);
    let lease = scenes.get_mut(token).ok_or(INVALID)?;
    lease.seen = now;
    Ok(lease.file.clone())
}

#[tauri::command]
pub async fn open_wallpaper_scene(
    window: tauri::WebviewWindow,
    id: String,
) -> Result<String, String> {
    let root = crate::wallpapers::root(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = crate::wallpapers::scene_asset_path(&root, &id)?;
        let scene = DiskScene::from_handle(crate::workshop_file::open_cached_asset(&path)?)?;
        let mut scenes = OPEN_SCENES.lock().map_err(|_| INVALID)?;
        let now = Instant::now();
        expire(&mut scenes, now);
        if scenes.len() >= MAX_OPEN_SCENES {
            return Err(INVALID.into());
        }
        let token = uuid::Uuid::new_v4().simple().to_string();
        scenes.insert(
            token.clone(),
            Lease {
                file: Arc::new(Mutex::new(scene)),
                seen: now,
            },
        );
        Ok(token)
    })
    .await
    .map_err(|_| INVALID)?
}

#[tauri::command]
pub async fn read_wallpaper_scene_entry(
    window: tauri::WebviewWindow,
    token: String,
    name: String,
) -> Result<Response, String> {
    if window.label() != "main" || token.len() != 32 || !valid_name(&name) {
        return Err(INVALID.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let file = scene_lease(&token)?;
        let bytes = file.try_lock().map_err(|_| INVALID)?.read_entry(&name)?;
        Ok(Response::new(bytes))
    })
    .await
    .map_err(|_| INVALID)?
}

#[tauri::command]
pub fn keep_wallpaper_scene(window: tauri::WebviewWindow, token: String) -> Result<(), String> {
    if window.label() != "main" || token.len() != 32 {
        return Err(INVALID.into());
    }
    scene_lease(&token).map(|_| ())
}

#[tauri::command]
pub fn release_wallpaper_scene(window: tauri::WebviewWindow, token: String) -> Result<(), String> {
    if window.label() != "main" || token.len() != 32 {
        return Err(INVALID.into());
    }
    OPEN_SCENES.lock().map_err(|_| INVALID)?.remove(&token);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn scene(name: &str, count: u32) -> Vec<u8> {
        let json = br#"{"objects":[{"id":1,"particle":"assets/particles.json"}]}"#;
        package(name, count, json)
    }

    fn package(name: &str, count: u32, json: &[u8]) -> Vec<u8> {
        let mut bytes = vec![];
        bytes.extend(8_u32.to_le_bytes());
        bytes.extend(b"PKGV0012");
        bytes.extend(count.to_le_bytes());
        bytes.extend((name.len() as u32).to_le_bytes());
        bytes.extend(name.as_bytes());
        bytes.extend(0_u32.to_le_bytes());
        bytes.extend((json.len() as u32).to_le_bytes());
        bytes.extend_from_slice(json);
        bytes
    }

    #[test]
    fn checks_scene_shape_without_an_object_count_cutoff() {
        let objects: Vec<_> = (1..=271)
            .map(|id| serde_json::json!({"id": id, "particle": "particles/evidence.json"}))
            .collect();
        let complex = serde_json::to_vec(&serde_json::json!({"objects": objects})).unwrap();
        assert!(is_package(&package("scene.json", 1, &complex)));
        assert!(!is_package(&package("scene.json", 1, br#"{"objects":false}"#)));
        let oversized = vec![b' '; MAX_SCENE_JSON as usize + 1];
        assert!(!is_package(&package("scene.json", 1, &oversized)));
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
        assert_eq!(
            DiskScene::open(&path)
                .unwrap()
                .read_entry("scene.json")
                .unwrap(),
            br#"{"objects":[{"id":1,"particle":"assets/particles.json"}]}"#
        );
        assert_eq!(
            project_package(&base, Some("scene.json")).as_deref(),
            Some(path.as_path())
        );
        let asset =
            crate::wallpapers::save_scene(&base, DiskScene::open(&path).unwrap(), None).unwrap();
        let data = serde_json::to_value(asset).unwrap();
        assert_eq!(data["mime"], MIME);
        let cached = base.join(format!("{}.scene", data["id"].as_str().unwrap()));
        assert_eq!(fs::read(&cached).unwrap(), valid);
        let mut playing =
            DiskScene::from_handle(crate::workshop_file::open_cached_asset(&cached).unwrap())
                .unwrap();
        fs::remove_file(&cached).unwrap();
        assert!(!playing.read_entry("scene.json").unwrap().is_empty());
        drop(playing);
        assert!(probe(&base, "../scene.pkg").is_none());
        let link = base.join("alias.pkg");
        fs::hard_link(&path, &link).unwrap();
        assert!(probe(&base, "alias.pkg").is_none());
        assert!(DiskScene::open(&path).is_err());
        // Indices may legally ignore trailing data; it is never amplified into the private cache.
        let legacy = base.join("trailing.pkg");
        let mut extra = valid.clone();
        extra.extend(vec![3_u8; 5000]);
        fs::write(&legacy, extra).unwrap();
        let mut target = File::create(base.join("partial")).unwrap();
        assert_eq!(
            DiskScene::open(&legacy).unwrap().extent(),
            valid.len() as u64
        );
        assert!(DiskScene::open(&legacy)
            .unwrap()
            .copy_into(&mut target, || true)
            .is_err());
        assert_eq!(target.metadata().unwrap().len(), 0);
        DiskScene::open(&legacy)
            .unwrap()
            .copy_into(&mut target, || false)
            .unwrap();
        assert_eq!(target.metadata().unwrap().len(), valid.len() as u64);
        drop(target);

        let now = Instant::now();
        let scene = Arc::new(Mutex::new(DiskScene::open(&legacy).unwrap()));
        let mut tickets = HashMap::from([
            (
                "abandoned".into(),
                Lease {
                    file: scene.clone(),
                    seen: now - IDLE_LEASE,
                },
            ),
            (
                "held".into(),
                Lease {
                    file: scene,
                    seen: now - Duration::from_secs(20),
                },
            ),
        ]);
        expire(&mut tickets, now);
        assert!(!tickets.contains_key("abandoned"));
        assert!(tickets.contains_key("held"));
        drop(tickets);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    #[ignore = "writes two original indexed real-texture packages (about 262 MiB) to a temporary directory"]
    fn indexes_and_reads_resources_from_sixty_and_two_hundred_mib_packages() {
        use std::io::Write;
        struct Meter {
            file: File,
            bytes: usize,
        }
        impl Read for Meter {
            fn read(&mut self, data: &mut [u8]) -> std::io::Result<usize> {
                let read = self.file.read(data)?;
                self.bytes += read;
                Ok(read)
            }
        }
        impl Seek for Meter {
            fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
                self.file.seek(pos)
            }
        }
        let tmp =
            std::env::temp_dir().join(format!("sombra-large-scenes-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&tmp).unwrap();
        let base = tmp.canonicalize().unwrap();
        for (variants, min_mib) in [(3_u32, 60), (10_u32, 200)] {
            let path = base.join("scene.pkg");
            let mut writer = File::create(&path).unwrap();
            let text = br#"{"objects":[{"id":1,"image":"models/background.json"}]}"#;
            let model = br#"{"material":"materials/background.json"}"#;
            let material = br#"{"passes":[{"shader":"genericimage2","textures":["variant-0"]}]}"#;
            let words = |ns: &[u32]| ns.iter().flat_map(|n| n.to_le_bytes()).collect::<Vec<_>>();
            let width = 3072;
            let height = 1728;
            let pixels = width * height * 4;
            let mut tex = b"TEXV0005\0TEXI0001\0".to_vec();
            tex.extend(words(&[0, 0, width, height, width, height, 0]));
            tex.extend(b"TEXB0003\0");
            tex.extend(words(&[1, u32::MAX, 1, width, height, 0, pixels, pixels]));
            let tex_len = tex.len() as u32 + pixels;
            writer.write_all(&words(&[8])).unwrap();
            writer.write_all(b"PKGV0012").unwrap();
            writer.write_all(&words(&[3 + variants])).unwrap();
            let mut pos = 0;
            let text_entries: [(&str, &[u8]); 3] = [
                ("scene.json", text),
                ("models/background.json", model),
                ("materials/background.json", material),
            ];
            for (name, data) in text_entries {
                writer.write_all(&words(&[name.len() as u32])).unwrap();
                writer.write_all(name.as_bytes()).unwrap();
                writer.write_all(&words(&[pos, data.len() as u32])).unwrap();
                pos += data.len() as u32;
            }
            for index in 0..variants {
                let name = format!("materials/variant-{index}.tex");
                writer.write_all(&words(&[name.len() as u32])).unwrap();
                writer.write_all(name.as_bytes()).unwrap();
                writer.write_all(&words(&[pos, tex_len])).unwrap();
                pos += tex_len;
            }
            for (_, data) in text_entries {
                writer.write_all(data).unwrap();
            }
            let mut row = vec![0_u8; width as usize * 4];
            for index in 0..variants {
                writer.write_all(&tex).unwrap();
                for y in 0..height {
                    for (x, pixel) in row.chunks_exact_mut(4).enumerate() {
                        pixel.copy_from_slice(&[
                            (x / 32) as u8,
                            (y / 16) as u8,
                            index as u8 + 81,
                            255,
                        ]);
                    }
                    writer.write_all(&row).unwrap();
                }
            }
            drop(writer);
            let len = fs::metadata(&path).unwrap().len();
            assert!(len >= min_mib * 1024 * 1024);
            let mut measured = Meter {
                file: File::open(&path).unwrap(),
                bytes: 0,
            };
            let (index, extent) = check_layout(&mut measured, len).unwrap();
            assert_eq!(extent, len);
            assert_eq!(index.len(), 3 + variants as usize);
            assert!(
                measured.bytes < 1024,
                "only index/scene json read, got {}",
                measured.bytes
            );
            drop(measured);
            let mut scene = DiskScene::open(&path).unwrap();
            assert_eq!(scene.read_entry("scene.json").unwrap(), text);
            let image = scene.read_entry("materials/variant-0.tex").unwrap();
            assert_eq!(image.len(), tex_len as usize);
            assert_eq!(&image[..tex.len()], tex.as_slice());
            assert_eq!(
                scene.remaining,
                MAX_TRANSFER_BYTES - text.len() as u64 - tex_len as u64
            );
            assert!(scene.read_entry("missing.tex").unwrap().is_empty());
            drop(scene);
            fs::remove_file(path).unwrap();
        }
        fs::remove_dir(base).unwrap();
    }
}
