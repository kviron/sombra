//! Package only bounded, explicitly permitted offline inputs; never load the
//! original document as a browser page, start a process, or expose a path by IPC.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;

mod properties;
use std::{collections::HashSet, fs, io::Read, path::{Path, PathBuf}};

pub(crate) const MIME: &str = "application/x-sombra-workshop-web+json";
const MAGIC: &[u8] = b"SOMBRA-WEB/1\n";
const INVALID: &str = "Не удалось прочитать локальный HTML/CSS-проект.";
const RASTER_UNAVAILABLE: &str = "Веб-проект содержит изображение, которое не удалось загрузить в изолированный рендерер.";
// Same bounded asset transport budget as the rest of the app. A Web image
// doesn't have a separate file-size cap; valid 4K rasters share this envelope.
pub(crate) const MAX_BYTES: u64 = crate::wallpapers::FILE_LIMIT;
const MAX_HTML: u64 = 256 * 1024;
const MAX_CSS: u64 = 512 * 1024;
const MAX_RASTER_BYTES: u64 = (MAX_BYTES / 4) * 3; // base64 expands three bytes to four
const MAX_RASTER_EDGE: u32 = 4096;
// Bound aggregate decoded RGBA storage to two maximum-size surfaces.
const MAX_RASTER_PIXELS: u64 = 2 * MAX_RASTER_EDGE as u64 * MAX_RASTER_EDGE as u64;
const MAX_FILES: usize = 96;

#[derive(Serialize)]
struct Package {
    version: u8,
    html: String,
    styles: Vec<Style>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    scripts: Vec<Style>,
    #[serde(skip_serializing_if = "is_false")]
    scripts_unavailable: bool,
    images: Vec<Image>,
    #[serde(skip_serializing_if = "properties::Defaults::is_empty")]
    property_defaults: properties::Defaults,
}
#[derive(Serialize)]
struct Style {
    name: String,
    text: String,
}
#[derive(Serialize)]
struct Image {
    name: String,
    mime: &'static str,
    base64: String,
}

/// Header/type discrimination only. Imported envelopes are made by this module;
/// the offline Web sanitizer revalidates the full structure before rendering.
pub(crate) fn has_package_header(bytes: &[u8]) -> bool {
    bytes.len() as u64 <= MAX_BYTES && bytes.starts_with(MAGIC)
}

fn is_false(value: &bool) -> bool { !*value }

fn extension(name: &str) -> Option<String> { Some(name.rsplit_once('.')?.1.to_ascii_lowercase()) }

fn plain_name(name: &str) -> bool {
    name.len() <= 254
        && name.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && name.as_bytes().last().is_some_and(u8::is_ascii_alphanumeric)
        && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b' ' | b'.' | b'_' | b'-'))
        && crate::wallpapers::direct_file(name)
}

/// A path inside a package is only a resource identifier, never an OS path
/// supplied directly by the browser. No links, roots or parents are accepted.
fn resource_name(path: &Path) -> Option<String> {
    if !crate::workshop_tree::local_name(path) { return None; }
    let segments = path.components().map(|name| {
        let name = name.as_os_str().to_str()?;
        plain_name(name).then_some(name)
    }).collect::<Option<Vec<_>>>()?;
    Some(segments.join("/"))
}

pub(crate) fn candidate(dir: &Path, name: &str) -> Option<PathBuf> {
    if !plain_name(name) || !matches!(extension(name)?.as_str(), "html" | "htm") {
        return None;
    }
    let path = dir.join(name);
    let meta = fs::symlink_metadata(&path).ok()?;
    (meta.is_file() && meta.len() > 0 && meta.len() <= MAX_HTML).then_some(path)
}

fn read_direct(dir: &Path, path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    if !path.strip_prefix(dir).ok().is_some_and(crate::workshop_tree::local_name)
        || path.canonicalize().ok().as_deref() != Some(path) {
        return Err(INVALID.into());
    }
    let file = crate::workshop_file::open(path).map_err(|_| INVALID)?;
    let len = file.metadata().map_err(|_| INVALID)?.len();
    if len == 0 || len > limit { return Err(INVALID.into()); }
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes).map_err(|_| INVALID)?;
    if bytes.len() as u64 != len { return Err(INVALID.into()); }
    Ok(bytes)
}

fn read_text(dir: &Path, path: &Path, limit: u64) -> Result<String, String> {
    String::from_utf8(read_direct(dir, path, limit)?)
        .map(|text| text.strip_prefix('\u{feff}').map(str::to_owned).unwrap_or(text))
        .map_err(|_| INVALID.into())
}

