use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use reqwest::{Client, Url};
use serde_json::{json, Value};

const API: &str = "https://api.steampowered.com/IPublishedFileService/QueryFiles/v1/";
const WALLPAPER_ENGINE: u64 = 431960;
const LIMIT: usize = 24;
const MAX_BYTES: usize = 768 * 1024;
const BACKOFF: Duration = Duration::from_secs(2);
const UNAVAILABLE: &str = "Не удалось получить каталог Steam. Попробуйте позже.";
static LAST_REQUEST: Mutex<Option<Instant>> = Mutex::new(None);

fn valid_cursor(value: &Value) -> Option<&str> {
    value.as_str().filter(|value| {
        !value.is_empty()
            && value.len() <= 256
            && value.bytes().all(|c| c.is_ascii_alphanumeric() || b"+/=_-".contains(&c))
    })
}

fn request_body(search: &str, request: &Value) -> Value {
    let query_type = match request["sort"].as_str() {
        Some("recent") => 1,      // RankedByPublicationDate
        Some("updated") => 21,    // RankedByLastUpdatedDate
        Some("subscribed") => 9,  // RankedByTotalUniqueSubscriptions
        Some("trending") => 3,    // RankedByTrend
        Some("rated") => 0,       // RankedByVote
        _ if search.is_empty() => 9,
        _ => 12,                  // RankedByTextSearch
    };
    let mut body = json!({
        "appid": WALLPAPER_ENGINE, "creator_appid": WALLPAPER_ENGINE,
        "query_type": query_type, "filetype": 0, "page": 1,
        "cursor": valid_cursor(&request["cursor"]).unwrap_or("*"), "numperpage": LIMIT,
        "search_text": search, "excludedtags": ["Mature"],
        "ids_only": false, "return_tags": true, "return_previews": true
    });
    if query_type == 3 {
        body["days"] = json!(7);
    }
    let tags = match request["kind"].as_str() {
        Some("video") => Some(json!(["Video"])),
        Some("image") => Some(json!(["Image", "Picture"])),
        Some("web") => Some(json!(["Web"])),
        Some("scene") => Some(json!(["Scene"])),
        _ => None,
    };
    if let Some(tags) = tags {
        body["requiredtags"] = tags;
        body["match_all_tags"] = json!(false);
    }
    body
}

fn wallpaper_kind(tag: &str) -> Option<&'static str> {
    for (name, kind) in [("Video", "video"), ("Image", "image"), ("Picture", "image"), ("Web", "web"), ("Scene", "scene")] {
        if tag.eq_ignore_ascii_case(name) {
            return Some(kind);
        }
    }
    None
}

fn unsigned(value: &Value) -> Option<u64> {
    value
        .as_u64()
        .or_else(|| value.as_str().and_then(|s| s.parse().ok()))
}

fn clean(value: &str, max: usize) -> String {
    value
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect()
}

fn preview(input: &str) -> Option<String> {
    if input.len() > 1024 {
        return None;
    }
    let url = Url::parse(input).ok()?;
    if url.scheme() != "https"
        || url.port_or_known_default() != Some(443)
        || !url.username().is_empty()
        || url.password().is_some()
        || !matches!(
            url.host_str()?,
            "images.steamusercontent.com"
                | "cdn.steamusercontent.com"
                | "steamuserimages-a.akamaihd.net"
        )
    {
        return None;
    }
    Some(url.into())
}

