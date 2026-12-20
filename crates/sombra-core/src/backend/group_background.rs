use super::{avatar_hash, json, s, Backend, Value, B64};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{codecs::webp::WebPDecoder, DynamicImage, ImageDecoder};
use std::{
    fs,
    io::{Cursor, Read, Write},
    path::PathBuf,
};

const PREFIX: &str = "data:image/webp;base64,";
const MAX_BYTES: usize = 1024 * 1024;
const MAX_SIDE: u32 = 1600;
const INVALID: &str = "GROUP_BACKGROUND_INVALID";
pub(super) const NOT_FOUND: &str = "GROUP_BACKGROUND_NOT_FOUND";
pub(super) const PERMISSION: &str = "group.background";

fn validate_image(input: &str) -> Result<(), String> {
    let encoded = input.strip_prefix(PREFIX).ok_or(INVALID)?;
    if encoded.len() > MAX_BYTES.div_ceil(3) * 4 {
        return Err(INVALID.into());
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| INVALID)?;
    if bytes.len() > MAX_BYTES {
        return Err(INVALID.into());
    }
    let mut decoder = WebPDecoder::new(Cursor::new(bytes)).map_err(|_| INVALID)?;
    let (width, height) = decoder.dimensions();
    if decoder.has_animation() || width == 0 || height == 0 {
        return Err(INVALID.into());
    }
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(16 * 1024 * 1024);
    decoder.set_limits(limits).map_err(|_| INVALID)?;
    DynamicImage::from_decoder(decoder).map_err(|_| INVALID)?;
    Ok(())
}

impl Backend {
    fn group_background_path(&self, hash: &str) -> Option<PathBuf> {
        if hash.len() != 43 || B64.decode(hash).ok()?.len() != 32 {
            return None;
        }
        Some(self.path.with_file_name("group-backgrounds").join(hash))
    }

    fn read_group_background_asset(&self, hash: &str) -> Result<String, String> {
        let path = self.group_background_path(hash).ok_or(NOT_FOUND)?;
        let limit = (PREFIX.len() + MAX_BYTES.div_ceil(3) * 4) as u64;
        let ordinary = |meta: fs::Metadata| meta.file_type().is_file() && meta.len() <= limit;
        if !fs::symlink_metadata(&path).is_ok_and(ordinary) {
            return Err(NOT_FOUND.into());
        }
        let file = fs::File::open(path).map_err(|_| NOT_FOUND)?;
        if !file.metadata().is_ok_and(ordinary) {
            return Err(NOT_FOUND.into());
        }
        let mut image = String::new();
        file.take(limit + 1).read_to_string(&mut image).map_err(|_| NOT_FOUND)?;
        if image.len() as u64 > limit || avatar_hash(&image) != hash {
            return Err(NOT_FOUND.into());
        }
        Ok(image)
    }

    fn store_group_background(&self, image: &str, hash: &str) -> Result<(), String> {
        let path = self.group_background_path(hash).ok_or(INVALID)?;
        if self.read_group_background_asset(hash).is_err() {
            let tmp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4().simple()));
            let store = || -> std::io::Result<()> {
                let dir = path.parent().unwrap();
                fs::create_dir_all(dir)?;
                let mut options = fs::OpenOptions::new();
                options.write(true).create_new(true);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::OpenOptionsExt;
                    options.mode(0o600);
                }
                let mut file = options.open(&tmp)?;
                file.write_all(image.as_bytes())?;
                file.sync_all()?;
                drop(file);
                fs::rename(&tmp, &path)?;
                #[cfg(unix)]
                fs::File::open(dir)?.sync_all()?;
                Ok(())
            };
            if store().is_err() {
                let _ = fs::remove_file(tmp);
                return Err("STORAGE_UNAVAILABLE".into());
            }
        }
        Ok(())
    }

    fn remove_unused_group_background(&self, hash: &str) {
        if self.db["groups"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|group| group["backgroundHash"] == hash)
        {
            return;
        }
        if let Some(path) = self.group_background_path(hash) {
            let _ = fs::remove_file(path);
        }
    }

    pub(super) fn group_background(&self, request: &Value, uid: &str) -> Result<Value, String> {
        let hash = s(request, "hash");
        self.db["groups"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|group| {
                group["id"] == request["group"]
                    && group["backgroundHash"] == hash
                    && group["members"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .any(|member| member == uid)
            })
            .ok_or(NOT_FOUND)?;
        let image = self.read_group_background_asset(hash)?;
        Ok(json!({"image":image}))
    }

    pub(super) fn set_group_background(
        &mut self,
        request: &Value,
        uid: &str,
    ) -> Result<Value, String> {
        let index = self.require_group_permission(s(request, "group"), uid, PERMISSION)?;
        let image = request["image"].as_str().ok_or(INVALID)?;
        let next = if image.is_empty() {
            None
        } else {
            validate_image(image)?;
            let hash = avatar_hash(image);
            self.store_group_background(image, &hash)?;
            Some(hash)
        };
        let group = self.db["groups"][index].as_object_mut().unwrap();
        let previous = group.remove("backgroundHash");
        if let Some(hash) = &next {
            group.insert("backgroundHash".into(), json!(hash));
        }
        if let Err(error) = self.save() {
            let group = self.db["groups"][index].as_object_mut().unwrap();
            group.remove("backgroundHash");
            if let Some(previous) = previous {
                group.insert("backgroundHash".into(), previous);
            }
            return Err(error);
        }
        if let Some(hash) = previous.as_ref().and_then(Value::as_str) {
            self.remove_unused_group_background(hash);
        }
        Ok(json!({"backgroundHash":next}))
    }
}
