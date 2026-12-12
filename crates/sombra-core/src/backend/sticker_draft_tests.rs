use super::*;
use base64::engine::general_purpose::STANDARD;

fn image(seed: u8) -> String {
    use image::{codecs::png::PngEncoder, ImageEncoder};
    let mut png = Vec::new();
    PngEncoder::new(&mut png)
        .write_image(
            &[seed, 255, 0, 100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            2,
            2,
            image::ExtendedColorType::Rgba8,
        )
        .unwrap();
    format!("data:image/png;base64,{}", STANDARD.encode(png))
}

#[test]
fn sticker_draft_creation_and_pack_continuation_are_private_and_retryable() {
    let dir = std::env::temp_dir().join(id());
    let mut b = Backend::open(dir.join("db.json")).unwrap();
    let owner = b.db["users"][0].clone();
    let token = b.token(&owner, "draft", false).unwrap();
    let other = b.request(json!({"op":"register","name":"Other","email":"stickers-other@test.local","password":"strong-password"})).unwrap()["token"].clone();
    let group = b.db["groups"][0]["id"].clone();
    let bot = b.request(json!({"op":"create_bot","token":token,"group":group,"name":"Sombra","username":"sombra"})).unwrap();
    let stranger = b.request(json!({"op":"create_bot","token":token,"group":group,"name":"Stranger","username":"stranger"})).unwrap();
    b.sticker_drafts.bot_id = Some(s(&b.db["bots"][0], "id").into());
    let create = |token: &Value, pack: Value, name: Value, references: Value| json!({"op":"create_sticker_draft","token":token,"packId":pack,"name":name,"prompt":"Радостная лиса","references":references});
    let get = |op, token: &Value, draft: &Value| json!({"op":op,"token":token,"id":draft["id"]});
    let claim = json!({"op":"bot_claim_sticker_draft","bot_token":bot["token"]});
    let mut create_request = create(&json!(token), Value::Null, json!("Лиса"), json!([image(1)]));
    let mut anonymous = create_request.clone();
    anonymous.as_object_mut().unwrap().remove("token");
    assert_eq!(b.request(anonymous).unwrap_err(), "AUTH_REQUIRED");
    let draft = b.request(create_request.clone()).unwrap();
    assert_eq!(draft["status"], "queued");
    assert!(draft["references"].is_null());
    assert!(b.request(get("get_sticker_draft", &other, &draft)).is_err());
    assert!(b
        .request(get("apply_sticker_draft", &other, &draft))
        .is_err());
    assert!(b
        .request(json!({"op":"bot_claim_sticker_draft","bot_token":stranger["token"]}))
        .is_err());
    let work = b.request(claim.clone()).unwrap()["draft"].clone();
    assert_eq!(work["references"].as_array().unwrap().len(), 1);
    let mut finish = json!({"op":"bot_finish_sticker_draft","bot_token":bot["token"],"id":work["id"],"lease":"bad","text":"Готово", "images":[image(2)]});
    assert!(b.request(finish.clone()).is_err());
    finish["lease"] = work["lease"].clone();
    assert_eq!(b.request(finish).unwrap()["status"], "ready");
    assert_eq!(
        b.request(get("get_sticker_draft", &json!(token), &draft))
            .unwrap()["images"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(arr(&b.db["stickers"]).is_empty());
    let apply = get("apply_sticker_draft", &json!(token), &draft);
    let applied = b.request(apply.clone()).unwrap();
    assert_eq!(applied["status"], "applied");
    assert_eq!(b.request(apply).unwrap(), applied);
    assert_eq!(arr(&b.db["stickers"]).len(), 1);
    let pack_id = b.db["stickers"][0]["packId"].clone();
    assert!(b
        .request(create(&other, pack_id.clone(), Value::Null, json!([])))
        .is_err());
    create_request["packId"] = pack_id.clone();
    create_request["name"] = Value::Null;
    create_request["references"] = json!([]);
    create_request["prompt"] = json!("Та же лиса, но удивлённая");
    let continuation = b.request(create_request).unwrap();
    let work = b.request(claim).unwrap()["draft"].clone();
    assert_eq!(work["pack"]["items"].as_array().unwrap().len(), 1);
    assert_eq!(work["pack"]["items"][0]["imageIndex"], 0);
    assert_eq!(work["references"].as_array().unwrap().len(), 1);
    assert_eq!(b.request(json!({"op":"bot_finish_sticker_draft","bot_token":bot["token"],"id":work["id"],"lease":work["lease"],"text":"Удивление","images":[image(3)]})).unwrap()["status"], "ready");
    assert_eq!(
        b.request(get("apply_sticker_draft", &json!(token), &continuation))
            .unwrap()["status"],
        "applied"
    );
    assert_eq!(arr(&b.db["stickers"]).len(), 2);
    assert_eq!(b.db["stickers"][1]["packId"], pack_id);
    assert!(arr(&b.db["messages"]).is_empty());
    let draft = b
        .request(create(&json!(token), pack_id, Value::Null, json!([])))
        .unwrap();
    let lease = b
        .request(json!({"op":"bot_claim_sticker_draft","bot_token":bot["token"]}))
        .unwrap()["draft"]["lease"]
        .clone();
    let authorizes = json!({"op":"bot_authorize_sticker_draft","bot_token":bot["token"],"id":draft["id"],"lease":lease});
    assert_eq!(b.request(authorizes.clone()).unwrap()["ok"], true);
    let queued = b
        .request(create(&other, Value::Null, json!("Новый набор"), json!([])))
        .unwrap();
    let own_session = b.db["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["token_hash"] == token_hash(&token))
        .unwrap()["id"]
        .clone();
    b.request(json!({"op":"revoke_session","token":token,"session_id":own_session}))
        .unwrap();
    assert_eq!(
        b.request(authorizes).unwrap_err(),
        "STICKER_DRAFT_FORBIDDEN"
    );
    let claimed = b
        .request(json!({"op":"bot_claim_sticker_draft","bot_token":bot["token"]}))
        .unwrap();
    assert_eq!(claimed["draft"]["id"], queued["id"]);
    drop(b);
    let _ = std::fs::remove_dir_all(dir);
}


#[test]
fn direct_sticker_claims_require_worker_support_and_only_include_uploaded_references() {
    let dir = std::env::temp_dir().join(id());
    let mut backend = Backend::open(dir.join("db.json")).unwrap();
    let owner = backend.db["users"][0].clone();
    let token = backend.token(&owner, "direct", false).unwrap();
    let group = backend.db["groups"][0]["id"].clone();
    let bot = backend
        .request(json!({"op":"create_bot","token":token,"group":group,"name":"Sombra","username":"sombra"}))
        .unwrap();
    backend.sticker_drafts.bot_id = Some(s(&backend.db["bots"][0], "id").into());
    backend.request(json!({
        "op":"import_sticker_pack", "token":token, "pack":"Лисы",
        "stickers":[{"name":"Хитрая лиса","image":image(1)}]
    })).unwrap();
    let pack = backend.db["stickers"][0]["packId"].clone();
    let uploaded = image(2);
    let mut request = json!({
        "op":"create_sticker_draft", "token":token, "packId":pack,
        "prompt":"/direct", "references":[uploaded]
    });
    assert!(backend.request(request.clone()).is_err());
    request["prompt"] = json!("/direct\nУдивлённая лиса");
    backend.request(request).unwrap();
    let mut claim = json!({"op":"bot_claim_sticker_draft","bot_token":bot["token"]});
    assert!(backend.request(claim.clone()).unwrap()["draft"].is_null());
    claim["supportsDirect"] = json!(true);
    let draft = backend.request(claim).unwrap()["draft"].clone();
    assert_eq!(draft["directPrompt"], "Удивлённая лиса");
    assert_eq!(draft["references"], json!([uploaded]));
    assert!(draft["previousPrompt"].is_null());

    backend.request(json!({
        "op":"sticker_agent_start", "token":token, "packId":pack, "requestId":id(),
        "prompt":"/direct Удивлённая лиса", "references":[uploaded]
    })).unwrap();
    let mut claim = json!({"op":"bot_sticker_agent","bot_token":bot["token"],"action":"claim"});
    assert!(backend.request(claim.clone()).unwrap()["draft"].is_null());
    claim["supportsDirect"] = json!(true);
    let turn = backend.request(claim).unwrap()["draft"].clone();
    assert_eq!(turn["directPrompt"], "Удивлённая лиса");
    assert_eq!(turn["references"], json!([uploaded]));
    assert_eq!(turn["history"], json!([]));
    drop(backend);
    std::fs::remove_dir_all(dir).unwrap();
}
