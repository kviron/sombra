use super::*;

fn fixture() -> (Backend, PathBuf, String, String, String) {
    let path = std::env::temp_dir().join(id()).join("db.json");
    let mut backend = Backend::open(path.clone()).unwrap();
    let admin = backend.db["users"][0].clone();
    let guest = json!({"id":id(),"name":"Guest"});
    backend.db["users"]
        .as_array_mut()
        .unwrap()
        .push(guest.clone());
    let admin_token = backend.token(&admin, "admin", false).unwrap();
    let guest_token = backend.token(&guest, "guest", false).unwrap();
    (
        backend,
        path,
        s(&admin, "id").into(),
        admin_token,
        guest_token,
    )
}

#[test]
fn superadmin_is_explicit_and_credentials_never_enter_admin_dtos_or_audit() {
    let (mut backend, path, actor, admin, guest) = fixture();
    let read = |token: &str| json!({"op":"admin_integrations","token":token});
    assert_eq!(
        backend.request(read(&admin)).unwrap_err(),
        "ADMIN_FORBIDDEN"
    );
    backend.superadmin_id = Some(actor.clone());
    assert_eq!(backend.request(read("")).unwrap_err(), "AUTH_REQUIRED");
    assert_eq!(
        backend.request(read(&guest)).unwrap_err(),
        "ADMIN_FORBIDDEN"
    );
    let state = |token: &str| json!({"op":"state","token":token});
    assert_eq!(
        backend.request(state(&admin)).unwrap()["features"]["serverAdministration"],
        true
    );
    assert_eq!(
        backend.request(state(&guest)).unwrap()["features"]["serverAdministration"],
        false
    );

    let save = |credential: &str| json!({"op":"admin_save_integration","token":admin,"integration":"klipy","credential":credential});
    assert!(backend.request(save("https://invalid")).is_err());
    assert!(backend.db["admin_audit"].is_null());
    let first = backend.request(save("test-private-key")).unwrap();
    assert_eq!(first["klipy"]["credential"], "managed");
    assert!(!first.to_string().contains("test-private-key"));
    let second = backend.request(save("test-replacement")).unwrap();
    assert_eq!(second["audit"].as_array().unwrap().len(), 2);
    assert_eq!(second["audit"][0]["actor"], actor);
    assert!(!second.to_string().contains("test-replacement"));
    assert!(!backend
        .request(state(&admin))
        .unwrap()
        .to_string()
        .contains("test-replacement"));

    let mut reopened = Backend::open(path).unwrap();
    reopened.superadmin_id = Some(actor);
    assert_eq!(reopened.request(read(&admin)).unwrap(), second);
}

#[tokio::test]
async fn server_metrics_are_private_and_reads_do_not_wake_state_streams() {
    let (mut backend, _, actor, admin, guest) = fixture();
    backend.superadmin_id = Some(actor);
    backend.diagnostics.server("state", 503, "upstream");
    backend.diagnostics.server("state", 400, "validation");
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server =
        tokio::spawn(async move { axum::serve(listener, api_router(backend)).await.unwrap() });
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::new();
    let authorization = format!("mines_session={admin}");
    let mut events = client
        .get(format!("{base}/api/events"))
        .header("Cookie", &authorization)
        .send()
        .await
        .unwrap();
    assert_eq!(events.status(), 200);
    assert!(events.chunk().await.unwrap().is_some());
    for (cookie, status) in [("", 401), (&guest, 403), (&admin, 200)] {
        let response = client
            .post(format!("{base}/api"))
            .header("Cookie", format!("mines_session={cookie}"))
            .json(&json!({"op":"admin_server_metrics","token":admin}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), status);
        assert_eq!(response.headers()["Cache-Control"], "no-store");
        if status == 200 {
            let body = response.json::<Value>().await.unwrap();
            let metrics = &body["data"];
            assert_eq!(metrics["api"]["status"], "available");
            assert_eq!(metrics["api"]["lastFailureStatus"], 503);
            assert_eq!(metrics["hermes"]["status"], "missing");
            assert!(metrics["checkedAt"].is_number());
            #[cfg(not(target_os = "linux"))]
            assert!(
                metrics["cpu"].is_null() && metrics["memory"].is_null() && metrics["disk"].is_null()
            );
        }
    }
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(100), events.chunk())
            .await
            .is_err()
    );
    server.abort();
}

