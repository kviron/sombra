use serde::de::{self, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde::Deserialize;
use std::{
    fmt,
    fs,
    io::{self, BufReader, Read},
    path::Path,
};

/// Parse one regular, nonempty manifest snapshot. Ignored property subtrees are
/// skipped by serde_json instead of building a full JSON tree.
pub(crate) fn read<T: de::DeserializeOwned>(path: &Path) -> Option<T> {
    let path = path.parent()?.canonicalize().ok()?.join(path.file_name()?);
    let before = fs::symlink_metadata(&path).ok()?;
    if !before.file_type().is_file() || before.len() == 0 {
        return None;
    }
    let file = crate::workshop_file::open(&path).ok()?;
    let opened = file.metadata().ok()?;
    if !opened.is_file() || opened.len() != before.len() {
        return None;
    }
    serde_json::from_reader(BufReader::new(ManifestInput::new(file.take(opened.len())))).ok()
}

// serde_json's reader buffers individual decoded strings, even though skipped
// subtrees and the entire manifest are streamed. Limit that temporary allocation,
// not the size of the JSON document or the files in the Workshop item.
const MAX_STRING_TOKEN: usize = 1024 * 1024;

struct ManifestInput<R> {
    inner: R,
    string_bytes: Option<usize>,
    escaped: bool,
    utf8_tail: u8,
    utf8_next: (u8, u8),
}

impl<R> ManifestInput<R> {
    fn new(inner: R) -> Self {
        Self { inner, string_bytes: None, escaped: false, utf8_tail: 0, utf8_next: (0x80, 0xbf) }
    }

    // IgnoredAny does not validate all UTF-8 bytes within ignored strings.
    // Validate them here without retaining more than one code point's state.
    fn validate_utf8(&mut self, byte: u8) -> io::Result<()> {
        let invalid = || io::Error::new(io::ErrorKind::InvalidData, "Invalid Workshop metadata UTF-8");
        if self.utf8_tail != 0 {
            if !(self.utf8_next.0..=self.utf8_next.1).contains(&byte) {
                return Err(invalid());
            }
            self.utf8_tail -= 1;
            self.utf8_next = (0x80, 0xbf);
            return Ok(());
        }
        let (tail, low, high) = match byte {
            0x00..=0x7f => return Ok(()),
            0xc2..=0xdf => (1, 0x80, 0xbf),
            0xe0 => (2, 0xa0, 0xbf),
            0xe1..=0xec | 0xee..=0xef => (2, 0x80, 0xbf),
            0xed => (2, 0x80, 0x9f),
            0xf0 => (3, 0x90, 0xbf),
            0xf1..=0xf3 => (3, 0x80, 0xbf),
            0xf4 => (3, 0x80, 0x8f),
            _ => return Err(invalid()),
        };
        self.utf8_tail = tail;
        self.utf8_next = (low, high);
        Ok(())
    }
}

impl<R: Read> Read for ManifestInput<R> {
    fn read(&mut self, output: &mut [u8]) -> io::Result<usize> {
        let read = self.inner.read(output)?;
        if read == 0 && !output.is_empty() && self.utf8_tail != 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "Incomplete Workshop metadata UTF-8"));
        }
        for &byte in &output[..read] {
            self.validate_utf8(byte)?;
            match self.string_bytes {
                None if byte == b'"' => self.string_bytes = Some(0),
                None => {}
                Some(_) if !self.escaped && byte == b'"' => self.string_bytes = None,
                Some(length) => {
                    if length >= MAX_STRING_TOKEN {
                        return Err(io::Error::new(io::ErrorKind::InvalidData, "Workshop metadata string is too long"));
                    }
                    self.string_bytes = Some(length + 1);
                    self.escaped = !self.escaped && byte == b'\\';
                }
            }
        }
        Ok(read)
    }
}

#[derive(Deserialize)]
pub(crate) struct LegacyProject {
    #[serde(rename = "type", deserialize_with = "legacy_kind")]
    pub(crate) kind: String,
    #[serde(default, deserialize_with = "legacy_path")]
    pub(crate) file: Option<String>,
    #[serde(default, deserialize_with = "legacy_path")]
    pub(crate) preview: Option<String>,
}

fn legacy_kind<'de, D: de::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let value = String::deserialize(d)?;
    // An unusually long kind never equals a supported exact kind; preview fallback is preserved.
    Ok(if value.len() <= 32 { value } else { String::new() })
}

fn legacy_path<'de, D: de::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Ok(Option::<String>::deserialize(d)?.filter(|value| value.len() <= 4096))
}

