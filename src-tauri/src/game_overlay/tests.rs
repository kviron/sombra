use super::{
    catalog::builtin, detector::WindowKey, ipc::allows_overlay_command, Activity, Mode, Session,
};

#[test]
fn game_card_survives_switching_away_but_not_closing_the_game() {
    let target = WindowKey::fixture();
    let mut session = Session {
        last_game: Some((
            target,
            Activity {
                game: builtin("Medieval_Dynasty.exe").unwrap(),
                platform: "windows",
                window_mode: "windowed",
            },
        )),
        ..Default::default()
    };
    // There is no overlay target when the game is minimized or another window has focus.
    session.update_activity(|observed| observed == target);
    assert_eq!(session.status().game.unwrap().game.id, "medieval-dynasty");
    assert!(session.active.is_none());
    assert_eq!(session.status().mode, Mode::Hidden);

    session.update_activity(|_| false);
    assert!(session.status().game.is_none());
}

#[test]
fn medieval_dynasty_matches_only_exact_executables() {
    let game = builtin("MEDIEVAL_DYNASTY-Win64-Shipping.exe").unwrap();
    assert_eq!(game.id, "medieval-dynasty");
    assert_eq!(builtin("Medieval_Dynasty.exe").unwrap().id, game.id);
    assert!(builtin("Medieval_Dynasty.exe.backup").is_none());
    assert!(builtin("NotMedieval_Dynasty.exe").is_none());
}

#[test]
fn mode_requires_an_authorized_snapshot_and_a_live_game() {
    assert_eq!(
        Mode::Hidden.for_focus(true, true, true, false),
        Mode::Passive
    );
    assert_eq!(
        Mode::Hidden.for_focus(true, true, false, false),
        Mode::Hidden
    );
    assert_eq!(
        Mode::Hidden.for_focus(false, true, true, false),
        Mode::Hidden
    );
    assert_eq!(
        Mode::Hidden.for_focus(true, false, true, false),
        Mode::Hidden
    );
    assert_eq!(
        Mode::Interactive.for_focus(true, false, false, true),
        Mode::Hidden
    );
}

#[test]
fn an_open_overlay_survives_focus_returning_to_the_same_game() {
    let open = Mode::Interactive;
    assert_eq!(open.for_focus(true, true, true, true), Mode::Interactive);
    assert_eq!(open.for_focus(true, true, false, true), Mode::Interactive);
    assert_eq!(open.for_focus(true, true, true, false), Mode::Passive);
    assert_eq!(open.for_focus(true, true, false, false), Mode::Hidden);
    assert_eq!(open.for_focus(true, false, true, true), Mode::Hidden);
    assert_eq!(
        Mode::Passive.for_focus(true, true, true, true),
        Mode::Passive
    );
}

#[test]
fn overlay_cannot_invoke_main_or_generic_native_commands() {
    assert!(allows_overlay_command("game_overlay_capture"));
    assert!(allows_overlay_command("game_overlay_action"));
    assert!(!allows_overlay_command("game_overlay_publish"));
    assert!(!allows_overlay_command("game_overlay_reply"));
    assert!(!allows_overlay_command("game_overlay_notice"));
    assert!(!allows_overlay_command("game_overlay_register_current"));
    assert!(!allows_overlay_command("remote_api"));
    assert!(!allows_overlay_command("restart_app"));
}
