use super::*;
use serde_json::json;

#[tokio::test]
async fn gif_operations_require_a_user_session() {
    use super::super::{api_router, id, Backend};

    let path = std::env::temp_dir().join(id()).join("db.json");
    let mut backend = Backend::open(path).unwrap();
    let owner = backend.db["users"][0]["id"].clone();
    let group = backend.db["groups"][0]["id"].clone();
    let channel = backend.db["groups"][0]["channels"][0]["id"].clone();
    let bot = backend.bot_management(
        &json!({"op":"create_bot","group":group,"name":"GIF Test","username":"giftest"}),
        owner.as_str().unwrap(),
    ).unwrap();
    let source = json!({"id":id(),"channel":channel,"user":owner,"text":"/ask GIF","time":super::super::now()});
    backend.db["messages"].as_array_mut().unwrap().push(source.clone());
    backend.enqueue_bots(&source).unwrap();
    let authorization = json!({"op":"bot_authorize_update","bot_token":bot["token"],"update_id":1});
    backend.request(authorization).unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/api", listener.local_addr().unwrap());
    let server =
        tokio::spawn(async move { axum::serve(listener, api_router(backend)).await.unwrap() });
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::new();
    for request in [
        json!({"op":"gif_search","query":"😂"}),
        json!({"op":"gif_resolve","link":"https://klipy.com/gifs/kid-monk"}),
        json!({"op":"bot_gif_search","query":"😂","update_id":1}),
        json!({"op":"bot_gif_resolve","link":"https://klipy.com/gifs/kid-monk","update_id":1}),
    ] {
        let response = client.post(&url).json(&request).send().await.unwrap();
        assert_eq!(response.status(), 401);
    }
    let response = client.post(&url)
        .bearer_auth(bot["token"].as_str().unwrap())
        .json(&json!({"op":"bot_gif_search","update_id":1,"query":"x".repeat(81)}))
        .send().await.unwrap();
    let body: serde_json::Value = response.json().await.unwrap();
    assert!(matches!(body["error"].as_str(), Some("GIF_DISABLED" | "GIF_INVALID_REQUEST")), "{body}");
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
