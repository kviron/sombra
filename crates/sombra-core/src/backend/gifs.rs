use serde::Serialize;
use serde_json::{json, Value};

mod klipy;
mod native_media;
#[cfg(test)]
mod tests;

#[derive(Serialize)]
pub(super) struct Gif {
    kind: MediaKind,
    link: String,
    title: String,
    preview: String,
    video: String,
    image: Option<String>,
    #[serde(rename = "previewType")]
    preview_type: &'static str,
    width: u64,
    height: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum MediaKind {
    Gif,
    Clip,
    Meme,
    Sticker,
}

impl MediaKind {
    fn parse(value: Option<&Value>) -> Result<Self, String> {
        match value {
            None => Ok(Self::Gif),
            Some(Value::String(value)) => match value.as_str() {
                "gif" => Ok(Self::Gif),
                "clip" => Ok(Self::Clip),
                "meme" => Ok(Self::Meme),
                "sticker" => Ok(Self::Sticker),
                _ => Err("GIF_INVALID_REQUEST".into()),
            },
            _ => Err("GIF_INVALID_REQUEST".into()),
        }
    }
    fn endpoint(self) -> &'static str {
        match self {
            Self::Gif => "gifs",
            Self::Clip => "clips",
            Self::Meme => "static-memes",
            Self::Sticker => "stickers",
        }
    }
    fn item_type(self) -> &'static str {
        match self {
            Self::Gif => "gif",
            Self::Clip => "clip",
            Self::Meme => "static_meme",
            Self::Sticker => "sticker",
        }
    }
    fn prefix(self) -> String {
        format!("https://klipy.com/{}/", self.endpoint())
    }
}

#[derive(Clone, Default)]
pub(super) struct GifService {
    klipy: Option<klipy::Klipy>,
}

impl GifService {
    pub(super) fn from_env() -> Self {
        Self {
            klipy: klipy::Klipy::new(klipy::configured_key().unwrap_or_default()),
        }
    }

    pub(super) fn configured_in_env() -> bool {
        klipy::configured_key().is_some()
    }

    pub(super) fn with_credential(&self, credential: Option<&str>) -> Self {
        let Some(key) = credential else { return self.clone() };
        Self {
            klipy: self.klipy.clone().map(|provider| provider.with_credential(key)),
        }
    }

    fn active(&self) -> Option<&klipy::Klipy> {
        self.klipy.as_ref().filter(|provider| provider.configured())
    }

    pub(super) fn provider(&self) -> Option<Value> {
        self.active().map(|_| klipy::description())
    }

    pub(super) async fn request(&self, request: &Value) -> Result<Value, String> {
        let provider = self.active().ok_or("GIF_DISABLED")?;
        if request["op"] == "gif_search" {
            let kind = MediaKind::parse(request.get("kind"))?;
            let query = request["query"]
                .as_str()
                .ok_or("GIF_INVALID_REQUEST")?
                .trim();
            if query.chars().count() > 80 {
                return Err("GIF_INVALID_REQUEST".into());
            }
            return provider
                .search(query, kind)
                .await
                .map(|items| json!({"items":items}));
        }
        let link = request["link"].as_str().ok_or("GIF_INVALID_REQUEST")?;
        provider.resolve(link).await.map(|item| json!(item))
    }
}