#[tokio::test]
async fn http_uses_only_cookie_and_denies_ordinary_users_before_provider_checks() {
    let (mut backend, _, actor, admin, guest) = fixture();
    backend.superadmin_id = Some(actor);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/api", listener.local_addr().unwrap());
    let server =
        tokio::spawn(async move { axum::serve(listener, api_router(backend)).await.unwrap() });
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::new();
    for (cookie, status) in [("", 401), (&guest, 403), (&admin, 200)] {
        let response = client
            .post(&url)
            .header("Cookie", format!("mines_session={cookie}"))
            .json(&json!({"op":"admin_integrations","token":admin}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), status);
        assert_eq!(response.headers()["Cache-Control"], "no-store");
    }
    let response = client
        .post(&url)
        .header("Cookie", format!("mines_session={guest}"))
        .json(&json!({"op":"admin_check_integration","integration":"hermes","providerId":"openai"}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 403);
    server.abort();
}

#[test]
fn managed_hermes_route_requires_designated_bot_and_separate_link() {
    let (mut backend, _, actor, admin, _) = fixture();
    backend.superadmin_id = Some(actor);
    let group = backend.db["groups"][0]["id"].clone();
    let make_bot = |backend: &mut Backend, name: &str| {
        backend
            .request(
                json!({"op":"create_bot","token":admin,"group":group,"name":name,"username":name}),
            )
            .unwrap()
    };
    let hermes = make_bot(&mut backend, "hermes1");
    let other = make_bot(&mut backend, "hermes2");
    let link = "test-runtime-secret-which-is-long-enough";
    let save = json!({"op":"admin_save_integration","token":admin,"integration":"hermes",
        "providerId":"openrouter","credential":"test-hermes-api-key","models":["openai/alternate","openai/default"],
        "defaultModel":"openai/default","reasoning":"low","active":true});
    assert_eq!(
        backend.request(save.clone()).unwrap_err(),
        "ADMIN_INTEGRATION_UNAVAILABLE"
    );
    backend.admin_hermes_bot_id = Some(s(&hermes["bot"], "id").into());
    backend.admin_hermes_link = Some(token_hash(link));
    let view = backend.request(save.clone()).unwrap();
    assert_eq!(view["hermes"]["activeProvider"], "openrouter");
    assert!(!view.to_string().contains("test-hermes-api-key"));
    for (token, bridge) in [
        (&other["token"], link),
        (&hermes["token"], "wrong"),
        (&Value::Null, link),
    ] {
        assert!(backend.request(json!({"op":"bot_get_admin_hermes_runtime","token":admin,"bot_token":token,"link":bridge})).is_err());
    }
    let runtime =
        json!({"op":"bot_get_admin_hermes_runtime","bot_token":hermes["token"],"link":link});
    let route = backend.request(runtime.clone()).unwrap();
    assert_eq!(route["route"]["api_key"], "test-hermes-api-key");
    assert_eq!(route["route"]["base_url"], "https://openrouter.ai/api/v1");
    assert_eq!(route["route"]["model"], "openai/default");
    let mut invalid = save.clone();
    invalid["defaultModel"] = json!("foreign/model");
    assert!(backend.request(invalid).is_err());
    assert_eq!(backend.request(runtime.clone()).unwrap(), route);

    let mut remove = save;
    remove.as_object_mut().unwrap().remove("credential");
    remove["useDefaultCredential"] = json!(true);
    remove["active"] = json!(false);
    backend.request(remove).unwrap();
    assert_eq!(backend.request(runtime).unwrap()["route"], Value::Null);
}
