use std::{sync::Arc, time::Duration};

use reqwest::{redirect::Policy, Client, RequestBuilder, StatusCode, Url};
use serde_json::{json, Value};
use tokio::sync::Semaphore;

pub(super) use super::native_media::{native_resolve, native_results};
use super::{Gif, MediaKind};

const API: &str = "https://api.klipy.com";
const PUBLICATION: &str = "https://klipy.com/gifs/";

pub(super) fn description() -> Value {
    json!({
        "name": "KLIPY",
        "linkPrefix": PUBLICATION,
        "kinds": ["gif", "clip", "meme", "sticker"],
        "linkPrefixes": {
            "gif": PUBLICATION,
            "clip": MediaKind::Clip.prefix(),
            "meme": MediaKind::Meme.prefix(),
            "sticker": MediaKind::Sticker.prefix(),
        }
    })
}

pub(super) fn publication(link: &str) -> Option<(MediaKind, &str)> {
    for kind in [
        MediaKind::Gif,
        MediaKind::Clip,
        MediaKind::Meme,
        MediaKind::Sticker,
    ] {
        if let Some(slug) = link.strip_prefix(&kind.prefix()) {
            if !slug.is_empty()
                && slug.len() <= 160
                && slug
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
            {
                return Some((kind, slug));
            }
        }
    }
    None
}

pub(super) fn slug(link: &str) -> Option<&str> {
    publication(link)
        .filter(|(kind, _)| *kind == MediaKind::Gif)
        .map(|(_, slug)| slug)
}

pub(super) fn configured_key() -> Option<String> {
    ["KLIPY_API_KEY", "KLIPPY_API_KEY"]
        .into_iter()
        .filter_map(|name| std::env::var(name).ok())
        .find(|key| {
            !key.is_empty()
                && key
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
        })
}

#[derive(Clone)]
pub(super) struct Klipy {
    key: String,
    client: Client,
    concurrency: Arc<Semaphore>,
}

impl Klipy {
    #[cfg(test)]
    pub(super) fn from_env() -> Option<Self> {
        Self::new(configured_key()?)
    }

    pub(super) fn with_credential(mut self, key: &str) -> Self {
        self.key = key.to_owned();
        self
    }

    pub(super) fn configured(&self) -> bool {
        !self.key.is_empty()
    }

    pub(super) fn new(key: String) -> Option<Self> {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = Client::builder()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(8))
            .build()
            .ok()?;
        Some(Self {
            key,
            client,
            concurrency: Arc::new(Semaphore::new(8)),
        })
    }

    pub(super) async fn search(&self, query: &str, kind: MediaKind) -> Result<Vec<Gif>, String> {
        if kind != MediaKind::Gif {
            let action = if query.is_empty() {
                "trending"
            } else {
                "search"
            };
            let mut url = Url::parse(&format!(
                "{API}/api/v1/{}/{}/{action}",
                self.key,
                kind.endpoint()
            ))
            .map_err(|_| "GIF_UPSTREAM")?;
            url.query_pairs_mut().extend_pairs([
                ("locale", "ru"),
                ("content_filter", "medium"),
                ("page", "1"),
                ("per_page", "24"),
            ]);
            if !query.is_empty() {
                url.query_pairs_mut().append_pair("q", query);
            }
            return self
                .fetch(self.client.get(url))
                .await
                .map(|response| native_results(kind, &response));
        }
        let path = if query.is_empty() {
            "featured"
        } else {
            "search"
        };
        let mut url = Url::parse(&format!("{API}/v2/{path}")).map_err(|_| "GIF_UPSTREAM")?;
        url.query_pairs_mut().extend_pairs([
            ("key", self.key.as_str()),
            ("locale", "ru_RU"),
            ("contentfilter", "medium"),
            ("limit", "24"),
            ("media_filter", "tinymp4,mp4"),
        ]);
        if !query.is_empty() {
            url.query_pairs_mut().append_pair("q", query);
        }
        self.fetch(self.client.get(url))
            .await
            .map(|value| search_results(&value))
    }

    pub(super) async fn resolve(&self, link: &str) -> Result<Option<Gif>, String> {
        let (kind, publication) = publication(link).ok_or("GIF_INVALID_REQUEST")?;
        let mut url = Url::parse(&format!(
            "{API}/api/v1/{}/{}/items",
            self.key,
            kind.endpoint()
        ))
        .map_err(|_| "GIF_UPSTREAM")?;
        url.query_pairs_mut().append_pair("slugs", publication);
        let response = self.fetch(self.client.get(url)).await;
        match response {
            Ok(value) => {
                if kind == MediaKind::Gif {
                    Ok(resolve_result(link, &value))
                } else {
                    Ok(native_resolve(link, &value))
                }
            }
            Err(error) if error == "GIF_NOT_FOUND" => Ok(None),
            Err(error) => Err(error),
        }
    }

    async fn fetch(&self, request: RequestBuilder) -> Result<Value, String> {
        let _permit = self
            .concurrency
            .try_acquire()
            .map_err(|_| "GIF_RATE_LIMIT")?;
        let response = request.send().await.map_err(|_| "GIF_UPSTREAM")?;
        match response.status() {
            StatusCode::NOT_FOUND => return Err("GIF_NOT_FOUND".into()),
            StatusCode::TOO_MANY_REQUESTS => return Err("GIF_RATE_LIMIT".into()),
            status if !status.is_success() => return Err("GIF_UPSTREAM".into()),
            _ => {}
        }
        response.json().await.map_err(|_| "GIF_UPSTREAM".into())
    }
}

