use crate::{wallpaper_catalog, wallpapers};
use tauri::{ipc::Channel, WebviewWindow};

mod protocol;
pub use protocol::Event;

#[cfg(all(windows, target_arch = "x86_64"))]
mod win;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DownloadErrorCode { Failed, Canceled }

#[derive(serde::Serialize)]
pub struct DownloadError {
    code: DownloadErrorCode,
    message: String,
}

impl DownloadError {
    #[cfg(all(windows, target_arch = "x86_64"))]
    fn canceled() -> Self {
        Self { code: DownloadErrorCode::Canceled, message: "Загрузка отменена.".into() }
    }
}

impl From<String> for DownloadError {
    fn from(message: String) -> Self {
        Self { code: DownloadErrorCode::Failed, message }
    }
}

impl From<&str> for DownloadError {
    fn from(message: &str) -> Self { message.to_owned().into() }
}

pub type Download = Result<wallpaper_catalog::CatalogItem, DownloadError>;

#[cfg(not(all(windows, target_arch = "x86_64")))]
const UNSUPPORTED: &str = "Скачивание внутри Sombra пока доступно в Windows x64.";

#[tauri::command]
pub async fn workshop_downloader_status(window: WebviewWindow) -> Result<&'static str, String> {
    wallpapers::root(&window)?;
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        let Some((helper, hash)) = win::helper(&window) else { return Ok("missing"); };
        let verified = tauri::async_runtime::spawn_blocking(move || win::verified_exe(&helper, hash))
            .await
            .unwrap_or(false);
        return Ok(if verified { "ready" } else { "integrityFailed" });
    }
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    Ok("unsupported")
}

#[tauri::command]
pub async fn download_workshop_item(
    window: WebviewWindow,
    id: String,
    attempt: String,
    updates: Channel<Event>,
    retry: Option<bool>,
) -> Download {
    let root = wallpapers::root(&window)?;
    if !wallpaper_catalog::valid_id(&id) || uuid::Uuid::parse_str(&attempt).is_err() {
        return Err("Некорректная загрузка Workshop.".into());
    }
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        let (helper, hash) = win::helper(&window).ok_or("В этой сборке нет защищённого помощника Workshop.")?;
        use tauri::Manager;
        let session = window.path().app_local_data_dir().map_err(|_| win::UNAVAILABLE)?.join("workshop-auth");
        return win::download(&root, &session, helper, hash, &id, &attempt, updates, retry.unwrap_or(false)).await;
    }
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    {
        let _ = (root, updates, retry);
        Err(UNSUPPORTED.into())
    }
}

#[tauri::command]
pub fn cancel_workshop_download(window: WebviewWindow, attempt: String) -> Result<(), String> {
    if window.label() != "main" || uuid::Uuid::parse_str(&attempt).is_err() {
        return Err("Некорректная загрузка Workshop.".into());
    }
    #[cfg(all(windows, target_arch = "x86_64"))]
    win::cancel(&attempt);
    Ok(())
}