/// Older Web Workshop entries may use Windows-1252 even if their markup says
/// UTF-8. Decode only the already-validated entry; CSS and scripts stay UTF-8.
fn read_entry_html(dir: &Path, path: &Path) -> Result<String, String> {
    let bytes = read_direct(dir, path, MAX_HTML)?;
    match String::from_utf8(bytes) {
        Ok(text) => Ok(text.strip_prefix('\u{feff}').map(str::to_owned).unwrap_or(text)),
        Err(error) => {
            let bytes = error.as_bytes();
            // An explicit but malformed Unicode BOM is not legacy HTML.
            if bytes.starts_with(b"\xef\xbb\xbf")
                || bytes.starts_with(b"\xff\xfe")
                || bytes.starts_with(b"\xfe\xff")
            {
                return Err(INVALID.into());
            }
            // Differences from Latin-1. Zero marks an undefined Windows-1252 byte.
            const C1: [u16; 32] = [
                0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
                0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0,
                0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
                0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178,
            ];
            let decoded: Option<String> = bytes.iter().map(|&byte| match byte {
                b'\t' | b'\n' | b'\x0c' | b'\r' | b' '..=b'~' | 0xa0..=0xff => Some(char::from(byte)),
                0x80..=0x9f => {
                    let mapped = C1[usize::from(byte - 0x80)];
                    (mapped != 0).then(|| char::from_u32(u32::from(mapped))).flatten()
                }
                _ => None,
            }).collect();
            // The worker serves UTF-8 and enforces the same decoded size limit.
            decoded.filter(|text| text.len() as u64 <= MAX_HTML).ok_or_else(|| INVALID.into())
        }
    }
}

fn dims_png(data: &[u8]) -> Option<(u32, u32)> {
    if data.get(12..16)? != b"IHDR" { return None; }
    let dimensions = (u32::from_be_bytes(data.get(16..20)?.try_into().ok()?), u32::from_be_bytes(data.get(20..24)?.try_into().ok()?));
    let mut pos = 8usize;
    while let Some(header) = data.get(pos..pos.checked_add(8)?) {
        if &header[4..8] == b"acTL" {
            return None;
        }
        let size = usize::try_from(u32::from_be_bytes(header[..4].try_into().ok()?)).ok()?;
        pos = pos.checked_add(size)?.checked_add(12)?;
        if &header[4..8] == b"IEND" {
            return (size == 0 && pos == data.len()).then_some(dimensions);
        }
    }
    None
}

fn dims_jpeg(data: &[u8]) -> Option<(u32, u32)> {
    let mut cursor = 2;
    while data.get(cursor) == Some(&0xff) {
        while data.get(cursor) == Some(&0xff) { cursor += 1; }
        let marker = *data.get(cursor)?;
        cursor += 1;
        if matches!(marker, 0xd9 | 0xda) { return None; }
        let len = usize::from(u16::from_be_bytes(data.get(cursor..cursor + 2)?.try_into().ok()?));
        if len < 2 || cursor.checked_add(len)? > data.len() { return None; }
        if matches!(marker, 0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf) {
            if len < 8 { return None; }
            let h = u16::from_be_bytes(data.get(cursor + 3..cursor + 5)?.try_into().ok()?);
            let w = u16::from_be_bytes(data.get(cursor + 5..cursor + 7)?.try_into().ok()?);
            return Some((u32::from(w), u32::from(h)));
        }
        cursor += len;
    }
    None
}

