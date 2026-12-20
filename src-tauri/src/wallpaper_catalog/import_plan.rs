//! Executes one explicit wallpaper import; listing, selection and downloading do not import.
use std::{io::Read, path::PathBuf};

use crate::{
    wallpapers::{self, Asset},
    workshop_scene_copy::SceneCopy,
};

use super::{
    catalog_project, passive_accent, project_media, project_preview, rotation_input,
    rotation_key_for_open, stream_for_project, BAD_ITEM, FILE_LIMIT,
};

pub(super) struct Plan {
    pub cache: PathBuf,
    pub item: String,
    pub library: bool,
    pub poster: bool,
    pub rotation_key: Option<String>,
    pub scene_copy: Option<SceneCopy>,
}

pub(super) fn execute(plan: Plan) -> Result<Asset, String> {
    let Plan {
        cache,
        item: id,
        library,
        poster,
        rotation_key: expected_rotation_key,
        scene_copy: control,
    } = plan;
    let operation = crate::workshop_video::MANAGED_MEDIA
        .lock()
        .map_err(|_| BAD_ITEM)?;
    let entry = catalog_project(&cache, &id, library)?;
    let mut pinned = if let Some(expected) = &expected_rotation_key {
        if library || poster {
            return Err(BAD_ITEM.into());
        }
        Some(rotation_input(&entry, expected)?)
    } else if !library && !poster {
        entry.item.rotation_key.as_deref().and_then(|key| rotation_input(&entry, key).ok())
    } else {
        None
    };
    let rotation_key = pinned.as_ref().and(entry.item.rotation_key.as_ref()).cloned();
    let accent = passive_accent(&entry);
    let decorate = |mut asset: Asset| {
        asset.accent = accent.clone();
        asset.rotation_key = rotation_key.clone();
        asset
    };
    let managed = entry.item.managed == Some(true);
    let replacement = managed
        && crate::workshop_retry::is_replacement_media(
            &cache,
            &id,
            entry.media.as_deref().or(entry.preview.as_deref()),
        );
    if !poster && !library {
        if let Some((path, mime)) = stream_for_project(&cache, &id, &entry) {
            // Stream registration rechecks the chosen managed source under its own gate.
            drop(operation);
            let result = wallpapers::save_stream_reference(&cache, &id, mime, &path);
            // On Windows a checked read handle prevents either replacement
            // or writes until stream reference identity has been registered.
            drop(pinned);
            return result.map(decorate);
        }
    }
    let asset = if poster {
        wallpapers::save_bytes(&cache, &project_preview(&entry, library)?)?
    } else if entry.item.import_kind == Some("web") {
        let path = entry.media.as_deref().ok_or(BAD_ITEM)?;
        wallpapers::save_web(&cache, &crate::wallpaper_web::bundle(path)?)?
    } else if entry.item.import_kind == Some("scene") {
        let path = entry.media.as_deref().ok_or(BAD_ITEM)?;
        let scene = match pinned.take() {
            Some(file) => crate::workshop_scene::DiskScene::from_handle(file)?,
            None => crate::workshop_scene::DiskScene::open(path)?,
        };
        // A large local copy only needs its pinned input. Do not hold the managed
        // catalog gate during disk I/O. Managed identity is checked again on return.
        drop(operation);
        let asset = decorate(wallpapers::save_scene(&cache, scene, control.as_ref())?);
        if !managed && expected_rotation_key.is_none() {
            return Ok(asset);
        }
        let _operation = crate::workshop_video::MANAGED_MEDIA
            .lock()
            .map_err(|_| BAD_ITEM)?;
        if let Some(expected) = &expected_rotation_key {
            if !catalog_project(&cache, &id, library)
                .ok()
                .is_some_and(|active| active.item.rotation_key.as_ref() == Some(expected))
            {
                wallpapers::discard_unpublished_scene(&cache, &asset);
                return Err(BAD_ITEM.into());
            }
        }
        if !managed {
            return Ok(asset);
        }
        if catalog_project(&cache, &id, library)
            .ok()
            .is_some_and(|current| {
                current.item.managed == Some(true) && current.media.as_deref() == Some(path)
            })
        {
            return wallpapers::track_workshop_copy(&cache, asset, &id, replacement);
        }
        // The UUID scene remains a self-contained snapshot. Never associate it with
        // a replacement folder/item that we didn't open.
        return Ok(asset);
    } else {
        let bytes = match pinned.take() {
            Some(file) => {
                let path = entry.media.as_deref().ok_or(BAD_ITEM)?;
                let kind = entry.item.import_kind.ok_or(BAD_ITEM)?;
                let mut bytes = Vec::new();
                (&file)
                    .take(FILE_LIMIT + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|_| BAD_ITEM)?;
                if bytes.len() as u64 > FILE_LIMIT
                    || rotation_key_for_open(path, kind, &file).as_ref()
                        != rotation_key.as_ref()
                {
                    return Err(BAD_ITEM.into());
                }
                bytes
            }
            None => project_media(&entry)?,
        };
        wallpapers::save_bytes(&cache, &bytes)?
    };
    let asset = decorate(asset);
    if managed {
        return wallpapers::track_workshop_copy(&cache, asset, &id, replacement);
    }
    Ok(asset)
}