#[derive(Default)]
pub(crate) struct CatalogProject {
    pub(crate) kind: Option<String>,
    pub(crate) title: Option<String>,
    pub(crate) file: Option<String>,
    pub(crate) preview: Option<String>,
    pub(crate) tags: Vec<String>,
    pub(crate) accent: Option<String>,
}

fn bounded(value: &str, max: usize, reject_long: bool) -> Option<String> {
    if reject_long && value.len() > max {
        return None;
    }
    Some(if reject_long {
        value.to_owned()
    } else {
        value.trim().chars().filter(|c| !c.is_control()).take(max).collect()
    })
}

struct Text<const N: usize, const STRICT: bool>(Option<String>);
impl<'de, const N: usize, const STRICT: bool> Deserialize<'de> for Text<N, STRICT> {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct TextVisitor<const N: usize, const STRICT: bool>;
        impl<'de, const N: usize, const STRICT: bool> Visitor<'de> for TextVisitor<N, STRICT> {
            type Value = Text<N, STRICT>;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str("metadata value") }
            fn visit_str<E: de::Error>(self, value: &str) -> Result<Self::Value, E> {
                Ok(Text(bounded(value, N, STRICT)))
            }
            fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> { Ok(Text(None)) }
            fn visit_bool<E: de::Error>(self, _: bool) -> Result<Self::Value, E> { Ok(Text(None)) }
            fn visit_i64<E: de::Error>(self, _: i64) -> Result<Self::Value, E> { Ok(Text(None)) }
            fn visit_u64<E: de::Error>(self, _: u64) -> Result<Self::Value, E> { Ok(Text(None)) }
            fn visit_f64<E: de::Error>(self, _: f64) -> Result<Self::Value, E> { Ok(Text(None)) }
            fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<Self::Value, A::Error> {
                while a.next_element::<IgnoredAny>()?.is_some() {}
                Ok(Text(None))
            }
            fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<Self::Value, A::Error> {
                while a.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
                Ok(Text(None))
            }
        }
        d.deserialize_any(TextVisitor::<N, STRICT>)
    }
}

const ROOT: u8 = 0;
const TAGS: u8 = 1;
const TAG: u8 = 2;
const GENERAL: u8 = 3;
const PROPERTIES: u8 = 4;
const SCHEME_COLOR: u8 = 5;

struct Projection<const MODE: u8>(CatalogProject);
impl<'de, const MODE: u8> Deserialize<'de> for Projection<MODE> {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct ProjectVisitor<const MODE: u8>;
        impl<'de, const MODE: u8> Visitor<'de> for ProjectVisitor<MODE> {
            type Value = Projection<MODE>;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str("Workshop manifest metadata") }
            fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<Self::Value, A::Error> {
                let mut out = CatalogProject::default();
                while let Some(Text(key)) = a.next_key::<Text<32, true>>()? {
                    match (MODE, key.as_deref()) {
                        (ROOT, Some("type")) => out.kind = a.next_value::<Text<32, false>>()?.0,
                        (ROOT, Some("title")) => out.title = a.next_value::<Text<120, false>>()?.0,
                        (ROOT, Some("file")) => out.file = a.next_value::<Text<4096, true>>()?.0,
                        (ROOT, Some("preview")) => out.preview = a.next_value::<Text<4096, true>>()?.0,
                        (ROOT, Some("tags")) => out.tags = a.next_value::<Projection<TAGS>>()?.0.tags,
                        (ROOT, Some("general")) => out.accent = a.next_value::<Projection<GENERAL>>()?.0.accent,
                        (TAG, Some("tag")) => out.title = a.next_value::<Text<36, false>>()?.0,
                        (GENERAL, Some("properties")) => out.accent = a.next_value::<Projection<PROPERTIES>>()?.0.accent,
                        (PROPERTIES, Some("schemecolor")) => out.accent = a.next_value::<Projection<SCHEME_COLOR>>()?.0.accent,
                        (SCHEME_COLOR, Some("value")) => out.accent = a.next_value::<Text<128, true>>()?.0,
                        _ => { a.next_value::<IgnoredAny>()?; }
                    }
                }
                Ok(Projection(out))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<Self::Value, A::Error> {
                let mut out = CatalogProject::default();
                if MODE == TAGS {
                    for _ in 0..24 {
                        let Some(tag) = a.next_element::<Projection<TAG>>()? else { return Ok(Projection(out)); };
                        if let Some(tag) = tag.0.title.filter(|tag| !tag.is_empty()) { out.tags.push(tag); }
                    }
                }
                while a.next_element::<IgnoredAny>()?.is_some() {}
                Ok(Projection(out))
            }
            fn visit_str<E: de::Error>(self, value: &str) -> Result<Self::Value, E> {
                Ok(Projection(CatalogProject { title: (MODE == TAG).then(|| bounded(value, 36, false)).flatten(), ..CatalogProject::default() }))
            }
            fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> { Ok(Projection(CatalogProject::default())) }
            fn visit_bool<E: de::Error>(self, _: bool) -> Result<Self::Value, E> { self.visit_unit() }
            fn visit_i64<E: de::Error>(self, _: i64) -> Result<Self::Value, E> { self.visit_unit() }
            fn visit_u64<E: de::Error>(self, _: u64) -> Result<Self::Value, E> { self.visit_unit() }
            fn visit_f64<E: de::Error>(self, _: f64) -> Result<Self::Value, E> { self.visit_unit() }
        }
        d.deserialize_any(ProjectVisitor::<MODE>)
    }
}