pub(super) fn cdn_url(value: &Value) -> Option<String> {
    let raw = value.as_str()?;
    let url = Url::parse(raw).ok()?;
    (url.scheme() == "https"
        && matches!(
            url.host_str(),
            Some("static.klipy.com" | "static1.klipy.com" | "static2.klipy.com")
        )
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none())
    .then(|| raw.to_owned())
}

pub(super) fn title(value: &Value) -> String {
    ["content_description", "title"]
        .into_iter()
        .filter_map(|key| value[key].as_str().map(str::trim))
        .find(|value| !value.is_empty())
        .unwrap_or("GIF")
        .chars()
        .take(180)
        .collect()
}

pub(super) fn search_results(response: &Value) -> Vec<Gif> {
    response["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|value| {
            let link = value["itemurl"].as_str()?;
            slug(link)?;
            let formats = &value["media_formats"];
            let full = &formats["mp4"];
            let video = cdn_url(&full["url"])?;
            Some(Gif {
                kind: MediaKind::Gif,
                image: None,
                preview_type: "video",
                link: link.to_owned(),
                title: title(value),
                preview: cdn_url(&formats["tinymp4"]["url"]).unwrap_or_else(|| video.clone()),
                video,
                width: full["dims"][0].as_u64().unwrap_or(0),
                height: full["dims"][1].as_u64().unwrap_or(0),
            })
        })
        .collect()
}

fn resolve_result(link: &str, response: &Value) -> Option<Gif> {
    let slug = slug(link)?;
    let value = response["data"]["data"]
        .as_array()?
        .iter()
        .find(|item| item["type"] == "gif" && item["slug"] == slug)?;
    let files = &value["file"];
    let full = ["md", "sm", "hd", "xs"]
        .into_iter()
        .map(|size| &files[size]["mp4"])
        .find(|media| cdn_url(&media["url"]).is_some())?;
    let video = cdn_url(&full["url"])?;
    Some(Gif {
        kind: MediaKind::Gif,
        image: None,
        preview_type: "video",
        link: link.to_owned(),
        title: title(value),
        preview: cdn_url(&files["xs"]["mp4"]["url"]).unwrap_or_else(|| video.clone()),
        video,
        width: full["width"].as_u64().unwrap_or(0),
        height: full["height"].as_u64().unwrap_or(0),
    })
}
