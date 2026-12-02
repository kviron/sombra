use super::*;

struct Fixture {
    path: PathBuf,
    admin: Value,
    token: String,
    target: Value,
    first: String,
    second: String,
    other: Value,
    other_token: String,
    backend: Option<Backend>,
}

impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(id()).join("db.json");
        let mut backend = Backend::open(path.clone()).unwrap();
        let admin = backend.db["users"][0].clone();
        backend.superadmin_id = Some(s(&admin, "id").into());
        let token = backend.token(&admin, "Admin", false).unwrap();
        let target = backend.new_user("Test Target", "target@test.local", "password-123");
        let other = backend.new_user("Other Person", "other@test.local", "password-123");
        backend.db["users"]
            .as_array_mut()
            .unwrap()
            .extend([target.clone(), other.clone()]);
        let first = backend.token(&target, "First device", false).unwrap();
        let second = backend.token(&target, "Second device", true).unwrap();
        let other_token = backend.token(&other, "Other device", false).unwrap();
        Self {
            path,
            admin,
            token,
            target,
            first,
            second,
            other,
            other_token,
            backend: Some(backend),
        }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(self.path.parent().unwrap());
    }
}

async fn call(client: &reqwest::Client, base: &str, token: &str, body: Value) -> (u16, Value) {
    let response = client
        .post(format!("{base}/api"))
        .header("Cookie", format!("mines_session={token}"))
        .json(&body)
        .send()
        .await
        .unwrap();
    let status = response.status().as_u16();
    (status, response.json().await.unwrap())
}

#[tokio::test]
async fn http_admin_users_are_private_validated_audited_and_revoke_sessions() {
    let mut f = Fixture::new();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let backend = f.backend.take().unwrap();
    let task =
        tokio::spawn(async move { axum::serve(listener, api_router(backend)).await.unwrap() });
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .unwrap();
    let list = json!({"op":"admin_list_users","query":" TARGET "});
    assert_eq!(call(&client, &base, "", list.clone()).await.0, 401);
    assert_eq!(
        call(&client, &base, &f.other_token, list.clone()).await.0,
        403
    );
    let listed = call(&client, &base, &f.token, list).await;
    assert_eq!(listed.0, 200);
    assert_eq!(arr(&listed.1["data"]["users"]).len(), 1);
    assert_eq!(listed.1["data"]["users"][0]["id"], f.target["id"]);
    let details = json!({"op":"admin_user_details","user_id":f.target["id"]});
    let (_, body) = call(&client, &base, &f.token, details.clone()).await;
    let card = &body["data"];
    assert_eq!(card["user"]["email"], "target@test.local");
    assert_eq!(arr(&card["sessions"]).len(), 2);
    assert_eq!(card["sessions"][0].as_object().unwrap().len(), 5);
    assert!(card["user"].get("hash").is_none() && card["user"].get("salt").is_none());
    assert!(!card.to_string().contains(&token_hash(&f.first)));
    let update =
        |profile| json!({"op":"admin_update_user","user_id":f.target["id"],"profile":profile});
    assert_eq!(
        call(
            &client,
            &base,
            &f.token,
            update(json!({"email":" OTHER@test.local "}))
        )
        .await
        .0,
        400
    );
    assert_eq!(
        call(
            &client,
            &base,
            &f.token,
            update(json!({"birthday":"2023-02-29"}))
        )
        .await
        .0,
        400
    );
    assert_eq!(
        call(&client, &base, &f.token, update(json!({"blocked":true})))
            .await
            .0,
        400
    );
    assert_eq!(
        call(
            &client,
            &base,
            &f.token,
            update(json!({"email":"bad..email@test.local"}))
        )
        .await
        .0,
        400
    );
    let updated = call(&client,&base,&f.token,update(json!({"name":" Updated ","email":" NEW@test.local ","bio":"new bio","birthday":"2000-02-29"}))).await;
    assert_eq!(updated.0, 200);
    assert_eq!(updated.1["data"]["user"]["name"], "Updated");
    assert_eq!(updated.1["data"]["user"]["email"], "new@test.local");
    assert_eq!(updated.1["data"]["user"]["birthday"], "2000-02-29");
    let session = |device| {
        arr(&card["sessions"])
            .into_iter()
            .find(|row| row["device"] == device)
            .unwrap()["id"]
            .clone()
    };
    let revoke = |user_id| json!({"op":"admin_revoke_user_session","user_id":user_id,"session_id":session("First device")});
    assert_eq!(
        call(&client, &base, &f.token, revoke(&f.other["id"]))
            .await
            .0,
        400
    );
    assert_eq!(
        call(&client, &base, &f.token, revoke(&f.target["id"]))
            .await
            .0,
        200
    );
    assert_eq!(
        call(&client, &base, &f.first, json!({"op":"me"})).await.0,
        401
    );
    assert_eq!(
        call(&client, &base, &f.second, json!({"op":"me"})).await.0,
        200
    );
    let mut events = client
        .get(format!("{base}/api/events"))
        .header("Cookie", format!("mines_session={}", f.second))
        .send()
        .await
        .unwrap();
    assert_eq!(events.status(), 200);
    assert!(
        String::from_utf8_lossy(&events.chunk().await.unwrap().unwrap()).contains("event: ready")
    );
    let block = |user_id, blocked| json!({"op":"admin_set_user_blocked","user_id":user_id,"blocked":blocked});
    assert_eq!(
        call(&client, &base, &f.token, block(&f.admin["id"], true))
            .await
            .0,
        400
    );
    assert_eq!(
        call(&client, &base, &f.token, block(&f.target["id"], true))
            .await
            .0,
        200
    );
    let blocked_db: Value = serde_json::from_slice(&std::fs::read(&f.path).unwrap()).unwrap();
    let blocked = arr(&blocked_db["users"])
        .into_iter()
        .find(|user| user["id"] == f.target["id"])
        .unwrap();
    assert!(
        blocked["hash"].is_null(),
        "older releases must also reject the password"
    );
    assert!(blocked["blocked_password_hash"].is_string());
    assert!(
        tokio::time::timeout(std::time::Duration::from_secs(3), events.chunk())
            .await
            .unwrap()
            .unwrap()
            .is_none()
    );
    let login = json!({"op":"login","email":"new@test.local","password":"password-123"});
    assert_eq!(call(&client, &base, "", login.clone()).await.0, 400);
    assert_eq!(
        call(&client, &base, &f.second, json!({"op":"me"})).await.0,
        401
    );
    assert_eq!(
        call(&client, &base, &f.token, block(&f.target["id"], false))
            .await
            .0,
        200
    );
    assert_eq!(call(&client, &base, "", login).await.0, 200);
    assert_eq!(
        call(&client, &base, &f.second, json!({"op":"me"})).await.0,
        401
    );
    assert_eq!(
        call(&client, &base, &f.other_token, json!({"op":"me"}))
            .await
            .0,
        200
    );
    let db: Value = serde_json::from_slice(&std::fs::read(&f.path).unwrap()).unwrap();
    assert_eq!(
        arr(&db["admin_audit"])
            .iter()
            .map(|record| s(record, "action"))
            .collect::<Vec<_>>(),
        [
            "admin_update_user",
            "admin_revoke_user_session",
            "admin_block_user",
            "admin_unblock_user"
        ]
    );
    assert!(arr(&db["admin_audit"])
        .iter()
        .all(|record| record["actor"] == f.admin["id"] && record["target"] == f.target["id"]));
    task.abort();
}
