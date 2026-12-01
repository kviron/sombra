//! KLIPY v1 formats for clips, still memes and stickers.
use super::klipy::{cdn_url, publication, title};
use super::{Gif, MediaKind};
use serde_json::Value;

pub(super) fn native_results(kind: MediaKind, response: &Value) -> Vec<Gif> {
    response["data"]["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|value| item(kind, value))
        .collect()
}

pub(super) fn native_resolve(link: &str, response: &Value) -> Option<Gif> {
    let (kind, requested) = publication(link)?;
    response["data"]["data"]
        .as_array()?
        .iter()
        .find_map(|value| {
            let canonical = value["slug"].as_str()?;
            // Search adds a KLIPY attribution suffix; items may return the canonical slug.
            let suffix_matches = requested
                .strip_prefix(canonical)
                .and_then(|tail| tail.strip_prefix("--k"))
                .is_some_and(|tail| {
                    (8..=32).contains(&tail.len())
                        && tail.bytes().all(|c| c.is_ascii_alphanumeric())
                });
            if requested != canonical && !suffix_matches {
                return None;
            }
            let mut media = item(kind, value)?;
            media.link = link.to_owned();
            Some(media)
        })
}

fn item(kind: MediaKind, value: &Value) -> Option<Gif> {
    if value["type"] != kind.item_type() {
        return None;
    }
    let slug = value["slug"].as_str()?;
    let generated = format!("{}{slug}", kind.prefix());
    // v1 memes provide a slug rather than a publication URL. Never reconstruct media CDN URLs.
    let link = value["url"].as_str().unwrap_or(&generated);
    let (actual, _) = publication(link)?;
    if actual != kind {
        return None;
    }
    let files = &value["file"];
    match kind {
        MediaKind::Clip => {
            let video = cdn_url(&files["mp4"])?;
            let preview = cdn_url(&files["webp"]);
            let metadata = &value["file_meta"]["mp4"];
            Some(Gif {
                kind,
                link: link.to_owned(),
                title: title(value),
                preview_type: if preview.is_some() { "image" } else { "video" },
                preview: preview.unwrap_or_else(|| video.clone()),
                video,
                image: None,
                width: metadata["width"].as_u64().unwrap_or(0),
                height: metadata["height"].as_u64().unwrap_or(0),
            })
        }
        MediaKind::Meme | MediaKind::Sticker => {
            let formats = match kind {
                MediaKind::Sticker => ["webp", "png", "gif"],
                _ => ["webp", "png", "jpg"],
            };
            let full = ["md", "sm", "hd", "xs"]
                .into_iter()
                .flat_map(|size| formats.map(move |format| &files[size][format]))
                .find(|media| cdn_url(&media["url"]).is_some())?;
            let image = cdn_url(&full["url"])?;
            let preview = formats
                .into_iter()
                .find_map(|format| cdn_url(&files["xs"][format]["url"]))
                .unwrap_or_else(|| image.clone());
            Some(Gif {
                kind,
                link: link.to_owned(),
                title: title(value),
                preview_type: "image",
                preview,
                video: String::new(),
                image: Some(image),
                width: full["width"].as_u64().unwrap_or(0),
                height: full["height"].as_u64().unwrap_or(0),
            })
        }
        MediaKind::Gif => None,
    }
}
