use super::*;
use serde_json::json;

#[tokio::test]
async fn gif_operations_require_a_user_session() {
    use super::super::{api_router, id, Backend};

    let path = std::env::temp_dir().join(id()).join("db.json");
    let backend = Backend::open(path).unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/api", listener.local_addr().unwrap());
    let server =
        tokio::spawn(async move { axum::serve(listener, api_router(backend)).await.unwrap() });
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::new();
    for request in [
        json!({"op":"gif_search","query":"😂"}),
        json!({"op":"gif_resolve","link":"https://klipy.com/gifs/kid-monk"}),
    ] {
        let response = client.post(&url).json(&request).send().await.unwrap();
        assert_eq!(response.status(), 401);
    }
    server.abort();
}

#[test]
fn accepts_only_publication_links_from_the_provider() {
    let url = "https://klipy.com/gifs/kid-monk--kI85iIoTn";
    assert_eq!(klipy::slug(url), Some("kid-monk--kI85iIoTn"));
    for bad in [
        "https://klipy.com.other.test/gifs/hi",
        "https://klipy.com@other.test/gifs/hi",
        "http://klipy.com/gifs/hi",
        "https://klipy.com/gifs/hi?q=test",
        "https://klipy.com/gifs/hi/extra",
        "https://klipy.com/gifs/%2e%2e",
        "https://klipy.com/gifs/",
    ] {
        assert_eq!(klipy::slug(bad), None, "{bad}");
    }
}

#[test]
fn ignores_non_media_and_untrusted_urls_in_provider_results() {
    let result = json!({"results": [
        {"itemurl":"https://klipy.com/gifs/kid-monk", "content_description":"Смешно",
         "media_formats":{"tinymp4":{"url":"https://static.klipy.com/example.mp4"},
                          "mp4":{"url":"https://static1.klipy.com/example.mp4","dims":[320,240]}}},
        {"itemurl":"https://klipy.com/gifs/ad", "media_formats":{"mp4":{"url":"https://static.klipy.com.evil.test/1.mp4"}}},
        {"itemurl":"https://unrelated.test/gifs/fake","media_formats":{"mp4":{"url":"https://static.klipy.com/2.mp4"}}}
    ]});
    let gifs = klipy::search_results(&result);
    assert_eq!(gifs.len(), 1);
    assert_eq!(gifs[0].title, "Смешно");
    assert_eq!(gifs[0].width, 320);
    assert_eq!(gifs[0].preview, "https://static.klipy.com/example.mp4");
}
