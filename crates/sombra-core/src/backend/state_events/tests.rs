use super::*;

fn fixture() -> (Backend, String, Value, Value, Value) {
    let mut backend = Backend::open(std::env::temp_dir().join(id()).join("db.json")).unwrap();
    let owner = backend.db["users"][0].clone();
    let token = backend.token(&owner, "events test", false).unwrap();
    backend.touch_presence(s(&owner, "id"));
    let peer = backend.request(json!({"op":"register","name":"Peer","email":"events-peer@test.local","password":"strong-password"})).unwrap();
    let stranger = backend.request(json!({"op":"register","name":"Stranger","email":"events-stranger@test.local","password":"strong-password"})).unwrap();
    let dialog = backend
        .request(json!({"op":"create_dialog","token":token,"members":[peer["user"]["id"]]}))
        .unwrap();
    (backend, token, peer, stranger, dialog)
}

async fn event(response: &mut reqwest::Response, name: &str) {
    let bytes = tokio::time::timeout(Duration::from_secs(3), response.chunk())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let text = std::str::from_utf8(&bytes).unwrap();
    assert!(text.contains(&format!("event: {name}")), "{text}");
    assert!(text.contains("data: {}"), "{text}");
    assert!(!text.contains("id:"));
}

#[tokio::test]
async fn http_cookie_only_ready_visible_changes_and_revocation() {
    let (mut backend, token, peer, stranger, dialog) = fixture();
    let owner = backend.authenticate(&token).unwrap();
    let revoked_id = backend.db["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|session| session["token_hash"] == token_hash(&token))
        .unwrap()["id"]
        .clone();
    let control = backend.token(&owner, "session control", false).unwrap();
    let path = backend.path.clone();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server =
        tokio::spawn(async move { axum::serve(listener, api_router(backend)).await.unwrap() });
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::new();
    let url = format!("{base}/api/events");
    let cookie = format!("mines_session={token}");
    assert_eq!(client.get(&url).send().await.unwrap().status(), 401);
    assert_eq!(
        client
            .get(&url)
            .bearer_auth(&token)
            .send()
            .await
            .unwrap()
            .status(),
        401
    );
    assert_eq!(
        client
            .get(format!("{url}?token={token}"))
            .header("cookie", &cookie)
            .send()
            .await
            .unwrap()
            .status(),
        401
    );
    assert_eq!(
        client
            .get(&url)
            .header("cookie", &cookie)
            .bearer_auth(&token)
            .send()
            .await
            .unwrap()
            .status(),
        401
    );
    assert_eq!(
        client
            .get(&url)
            .header("cookie", &cookie)
            .header("sec-fetch-site", "cross-site")
            .send()
            .await
            .unwrap()
            .status(),
        403
    );
    assert_eq!(
        client
            .get(&url)
            .header("cookie", &cookie)
            .header("origin", "https://foreign.test")
            .send()
            .await
            .unwrap()
            .status(),
        403
    );
    let mut events = client
        .get(&url)
        .header("cookie", &cookie)
        .send()
        .await
        .unwrap();
    assert_eq!(events.status(), 200);
    assert_eq!(events.headers()["content-type"], "text/event-stream");
    assert_eq!(events.headers()["x-accel-buffering"], "no");
    event(&mut events, "ready").await;
    for _ in 0..5 {
        let response = client
            .post(format!("{base}/api"))
            .header("cookie", &cookie)
            .json(&json!({"op":"state","avatar_assets":true}))
            .send()
            .await
            .unwrap();
        assert_eq!(
            response.json::<Value>().await.unwrap()["data"]["features"]["stateEvents"],
            true
        );
    }
    assert!(
        tokio::time::timeout(Duration::from_millis(150), events.chunk())
            .await
            .is_err()
    );
    // A stranger's private dialog is not a change to the owner's visible snapshot.
    let private = client
        .post(format!("{base}/api"))
        .header("cookie", format!("mines_session={}", s(&peer, "token")))
        .json(&json!({"op":"create_dialog","members":[stranger["user"]["id"]]}))
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let response = client
        .post(format!("{base}/api"))
        .header("cookie", format!("mines_session={}", s(&peer, "token")))
        .json(&json!({"op":"message","channel":private["data"]["id"],"text":"private secret"}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    assert!(
        tokio::time::timeout(Duration::from_millis(150), events.chunk())
            .await
            .is_err()
    );
    let response = client
        .post(format!("{base}/api"))
        .header("cookie", format!("mines_session={}", s(&peer, "token")))
        .json(&json!({"op":"message","channel":dialog["id"],"text":"visible message"}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    event(&mut events, "invalidate").await;
    // Every reconnect explicitly asks the client to fetch a fresh snapshot.
    let mut reconnected = client
        .get(&url)
        .header("cookie", &cookie)
        .header("last-event-id", "old")
        .send()
        .await
        .unwrap();
    event(&mut reconnected, "ready").await;
    assert_eq!(
        client
            .post(format!("{base}/api"))
            .header("cookie", format!("mines_session={control}"))
            .json(&json!({"op":"revoke_session","session_id":revoked_id}))
            .send()
            .await
            .unwrap()
            .status(),
        200
    );
    assert!(tokio::time::timeout(Duration::from_secs(3), events.chunk())
        .await
        .unwrap()
        .unwrap()
        .is_none());
    assert!(
        tokio::time::timeout(Duration::from_secs(3), reconnected.chunk())
            .await
            .unwrap()
            .unwrap()
            .is_none()
    );
    assert_eq!(
        client
            .get(&url)
            .header("cookie", &cookie)
            .send()
            .await
            .unwrap()
            .status(),
        401
    );
    server.abort();
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[tokio::test]
async fn reads_coalesce_and_dropped_stream_releases_subscription() {
    use futures_util::StreamExt;
    let (mut backend, token, _, _, dialog) = fixture();
    let path = backend.path.clone();
    let user = backend.authenticate(&token).unwrap();
    let before = backend.event_fingerprint(&user);
    let receiver = backend.state_events.generation.subscribe();
    // Heartbeats, state and worker reads do not increment the mutation generation.
    for _ in 0..10 {
        backend
            .request(json!({"op":"state","token":token}))
            .unwrap();
    }
    assert!(!receiver.has_changed().unwrap());
    backend.presence.insert(s(&user, "id").into(), now() - 3);
    backend.event_heartbeat(&token).unwrap();
    assert_eq!(before, backend.event_fingerprint(&user));
    assert!(!receiver.has_changed().unwrap());
    drop(receiver);
    let backend = Arc::new(Mutex::new(backend));
    let mut headers = HeaderMap::new();
    headers.insert("cookie", format!("mines_session={token}").parse().unwrap());
    let response = subscribe(backend.clone(), headers, "/api/events".parse().unwrap()).await;
    assert_eq!(
        backend
            .lock()
            .unwrap()
            .state_events
            .generation
            .receiver_count(),
        1
    );
    let mut stream = response.into_body().into_data_stream();
    let ready = stream.next().await.unwrap().unwrap();
    assert!(std::str::from_utf8(&ready)
        .unwrap()
        .contains("event: ready"));
    // Several mutations arrive while the receiver is not polled. The single-slot
    // watch still reports the latest snapshot once the body resumes.
    for index in 0..5 {
        backend.lock().unwrap().request(json!({"op":"message","token":token,"channel":dialog["id"],"text":format!("message {index}")})).unwrap();
    }
    let changed = stream.next().await.unwrap().unwrap();
    assert!(std::str::from_utf8(&changed)
        .unwrap()
        .contains("event: invalidate"));
    assert!(
        tokio::time::timeout(Duration::from_millis(150), stream.next())
            .await
            .is_err()
    );
    drop(stream);
    assert_eq!(
        backend
            .lock()
            .unwrap()
            .state_events
            .generation
            .receiver_count(),
        0
    );
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn typing_presence_and_call_expiry_signal_without_polling_snapshots() {
    let (mut backend, token, peer, stranger, dialog) = fixture();
    let path = backend.path.clone();
    let peer_user = backend.authenticate(s(&peer, "token")).unwrap();
    let stranger_user = backend.authenticate(s(&stranger, "token")).unwrap();
    let unrelated = backend.event_fingerprint(&stranger_user);
    backend
        .request(json!({"op":"set_typing","token":token,"channel":dialog["id"],"active":true}))
        .unwrap();
    let typing = backend.event_fingerprint(&peer_user);
    assert_eq!(unrelated, backend.event_fingerprint(&stranger_user));
    let receiver = backend.state_events.generation.subscribe();
    let owner_id = s(&backend.authenticate(&token).unwrap(), "id").to_owned();
    backend.human_typing.get_mut(&owner_id).unwrap().1 = now() - 1;
    backend.state_events.deadline = Some(now() - 1);
    backend.expire_state_events(now());
    assert!(receiver.has_changed().unwrap());
    assert_ne!(typing, backend.event_fingerprint(&peer_user));
    backend
        .dialog_calls
        .push(json!({"id":"call","dialog":dialog["id"],"empty_since":now()-61}));
    backend
        .voice
        .push(json!({"client":"client","room":"call","user":owner_id,"seen":now()-21}));
    let with_call = backend.event_fingerprint(&peer_user);
    backend.cleanup_calls(now());
    assert_ne!(with_call, backend.event_fingerprint(&peer_user));
    let online = backend.event_fingerprint(&peer_user);
    backend.presence.insert(owner_id, now() - PRESENCE_TTL);
    backend.state_events.deadline = Some(now());
    backend.expire_state_events(now());
    assert_ne!(online, backend.event_fingerprint(&peer_user));
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[tokio::test]
async fn connection_limits_are_bounded_and_cancel_releases_capacity() {
    let (backend, token, _, _, _) = fixture();
    let path = backend.path.clone();
    let backend = Arc::new(Mutex::new(backend));
    let mut headers = HeaderMap::new();
    headers.insert("cookie", format!("mines_session={token}").parse().unwrap());
    let mut responses = Vec::new();
    for _ in 0..4 {
        let response = subscribe(
            backend.clone(),
            headers.clone(),
            "/api/events".parse().unwrap(),
        )
        .await;
        assert_eq!(response.status(), 200);
        responses.push(response);
    }
    let response = subscribe(
        backend.clone(),
        headers.clone(),
        "/api/events".parse().unwrap(),
    )
    .await;
    assert_eq!(response.status(), 429);
    responses.pop();
    assert_eq!(
        subscribe(backend.clone(), headers, "/api/events".parse().unwrap())
            .await
            .status(),
        200
    );
    drop(responses);
    assert_eq!(
        backend
            .lock()
            .unwrap()
            .state_events
            .generation
            .receiver_count(),
        0
    );
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn bot_activity_expiry_and_polls_are_scoped_and_quiet() {
    let (mut backend, token, peer, _, _) = fixture();
    let path = backend.path.clone();
    let owner = backend.authenticate(&token).unwrap();
    let uid = s(&owner, "id").to_owned();
    let peer = backend.authenticate(s(&peer, "token")).unwrap();
    let group = backend.db["groups"][0]["id"].clone();
    let channel = backend.db["groups"][0]["channels"][0]["id"].clone();
    let bot = backend
        .bot_management(
            &json!({"op":"create_bot","group":group,"name":"Scoped","username":"events_scoped"}),
            &uid,
        )
        .unwrap();
    let message = json!({"id":id(),"channel":channel,"user":uid,"text":"/ask hello","time":now()});
    backend.db["messages"]
        .as_array_mut()
        .unwrap()
        .push(message.clone());
    backend.enqueue_bots(&message).unwrap();
    let bt = bot["token"].clone();
    backend
        .request(json!({"op":"bot_get_updates","bot_token":bt}))
        .unwrap();
    let unrelated = backend.event_fingerprint(&peer);
    let before = backend.event_fingerprint(&owner);
    backend.request(json!({"op":"bot_typing","bot_token":bt,"update_id":1,"activity":"search","status":"Searching"})).unwrap();
    let typing = backend.event_fingerprint(&owner);
    assert_ne!(before, typing);
    assert_eq!(unrelated, backend.event_fingerprint(&peer));
    assert_eq!(backend.visible_bot_typing(&uid)[0]["activity"], "search");
    let receiver = backend.state_events.generation.subscribe();
    for _ in 0..10 {
        backend
            .request(json!({"op":"bot_get_updates","bot_token":bt}))
            .unwrap();
    }
    assert!(!receiver.has_changed().unwrap());
    assert_eq!(typing, backend.event_fingerprint(&owner));
    backend.bot_typing[0]["until"] = json!(now() - 1);
    backend.state_events.deadline = Some(now() - 1);
    backend.expire_state_events(now());
    assert!(receiver.has_changed().unwrap());
    assert!(backend.visible_bot_typing(&uid).is_empty());
    assert_ne!(typing, backend.event_fingerprint(&owner));
    assert_eq!(unrelated, backend.event_fingerprint(&peer));
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[tokio::test]
async fn voice_wake_is_scoped_coalesced_replayable_and_rechecked() {
    use futures_util::StreamExt;
    let (mut backend, token, peer, stranger, dialog) = fixture();
    let peer_token = s(&peer, "token");
    let peer_user = backend.authenticate(peer_token).unwrap();
    let other_token = backend.token(&peer_user, "second device", false).unwrap();
    let call = backend
        .request(
            json!({"op":"dialog_call_start","token":token,"dialog":dialog["id"],"video":false}),
        )
        .unwrap();
    let room = call["id"].clone();
    assert!(room.is_string(), "{call}");
    let sender = id();
    let receiver = id();
    let join = json!({"op":"voice_join","room":room,"client":receiver,"token":peer_token});
    backend.request(join.clone()).unwrap();
    backend
        .request(json!({"op":"voice_join","room":room,"client":sender,"token":token}))
        .unwrap();
    let path = backend.path.clone();
    let backend = Arc::new(Mutex::new(backend));
    let open = |token: &str| {
        let backend = backend.clone();
        let mut headers = HeaderMap::new();
        headers.insert("cookie", format!("mines_session={token}").parse().unwrap());
        async move {
            let response = subscribe(backend, headers, "/api/events".parse().unwrap()).await;
            assert_eq!(response.status(), StatusCode::OK);
            let mut stream = response.into_body().into_data_stream();
            let ready = stream.next().await.unwrap().unwrap();
            assert!(std::str::from_utf8(&ready)
                .unwrap()
                .contains("event: ready"));
            stream
        }
    };
    let mut target = open(peer_token).await;
    let mut other = open(&other_token).await;
    let mut author = open(&token).await;
    let mut outsider = open(s(&stranger, "token")).await;
    let signal = |kind: &str| json!({"op":"voice_signal","room":room,"client":sender,"target":receiver,"token":token,"payload":{"test":kind}});
    {
        let mut b = backend.lock().unwrap();
        let mut invalid = signal("disallowed");
        invalid["target"] = json!(id());
        assert!(b.request(invalid).is_err());
    }
    assert!(
        tokio::time::timeout(Duration::from_millis(50), target.next())
            .await
            .is_err()
    );
    {
        let mut b = backend.lock().unwrap();
        b.request(signal("offer")).unwrap();
        b.request(signal("ice")).unwrap();
    }
    let bytes = tokio::time::timeout(Duration::from_secs(2), target.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let frame = std::str::from_utf8(&bytes).unwrap();
    assert!(frame.contains("event: voice-invalidate"), "{frame}");
    assert!(frame.contains("data: {}"), "{frame}");
    assert!(
        !frame.contains("offer") && !frame.contains("id:") && !frame.contains(&receiver),
        "{frame}"
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(50), target.next())
            .await
            .is_err()
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(50), other.next())
            .await
            .is_err()
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(50), author.next())
            .await
            .is_err()
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(50), outsider.next())
            .await
            .is_err()
    );
    let saved_members = {
        let mut b = backend.lock().unwrap();
        let poll =
            json!({"op":"voice_poll","room":room,"client":receiver,"token":peer_token,"after":0});
        let read = b.request(poll.clone()).unwrap();
        assert_eq!(read["signals"].as_array().unwrap().len(), 2);
        assert_eq!(read["signals"][0]["payload"]["test"], "offer");
        assert_eq!(read["signals"][1]["payload"]["test"], "ice");
        assert_eq!(b.request(poll.clone()).unwrap()["signals"], read["signals"]);
        let mut next = poll;
        next["after"] = read["cursor"].clone();
        assert_eq!(b.request(next).unwrap()["signals"], json!([]));
        b.request(signal("membership revoked")).unwrap();
        // Exercise the emission guard independently of the disconnect helper.
        let row = b.db["dialogs"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|row| row["id"] == dialog["id"])
            .unwrap();
        let saved = row["members"].clone();
        row["members"]
            .as_array_mut()
            .unwrap()
            .retain(|uid| *uid != peer_user["id"]);
        saved
    };
    assert!(
        tokio::time::timeout(Duration::from_millis(50), target.next())
            .await
            .is_err()
    );
    {
        let mut b = backend.lock().unwrap();
        b.db["dialogs"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|row| row["id"] == dialog["id"])
            .unwrap()["members"] = saved_members;
        b.request(signal("pending")).unwrap();
        b.request(json!({"op":"voice_leave","token":peer_token,"room":room,"client":receiver}))
            .unwrap();
    }
    // A queued wake for a departed peer must be suppressed; UI snapshot
    // invalidation is independent and may still arrive.
    let bytes = tokio::time::timeout(Duration::from_millis(70), target.next()).await;
    if let Ok(Some(Ok(bytes))) = bytes {
        assert!(!std::str::from_utf8(&bytes)
            .unwrap()
            .contains("event: voice-invalidate"));
        assert!(
            tokio::time::timeout(Duration::from_millis(50), target.next())
                .await
                .is_err()
        );
    }
    // The remaining participant receives both the opaque topology wake
    // and ordinary state invalidation even when the two generations coincide.
    let mut frames = String::new();
    for _ in 0..2 {
        let bytes = tokio::time::timeout(Duration::from_secs(2), author.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        frames.push_str(std::str::from_utf8(&bytes).unwrap());
    }
    assert!(frames.contains("event: voice-invalidate"), "{frames}");
    assert!(frames.contains("event: invalidate"), "{frames}");
    drop(target);
    drop(other);
    drop(author);
    drop(outsider);
    assert!(backend
        .lock()
        .unwrap()
        .state_events
        .limits
        .lock()
        .unwrap()
        .voice
        .is_empty());
    drop(backend);
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}
