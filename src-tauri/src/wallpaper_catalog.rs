use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};
use tauri::{ipc::Response, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::wallpapers::{
    direct_file, media_type, read_bounded, root, save, Asset, FILE_LIMIT, MANIFEST_LIMIT,
};

const LINK: &str = ".catalog-directory.json";
const PREVIEW_LIMIT: u64 = 512 * 1024;
const MAX_ENTRIES: usize = 1200;
const MAX_ITEMS: usize = 400;
const BAD_FOLDER: &str = "Папка обоев недоступна. Выберите папку Workshop или DSH заново.";
const BAD_ITEM: &str = "Этот проект недоступен. Обновите список обоев.";

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogItem {
    id: String,
    title: String,
    kind: String,
    tags: Vec<String>,
    import_kind: Option<&'static str>,
    preview_mime: Option<&'static str>,
}

#[derive(serde::Serialize)]
pub struct Catalog {
    folder: String,
    items: Vec<CatalogItem>,
    limited: bool,
}

struct Project {
    item: CatalogItem,
    media: Option<PathBuf>,
    preview: Option<PathBuf>,
}

fn valid_id(id: &str) -> bool {
    id.len() <= 20
        && id
            .as_bytes()
            .first()
            .is_some_and(|c| matches!(c, b'1'..=b'9'))
        && id.bytes().all(|c| c.is_ascii_digit())
        && id.parse::<u64>().is_ok()
}

fn directory(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_dir())
}

fn selected_path(cache: &Path) -> Result<Option<PathBuf>, String> {
    let path = cache.join(LINK);
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.file_type().is_file() => {
            let bytes = read_bounded(&path, 8192)?;
            let dir: PathBuf = serde_json::from_slice(&bytes).map_err(|_| BAD_FOLDER)?;
            if !dir.is_absolute()
                || !directory(&dir)
                || dir.canonicalize().ok().as_deref() != Some(&dir)
            {
                return Err(BAD_FOLDER.into());
            }
            Ok(Some(dir))
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        _ => Err(BAD_FOLDER.into()),
    }
}

