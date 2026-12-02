use super::*;
use axum::{http::HeaderMap, routing::post, Json};
use reqwest::{Client, StatusCode};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

async fn start(router: axum::Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    format!("http://{address}")
}

async fn call(client: &Client, url: &str, cookie: &str, data: Value) -> reqwest::Response {
    client
        .post(format!("{url}/api"))
        .header("Cookie", cookie)
        .json(&data)
        .send()
        .await
        .unwrap()
}

#[tokio::test]
async fn mail_defaults_to_disabled_and_settings_require_superadmin() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let path = std::env::temp_dir().join(id()).join("db.json");
    let mut backend = Backend::open(path.clone()).unwrap();
    let owner = backend.db["users"][0].clone();
    let token = backend.token(&owner, "test", false).unwrap();
    let server = start(api_router(backend)).await;
    let client = Client::new();
    assert_eq!(
        call(&client, &server, "", json!({"op":"mail_auth_status"}))
            .await
            .json::<Value>()
            .await
            .unwrap()["data"]["enabled"],
        false
    );
    assert_eq!(
        call(&client, &server, "", json!({"op":"admin_mail_settings"}))
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        call(
            &client,
            &server,
            &format!("mines_session={token}"),
            json!({"op":"admin_mail_settings"})
        )
        .await
        .status(),
        StatusCode::FORBIDDEN
    );
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[tokio::test]
async fn mock_resend_covers_settings_code_delivery_and_recovery() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let (capture, mut sent) = tokio::sync::mpsc::unbounded_channel::<Value>();
    let reject = Arc::new(AtomicBool::new(false));
    let capture_reject = Arc::clone(&reject);
    let mock = start(axum::Router::new().route(
        "/emails",
        post(move |headers: HeaderMap, Json(body): Json<Value>| {
            let capture = capture.clone();
            let reject = Arc::clone(&capture_reject);
            async move {
                assert_eq!(headers["authorization"], "Bearer synthetic-test-key");
                if reject.load(Ordering::Relaxed) {
                    return (StatusCode::UNAUTHORIZED, "synthetic-provider-private-error");
                }
                capture.send(body).unwrap();
                (StatusCode::OK, "accepted")
            }
        }),
    ))
    .await;
    let path = std::env::temp_dir().join(id()).join("db.json");
    let mut backend = Backend::open(path.clone()).unwrap();
    backend.mail.origin = Some("https://sombra.example.test".parse().unwrap());
    backend.mail.endpoint = format!("{mock}/emails");
    let owner = backend.db["users"][0].clone();
    backend.superadmin_id = Some(s(&owner, "id").into());
    let admin = format!(
        "mines_session={}",
        backend.token(&owner, "admin fixture", false).unwrap()
    );
    let code_user = backend.new_user("Code user", "code@example.test", "old-password");
    let reset_user = backend.new_user("Reset user", "reset@example.test", "old-password");
    let public_reset_user = backend.new_user("Public reset", "public@example.test", "old-password");
    let email_change_user = backend.new_user("Email change", "change@example.test", "old-password");
    backend.db["users"].as_array_mut().unwrap().extend([
        code_user,
        reset_user.clone(),
        public_reset_user,
        email_change_user.clone(),
    ]);
    let old = format!(
        "mines_session={}",
        backend.token(&reset_user, "before reset", false).unwrap()
    );
    let server = start(api_router(backend)).await;
    let client = Client::new();
    let settings = call(&client, &server, &admin, json!({
        "op":"admin_save_mail_settings","enabled":true,"sender":"sombra@example.test","api_key":"synthetic-test-key"
    })).await;
    assert_eq!(settings.status(), 200);
    let view = settings.json::<Value>().await.unwrap();
    assert_eq!(view["data"]["configured"], true);
    assert!(!view.to_string().contains("synthetic-test-key"));
    assert_eq!(
        call(
            &client,
            &server,
            &admin,
            json!({"op":"admin_send_test_mail","email":"recipient@example.test"})
        )
        .await
        .status(),
        200
    );
    let test = tokio::time::timeout(Duration::from_secs(3), sent.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(test["from"], "sombra@example.test");
    assert_eq!(test["to"][0], "recipient@example.test");
    assert!(s(&test, "text").contains("тестовое письмо"));
    reject.store(true, Ordering::Relaxed);
    let rejected = call(
        &client,
        &server,
        &admin,
        json!({"op":"admin_send_test_mail","email":"reject@example.test"}),
    )
    .await;
    assert_eq!(rejected.status(), 502);
    assert!(!rejected
        .text()
        .await
        .unwrap()
        .contains("synthetic-provider-private-error"));
    reject.store(false, Ordering::Relaxed);

    for email in [
        "unknown@example.test",
        "code@example.test",
        "code@example.test",
    ] {
        let response = call(
            &client,
            &server,
            "",
            json!({"op":"mail_request_code","email":email}),
        )
        .await;
        assert_eq!(response.status(), 200);
        assert_eq!(
            response.json::<Value>().await.unwrap(),
            json!({"data":{"ok":true}})
        );
    }
    let message = tokio::time::timeout(Duration::from_secs(3), sent.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(message["to"][0], "code@example.test");
    let code = s(&message, "text").split_whitespace().nth(2).unwrap();
    assert_eq!(code.len(), 6);
    assert!(
        tokio::time::timeout(Duration::from_millis(100), sent.recv())
            .await
            .is_err()
    );
    let sign_in =
        json!({"op":"mail_code_login","email":"code@example.test","code":code,"remember_me":true});
    let signed = call(&client, &server, "", sign_in.clone()).await;
    assert_eq!(signed.status(), 200);
    let cookie = signed.headers()["set-cookie"].to_str().unwrap().to_owned();
    assert!(
        cookie.contains("HttpOnly")
            && cookie.contains("SameSite=Strict")
            && cookie.contains("Max-Age=31536000")
    );
    assert!(signed.json::<Value>().await.unwrap()["data"]
        .get("token")
        .is_none());
    assert_eq!(
        call(
            &client,
            &server,
            cookie.split(';').next().unwrap(),
            json!({"op":"me"})
        )
        .await
        .status(),
        200
    );
    assert_eq!(call(&client, &server, "", sign_in).await.status(), 400);

    let reset = json!({"op":"admin_request_password_reset","user_id":reset_user["id"]});
    assert_eq!(
        call(&client, &server, &old, reset.clone()).await.status(),
        403
    );
    assert_eq!(call(&client, &server, &admin, reset).await.status(), 200);
    let message = tokio::time::timeout(Duration::from_secs(3), sent.recv())
        .await
        .unwrap()
        .unwrap();
    let link: reqwest::Url = s(&message, "text").lines().last().unwrap().parse().unwrap();
    assert!(link.query().is_none());
    assert_eq!(link.path(), "/api/recover");
    let recovery = client
        .get(format!("{server}{}", link.path()))
        .send()
        .await
        .unwrap();
    assert_eq!(recovery.status(), 200);
    assert_eq!(recovery.headers()["cache-control"], "no-store");
    assert_eq!(recovery.headers()["referrer-policy"], "no-referrer");
    assert!(recovery.headers().contains_key("content-security-policy"));
    assert!(recovery
        .text()
        .await
        .unwrap()
        .contains("mail_reset_password"));
    let commit = json!({
        "op":"mail_reset_password","reset_token":link.fragment().unwrap().strip_prefix("token=").unwrap(),"password":"changed-password"
    });
    assert_eq!(
        call(&client, &server, "", commit.clone()).await.status(),
        200
    );
    assert_eq!(call(&client, &server, "", commit).await.status(), 400);
    assert_eq!(
        call(&client, &server, &old, json!({"op":"me"}))
            .await
            .status(),
        401
    );
    assert_eq!(
        call(
            &client,
            &server,
            "",
            json!({"op":"login","email":"reset@example.test","password":"old-password"})
        )
        .await
        .status(),
        400
    );
    assert_eq!(
        call(
            &client,
            &server,
            "",
            json!({"op":"login","email":"reset@example.test","password":"changed-password"})
        )
        .await
        .status(),
        200
    );

    assert_eq!(
        call(
            &client,
            &server,
            "",
            json!({"op":"mail_request_reset","email":"public@example.test"})
        )
        .await
        .status(),
        200
    );
    let message = tokio::time::timeout(Duration::from_secs(3), sent.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(message["to"][0], "public@example.test");

    assert_eq!(
        call(
            &client,
            &server,
            "",
            json!({"op":"mail_request_code","email":"change@example.test"})
        )
        .await
        .status(),
        200
    );
    let message = tokio::time::timeout(Duration::from_secs(3), sent.recv())
        .await
        .unwrap()
        .unwrap();
    let code = s(&message, "text").split_whitespace().nth(2).unwrap();
    for email in ["updated@example.test", "change@example.test"] {
        assert_eq!(
            call(&client, &server, &admin, json!({
                "op":"admin_update_user","user_id":email_change_user["id"],"profile":{"email":email}
            })).await.status(),
            200
        );
    }
    assert_eq!(
        call(
            &client,
            &server,
            "",
            json!({"op":"mail_code_login","email":"change@example.test","code":code})
        )
        .await
        .status(),
        400
    );
    let saved: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    let audit = arr(&saved["admin_audit"]);
    assert!(audit
        .iter()
        .any(|entry| entry["action"] == "admin_send_test_mail"));
    assert!(audit
        .iter()
        .any(|entry| entry["action"] == "admin_request_password_reset"));
    assert!(!saved["admin_audit"]
        .to_string()
        .contains("synthetic-test-key"));
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}
