use super::*;

fn fixture() -> (Backend, PathBuf, Value, Value, Value) {
    let path = std::env::temp_dir().join(id()).join("db.json");
    let mut b = Backend::open(path.clone()).unwrap();
    let owner = b.db["users"][0].clone();
    let token = json!(b.token(&owner, "test", false).unwrap());
    let bot = b.bot_management(&json!({"op":"create_bot","group":b.db["groups"][0]["id"],"name":"Helper","username":"helper"}), s(&owner, "id")).unwrap();
    let guest = b.new_user("Guest", "guest@example.test", "password123");
    b.db["users"].as_array_mut().unwrap().push(guest.clone());
    let guest_token = json!(b.token(&guest, "test", false).unwrap());
    (b, path, token, guest_token, bot)
}

fn manage(
    b: &mut Backend,
    token: &Value,
    bid: &Value,
    action: &str,
    payload: Value,
) -> Result<Value, String> {
    let mut v = payload;
    v["op"] = json!("manage_bot_stickers");
    v["token"] = token.clone();
    v["bot"] = bid.clone();
    v["action"] = json!(action);
    b.request(v)
}

fn list(b: &mut Backend, token: &Value, bid: &Value) -> Value {
    b.request(json!({"op":"get_bot_stickers","token":token,"bot":bid}))
        .unwrap()["stickers"]
        .clone()
}