fn dims_webp(data: &[u8]) -> Option<(u32, u32)> {
    match data.get(12..16)? {
        b"VP8X" if *data.get(20)? & 0x02 == 0 => {
            let triple = |at: usize| {
                let b: &[u8] = data.get(at..at + 3)?;
                Some(u32::from_le_bytes([b[0], b[1], b[2], 0]) + 1)
            };
            Some((triple(24)?, triple(27)?))
        }
        b"VP8 " if data.get(23..26)? == [0x9d, 0x01, 0x2a] => {
            let value = |at: usize| Some(u32::from(u16::from_le_bytes(data.get(at..at + 2)?.try_into().ok()?) & 0x3fff));
            Some((value(26)?, value(28)?))
        }
        b"VP8L" if *data.get(20)? == 0x2f => {
            let bits = u32::from_le_bytes(data.get(21..25)?.try_into().ok()?);
            Some(((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1))
        }
        _ => None,
    }
}

fn raster(data: &[u8]) -> Option<(&'static str, u64)> {
    let mime = crate::wallpapers::media_type(data)?;
    let (width, height) = match mime {
        "image/png" => dims_png(data)?,
        "image/jpeg" => dims_jpeg(data)?,
        "image/webp" => dims_webp(data)?,
        _ => return None,
    };
    (width > 0 && height > 0 && width <= MAX_RASTER_EDGE && height <= MAX_RASTER_EDGE)
        .then_some((mime, u64::from(width) * u64::from(height)))
}

/// Validate just the saved local entry. Download publication does not construct
/// or promise a playable rendering envelope.
pub(crate) fn verify_local_entry(path: &Path) -> Result<(), String> {
    let dir = path.parent().ok_or(INVALID)?;
    let entry = path.file_name().and_then(|name| name.to_str()).ok_or(INVALID)?;
    if candidate(dir, entry).is_none() || dir.canonicalize().ok().as_deref() != Some(dir) {
        return Err(INVALID.into());
    }
    read_entry_html(dir, path).map(|_| ())
}

pub(crate) fn bundle(path: &Path) -> Result<Vec<u8>, String> {
    let dir = path.parent().ok_or(INVALID)?;
    let entry = path.file_name().and_then(|name| name.to_str()).ok_or(INVALID)?;
    if candidate(dir, entry).is_none() || dir.canonicalize().ok().as_deref() != Some(dir) {
        return Err(INVALID.into());
    }
    let html = read_entry_html(dir, path)?;
    let mut package = Package { version: 1, html, styles: Vec::new(), scripts: Vec::new(), scripts_unavailable: false, images: Vec::new(), property_defaults: properties::read(dir) };
    let mut names = HashSet::new();
    let (mut text, mut bytes, mut pixels) = (0u64, 0u64, 0u64);
    let mut script_bytes = 0u64;
    // Inventory includes opaque/unsupported downloads, but only these explicitly
    // supported rendering types are read into the isolated compatibility bundle.
    let mut render_resources = 0usize;
    crate::workshop_tree::stream(dir, |record, _| {
        if record.directory { return Ok(()); }
        let entry = record.path;
        let Some(name) = resource_name(&entry) else { return Ok(()); };
        let Some(ext) = extension(&name) else { return Ok(()); };
        if !matches!(ext.as_str(), "css" | "js" | "mjs" | "png" | "jpg" | "jpeg" | "webp") { return Ok(()); }
        render_resources += 1;
        if render_resources >= MAX_FILES { return Err(INVALID.into()); }
        let path = dir.join(&entry);
        if ext == "css" {
            if package.styles.len() >= 12 || !names.insert(name.to_ascii_lowercase()) { return Err(INVALID.into()); }
            let file = read_text(dir, &path, MAX_CSS.saturating_sub(text))?;
            text += file.len() as u64;
            package.styles.push(Style { name, text: file });
        } else if matches!(ext.as_str(), "js" | "mjs") {
            if !names.insert(name.to_ascii_lowercase()) { return Err(INVALID.into()); }
            match read_text(dir, &path, MAX_BYTES.saturating_sub(script_bytes)) {
                Ok(text) => {
                    script_bytes += text.len() as u64;
                    package.scripts.push(Style { name, text });
                }
                // Compatibility: a known-bad, unused script cannot break a CSS-only project.
                Err(_) => package.scripts_unavailable = true,
            }
        } else if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp") {
            if !names.insert(name.to_ascii_lowercase()) { return Err(INVALID.into()); }
            if package.images.len() >= 24 { return Err(RASTER_UNAVAILABLE.into()); }
            let data = read_direct(dir, &path, MAX_RASTER_BYTES.saturating_sub(bytes))
                .map_err(|_| RASTER_UNAVAILABLE)?;
            let (mime, count) = raster(&data).ok_or(RASTER_UNAVAILABLE)?;
            bytes += data.len() as u64;
            pixels += count;
            if pixels > MAX_RASTER_PIXELS { return Err(RASTER_UNAVAILABLE.into()); }
            package.images.push(Image { name, mime, base64: STANDARD.encode(data) });
        }
        Ok(())
    })?;
    package.styles.sort_by(|a, b| a.name.cmp(&b.name));
    package.images.sort_by(|a, b| a.name.cmp(&b.name));
    package.scripts.sort_by(|a, b| a.name.cmp(&b.name));
    if let Ok(bytes) = encode_package(&package) { return Ok(bytes); }
    if package.scripts.is_empty() { return Err(INVALID.into()); }
    // Keep an otherwise valid CSS-only project usable even with unused extra scripts.
    package.scripts.clear();
    package.scripts_unavailable = true;
    encode_package(&package)
}

