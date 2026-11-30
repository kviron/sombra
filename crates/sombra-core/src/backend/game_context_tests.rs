use super::*;

#[test]
fn game_context_is_only_available_to_the_builtin_bot_authorizing_the_original_turn() {
    let root = std::env::temp_dir().join(id());
    let mut backend = Backend::open(root.join("db.json")).unwrap();
    let owner = backend.db["users"][0].clone();
    let token = backend.token(&owner, "owner", false).unwrap();
    let group = backend.db["groups"][0].clone();
    let sombra = backend.request(json!({"op":"create_bot","token":token,"group":group["id"],"name":"Sombra","username":"sombra"})).unwrap();
    let other = backend.request(json!({"op":"create_bot","token":token,"group":group["id"],"name":"Other","username":"other"})).unwrap();
    backend.set_voice_diagnostics_bot(s(&sombra["bot"], "id"));
    let dm = |bot: &Value| json!({"op":"create_dialog","token":token,"members":[bot["bot"]["id"]]});
    let sombra_dm = backend.request(dm(&sombra)).unwrap()["id"].clone();
    let other_dm = backend.request(dm(&other)).unwrap()["id"].clone();
    let context = json!({"id":"medieval-dynasty","name":"Medieval Dynasty","platform":"windows","windowMode":"borderless"});
    let shot = backend.request(json!({"op":"upload_message_attachment","token":token,"channel":sombra_dm,"attachment":{"name":"game.png","data":"iVBORw0KGgo="}})).unwrap()["id"].clone();
    let mut send = json!({"op":"message","token":token,"channel":sombra_dm,"attachment_ids":[shot],"gameContext":context});
    let message = backend.request(send.clone()).unwrap()["id"].clone();
    send["gameContext"]["name"] = json!("A different game was active on retry");
    assert_eq!(backend.request(send).unwrap()["id"], message);
    let call = |op, update_id| json!({"op":op,"bot_token":sombra["token"],"update_id":update_id});
    let queue = backend.request(call("bot_get_updates", 0)).unwrap();
    assert_eq!(arr(&queue["updates"]).len(), 1);
    assert_eq!(queue["updates"][0]["message"]["id"], message);
    assert!(queue["updates"][0].get("gameContext").is_none());
    assert!(queue["updates"][0]["message"].get("gameContext").is_none());
    assert_eq!(
        backend.request(call("bot_authorize_update", 1)).unwrap()["gameContext"],
        context
    );
    assert_eq!(
        backend.request(call("bot_attachment_file", 1)).unwrap()["data"],
        "iVBORw0KGgo="
    );
    assert!(backend.db["messages"][0].get("gameContext").is_none());
    let mut bad = context.clone();
    bad["windowHandle"] = json!(1000);
    assert_eq!(backend.request(json!({"op":"message","token":token,"channel":sombra_dm,"text":"Question","gameContext":bad})).unwrap_err(), "GAME_CONTEXT_INVALID");

    let room = &group["channels"][0]["id"];
    backend.request(json!({"op":"message","token":token,"channel":room,"text":"@sombra question","gameContext":context})).unwrap();
    assert!(
        backend
            .request(call("bot_authorize_update", 2))
            .unwrap()
            .get("gameContext")
            .is_none()
    );
    backend.request(json!({"op":"message","token":token,"channel":other_dm,"text":"Question","gameContext":context})).unwrap();
    let other_authority = backend
        .request(json!({"op":"bot_authorize_update","bot_token":other["token"],"update_id":1}))
        .unwrap();
    assert!(other_authority.get("gameContext").is_none());
    backend
        .request(json!({"op":"delete_message","token":token,"message":message,"for_everyone":true}))
        .unwrap();
    assert_eq!(
        backend.request(call("bot_attachment_file", 1)).unwrap_err(),
        "BOT_SOURCE_UNAVAILABLE"
    );
    assert_eq!(
        backend
            .request(call("bot_authorize_update", 1))
            .unwrap_err(),
        "BOT_SOURCE_UNAVAILABLE"
    );
    std::fs::remove_dir_all(root).unwrap();
}
