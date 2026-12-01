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
    let bot = backend
        .bot_management(
            &json!({"op":"create_bot","group":group,"name":"GIF Test","username":"giftest"}),
            owner.as_str().unwrap(),
        )
        .unwrap();
    let source = json!({"id":id(),"channel":channel,"user":owner,"text":"/ask GIF","time":super::super::now()});
    backend.db["messages"]
        .as_array_mut()
        .unwrap()
        .push(source.clone());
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
    let response = client
        .post(&url)
        .bearer_auth(bot["token"].as_str().unwrap())
        .json(&json!({"op":"bot_gif_search","update_id":1,"query":"x".repeat(81)}))
        .send()
        .await
        .unwrap();
    let body: serde_json::Value = response.json().await.unwrap();
    assert!(
        matches!(
            body["error"].as_str(),
            Some("GIF_DISABLED" | "GIF_INVALID_REQUEST")
        ),
        "{body}"
    );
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

#[test]
fn clips_and_memes_have_strict_publication_links_and_distinct_formats() {
    assert_eq!(
        klipy::publication("https://klipy.com/clips/cheers"),
        Some((MediaKind::Clip, "cheers"))
    );
    assert_eq!(
        klipy::publication("https://klipy.com/static-memes/dr-evil"),
        Some((MediaKind::Meme, "dr-evil"))
    );
    assert_eq!(
        klipy::publication("https://klipy.com/clips/a?key=private"),
        None
    );
    assert_eq!(
        klipy::publication("https://klipy.com@evil.test/clips/a"),
        None
    );
    let clips = json!({"data":{"data":[{"type":"clip","slug":"cheers--tracking-id","url":"https://klipy.com/clips/cheers","title":"Cheers","file":{"mp4":"https://static.klipy.com/cheers.mp4","webp":"https://static.klipy.com/cheers.webp"},"file_meta":{"mp4":{"width":720,"height":400}}},{"type":"ad","slug":"ad"}]}});
    let result = klipy::native_results(MediaKind::Clip, &clips);
    assert_eq!(result.len(), 1);
    assert_eq!(result[0].kind, MediaKind::Clip);
    assert_eq!(result[0].width, 720);
    assert_eq!(result[0].preview_type, "image");
    let memes = json!({"data":{"data":[{"type":"static_meme","slug":"dr-evil","title":"Dr Evil","file":{"md":{"webp":{"url":"https://static.klipy.com/dr-evil.webp","width":300,"height":220}}}},{"type":"static_meme","slug":"bad","file":{"md":{"webp":{"url":"https://evil.test/image.webp"}}}}]}});
    let result = klipy::native_results(MediaKind::Meme, &memes);
    assert_eq!(result.len(), 1);
    assert!(result[0].video.is_empty());
    assert_eq!(
        result[0].image.as_deref(),
        Some("https://static.klipy.com/dr-evil.webp")
    );
    assert_eq!(result[0].link, "https://klipy.com/static-memes/dr-evil");
}

#[tokio::test]
#[ignore = "requires a configured KLIPY API key and network access"]
async fn live_klipy_v1_media_search_and_restore_from_publication() {
    let provider = klipy::Klipy::from_env().expect("KLIPY key is required");
    for kind in [MediaKind::Clip, MediaKind::Meme, MediaKind::Sticker] {
        let items = provider.search("cat", kind).await.expect("media search");
        assert!(!items.is_empty(), "empty {kind:?} results");
        let first = &items[0];
        assert_eq!(first.kind, kind);
        assert!(first.width > 0 && first.height > 0);
        let restored = provider
            .resolve(&first.link)
            .await
            .expect("media resolve")
            .expect("available item");
        assert_eq!(restored.kind, kind);
        assert_eq!(restored.link, first.link);
        if matches!(kind, MediaKind::Meme | MediaKind::Sticker) {
            assert!(restored.image.is_some());
        } else {
            assert!(!restored.video.is_empty());
        }
    }
}

#[test]
fn klipy_stickers_resolve_to_transparent_images_and_skip_untrusted_items() {
    let response = json!({"data":{"data":[
        {"type":"sticker","slug":"happy-cat","title":"Happy cat","file":{
            "xs":{"webp":{"url":"https://static.klipy.com/cat-preview.webp","width":80,"height":80}},
            "md":{
                "jpg":{"url":"https://static.klipy.com/opaque.jpg","width":320,"height":200},
                "webp":{"url":"https://static1.klipy.com/cat.webp","width":320,"height":200}
            }
        }},
        {"type":"ad","slug":"ad"},
        {"type":"sticker","slug":"untrusted","file":{"md":{"webp":{"url":"https://evil.test/image.webp"}}}}
    ]}});
    let results = klipy::native_results(MediaKind::Sticker, &response);
    assert_eq!(results.len(), 1);
    let sticker = &results[0];
    assert_eq!(sticker.kind, MediaKind::Sticker);
    assert_eq!(sticker.link, "https://klipy.com/stickers/happy-cat");
    assert_eq!(sticker.preview, "https://static.klipy.com/cat-preview.webp");
    assert_eq!(
        sticker.image.as_deref(),
        Some("https://static1.klipy.com/cat.webp")
    );
    assert!(sticker.video.is_empty());
    assert_eq!((sticker.width, sticker.height), (320, 200));
    let tracked = "https://klipy.com/stickers/happy-cat--kabcd1234";
    assert_eq!(
        klipy::native_resolve(tracked, &response).unwrap().link,
        tracked
    );
    assert!(
        klipy::native_resolve("https://klipy.com/stickers/happy-cat?redirect=x", &response)
            .is_none()
    );
}

#[test]
fn tracked_meme_links_restore_without_resolving_an_unrelated_item() {
    let response = json!({"data":{"data":[{"type":"static_meme","slug":"cat","file":{"md":{"webp":{"url":"https://static.klipy.com/cat.webp","width":300,"height":200}}}}]}});
    let tracked = "https://klipy.com/static-memes/cat--kZuw8aCBS";
    let item = super::native_media::native_resolve(tracked, &response).unwrap();
    assert_eq!(item.link, tracked);
    assert!(super::native_media::native_resolve(
        "https://klipy.com/static-memes/dog--kZuw8aCBS",
        &response
    )
    .is_none());
    assert!(super::native_media::native_resolve(
        "https://klipy.com/static-memes/cat--kevil",
        &response
    )
    .is_none());
}