fn encode_package(package: &Package) -> Result<Vec<u8>, String> {
    struct Bounded(Vec<u8>);
    impl std::io::Write for Bounded {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            if (self.0.len() as u64).saturating_add(bytes.len() as u64) > MAX_BYTES {
                return Err(std::io::Error::other("Web package budget"));
            }
            self.0.extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> { Ok(()) }
    }
    let mut out = Bounded(MAGIC.to_vec());
    serde_json::to_writer(&mut out, package).map_err(|_| INVALID)?;
    Ok(out.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("sombra-web-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path.canonicalize().unwrap())
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn bundle_projects_only_bounded_typed_author_defaults() {
        let temp = Fixture::new();
        let entry = temp.0.join("index.html");
        fs::write(&entry, "<canvas></canvas><script>window.wallpaperPropertyListener={};</script>").unwrap();
        let manifest = serde_json::json!({
            "type": "web", "file": "index.html",
            "general": {"properties": {
                "_accent": {"type": "color", "value": "0.1 0.5 0.8"},
                "rate": {"value": 4.5, "type": "slider"},
                "fpsbool": {"type": "bool", "value": false},
                "variation": {"type": "combo", "value": 0, "options": [{"value": "not passed"}]},
                "mode": {"type": "combo", "value": "night"},
                "message": {"type": "textinput", "value": "</script>\n☃"},
                "bad_value": {"type": "color", "value": "1 2 3"},
                "wrong_type": {"type": "bool", "value": "false"},
                "too_large": {"type": "slider", "value": 1.0e20},
                "too_long": {"type": "textinput", "value": "x".repeat(513)},
                "nested": {"type": "textinput", "value": ["no"]},
                "file": {"type": "file", "value": "C:/private/never.txt"},
                "directory": {"type": "directory", "value": "C:/private/"},
                "missing": {"type": "slider"},
                "bad_definition": [1,2,3],
                "__proto__": {"type": "textinput", "value": "not passed"},
                "constructor": {"type": "textinput", "value": "not passed"},
                "question!": {"type": "textinput", "value": "not passed"},
                "unused_long_subtree": {"type": "group", "children": ["long".repeat(80_000)]}
            }}
        });
        let path = temp.0.join("project.json");
        let text = manifest.to_string();
        assert!(text.len() > 256 * 1024);
        fs::write(&path, &text).unwrap();
        let encoded = bundle(&entry).unwrap();
        let package: serde_json::Value = serde_json::from_slice(encoded.strip_prefix(MAGIC).unwrap()).unwrap();
        assert_eq!(package["property_defaults"], serde_json::json!({
            "_accent": "0.1 0.5 0.8", "rate": 4.5, "fpsbool": false,
            "variation": 0.0, "mode": "night", "message": "</script>\n☃"
        }));
        assert_eq!(fs::read_to_string(path).unwrap(), text);
    }

    #[test]
    fn absent_or_malformed_optional_defaults_do_not_block_the_import() {
        let temp = Fixture::new();
        let entry = temp.0.join("index.html");
        fs::write(&entry, "<main>fixture</main>").unwrap();
        for malformed in [None, Some(r#"{"general":{"properties":["bad"]}}"#), Some("{")] {
            if let Some(text) = malformed {
                fs::write(temp.0.join("project.json"), text).unwrap();
            }
            let encoded = bundle(&entry).unwrap();
            let package: serde_json::Value = serde_json::from_slice(encoded.strip_prefix(MAGIC).unwrap()).unwrap();
            assert!(package.get("property_defaults").is_none());
        }
    }

    #[test]
    fn large_manifest_defaults_keep_case_and_are_atomic_at_the_byte_budget() {
        let temp = Fixture::new();
        let entry = temp.0.join("index.html");
        fs::write(&entry, "<canvas></canvas>").unwrap();
        let mut values = serde_json::Map::new();
        for i in 0..398 {
            values.insert(format!("Setting_{i}"), serde_json::json!({"type": "slider", "value": i}));
        }
        values.insert("date_isDate".into(), serde_json::json!({"type": "bool", "value": true}));
        values.insert("date_isdate".into(), serde_json::json!({"type": "bool", "value": false}));
        values.insert("ToString".into(), serde_json::json!({"type": "textinput", "value": "skip"}));
        let path = temp.0.join("project.json");
        let encode = |values| serde_json::json!({"general":{"properties":values}}).to_string();
        let manifest = encode(values.clone());
        fs::write(&path, &manifest).unwrap();
        let encoded = bundle(&entry).unwrap();
        let package: serde_json::Value = serde_json::from_slice(encoded.strip_prefix(MAGIC).unwrap()).unwrap();
        let defaults = package["property_defaults"].as_object().unwrap();
        assert_eq!(defaults.len(), 400);
        assert_eq!(defaults["date_isDate"], true);
        assert_eq!(defaults["date_isdate"], false);
        assert_eq!(defaults["Setting_397"], 397.0);
        for i in 0..128 {
            values.insert(format!("long_{i}"), serde_json::json!({"type": "textinput", "value": "☃".repeat(170)}));
        }
        fs::write(&path, encode(values)).unwrap();
        let encoded = bundle(&entry).unwrap();
        let package: serde_json::Value = serde_json::from_slice(encoded.strip_prefix(MAGIC).unwrap()).unwrap();
        assert!(package.get("property_defaults").is_none());
        fs::remove_file(&path).unwrap();
        let other = temp.0.join("other.json");
        fs::write(&other, manifest).unwrap();
        fs::hard_link(&other, &path).unwrap();
        assert!(properties::read(&temp.0).is_empty());
    }
    #[test]
    fn legacy_entry_mislabeled_as_utf8_imports_without_changing_original() {
        let temp = Fixture::new();
        let entry = temp.0.join("index.html");
        let html = b"<!doctype html><meta charset='UTF-8'><p>42\xb0 \x96 rain</p>";
        fs::write(&entry, html).unwrap();
        assert!(verify_local_entry(&entry).is_ok());
        let bytes = bundle(&entry).unwrap();
        let result: serde_json::Value = serde_json::from_slice(&bytes[MAGIC.len()..]).unwrap();
        assert_eq!(result["html"], "<!doctype html><meta charset='UTF-8'><p>42\u{b0} \u{2013} rain</p>");
        assert_eq!(fs::read(&entry).unwrap(), html);
    }

    #[test]
    fn valid_utf8_wins_and_the_legacy_fallback_is_html_only() {
        let temp = Fixture::new();
        let entry = temp.0.join("index.html");
        fs::write(&entry, "\u{feff}<p>caf\u{e9}</p>").unwrap();
        assert_eq!(read_entry_html(&temp.0, &entry).unwrap(), "<p>caf\u{e9}</p>");
        fs::write(temp.0.join("base.css"), b"body::before{content:'\xb0'}").unwrap();
        assert_eq!(bundle(&entry).unwrap_err(), INVALID);
    }

    #[test]
    fn malformed_unicode_or_binary_and_oversized_decoded_html_stay_rejected() {
        let temp = Fixture::new();
        let entry = temp.0.join("index.html");
        for bad in [b"<p>\0\xb0".as_slice(), b"\xef\xbb\xbf<p>\xb0", b"\xff\xfe<p>\xb0", b"<p>\x81"] {
            fs::write(&entry, bad).unwrap();
            assert_eq!(verify_local_entry(&entry).unwrap_err(), INVALID);
        }
        fs::write(&entry, vec![0xb0; MAX_HTML as usize]).unwrap();
        assert_eq!(verify_local_entry(&entry).unwrap_err(), INVALID);
    }

    #[test]
    fn nested_render_assets_are_bundled_but_opaque_original_files_are_not() {
        let dir = std::env::temp_dir().join(format!("sombra-web-nested-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join("css")).unwrap();
        fs::create_dir_all(dir.join("js")).unwrap();
        fs::create_dir_all(dir.join("extra")).unwrap();
        fs::write(dir.join("index.html"), b"<link rel='stylesheet' href='css/base.css'><script src='js/main.js'></script>").unwrap();
        fs::write(dir.join("css/base.css"), b"body{color:blue}").unwrap();
        fs::write(dir.join("js/main.js"), b"document.body.textContent='fixture';").unwrap();
        fs::write(dir.join("extra/inert.exe"), b"opaque fixture bytes, not an executable").unwrap();
        let root = dir.canonicalize().unwrap();
        let data = bundle(&root.join("index.html")).unwrap();
        let package: serde_json::Value = serde_json::from_slice(&data[MAGIC.len()..]).unwrap();
        assert_eq!(package["styles"][0]["name"], "css/base.css");
        assert_eq!(package["scripts"][0]["name"], "js/main.js");
        assert!(!std::str::from_utf8(&data).unwrap().contains("opaque fixture bytes"));
        assert!(root.join("extra/inert.exe").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn raster_over_transport_budget_reports_a_sanitized_compatibility_failure() {
        let temp = Fixture::new();
        let dir = &temp.0;
        fs::write(dir.join("index.html"), "<img src=art.png>").unwrap();
        fs::File::create(dir.join("art.png")).unwrap().set_len(MAX_RASTER_BYTES + 1).unwrap();
        assert_eq!(bundle(&dir.join("index.html")).unwrap_err(), RASTER_UNAVAILABLE);
    }

    #[test]
    fn large_valid_pngs_keep_full_dimensions_without_the_old_per_file_limit() {
        use image::{codecs::png::{CompressionType, FilterType, PngEncoder}, ColorType, ImageEncoder};
        let scratch = Fixture::new();
        let dir = &scratch.0;
        fs::write(dir.join("index.html"), "<img src='art.png'><img src='second.png'>").unwrap();
        let (width, height) = (3840u32, 2160u32);
        let mut state = 0x1234_5678u32;
        let pixels: Vec<u8> = (0..width * height * 3).map(|index| {
            if index >= width * height * 3 / 4 { return 0; }
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            state as u8
        }).collect();
        let mut png = Vec::new();
        PngEncoder::new_with_quality(&mut png, CompressionType::Fast, FilterType::NoFilter)
            .write_image(&pixels, width, height, ColorType::Rgb8.into()).unwrap();
        assert!(png.len() > 4 * 1024 * 1024);
        fs::write(dir.join("art.png"), &png).unwrap();
        fs::write(dir.join("second.png"), &png).unwrap();
        let bytes = bundle(&dir.join("index.html")).unwrap();
        assert!(bytes.len() > 12 * 1024 * 1024);
        let result: serde_json::Value = serde_json::from_slice(&bytes[MAGIC.len()..]).unwrap();
        assert_eq!(result["images"].as_array().unwrap().len(), 2);
        for image in result["images"].as_array().unwrap() {
            let bundled = STANDARD.decode(image["base64"].as_str().unwrap()).unwrap();
            assert_eq!(dims_png(&bundled), Some((width, height)));
            assert_eq!(bundled, png);
        }
        let mut malformed = png.clone();
        malformed[0] = 0;
        fs::write(dir.join("art.png"), &malformed).unwrap();
        assert_eq!(bundle(&dir.join("index.html")).unwrap_err(), RASTER_UNAVAILABLE);
        let mut too_wide = png;
        too_wide[16..20].copy_from_slice(&(MAX_RASTER_EDGE + 1).to_be_bytes());
        fs::write(dir.join("art.png"), &too_wide).unwrap();
        assert_eq!(bundle(&dir.join("index.html")).unwrap_err(), RASTER_UNAVAILABLE);
    }

    #[test]
    fn package_refuses_hardlinked_project_files() {
        let temp = Fixture::new();
        let dir = &temp.0;
        fs::write(dir.join("other.txt"), "<p>Other local file</p>").unwrap();
        fs::hard_link(dir.join("other.txt"), dir.join("index.html")).unwrap();
        assert!(bundle(&dir.join("index.html")).is_err());
    }
    #[test]
    fn only_direct_html_and_bounded_raster_are_packaged() {
        let temp = Fixture::new();
        let dir = &temp.0;
        fs::write(dir.join("index.html"), "<link rel=stylesheet href=spin.css><main class=spin>Orbit</main>").unwrap();
        fs::write(dir.join("spin.css"), ".spin{animation:orbit 1s linear infinite}").unwrap();
        fs::write(dir.join("ignore.js"), "// local script, never run by Sombra").unwrap();
        let package = bundle(&dir.join("index.html")).unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(package.strip_prefix(MAGIC).unwrap()).unwrap();
        assert_eq!(parsed["styles"][0]["name"], "spin.css");
        assert_eq!(parsed["scripts"][0]["name"], "ignore.js");
        assert_eq!(parsed["images"].as_array().unwrap().len(), 0);
        assert!(candidate(dir, "../index.html").is_none());
        assert!(candidate(dir, "ignore.js").is_none());
        let image = STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jC1sAAAAASUVORK5CYII=").unwrap();
        assert_eq!(raster(&image), Some(("image/png", 1)));
        assert!(raster(&image[..24]).is_none());
    }
}