impl<'de> Deserialize<'de> for CatalogProject {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Projection::<ROOT>::deserialize(d).map(|p| p.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn large_ignored_properties_are_not_a_manifest_limit_and_syntax_is_checked() {
        let path = std::env::temp_dir().join(format!("sombra-manifest-{}", uuid::Uuid::new_v4()));
        let body = format!(
            r#"{{"general":{{"properties":{{"unused":[{}null],"schemecolor":{{"value":"0.2 0.4 0.8"}}}}}},"type":"web","file":"index.html","tags":[" UI ",{{"tag":"Nature"}},1]}}"#,
            r#"{"unused": [1,2,"mixed"]},"#.repeat(12000)
        );
        assert!(body.len() > 256 * 1024);
        fs::write(&path, &body).unwrap();
        let catalog: CatalogProject = read(&path).unwrap();
        assert_eq!(catalog.kind.as_deref(), Some("web"));
        assert_eq!(catalog.file.as_deref(), Some("index.html"));
        assert_eq!(catalog.accent.as_deref(), Some("0.2 0.4 0.8"));
        assert_eq!(catalog.tags, ["UI", "Nature"]);
        let legacy: LegacyProject = read(&path).unwrap();
        assert_eq!(legacy.kind, "web");
        fs::write(&path, format!("{body} broken")).unwrap();
        assert!(read::<CatalogProject>(&path).is_none());
        assert!(read::<LegacyProject>(&path).is_none());
        fs::remove_file(path).unwrap();
    }
    #[test]
    fn oversized_single_metadata_token_is_rejected_without_capping_the_file() {
        let path = std::env::temp_dir().join(format!("sombra-manifest-token-{}", uuid::Uuid::new_v4()));
        let body = format!(r#"{{"type":"web","file":"index.html","title":"{}"}}"#, "x".repeat(MAX_STRING_TOKEN + 1));
        fs::write(&path, body).unwrap();
        assert!(read::<CatalogProject>(&path).is_none());
        assert!(read::<LegacyProject>(&path).is_none());
        fs::write(&path, br#"{"type":"web","title":"with \"quotes\" and \\ slash"}"#).unwrap();
        assert_eq!(read::<CatalogProject>(&path).unwrap().title.as_deref(), Some(r#"with "quotes" and \ slash"#));
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn lexical_guard_handles_escape_boundaries_and_accepts_exact_limit() {
        let input = br#"{"type":"web","title":"with \"quotes\" and \\ slash"}"#;
        let reader = BufReader::with_capacity(1, ManifestInput::new(&input[..]));
        let parsed: CatalogProject = serde_json::from_reader(reader).unwrap();
        assert_eq!(parsed.title.as_deref(), Some(r#"with "quotes" and \ slash"#));
        let body = format!(r#"{{"type":"web","title":"{}"}}"#, "x".repeat(MAX_STRING_TOKEN));
        let reader = BufReader::new(ManifestInput::new(body.as_bytes()));
        let parsed: CatalogProject = serde_json::from_reader(reader).unwrap();
        assert_eq!(parsed.title.unwrap().len(), 120);
    }

    #[test]
    fn ignored_metadata_still_requires_valid_utf8_across_chunks() {
        let good = br#"{"type":"web","unused":"placeholder"}"#;
        let mut bytes = good.to_vec();
        let start = good.windows(11).position(|part| part == b"placeholder").unwrap();
        bytes.splice(start..start+11, "Привет 🧪".bytes());
        let read = BufReader::with_capacity(2, ManifestInput::new(bytes.as_slice()));
        assert!(serde_json::from_reader::<_, CatalogProject>(read).is_ok());
        bytes.splice(start..start+"Привет 🧪".len(), [0xed, 0xa0, 0x80]);
        let read = BufReader::with_capacity(1, ManifestInput::new(bytes.as_slice()));
        assert!(serde_json::from_reader::<_, CatalogProject>(read).is_err());
    }

}
