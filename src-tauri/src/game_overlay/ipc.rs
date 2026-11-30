use super::{capture, refresh, register_current, window, Mode, Overlay, Status, LABEL, MAIN};
use serde::Serialize;
use serde_json::Value;
use tauri::{ipc::Response, AppHandle, Manager, WebviewWindow};

pub(crate) fn allows_overlay_command(command: &str) -> bool {
    matches!(
        command,
        "game_overlay_status"
            | "game_overlay_read"
            | "game_overlay_ready"
            | "game_overlay_action"
            | "game_overlay_close"
            | "game_overlay_open"
            | "game_overlay_capture"
            | "game_overlay_hit_region"
    )
}

fn require(label: &str, expected: &str) -> Result<(), String> {
    if label == expected {
        Ok(())
    } else {
        Err("Команда недоступна в этом окне".into())
    }
}

pub(super) fn emit(
    app: &AppHandle,
    target: &str,
    event: &'static str,
    payload: &impl Serialize,
) -> Result<(), String> {
    let webview = app
        .get_webview_window(target)
        .ok_or("Окно Sombra недоступно")?;
    // Tauri event listener targets are caller-controlled. Dispatch in the one WebView that owns the data.
    let data = serde_json::to_string(&(event, payload)).map_err(|error| error.to_string())?;
    let script_literal = serde_json::to_string(&data)
        .map_err(|error| error.to_string())?
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029");
    webview.eval(format!(
        "(()=>{{const [event,detail]=JSON.parse({script_literal});window.dispatchEvent(new CustomEvent(event,{{detail}}));}})()"
    )).map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn game_overlay_status(window: WebviewWindow) -> Result<Status, String> {
    if !matches!(window.label(), MAIN | LABEL) {
        return Err("Игровой оверлей недоступен в этом окне".into());
    }
    let state = window.state::<Overlay>();
    let status = state.lock()?.status();
    Ok(status)
}

pub(super) fn set_enabled(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let state = app.state::<Overlay>();
    let mut session = state.lock()?;
    if session.settings.enabled != enabled {
        let mut settings = session.settings.clone();
        settings.enabled = enabled;
        session.save_settings(settings)?;
    }
    drop(session);
    refresh(app)
}

#[tauri::command]
pub(crate) fn game_overlay_set_enabled(window: WebviewWindow, enabled: bool) -> Result<(), String> {
    require(window.label(), MAIN)?;
    set_enabled(window.app_handle(), enabled)
}

#[tauri::command]
pub(crate) fn game_overlay_register_current(
    window: WebviewWindow,
    name: String,
) -> Result<(), String> {
    require(window.label(), MAIN)?;
    register_current(window.app_handle(), name)
}

#[tauri::command]
pub(crate) fn game_overlay_publish(window: WebviewWindow, snapshot: Value) -> Result<(), String> {
    require(window.label(), MAIN)?;
    let state = window.state::<Overlay>();
    {
        let mut session = state.lock()?;
        if snapshot.is_null() {
            session.hit_region = None;
            session.revision = session.revision.wrapping_add(1);
        }
        session.snapshot = snapshot.clone();
    }
    let app = window.app_handle();
    refresh(app)?;
    emit(app, LABEL, "game-overlay-snapshot", &snapshot)
}

#[tauri::command]
pub(crate) fn game_overlay_read(window: WebviewWindow) -> Result<Value, String> {
    require(window.label(), LABEL)?;
    let state = window.state::<Overlay>();
    let snapshot = state.lock()?.snapshot.clone();
    Ok(snapshot)
}

#[tauri::command]
pub(crate) fn game_overlay_ready(window: WebviewWindow) -> Result<(), String> {
    require(window.label(), LABEL)?;
    window.state::<Overlay>().lock()?.ready = true;
    refresh(window.app_handle())
}

#[tauri::command]
pub(crate) fn game_overlay_action(window: WebviewWindow, action: Value) -> Result<(), String> {
    require(window.label(), LABEL)?;
    refresh(window.app_handle())?;
    if window.state::<Overlay>().lock()?.mode == Mode::Hidden {
        return Err("Игровой оверлей скрыт".into());
    }
    emit(window.app_handle(), MAIN, "game-overlay-action", &action)
}

#[tauri::command]
pub(crate) fn game_overlay_reply(window: WebviewWindow, reply: Value) -> Result<(), String> {
    require(window.label(), MAIN)?;
    emit(window.app_handle(), LABEL, "game-overlay-reply", &reply)
}

#[tauri::command]
pub(crate) fn game_overlay_notice(window: WebviewWindow, payload: Value) -> Result<bool, String> {
    require(window.label(), MAIN)?;
    let app = window.app_handle();
    refresh(app)?;
    if window.state::<Overlay>().lock()?.mode == Mode::Hidden {
        return Ok(false);
    }
    Ok(emit(app, LABEL, "game-overlay-notice", &payload).is_ok())
}

#[tauri::command]
pub(crate) fn game_overlay_open(overlay: WebviewWindow) -> Result<(), String> {
    require(overlay.label(), LABEL)?;
    let hwnd = overlay.hwnd().map_err(|error| error.to_string())?;
    window::open(overlay.app_handle(), hwnd)
}

#[tauri::command]
pub(crate) fn game_overlay_close(overlay: WebviewWindow) -> Result<(), String> {
    require(overlay.label(), LABEL)?;
    let hwnd = overlay.hwnd().map_err(|error| error.to_string())?;
    window::close(overlay.app_handle(), hwnd)
}

#[tauri::command]
pub(crate) fn game_overlay_hit_region(
    window: WebviewWindow,
    region: Option<window::HitRegion>,
) -> Result<(), String> {
    require(window.label(), LABEL)?;
    window.state::<Overlay>().lock()?.hit_region = region.filter(|region| region.valid());
    refresh(window.app_handle())
}

#[tauri::command]
pub(crate) async fn game_overlay_capture(window: WebviewWindow) -> Result<Response, String> {
    require(window.label(), LABEL)?;
    capture::capture(window).await
}