fn catalog(data: Value) -> Option<Vec<Value>> {
    let resp = data.get("response")?;
    let Some(rows) = resp.get("publishedfiledetails").and_then(Value::as_array) else {
        return (unsigned(&resp["total"]) == Some(0)).then(Vec::new);
    };
    Some(
        rows.iter()
            .take(LIMIT)
            .filter_map(|row| {
                if row["banned"] == true
                    || row.get("result").is_some_and(|v| unsigned(v) != Some(1))
                    || row
                        .get("visibility")
                        .is_some_and(|v| unsigned(v) != Some(0))
                    || unsigned(&row["consumer_appid"]) != Some(WALLPAPER_ENGINE)
                {
                    return None;
                }
                let id = unsigned(&row["publishedfileid"])
                    .filter(|id| *id != 0)?
                    .to_string();
                let title = clean(row["title"].as_str()?, 120);
                if title.is_empty()
                    || row["tags"].as_array().into_iter().flatten().any(|tag| {
                        tag["tag"]
                            .as_str()
                            .or_else(|| tag.as_str())
                            .is_some_and(|tag| tag.eq_ignore_ascii_case("Mature"))
                    })
                {
                    return None;
                }
                let tags: Vec<_> = row["tags"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .take(12)
                    .filter_map(|tag| tag["tag"].as_str().or_else(|| tag.as_str()))
                    .map(|tag| clean(tag, 36))
                    .filter(|tag| !tag.is_empty())
                    .collect();
                let kind = row["tags"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|tag| tag["tag"].as_str().or_else(|| tag.as_str()))
                    .find_map(wallpaper_kind);
                let preview = row["preview_url"].as_str().and_then(preview);
                let mut item = json!({"id": id, "title": title, "tags": tags, "previewUrl": preview, "kind": kind});
                // Steam reports the primary published file, not its preview, actual network
                // transfer or total library usage (which can include child items).
                if let Some(bytes) = unsigned(&row["file_size"]).filter(|n| (1..=9_007_199_254_740_991).contains(n)) {
                    item["publishedFileBytes"] = json!(bytes);
                }
                Some(item)
            })
            .collect(),
    )
}

async fn read_limited(mut response: reqwest::Response) -> Result<Value, String> {
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|len| len > MAX_BYTES as u64)
    {
        return Err(UNAVAILABLE.into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| UNAVAILABLE)? {
        if body.len() + chunk.len() > MAX_BYTES {
            return Err(UNAVAILABLE.into());
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|_| UNAVAILABLE.into())
}

pub(super) async fn search(request: &Value) -> Result<Value, String> {
    // Optional service credential. Never serialized or stored in user settings.
    let key = std::env::var("MINES_STEAM_WORKSHOP_KEY")
        .ok()
        .filter(|v| v.len() == 32 && v.bytes().all(|c| c.is_ascii_hexdigit()));
    let Some(key) = key else {
        return Ok(json!({"configured": false, "items": []}));
    };
    if request["status_only"] == true {
        return Ok(json!({"configured": true, "items": [], "catalogFilters": true}));
    }
    let query = clean(request["query"].as_str().unwrap_or(""), 100);
    {
        let mut last = LAST_REQUEST.lock().map_err(|_| UNAVAILABLE)?;
        if last.is_some_and(|t| t.elapsed() < BACKOFF) {
            return Err("Подождите пару секунд перед следующим поиском.".into());
        }
        *last = Some(Instant::now());
    }
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|_| UNAVAILABLE)?;
    // Service interfaces consume input_json. Keep the Steam credential out of URLs and logs.
    let encoded = request_body(&query, request).to_string();
    let mut url = Url::parse(API).map_err(|_| UNAVAILABLE)?;
    url.query_pairs_mut().append_pair("input_json", &encoded);
    let mut credential = reqwest::header::HeaderValue::from_str(&key).map_err(|_| UNAVAILABLE)?;
    credential.set_sensitive(true);
    let response = client
        .get(url)
        .header("x-webapi-key", credential)
        .send()
        .await
        .map_err(|_| UNAVAILABLE)?;
    let body = read_limited(response).await?;
    catalog_page(body, request)
}

fn catalog_page(body: Value, request: &Value) -> Result<Value, String> {
    // Pagination belongs to the upstream cursor, not the number of items which
    // survive our public metadata policy. A filtered page may legitimately be empty.
    let next = valid_cursor(&body["response"]["next_cursor"])
        .filter(|cursor| Some(*cursor) != valid_cursor(&request["cursor"]))
        .map(str::to_owned);
    let items = catalog(body).ok_or(UNAVAILABLE)?;
    Ok(json!({"configured": true, "items": items, "catalogFilters": true, "nextCursor": next}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn filtered_pages_preserve_upstream_progress_without_repeating_cursors() {
        let body = json!({"response":{"next_cursor":"page-2","total":1000,"publishedfiledetails":[{"publishedfileid":"3","title":"Excluded","consumer_appid":431960,"tags":[{"tag":"Mature"}]}]}});
        let page = catalog_page(body.clone(), &json!({"cursor":"page-1"})).unwrap();
        assert_eq!(page["items"], json!([]));
        assert_eq!(page["nextCursor"], "page-2");
        let repeated = catalog_page(body, &json!({"cursor":"page-2"})).unwrap();
        assert_eq!(repeated["nextCursor"], Value::Null);
        let end = catalog_page(json!({"response":{"total":0}}), &Value::Null).unwrap();
        assert_eq!(end["nextCursor"], Value::Null);
    }

    #[test]
    fn only_returns_sanitized_wallpaper_metadata() {
        let data = json!({"response":{"publishedfiledetails":[
            {"publishedfileid":"9007199254740993","title":"Nebula","consumer_appid":431960,"preview_url":"https://images.steamusercontent.com/example","file_size":"208377344","preview_file_size":"514076","file_url":"private"},
            {"publishedfileid":"2","title":"Wrong app","consumer_appid":570},
            {"publishedfileid":"3","title":"Undesired","consumer_appid":431960,"tags":[{"tag":"Mature"}]},
            {"publishedfileid":"4","title":"Bad preview","consumer_appid":431960,"file_size":"0","preview_file_size":"514076","preview_url":"https://images.steamusercontent.com.evil.example/a"},
            {"publishedfileid":"5","title":"Hidden","consumer_appid":431960,"visibility":1},
            {"publishedfileid":"6","title":"Unknown app"},
            {"publishedfileid":"7","title":"Malformed app","consumer_appid":"unknown"},
            {"publishedfileid":"8","title":"Malformed visibility","consumer_appid":431960,"visibility":"unknown"},
            {"publishedfileid":"9","title":"Undesired flat tag","consumer_appid":431960,"tags":["Mature"]}
        ]}});
        let list = catalog(data).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["id"], "9007199254740993");
        assert!(list[0].get("file_url").is_none());
        assert_eq!(list[0]["publishedFileBytes"], 208377344);
        assert!(list[1].get("publishedFileBytes").is_none());
        assert_eq!(list[1]["previewUrl"], Value::Null);
        assert_eq!(catalog(json!({"response":{"total":0}})), Some(vec![]));
        assert_eq!(request_body("&appid=1", &Value::Null)["appid"], WALLPAPER_ENGINE);
    }
    #[test]
    fn catalog_query_only_allows_documented_sorts_and_fixed_wallpaper_types() {
        for (sort, code) in [("recent", 1), ("updated", 21), ("subscribed", 9), ("trending", 3), ("rated", 0), ("relevance", 12)] {
            let data = request_body("Aurora", &json!({"sort": sort, "kind": "scene", "cursor": "AAAA+=/"}));
            assert_eq!(data["query_type"], code);
            assert_eq!(data["requiredtags"], json!(["Scene"]));
            assert_eq!(data["cursor"], "AAAA+=/");
            assert_eq!(data["days"].as_u64(), (sort == "trending").then_some(7));
        }
        let data = request_body("", &json!({"sort": 99, "kind": "__proto__", "cursor": "bad?appid=1"}));
        assert_eq!(data["query_type"], 9);
        assert_eq!(data["cursor"], "*");
        assert!(data.get("requiredtags").is_none());
        assert_eq!(data["excludedtags"], json!(["Mature"]));
        let data = request_body("", &json!({"kind": "image"}));
        assert_eq!(data["requiredtags"], json!(["Image", "Picture"]));
        assert_eq!(data["match_all_tags"], false);
    }

    #[tokio::test]
    async fn reads_mock_json_and_rejects_non_success() {
        use axum::{http::StatusCode, routing::get, Json, Router};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let router = Router::new()
            .route(
                "/ok",
                get(|| async { Json(json!({"response":{"total":0}})) }),
            )
            .route(
                "/error",
                get(|| async { (StatusCode::FORBIDDEN, "should not leak") }),
            );
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = Client::builder().no_proxy().build().unwrap();
        let read = client
            .get(format!("http://{addr}/ok"))
            .send()
            .await
            .unwrap();
        assert_eq!(catalog(read_limited(read).await.unwrap()), Some(vec![]));
        let bad = client
            .get(format!("http://{addr}/error"))
            .send()
            .await
            .unwrap();
        assert_eq!(read_limited(bad).await.unwrap_err(), UNAVAILABLE);
        server.abort();
    }
}