fn remember(cache: &Path, path: &Path) -> Result<(), String> {
    let data = serde_json::to_vec(path).map_err(|_| BAD_FOLDER)?;
    let temp = cache.join(format!(".catalog-{}.tmp", uuid::Uuid::new_v4().simple()));
    let result = (|| {
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temp)?;
        file.write_all(&data)?;
        drop(file);
        fs::rename(&temp, cache.join(LINK))
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result.map_err(|_| BAD_FOLDER.into())
}

fn tidy(text: &str, max: usize) -> String {
    text.trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect()
}

fn probe(dir: &Path, name: &str, limit: u64, family: &str) -> Option<(PathBuf, &'static str)> {
    if !direct_file(name) {
        return None;
    }
    let path = dir.join(name);
    let meta = fs::symlink_metadata(&path).ok()?;
    if !meta.file_type().is_file() || meta.len() == 0 || meta.len() > limit {
        return None;
    }
    let mut head = Vec::new();
    File::open(&path)
        .ok()?
        .take(16)
        .read_to_end(&mut head)
        .ok()?;
    let mime = media_type(&head)?;
    mime.starts_with(family).then_some((path, mime))
}

fn project(base: &Path, id: &str) -> Option<Project> {
    if !valid_id(id) {
        return None;
    }
    let dir = base.join(id);
    if !directory(&dir) || dir.canonicalize().ok()?.parent() != Some(base) {
        return None;
    }
    let raw = read_bounded(&dir.join("project.json"), MANIFEST_LIMIT).ok()?;
    let data: serde_json::Value = serde_json::from_slice(&raw).ok()?;
    let field = |key: &str| data.get(key).and_then(|v| v.as_str());
    let kind = tidy(field("type").unwrap_or("unknown"), 32).to_ascii_lowercase();
    let title = tidy(field("title").unwrap_or(id), 120);
    let title = if title.is_empty() {
        id.to_owned()
    } else {
        title
    };
    let tags = data
        .get("tags")
        .and_then(|v| v.as_array())
        .into_iter()
        .flatten()
        .take(24)
        .filter_map(|v| v.as_str().or_else(|| v.get("tag").and_then(|t| t.as_str())))
        .map(|tag| tidy(tag, 36))
        .filter(|tag| !tag.is_empty())
        .collect();
    let family = match kind.as_str() {
        "video" => Some("video/"),
        "image" | "picture" => Some("image/"),
        _ => None,
    };
    let actual = family
        .zip(field("file"))
        .and_then(|(family, name)| probe(&dir, name, FILE_LIMIT, family));
    let image = field("preview")
        .and_then(|name| probe(&dir, name, PREVIEW_LIMIT, "image/"))
        .or_else(|| {
            if family != Some("image/") {
                return None;
            }
            field("file").and_then(|name| probe(&dir, name, PREVIEW_LIMIT, "image/"))
        });
    let import_kind = actual
        .as_ref()
        .map(|(_, mime)| {
            if mime.starts_with("video/") {
                "video"
            } else {
                "image"
            }
        })
        .or_else(|| image.as_ref().map(|_| "preview"));
    let preview_mime = image.as_ref().map(|(_, mime)| *mime);
    let preview = image.map(|(path, _)| path);
    let media = actual.map(|(path, _)| path).or_else(|| preview.clone());
    Some(Project {
        item: CatalogItem {
            id: id.to_owned(),
            title,
            kind,
            tags,
            import_kind,
            preview_mime,
        },
        media,
        preview,
    })
}

fn scan(base: &Path) -> Result<Catalog, String> {
    let mut items = Vec::new();
    let mut limited = false;
    for (count, entry) in fs::read_dir(base).map_err(|_| BAD_FOLDER)?.enumerate() {
        if count >= MAX_ENTRIES || items.len() >= MAX_ITEMS {
            limited = true;
            break;
        }
        let Ok(entry) = entry else {
            continue;
        };
        let name = entry.file_name();
        if let Some(item) = name.to_str().and_then(|id| project(base, id)) {
            items.push(item.item);
        }
    }
    items.sort_by(|a, b| {
        a.title
            .to_lowercase()
            .cmp(&b.title.to_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });
    let folder = base
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Workshop");
    Ok(Catalog {
        folder: tidy(folder, 85),
        items,
        limited,
    })
}

#[tauri::command]
pub async fn pick_wallpaper_catalog(window: WebviewWindow) -> Result<Option<Catalog>, String> {
    let cache = root(&window)?;
    let picker = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Выберите Workshop / 431960 или DSH / uploads");
    tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = picker.blocking_pick_folder() else {
            return Ok(None);
        };
        let dir = chosen.into_path().map_err(|_| BAD_FOLDER)?;
        let dir = dir.canonicalize().map_err(|_| BAD_FOLDER)?;
        if !directory(&dir) {
            return Err(BAD_FOLDER.into());
        }
        let catalog = scan(&dir)?;
        remember(&cache, &dir)?;
        Ok(Some(catalog))
    })
    .await
    .map_err(|_| BAD_FOLDER)?
}

#[tauri::command]
pub async fn read_wallpaper_catalog(window: WebviewWindow) -> Result<Option<Catalog>, String> {
    let cache = root(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        selected_path(&cache)?.map(|dir| scan(&dir)).transpose()
    })
    .await
    .map_err(|_| BAD_FOLDER)?
}

#[tauri::command]
pub async fn forget_wallpaper_catalog(window: WebviewWindow) -> Result<(), String> {
    let link = root(&window)?.join(LINK);
    match fs::remove_file(link) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        _ => Err(BAD_FOLDER.into()),
    }
}

#[tauri::command]
pub async fn preview_wallpaper_catalog(
    window: WebviewWindow,
    id: String,
) -> Result<Response, String> {
    let cache = root(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let base = selected_path(&cache)?.ok_or(BAD_FOLDER)?;
        let entry = project(&base, &id).ok_or(BAD_ITEM)?;
        let bytes = read_bounded(&entry.preview.ok_or(BAD_ITEM)?, PREVIEW_LIMIT)?;
        if !media_type(&bytes).is_some_and(|mime| Some(mime) == entry.item.preview_mime) {
            return Err(BAD_ITEM.into());
        }
        Ok(Response::new(bytes))
    })
    .await
    .map_err(|_| BAD_ITEM)?
}

