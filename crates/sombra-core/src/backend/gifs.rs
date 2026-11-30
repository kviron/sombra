use serde::Serialize;
use serde_json::{json, Value};

mod klipy;
#[cfg(test)]
mod tests;

#[derive(Serialize)]
pub(super) struct Gif {
    link: String,
    title: String,
    preview: String,
    video: String,
    width: u64,
    height: u64,
}

#[derive(Clone, Default)]
pub(super) struct GifService {
    klipy: Option<klipy::Klipy>,
}

impl GifService {
    pub(super) fn from_env() -> Self {
        Self {
            klipy: klipy::Klipy::from_env(),
        }
    }

    pub(super) fn provider(&self) -> Option<Value> {
        self.klipy.as_ref().map(|_| klipy::description())
    }

    pub(super) async fn request(&self, request: &Value) -> Result<Value, String> {
        let provider = self.klipy.as_ref().ok_or("GIF_DISABLED")?;
        if request["op"] == "gif_search" {
            let query = request["query"]
                .as_str()
                .ok_or("GIF_INVALID_REQUEST")?
                .trim();
            if query.chars().count() > 80 {
                return Err("GIF_INVALID_REQUEST".into());
            }
            return provider
                .search(query)
                .await
                .map(|items| json!({"items":items}));
        }
        let link = request["link"].as_str().ok_or("GIF_INVALID_REQUEST")?;
        provider.resolve(link).await.map(|item| json!(item))
    }
}