#[test]
fn owner_edits_bot_private_library_with_emoji_without_acquiring_send_rights() {
    let (mut b, path, token, guest_token, bot) = fixture();
    let bid = &bot["bot"]["id"];
    let image = format!(
        "data:image/webp;base64,{}",
        base64::engine::general_purpose::STANDARD
            .encode(include_bytes!("sombra-stickers/stickers/01-hello.webp"))
    );
    manage(
        &mut b,
        &token,
        bid,
        "import_sticker_pack",
        json!({"pack":"Emotions","stickers":[
            {"name":"Happy","keywords":["😀","радость"],"image":image},
            {"name":"Sad","keywords":["😢"],"image":image},
            {"name":"Wave","keywords":["👋"],"image":image}
        ]}),
    )
    .unwrap();
    let stickers = list(&mut b, &token, bid);
    assert_eq!(stickers.as_array().unwrap().len(), 3);
    assert_eq!(stickers[0]["owner"], *bid);
    assert!(stickers[0].get("asset").is_none());
    assert!(stickers[0].get("image").is_none());
    let sid = &stickers[0]["id"];
    let pack_id = &stickers[0]["packId"];
    let owner = b.authenticate(s(&json!({"token":token}), "token")).unwrap();
    assert!(!b.sticker_in_library(&stickers[0], s(&owner, "id")));
    assert!(
        b.request(json!({"op":"state","token":token,"sticker_assets":true}))
            .unwrap()["stickers"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        b.request(json!({"op":"state","token":token})).unwrap()["features"]["botStickerManagement"],
        true
    );
    assert_eq!(
        b.request(json!({"op":"sticker_image","token":token,"sticker":sid}))
            .unwrap()["image"],
        image
    );
    assert!(
        b.request(json!({"op":"sticker_image","token":guest_token,"sticker":sid}))
            .is_err()
    );
    assert!(
        b.request(json!({"op":"sticker_thumbnail","token":token,"sticker":sid}))
            .is_ok()
    );
    assert!(
        b.request(json!({"op":"sticker_thumbnail","token":guest_token,"sticker":sid}))
            .is_err()
    );
    let channel = b.db["groups"][0]["channels"][0]["id"].clone();
    assert!(
        b.request(json!({"op":"message","token":token,"channel":channel,"sticker":sid}))
            .is_err()
    );
    manage(
        &mut b,
        &token,
        bid,
        "rename_sticker_pack",
        json!({"pack":"Emotions","packId":pack_id,"name":"Reactions"}),
    )
    .unwrap();
    manage(&mut b, &token, bid, "save_sticker_item", json!({"pack":"Reactions","packId":pack_id,"sticker":sid,"name":"Joy","keywords":["🥳","ура"]})).unwrap();
    let bot_user = b.db["users"]
        .as_array()
        .unwrap()
        .iter()
        .find(|u| u["id"] == *bid)
        .unwrap()
        .clone();
    let state = b.state(&bot_user, true);
    assert_eq!(state["stickers"][0]["keywords"], json!(["🥳", "ура"]));
    let runtime = b
        .request(json!({"op":"bot_get_stickers","bot_token":bot["token"]}))
        .unwrap();
    assert_eq!(runtime["stickers"], list(&mut b, &token, bid));
    // History retains archived sticker images, while unsent archived images lose owner access.
    b.db["messages"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":id(),"channel":channel,"user":bid,"sticker":sid,"text":"","time":now()}));
    manage(
        &mut b,
        &token,
        bid,
        "remove_sticker_items",
        json!({"pack":"Reactions","packId":pack_id,"stickers":[sid]}),
    )
    .unwrap();
    assert_eq!(list(&mut b, &token, bid).as_array().unwrap().len(), 2);
    assert!(
        b.request(json!({"op":"sticker_image","token":token,"sticker":sid}))
            .is_ok()
    );
    let second = &stickers[1]["id"];
    manage(
        &mut b,
        &token,
        bid,
        "remove_sticker",
        json!({"sticker":second}),
    )
    .unwrap();
    assert!(
        b.request(json!({"op":"sticker_image","token":token,"sticker":second}))
            .is_err()
    );
    manage(
        &mut b,
        &token,
        bid,
        "remove_sticker_pack",
        json!({"pack":"Reactions"}),
    )
    .unwrap();
    assert!(list(&mut b, &token, bid).as_array().unwrap().is_empty());
    drop(b);
    std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
}

#[test]
fn bot_sticker_management_rejects_foreign_actors_scope_and_action_injection() {
    let (mut b, path, token, guest_token, bot) = fixture();
    let bid = &bot["bot"]["id"];
    for op in ["get_bot_stickers", "manage_bot_stickers"] {
        assert_eq!(
            b.request(json!({"op":op,"token":guest_token,"bot":bid}))
                .unwrap_err(),
            "BOT_SETTINGS_FORBIDDEN"
        );
        assert_eq!(
            b.request(json!({"op":op,"token":bot["token"],"bot_token":bot["token"],"bot":bid}))
                .unwrap_err(),
            "AUTH_REQUIRED"
        );
    }
    let before = b.db.clone();
    for (action, payload) in [
        (
            "set_sticker_pack_public",
            json!({"pack":"Test","public":true}),
        ),
        ("create_bot", json!({})),
        (
            "import_sticker_pack",
            json!({"group":b.db["groups"][0]["id"],"pack":"Test"}),
        ),
        ("import_sticker_pack", json!({"group":false,"pack":"Test"})),
        ("remove_sticker", json!({"sticker":"x","owner":bid})),
        ("remove_sticker", json!({"sticker":"x","user":bid})),
    ] {
        assert_eq!(
            manage(&mut b, &token, bid, action, payload).unwrap_err(),
            "BOT_STICKERS_INVALID"
        );
    }
    assert_eq!(b.db, before);
    b.db["bots"][0]["enabled"] = json!(false);
    assert!(
        b.request(json!({"op":"get_bot_stickers","token":token,"bot":bid}))
            .is_err()
    );
    b.db["bots"][0]["enabled"] = json!(true);
    b.db["bots"][0]["legacy"] = json!(true);
    assert!(
        b.request(json!({"op":"get_bot_stickers","token":token,"bot":bid}))
            .is_err()
    );
    drop(b);
    std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
}

#[test]
fn startup_preserves_owner_changes_and_removals_to_bundled_pack() {
    let (mut b, path, token, _, bot) = fixture();
    let bid = &bot["bot"]["id"];
    b.enable_builtin_stickers(bid.as_str().unwrap()).unwrap();
    let stickers = list(&mut b, &token, bid);
    let first = &stickers[0];
    manage(
        &mut b,
        &token,
        bid,
        "save_sticker_item",
        json!({
            "pack":first["pack"],"packId":first["packId"],"sticker":first["id"],
            "name":"Edited","keywords":["🥳"],"image":"data:image/png;base64,iVBORw0KGgo="
        }),
    )
    .unwrap();
    let edited = list(&mut b, &token, bid);
    assert_eq!(edited[0]["keywords"], json!(["🥳"]));
    assert_ne!(edited[0]["id"], first["id"]);
    b.enable_builtin_stickers(bid.as_str().unwrap()).unwrap();
    assert_eq!(list(&mut b, &token, bid), edited);
    manage(
        &mut b,
        &token,
        bid,
        "remove_sticker_pack",
        json!({"pack":first["pack"]}),
    )
    .unwrap();
    let archived = b.db["stickers"].clone();
    drop(b);
    let mut reopened = Backend::open(path.clone()).unwrap();
    reopened
        .enable_builtin_stickers(bid.as_str().unwrap())
        .unwrap();
    assert_eq!(reopened.db["stickers"], archived);
    assert!(
        list(&mut reopened, &token, bid)
            .as_array()
            .unwrap()
            .is_empty()
    );
    drop(reopened);
    std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
}

#[test]
fn runtime_sticker_catalog_is_bot_authenticated_private_and_live() {
    let (mut b, path, token, _, bot) = fixture();
    let bid = &bot["bot"]["id"];
    let own = json!({"id":"own","owner":bid,"group":"","pack":"Custom","name":"Joy","keywords":["🥳"],"image":"private image"});
    let owner = b.db["users"][0]["id"].clone();
    b.db["stickers"].as_array_mut().unwrap().extend([
        own.clone(),
        json!({"id":"archived","owner":bid,"group":"","archived":true}),
        json!({"id":"foreign","owner":owner,"group":""}),
        json!({"id":"group","owner":bid,"group":"some-group"}),
    ]);
    let request = json!({"op":"bot_get_stickers","bot_token":bot["token"]});
    let result = b.request(request.clone()).unwrap();
    assert_eq!(result["stickers"].as_array().unwrap().len(), 1);
    assert_eq!(result["stickers"][0]["id"], "own");
    assert_eq!(result["stickers"][0]["keywords"], json!(["🥳"]));
    assert!(result["stickers"][0].get("image").is_none());
    assert_eq!(
        b.request(json!({"op":"bot_get_stickers","token":token}))
            .unwrap_err(),
        "AUTH_REQUIRED"
    );
    assert_eq!(
        b.request(json!({"op":"bot_get_stickers","bot_token":bot["token"],"bot":"foreign"}))
            .unwrap_err(),
        "BOT_STICKERS_INVALID"
    );
    assert_eq!(
        b.request(json!({"op":"bot_get_stickers","bot_token":bot["token"],"group":"some-group"}))
            .unwrap_err(),
        "BOT_STICKERS_INVALID"
    );
    b.db["bots"][0]["enabled"] = json!(false);
    assert_eq!(b.request(request.clone()).unwrap_err(), "AUTH_REQUIRED");
    b.db["bots"][0]["enabled"] = json!(true);
    b.db["bots"][0]["legacy"] = json!(true);
    assert_eq!(b.request(request).unwrap_err(), "AUTH_REQUIRED");
    drop(b);
    std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
}