#[tauri::command]
pub async fn import_wallpaper_catalog(window: WebviewWindow, id: String) -> Result<Asset, String> {
    let cache = root(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let base = selected_path(&cache)?.ok_or(BAD_FOLDER)?;
        let entry = project(&base, &id).ok_or(BAD_ITEM)?;
        save(&cache, &entry.media.ok_or(BAD_ITEM)?)
    })
    .await
    .map_err(|_| BAD_ITEM)?
}

fn open_workshop_item(id: &str, mut open: impl FnMut(&str) -> bool) -> Result<(), String> {
    if !valid_id(id) {
        return Err(BAD_ITEM.into());
    }
    let native = format!("steam://url/CommunityFilePage/{id}");
    let web = format!("https://steamcommunity.com/sharedfiles/filedetails/?id={id}");
    if open(&native) || open(&web) {
        Ok(())
    } else {
        Err("Не удалось открыть карточку Steam.".into())
    }
}

#[tauri::command]
pub fn open_steam_workshop_item(window: WebviewWindow, id: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if window.label() != "main" {
        return Err(BAD_ITEM.into());
    }
    open_workshop_item(&id, |url| window.opener().open_url(url, None::<&str>).is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn steam_item_opens_the_client_then_uses_official_https_if_needed() {
        let mut opened = Vec::new();
        open_workshop_item("9007199254740993", |url| {
            opened.push(url.to_owned());
            url.starts_with("https://")
        })
        .unwrap();
        assert_eq!(
            opened,
            [
                "steam://url/CommunityFilePage/9007199254740993",
                "https://steamcommunity.com/sharedfiles/filedetails/?id=9007199254740993"
            ]
        );
        let mut calls = 0;
        open_workshop_item("1", |_| {
            calls += 1;
            true
        })
        .unwrap();
        assert_eq!(calls, 1);
        for id in ["0", "01", "1/2", "1?x=y", "18446744073709551616"] {
            assert!(open_workshop_item(id, |_| panic!("invalid ID reached opener")).is_err());
        }
    }

    #[test]
    fn catalogs_direct_numeric_items_and_passive_assets_only() {
        let tmp = std::env::temp_dir().join(format!("sombra-gallery-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("2345678917")).unwrap();
        fs::create_dir_all(tmp.join("3456789128")).unwrap();
        fs::create_dir_all(tmp.join("not-numeric")).unwrap();
        let base = tmp.canonicalize().unwrap();
        let video = base.join("2345678917");
        fs::write(video.join("project.json"), br#"{"title":"Zeta","type":"video","file":"a.mp4","preview":"p.png","tags":["Nature"]}"#).unwrap();
        fs::write(video.join("a.mp4"), b"\0\0\0\x18ftypisom").unwrap();
        fs::write(video.join("p.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        let scene = base.join("3456789128");
        fs::write(
            scene.join("project.json"),
            br#"{"title":"Alfa","type":"scene","file":"../2345678917/a.mp4","preview":"p.png"}"#,
        )
        .unwrap();
        fs::write(scene.join("p.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        fs::write(base.join("not-numeric/project.json"), b"{}").unwrap();
        let list = scan(&base).unwrap();
        assert_eq!(
            list.items
                .iter()
                .map(|item| item.title.as_str())
                .collect::<Vec<_>>(),
            ["Alfa", "Zeta"]
        );
        assert_eq!(list.items[0].import_kind, Some("preview"));
        assert_eq!(list.items[1].import_kind, Some("video"));
        assert_eq!(list.items[1].tags, ["Nature"]);
        assert_eq!(project(&base, "../2345678917").is_none(), true);
        let file = project(&base, "2345678917").unwrap().media.unwrap();
        assert_eq!(fs::read(file).unwrap(), b"\0\0\0\x18ftypisom");
        fs::remove_dir_all(&base).unwrap();
    }
}
