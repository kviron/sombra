//! Project-authored startup defaults only. Leave UI options, paths, and large
//! unknown manifest subtrees on disk.
use serde::{
    de::{self, IgnoredAny, MapAccess, SeqAccess, Visitor},
    Deserialize, Serialize,
};
use std::{collections::BTreeMap, fmt, path::Path};

// Budget for the derived map, not the source manifest. The entry charge also
// bounds allocations for short values; JSON/JS escaping has bounded expansion.
const MAP_BYTES: usize = 64 * 1024;
const ENTRY_BYTES: usize = 32;
const STRING_BYTES: usize = 512;
const NUMBER_BOUND: f64 = 1_000_000_000.0;

#[derive(Default, Serialize)]
#[serde(untagged)]
pub(super) enum Scalar {
    Boolean(bool),
    Number(f64),
    Text(String),
    #[default]
    None,
}

impl<'de> Deserialize<'de> for Scalar {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Item;
        impl<'de> Visitor<'de> for Item {
            type Value = Scalar;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a Wallpaper Engine property value")
            }
            fn visit_bool<E: de::Error>(self, value: bool) -> Result<Scalar, E> {
                Ok(Scalar::Boolean(value))
            }
            fn visit_i64<E: de::Error>(self, value: i64) -> Result<Scalar, E> {
                self.visit_f64(value as f64)
            }
            fn visit_u64<E: de::Error>(self, value: u64) -> Result<Scalar, E> {
                self.visit_f64(value as f64)
            }
            fn visit_f64<E: de::Error>(self, value: f64) -> Result<Scalar, E> {
                Ok(if value.is_finite() && value.abs() <= NUMBER_BOUND {
                    Scalar::Number(value)
                } else {
                    Scalar::None
                })
            }
            fn visit_str<E: de::Error>(self, value: &str) -> Result<Scalar, E> {
                Ok(
                    if value.len() <= STRING_BYTES
                        && value
                            .chars()
                            .all(|c| !c.is_control() || matches!(c, '\t' | '\r' | '\n'))
                    {
                        Scalar::Text(value.to_owned())
                    } else {
                        Scalar::None
                    },
                )
            }
            fn visit_unit<E: de::Error>(self) -> Result<Scalar, E> {
                Ok(Scalar::None)
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<Scalar, A::Error> {
                while a.next_element::<IgnoredAny>()?.is_some() {}
                Ok(Scalar::None)
            }
            fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<Scalar, A::Error> {
                while a.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
                Ok(Scalar::None)
            }
        }
        d.deserialize_any(Item)
    }
}

fn allowed_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key
            .bytes()
            .all(|b| b.is_ascii_alphabetic() || b.is_ascii_digit() || b == b'_')
        && !matches!(
            key.to_ascii_lowercase().as_str(),
            "__proto__" | "constructor" | "prototype" | "hasownproperty" | "tostring"
                | "tolocalestring" | "valueof" | "isprototypeof" | "propertyisenumerable"
                | "__definegetter__" | "__definesetter__" | "__lookupgetter__" | "__lookupsetter__"
        )
}

fn color(value: &str) -> bool {
    let mut parts = value.split(' ');
    (0..3).all(|_| {
        parts.next().is_some_and(|part| {
            part.parse::<f64>()
                .is_ok_and(|number| (0.0..=1.0).contains(&number))
        })
    }) && parts.next().is_none()
}

fn typed(kind: &str, value: Scalar) -> Option<Scalar> {
    match (kind, &value) {
        ("bool", Scalar::Boolean(_))
        | ("slider", Scalar::Number(_))
        | ("combo", Scalar::Number(_) | Scalar::Text(_))
        | ("textinput", Scalar::Text(_)) => Some(value),
        ("color", Scalar::Text(text)) if color(text) => Some(value),
        // file, directory, layout and unknown property types are never passed.
        _ => None,
    }
}

#[derive(Default)]
struct Definition(Option<Scalar>);
impl<'de> Deserialize<'de> for Definition {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Entry;
        impl<'de> Visitor<'de> for Entry {
            type Value = Definition;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a Wallpaper Engine property definition")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<Definition, A::Error> {
                let (mut kind, mut value) = (Scalar::None, Scalar::None);
                while let Some(key) = a.next_key::<String>()? {
                    match key.as_str() {
                        "type" => kind = a.next_value()?,
                        "value" => value = a.next_value()?,
                        _ => {
                            a.next_value::<IgnoredAny>()?;
                        }
                    }
                }
                Ok(Definition(if let Scalar::Text(kind) = kind {
                    typed(&kind, value)
                } else {
                    None
                }))
            }
            fn visit_unit<E: de::Error>(self) -> Result<Definition, E> {
                Ok(Definition(None))
            }
            fn visit_str<E: de::Error>(self, _: &str) -> Result<Definition, E> {
                self.visit_unit()
            }
            fn visit_bool<E: de::Error>(self, _: bool) -> Result<Definition, E> {
                self.visit_unit()
            }
            fn visit_i64<E: de::Error>(self, _: i64) -> Result<Definition, E> {
                self.visit_unit()
            }
            fn visit_u64<E: de::Error>(self, _: u64) -> Result<Definition, E> {
                self.visit_unit()
            }
            fn visit_f64<E: de::Error>(self, _: f64) -> Result<Definition, E> {
                self.visit_unit()
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<Definition, A::Error> {
                while a.next_element::<IgnoredAny>()?.is_some() {}
                Ok(Definition(None))
            }
        }
        d.deserialize_any(Entry)
    }
}

pub(super) type Defaults = BTreeMap<String, Scalar>;

#[derive(Default)]
struct PropertyMap(Defaults);
impl<'de> Deserialize<'de> for PropertyMap {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Properties;
        impl<'de> Visitor<'de> for Properties {
            type Value = PropertyMap;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a Wallpaper Engine property map")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<PropertyMap, A::Error> {
                let mut defaults = Defaults::new();
                let mut remaining = Some(MAP_BYTES);
                while let Some(key) = a.next_key::<String>()? {
                    if remaining.is_none() || !allowed_key(&key) || defaults.contains_key(&key) {
                        a.next_value::<IgnoredAny>()?;
                    } else if let Some(value) = a.next_value::<Definition>()?.0 {
                        let text_bytes = match &value {
                            Scalar::Text(text) => text.len(),
                            _ => 0,
                        };
                        remaining = remaining.and_then(|budget| {
                            budget.checked_sub(ENTRY_BYTES + key.len() + text_bytes)
                        });
                        if remaining.is_some() {
                            defaults.insert(key, value);
                        } else {
                            // Partial initialization can leave a scene inconsistent.
                            defaults.clear();
                        }
                    }
                }
                Ok(PropertyMap(defaults))
            }
        }
        d.deserialize_map(Properties)
    }
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct General {
    properties: PropertyMap,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Manifest {
    general: General,
}

pub(super) fn read(dir: &Path) -> Defaults {
    crate::workshop_manifest::read::<Manifest>(&dir.join("project.json"))
        .unwrap_or_default()
        .general
        .properties
        .0
}
