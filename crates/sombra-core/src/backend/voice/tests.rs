use super::*;

fn with_pair(test: impl FnOnce(&mut Backend, &str, Value, Value)) {
    let dir = std::env::temp_dir().join(id());
    let mut b = Backend::open(dir.join("db.json")).unwrap();
    let uid = s(&b.db["users"][0], "id").to_owned();
    let room = &b.db["groups"][0]["channels"][4]["id"];
    let a = json!({"op":"voice_join","room":room,"client":id(),"muted":true});
    let b_peer = json!({"op":"voice_join","room":room,"client":id()});
    b.voice_action(&a, &uid, "one").unwrap();
    b.voice_action(&b_peer, &uid, "two").unwrap();
    test(&mut b, &uid, a, b_peer);
    drop(b);
    std::fs::remove_dir_all(dir).unwrap();
}

fn signal(from: &Value, to: &Value) -> Value {
    json!({"op":"voice_signal","room":from["room"],"client":from["client"],
        "target":to["client"],"payload":{"restart":true}})
}

#[test]
fn leave_and_expiry_discard_signals_in_both_directions_before_client_reuse() {
    with_pair(|b, uid, a, other| {
        for expire in [false, true] {
            b.voice_action(&signal(&a, &other), uid, "one").unwrap();
            b.voice_action(&signal(&other, &a), uid, "two").unwrap();
            assert_eq!(b.signals.len(), 2);
            if expire {
                let peer = b
                    .voice
                    .iter_mut()
                    .find(|p| p["client"] == a["client"])
                    .unwrap();
                peer["seen"] = json!(now() - PEER_TTL);
            } else {
                let mut leave = a.clone();
                leave["op"] = json!("voice_leave");
                b.voice_action(&leave, uid, "one").unwrap();
                b.voice_action(&leave, uid, "one").unwrap();
            }
            let result = b.voice_action(&a, uid, "one").unwrap();
            assert_eq!(result["signals"], json!([]));
            assert!(b.signals.is_empty());
            assert_eq!(result["peers"].as_array().unwrap().len(), 2);
        }
    });
}

#[test]
fn poll_retries_keep_signal_order_and_cursor_until_expiration() {
    with_pair(|b, uid, a, mut other| {
        let mut msg = signal(&a, &other);
        b.voice_action(&msg, uid, "one").unwrap();
        msg["payload"] = json!({"candidate":{"candidate":"test"}});
        b.voice_action(&msg, uid, "one").unwrap();
        other["op"] = json!("voice_poll");
        let result = b.voice_action(&other, uid, "two").unwrap();
        assert_eq!(result["signals"][0]["payload"], json!({"restart":true}));
        assert_eq!(result["signals"][1]["payload"], msg["payload"]);
        assert_eq!(
            b.voice_action(&other, uid, "two").unwrap()["signals"],
            result["signals"]
        );
        other["after"] = result["signals"][0]["id"].clone();
        assert_eq!(
            b.voice_action(&other, uid, "two").unwrap()["signals"],
            json!([result["signals"][1]])
        );
        for msg in &mut b.signals {
            msg["time"] = json!(now() - SIGNAL_TTL);
        }
        let expired = b.voice_action(&other, uid, "two").unwrap();
        assert_eq!(expired["signals"], json!([]));
        assert_eq!(expired["cursor"], result["cursor"]);
    });
}

#[test]
fn rejoin_keeps_flags_and_requires_same_session() {
    with_pair(|b, uid, mut a, other| {
        a.as_object_mut().unwrap().remove("muted");
        assert!(b.voice_action(&a, uid, "two").is_err());
        let response = b.voice_action(&a, uid, "one").unwrap();
        assert_eq!(response["peers"][0]["muted"], true);
        assert_eq!(response["peers"].as_array().unwrap().len(), 2);
        assert!(b.voice_action(&signal(&a, &a), uid, "one").is_err());
        assert!(b.voice_action(&signal(&a, &other), uid, "two").is_err());
        a["op"] = json!("voice_unknown");
        assert!(b.voice_action(&a, uid, "one").is_err());
    });
}

