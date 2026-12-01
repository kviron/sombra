//! Native folder picker and command coordination; migration lives in cache_location.
use serde_json::Value;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub async fn choose_attachment_cache_directory(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Option<Value>, String> {
    if window.label() != "main" {
        return Err("Папку кэша можно менять только в главном окне.".into());
    }
    let remote = app.state::<crate::remote::Remote>();
    let _operation = remote.cache_directory_change.lock().await;
    let current = remote
        .cache
        .lock()
        .map_err(|_| "Кэш недоступен.")?
        .root()
        .to_owned();
    let picker = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Папка для кэша Sombra")
        .set_directory(current.parent().unwrap_or(&current));
    let selected = tauri::async_runtime::spawn_blocking(move || picker.blocking_pick_folder())
        .await
        .map_err(|_| "Не удалось открыть выбор папки.")?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    let selected = selected
        .into_path()
        .map_err(|_| "Выберите локальную папку.")?;
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<crate::remote::Remote>()
            .cache
            .lock()
            .map_err(|_| "Кэш недоступен.")?
            .change_directory(Some(selected))
    })
    .await
    .map_err(|_| "Не удалось перенести кэш.")?
    .map(Some)
}

#[tauri::command]
pub async fn reset_attachment_cache_directory(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Папку кэша можно менять только в главном окне.".into());
    }
    let remote = app.state::<crate::remote::Remote>();
    let _operation = remote.cache_directory_change.lock().await;
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<crate::remote::Remote>()
            .cache
            .lock()
            .map_err(|_| "Кэш недоступен.")?
            .change_directory(None)
    })
    .await
    .map_err(|_| "Не удалось восстановить стандартную папку кэша.")?
}
