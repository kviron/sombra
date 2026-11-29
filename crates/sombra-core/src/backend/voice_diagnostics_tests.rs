use super::*;

#[test]
fn diagnostic_reports_require_two_explicit_device_leases_and_a_live_private_bot_invocation() {
    let root = std::env::temp_dir().join(id());
    let mut backend = Backend::open(root.join("db.json")).unwrap();
    let owner = backend.db["users"][0].clone();
    let owner_token = backend.token(&owner, "owner", false).unwrap();
    let group = backend.db["groups"][0]["id"].clone();
    let peer = backend
        .request(json!({"op":"register","email":"peer@local.test","name":"Peer","password":"long-test-password"}))
        .unwrap();
    let outsider = backend
        .request(json!({"op":"register","email":"third@local.test","name":"Third","password":"long-test-password"}))
        .unwrap();
    let bot = backend.request(json!({"op":"create_bot","token":owner_token,"group":group,"name":"Sombra","username":"sombra"})).unwrap();
    let bot_id = bot["bot"]["id"].clone();
    let dialog = backend
        .request(json!({"op":"create_dialog","token":owner_token,"members":[bot_id]}))
        .unwrap();
    backend
        .request(json!({"op":"message","token":owner_token,"channel":dialog["id"],"text":"/diag"}))
        .unwrap();
    let bot_call = |op| json!({"op":op,"bot_token":bot["token"],"update_id":1});
    assert!(
        backend.request(bot_call("bot_voice_diag")).is_err(),
        "requires a configured bot"
    );
    // The production daemon takes the stable id from SOMBRA_VOICE_DIAG_BOT_ID.
    backend.set_voice_diagnostics_bot(s(&bot["bot"], "id"));
    let opened = backend.request(bot_call("bot_voice_diag")).unwrap();
    assert_eq!(backend.request(bot_call("bot_voice_diag")).unwrap(), opened);
    assert_eq!(
        backend
            .request(json!({"op":"state","token":owner_token}))
            .unwrap()["features"]["voiceDiagnostics"],
        true
    );
    let code = opened["code"].clone();
    let join = |token: &Value| json!({"op":"voice_diag_join","token":token,"code":code});
    let own = backend.request(join(&json!(owner_token))).unwrap();
    assert_eq!(backend.request(join(&json!(owner_token))).unwrap(), own);
    let other_device = backend.token(&owner, "other device", false).unwrap();
    assert!(backend.request(join(&json!(other_device))).is_err());
    let guest = backend.request(join(&peer["token"])).unwrap();
    assert!(backend.request(join(&outsider["token"])).is_err());
    let report = json!({
        "startedAt":now()*1000,
        "events":[{"ms":0,"kind":"probe_started"},{"ms":1000,"kind":"camera_on"}],
        "samples":[{"ms":500,"input":0.05,"filtered":0.03,"outgoing":0.06,"inbound":null,
        "sent":50,"received":47,"playbackMuted":false}]
    });
    let submit = |token: &Value, lease: &Value, report: &Value| json!({"op":"voice_diag_submit","token":token,"code":code,"lease":lease,"report":report});
    assert!(backend
        .request(submit(&peer["token"], &own["lease"], &report))
        .is_err());
    let mut extra = report.clone();
    extra["samples"][0]["deviceId"] = json!("must never be accepted");
    assert!(backend
        .request(submit(&json!(owner_token), &own["lease"], &extra))
        .is_err());
    let room = id();
    let mut owner_report = submit(&json!(owner_token), &own["lease"], &report);
    owner_report["roomId"] = json!(room);
    backend.request(owner_report).unwrap();
    let ready = json!({"op":"bot_voice_diag_ready","bot_token":bot["token"]});
    assert_eq!(
        backend.request(ready.clone()).unwrap()["reports"],
        json!([])
    );
    let mut peer_report = submit(&peer["token"], &guest["lease"], &report);
    peer_report["roomId"] = json!(id());
    assert_eq!(
        backend.request(peer_report.clone()).unwrap_err(),
        "VOICE_DIAG_ROOM_MISMATCH"
    );
    peer_report["roomId"] = json!(room);
    backend.request(peer_report).unwrap();
    backend
        .request(submit(&peer["token"], &guest["lease"], &report))
        .unwrap();
    assert_eq!(
        backend.request(ready.clone()).unwrap()["reports"],
        json!([])
    );
    backend.request(bot_call("bot_ack")).unwrap();
    let reports = backend.request(ready.clone()).unwrap();
    assert_eq!(reports["reports"][0]["reports"], json!([report, report]));
    assert!(!reports.to_string().contains(&room));
    let delivered = json!({"op":"bot_voice_diag_delivered","bot_token":bot["token"],"code":code});
    assert!(backend.request(delivered.clone()).is_err());
    backend
        .request(
            json!({"op":"bot_reply","bot_token":bot["token"],"update_id":1,
        "response_key":"voice-diagnostic","text":"Диагностика завершена."}),
        )
        .unwrap();
    backend.request(delivered.clone()).unwrap();
    backend.request(delivered).unwrap();
    assert_eq!(
        backend.request(ready.clone()).unwrap()["reports"],
        json!([])
    );
    backend
        .request(json!({"op":"message","token":owner_token,"channel":dialog["id"],"text":"/diag"}))
        .unwrap();
    let next_code = backend
        .request(json!({"op":"bot_voice_diag","bot_token":bot["token"],"update_id":2}))
        .unwrap()["code"]
        .clone();
    let new_join = json!({"op":"voice_diag_join","token":owner_token,"code":next_code});
    let lease = backend.request(new_join.clone()).unwrap()["lease"].clone();
    assert!(backend
        .request(
            json!({"op":"voice_diag_cancel","token":peer["token"],"code":next_code,"lease":lease})
        )
        .is_err());
    let guest_lease = backend
        .request(json!({"op":"voice_diag_join","token":peer["token"],"code":next_code}))
        .unwrap()["lease"]
        .clone();
    for (token, participant_lease) in [
        (&json!(owner_token), &lease),
        (&peer["token"], &guest_lease),
    ] {
        backend.request(json!({"op":"voice_diag_submit","token":token,"code":next_code,"lease":participant_lease,"report":report})).unwrap();
    }
    backend
        .request(json!({"op":"bot_ack","bot_token":bot["token"],"update_id":2}))
        .unwrap();
    assert_eq!(
        backend.request(ready).unwrap()["reports"][0]["code"],
        next_code
    );
    assert_eq!(
        backend
            .request(
                json!({"op":"voice_diag_cancel","token":owner_token,"code":next_code,"lease":lease})
            )
            .unwrap()["ok"],
        true
    );
    assert!(backend.request(new_join).is_err());
    assert!(backend
        .request(
            json!({"op":"bot_reply","bot_token":bot["token"],"update_id":2,
        "response_key":"voice-diagnostic","text":"Отменённый отчёт"})
        )
        .is_err());
    let message_id = backend.db["bot_updates"][1]["message"]["id"].clone();
    backend.request(json!({"op":"delete_message","token":owner_token,"message":message_id,"for_everyone":true})).unwrap();
    assert!(backend
        .request(json!({"op":"bot_voice_diag","bot_token":bot["token"],"update_id":2}))
        .is_err());
    assert!(!std::fs::read_to_string(root.join("db.json"))
        .unwrap()
        .contains("playbackMuted"));
    std::fs::remove_dir_all(root).unwrap();
}