#[test]
fn rejected_signals_do_not_advance_the_cursor() {
    with_pair(|b, uid, a, other| {
        let mut msg = signal(&a, &other);
        for _ in 0..MAX_SIGNALS {
            b.voice_action(&msg, uid, "one").unwrap();
        }
        assert!(b.voice_action(&msg, uid, "one").is_err());
        assert_eq!(b.signals.len(), MAX_SIGNALS);
        b.signals.clear();
        msg["payload"] = json!({"description":"x".repeat(MAX_PAYLOAD_BYTES)});
        assert!(b.voice_action(&msg, uid, "one").is_err());
        assert_eq!(b.voice_seq, MAX_SIGNALS as u64);
    });
}
#[test]
fn revoking_one_session_only_disconnects_its_own_peers() {
    check_revocation(false);
}

#[test]
fn failed_revocation_preserves_voice_until_successful_retry() {
    check_revocation(true);
}

fn check_revocation(fail_save: bool) {
    let dir = std::env::temp_dir().join(id());
    let mut b = Backend::open(dir.join("db.json")).unwrap();
    let owner = b.db["users"][0].clone();
    let first = b.token(&owner, "first", false).unwrap();
    let second = b.token(&owner, "second", false).unwrap();
    let revoked = b.db["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["token_hash"] == token_hash(&second))
        .unwrap()["id"]
        .clone();
    let room = b.db["groups"][0]["channels"][4]["id"].clone();
    let a = id();
    let other = id();
    for (client, token) in [(&a, &first), (&other, &second)] {
        b.request(json!({"op":"voice_join","room":room,"client":client,"token":token}))
            .unwrap();
    }
    b.request(json!({"op":"voice_signal","room":room,"client":other,"target":a,"token":second,"payload":{"restart":true}})).unwrap();
    let revoke = json!({"op":"revoke_session","token":first,"session_id":revoked});
    if fail_save {
        b.path = dir.join("missing").join("db.json");
        assert_eq!(
            b.request(revoke.clone()).unwrap_err(),
            "STORAGE_UNAVAILABLE"
        );
        assert!(b.authenticate(&second).is_ok());
        assert_eq!(b.voice.len(), 2);
        assert_eq!(b.signals.len(), 1);
        b.path = dir.join("db.json");
    }
    b.request(revoke).unwrap();
    assert!(b.authenticate(&second).is_err());
    assert!(b.signals.is_empty());
    assert_eq!(b.voice.len(), 1);
    assert_eq!(b.voice[0]["client"], a);
    b.request(json!({"op":"logout","token":first})).unwrap();
    assert!(b.voice.is_empty());
    drop(b);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn livekit_admission_is_scoped_to_the_configured_voice_room() {
    let path = std::env::temp_dir().join(id()).join("db.json");
    let mut b = Backend::open(path.clone()).unwrap();
    let owner = b.db["users"][0].clone();
    let token = b.token(&owner, "test", false).unwrap();
    assert!(b.provision_livekit_room_offline("missing").is_err());
    let group = s(&b.db["groups"][0], "id").to_string();
    let room_id = b.provision_livekit_room_offline(&group).unwrap();
    assert_eq!(b.provision_livekit_room_offline(&group).unwrap(), room_id);
    let room = room_id.as_str();
    b.livekit = Some(livekit::Pilot::fixture(room.into()));
    let outsider = b.request(json!({"op":"register","name":"Other","email":"pilot@test.local","password":"strong-password"})).unwrap();
    let client = id();
    assert!(b.request(json!({"op":"voice_join","token":outsider["token"],"room":room,"client":client,"supportsLiveKit":true})).is_err());
    assert!(b
        .request(json!({"op":"voice_join","token":token,"room":room,"client":client}))
        .is_err());
    let joined = b.request(json!({"op":"voice_join","token":token,"room":room,"client":client,"supportsLiveKit":true})).unwrap();
    let jwt = s(&joined["liveKit"], "token");
    let (signed, signature) = jwt.rsplit_once('.').unwrap();
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, b"secret");
    ring::hmac::verify(&key, signed.as_bytes(), &B64.decode(signature).unwrap()).unwrap();
    let claims: Value =
        serde_json::from_slice(&B64.decode(signed.split_once('.').unwrap().1).unwrap()).unwrap();
    assert_eq!(claims["sub"], client);
    assert_eq!(claims["video"]["room"], room);
    assert_eq!(claims["video"]["canPublishSources"], json!(["microphone"]));
    assert_eq!(claims["video"]["canPublishData"], false);
    assert_eq!(
        claims["exp"].as_u64().unwrap() - claims["nbf"].as_u64().unwrap(),
        120
    );
    let heartbeat = b.request(json!({"op":"voice_poll","token":token,"room":room,"client":client,"muted":true,"refreshIce":true})).unwrap();
    assert!(heartbeat["liveKit"].is_null());
    assert!(heartbeat["iceTtlSeconds"].is_null());
    assert_eq!(heartbeat["peers"][0]["muted"], true);
    assert!(b
        .request(json!({"op":"voice_signal","token":token,"room":room,"client":client}))
        .is_err());
    let normal = b.db["groups"][0]["channels"][4]["id"].clone();
    let p2p = b.request(json!({"op":"voice_join","token":token,"room":normal,"client":id(),"supportsLiveKit":true})).unwrap();
    assert!(p2p["liveKit"].is_null());
    drop(b);
    std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
}
#[test]
fn room_membership_signals_and_cleanup() {
    let path = std::env::temp_dir().join(id()).join("db.json");
    let mut b = Backend::open(path.clone()).unwrap();
    let owner = b.db["users"][0].clone();
    let token = b.token(&owner, "test", false).unwrap();
    let room = b.db["groups"][0]["channels"][4]["id"].clone();
    let outsider=b.request(json!({"op":"register","name":"Other","email":"voice@test.local","password":"strong-password"})).unwrap();
    let a = id();
    let c = id();
    assert!(b
        .request(json!({"op":"voice_join","token":outsider["token"],"room":room,"client":a}))
        .is_err());
    let admission = b
        .request(json!({"op":"voice_join","token":token,"room":room,"client":a}))
        .unwrap();
    let renewal = b
        .request(json!({"op":"voice_poll","token":token,"room":room,"client":a,"refreshIce":true}))
        .unwrap();
    assert_eq!(renewal["iceTtlSeconds"], admission["iceTtlSeconds"]);
    assert_eq!(
        arr(&renewal["iceServers"]).len(),
        arr(&admission["iceServers"]).len()
    );
    assert!(b.request(json!({"op":"voice_poll","token":outsider["token"],"room":room,"client":a,"refreshIce":true})).is_err());
    b.request(json!({"op":"voice_join","token":token,"room":room,"client":c}))
        .unwrap();
    let roster = b.request(json!({"op":"state","token":token})).unwrap();
    assert_eq!(
        roster["voicePresence"][room.as_str().unwrap()],
        json!([{"user":owner["id"],"muted":false,"deaf":false}])
    );
    assert_eq!(
        b.request(json!({"op":"state","token":outsider["token"]}))
            .unwrap()["voicePresence"],
        json!({})
    );
    b.request(json!({"op":"voice_signal","token":token,"room":room,"client":a,"target":c,"payload":{"description":{"type":"offer","sdp":"test"}}})).unwrap();
    let poll = b
        .request(json!({"op":"voice_poll","token":token,"room":room,"client":c}))
        .unwrap();
    assert_eq!(arr(&poll["peers"]).len(), 2);
    assert_eq!(arr(&poll["signals"]).len(), 1);
    assert!(poll["iceTtlSeconds"].is_null());
    assert!(!poll["peers"].to_string().contains("session"));
    assert!(arr(&b
        .request(
            json!({"op":"voice_poll","token":token,"room":room,"client":c,"after":poll["cursor"]})
        )
        .unwrap()["signals"])
    .is_empty());
    b.request(json!({"op":"voice_leave","token":token,"room":room,"client":a}))
        .unwrap();
    assert!(b.request(json!({"op":"voice_signal","token":token,"room":room,"client":a,"target":c,"payload":{}})).is_err());
    b.voice[0]["seen"] = json!(now() - 21);
    assert!(b
        .request(json!({"op":"voice_poll","token":token,"room":room,"client":c}))
        .is_err());
    assert_eq!(
        b.request(json!({"op":"state","token":token})).unwrap()["voicePresence"],
        json!({})
    );
    drop(b);
    std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
}

#[test]
fn presentation_audio_is_opt_in_per_client() {
    with_pair(|b, uid, mut a, other| {
        a["supportsPresentationAudio"] = json!(true);
        let joined = b.voice_action(&a, uid, "one").unwrap();
        let peers = joined["peers"].as_array().unwrap();
        assert_eq!(
            peers.iter().find(|p| p["client"] == a["client"]).unwrap()["presentationAudio"],
            true
        );
        assert_eq!(
            peers
                .iter()
                .find(|p| p["client"] == other["client"])
                .unwrap()["presentationAudio"],
            false
        );
    });
}
