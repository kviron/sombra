#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod audio_device_context;
mod local_diagnostics;
mod network_journal;
mod mcp;
use tauri::Manager;
mod screenshot;
mod updates;
mod remote;
mod wallpapers;
mod workshop_manifest;
mod wallpaper_catalog;
mod wallpaper_web;
mod wallpaper_web_runtime;
mod wallpaper_steam;
mod workshop_download;
mod workshop_file;
mod workshop_scene;
mod workshop_scene_copy;
mod workshop_video;
mod workshop_removal;
mod workshop_retry;
mod workshop_reference;
mod workshop_ownership;
mod workshop_tree;
mod state_events;
mod attachment_download;
mod attachment_cache;
mod cache_location;
mod cache_directory;
mod session_storage;
mod desktop_accounts;
mod notifications;
#[cfg(windows)]
mod game_overlay;
#[cfg(windows)]
mod presentation_capture;
#[cfg(windows)]
mod presentation_audio;
#[cfg(windows)]
mod sombra_remote;
#[cfg(windows)]
mod remote_status;
#[cfg(windows)]
mod tray;
fn data_path() -> std::path::PathBuf {
    std::env::var("MINES_DATA_DIR").map(std::path::PathBuf::from).unwrap_or_else(|_| std::env::current_dir().expect("working directory").join("data")).join("mines-db.json")
}
#[tauri::command]
fn updater_configured(app: tauri::AppHandle) -> bool {
    app.config().plugins.0.get("updater").is_some_and(|config| {
        config["pubkey"].as_str().is_some_and(|s| !s.trim().is_empty())
            && config["endpoints"].as_array().is_some_and(|urls| !urls.is_empty()
                && urls.iter().all(|u| u.as_str().is_some_and(|s| s.starts_with("https://"))))
    })
}
fn main() {
    if std::env::args().any(|a| a == "--init-backend" || a == "--backend") {
        let backend = sombra_core::backend::Backend::open(data_path()).expect("open database");
        if std::env::args().any(|a| a == "--backend") {
            tokio::runtime::Runtime::new().unwrap().block_on(sombra_core::backend::serve(backend)).expect("backend server");
        }
        return;
    }
    let mut context = tauri::generate_context!();
    let screenshot = std::env::args().skip_while(|a| a != "--screenshot").nth(1);
    #[cfg(windows)]
    {
        // Keep the main WebView's chat polling and call signaling active when it is hidden.
        let key = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";
        let mut args = std::env::var_os(key).unwrap_or_default();
        args.push(" --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling --disable-features=CalculateNativeWinOcclusion");
        std::env::set_var(key, args);
    }
    if screenshot.is_some() {
        let profile = std::env::current_dir().expect("working directory").join("shots").join(format!("webview-{}", std::process::id()));
        std::fs::create_dir_all(&profile).expect("screenshot profile directory");
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", profile);
        for window in &mut context.config_mut().app.windows {
            window.focus = false;
            #[cfg(windows)]
            { window.always_on_bottom = true; }
        }
    }
    let dispatch: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
            wallpaper_catalog::open_wallpaper_library, wallpaper_catalog::pick_wallpaper_catalog, wallpaper_catalog::read_wallpaper_catalog,
            wallpaper_catalog::forget_wallpaper_catalog, wallpaper_catalog::preview_wallpaper_catalog, wallpaper_catalog::workshop_catalog_video_url,
            wallpaper_catalog::read_bundled_wallpaper,
            wallpaper_web_runtime::start_web_wallpaper_runtime, wallpaper_web_runtime::read_web_wallpaper_frame,
            wallpaper_web_runtime::pause_web_wallpaper_runtime, wallpaper_web_runtime::stop_web_wallpaper_runtime,
            wallpaper_web_runtime::start_web_wallpaper_wgc, wallpaper_web_runtime::read_web_wallpaper_wgc,
            wallpaper_web_runtime::ack_web_wallpaper_wgc, wallpaper_web_runtime::pause_web_wallpaper_wgc, wallpaper_web_runtime::set_web_wallpaper_audio,
            wallpaper_web_runtime::set_workshop_web_media,
            wallpaper_web_runtime::stop_web_wallpaper_wgc,
            wallpaper_catalog::import_wallpaper_catalog, wallpaper_catalog::open_steam_workshop_item,
            wallpapers::cache_shared_wallpaper, wallpapers::import_wallpaper, wallpapers::import_workshop_wallpaper, wallpapers::read_wallpaper, wallpapers::wallpaper_video_url, wallpapers::release_wallpaper_video, wallpapers::wallpaper_workshop_origin, workshop_removal::remove_managed_workshop_item,
            workshop_scene::open_wallpaper_scene, workshop_scene::read_wallpaper_scene_entry, workshop_scene::keep_wallpaper_scene, workshop_scene::release_wallpaper_scene,
            workshop_scene_copy::cancel_wallpaper_scene_copy,
            workshop_removal::prepared::prepare_workshop_removal, workshop_removal::prepared::commit_workshop_removal, workshop_removal::prepared::release_workshop_removal,
            wallpapers::remove_wallpaper, wallpapers::prune_wallpapers, wallpapers::wallpaper_server_namespace,
            wallpaper_steam::wallpaper_steam_sign_in, wallpaper_steam::wallpaper_steam_cancel,
            workshop_download::workshop_downloader_status,
            workshop_download::download_workshop_item, workshop_download::cancel_workshop_download,
            mcp::mcp_subscribe, mcp::mcp_unsubscribe, mcp::mcp_status, mcp::mcp_set_enabled,
            mcp::mcp_claim, mcp::mcp_reply,
            state_events::start_state_events, state_events::stop_state_events,
            remote::read_network_journal, remote::clear_network_journal,
            remote::start_attachment_preview, remote::cancel_attachment_preview,
            #[cfg(windows)] sombra_remote::remote_allow,
            #[cfg(windows)] sombra_remote::remote_stop,
            #[cfg(windows)] sombra_remote::remote_wait_stop,
            #[cfg(windows)] sombra_remote::remote_input,
            #[cfg(windows)] presentation_capture::presentation_sources,
            #[cfg(windows)] presentation_capture::presentation_preview,
            #[cfg(windows)] presentation_capture::start_presentation_capture,
            #[cfg(windows)] presentation_capture::read_presentation_frame,
            #[cfg(windows)] presentation_capture::stop_presentation_capture,
            #[cfg(windows)] presentation_capture::start_presentation_audio,
            #[cfg(windows)] presentation_capture::read_presentation_audio,
            #[cfg(windows)] presentation_capture::stop_presentation_audio,
            #[cfg(windows)] game_overlay::ipc::game_overlay_status,
            #[cfg(windows)] game_overlay::ipc::game_overlay_set_enabled,
            #[cfg(windows)] game_overlay::ipc::game_overlay_register_current,
            #[cfg(windows)] game_overlay::ipc::game_overlay_publish,
            #[cfg(windows)] game_overlay::ipc::game_overlay_read,
            #[cfg(windows)] game_overlay::ipc::game_overlay_ready,
            #[cfg(windows)] game_overlay::ipc::game_overlay_action,
            #[cfg(windows)] game_overlay::ipc::game_overlay_reply,
            #[cfg(windows)] game_overlay::ipc::game_overlay_notice,
            #[cfg(windows)] game_overlay::ipc::game_overlay_open,
            #[cfg(windows)] game_overlay::ipc::game_overlay_close,
            #[cfg(windows)] game_overlay::ipc::game_overlay_hit_region,
            #[cfg(windows)] game_overlay::ipc::game_overlay_capture,
            attachment_download::open_saved_attachment,
            attachment_download::save_sticker_download,
            cache_directory::choose_attachment_cache_directory, cache_directory::reset_attachment_cache_directory,
            audio_device_context::audio_device_context, screenshot::capture, remote::remote_api, remote::desktop_accounts, remote::desktop_select_account, remote::attachment_cache_info, remote::set_attachment_cache_limit, remote::clear_attachment_cache, attachment_download::save_message_attachment, remote::record_desktop_diagnostic, local_diagnostics::read_local_diagnostics, local_diagnostics::clear_local_diagnostics, notifications::notify_direct_message, notifications::notification_popup_ready, notifications::resize_notification_popup, notifications::activate_message_notification, notifications::take_notification_target, updater_configured, updates::check_update, updates::download_update, updates::install_update, updates::restart_app];
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::UpdateStore::default())
        .manage(notifications::NotificationTargets::default())
        .manage(mcp::McpState::default())
        .invoke_handler(move |invoke: tauri::ipc::Invoke<tauri::Wry>| {
            #[cfg(windows)]
            if invoke.message.webview().label() == game_overlay::LABEL
                && !game_overlay::ipc::allows_overlay_command(invoke.message.command())
            {
                invoke.resolver.reject("Команда недоступна в игровом оверлее");
                return true;
            }
            dispatch(invoke)
        })
        .on_page_load(|window, payload| {
            if window.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
                wallpaper_web_runtime::close_all();
            }
        })
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                wallpaper_web_runtime::close_all();
            }
        })
        .setup(move |app| {
            #[cfg(windows)]
            {
                app.manage(presentation_capture::CaptureState::default());
                app.manage(sombra_remote::Access::default());
                app.manage(game_overlay::Overlay::default());
            }
            app.manage(remote::Remote::new(app.path().app_data_dir()?.join("session.dpapi"))?);
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                window.with_webview(|webview| {
                    // This only disables WebView2's built-in menu. DOM contextmenu events still reach Sombra.
                    let _ = unsafe {
                        webview.controller().CoreWebView2()
                            .and_then(|core| core.Settings())
                            .and_then(|settings| settings.SetAreDefaultContextMenusEnabled(false))
                    };
                })?;
            }
            if let Some(path) = screenshot {
                screenshot::schedule(app, path)?;
            } else {
                #[cfg(windows)]
                {
                    if let Err(error) = tray::setup(app) {
                        eprintln!("Could not create the Sombra tray icon: {error}");
                    }
                    if let Err(error) = notifications::setup_popup(app) {
                        eprintln!("Could not create the Sombra notification window: {error}");
                    }
                    if let Err(error) = game_overlay::setup(app) {
                        eprintln!("Could not create the Sombra game overlay: {error}");
                    }
                }
            }
            Ok(())
        })
        .run(context)
        .expect("error while running Mines");
}
