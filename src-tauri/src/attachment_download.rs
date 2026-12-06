use std::{fs::OpenOptions, io::Write, path::{Path, PathBuf}};
use base64::Engine;
use tauri::Manager;

const MAX_BYTES: usize = 10 * 1024 * 1024;

fn safe_name(name: &str) -> String {
    // Treat separators on every platform, and never accept a path from the server.
    let mut clean: String = name.chars().map(|c| {
        if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') { '_' } else { c }
    }).collect();
    let mut end = clean.len().min(160);
    while !clean.is_char_boundary(end) { end -= 1; }
    clean.truncate(end);
    clean = clean.trim_matches([' ', '.']).to_owned();
    if clean.is_empty() { clean = "Вложение".to_owned(); }
    let stem = clean.split('.').next().unwrap_or("").trim_end().to_uppercase();
    let device = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CLOCK$" | "CONIN$" | "CONOUT$")
        || ["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|n| matches!(n, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"))
        });
    if device { clean.insert(0, '_'); }
    clean
}

fn save_unique(directory: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    if bytes.len() > MAX_BYTES { return Err("Размер вложения превышает 10 МиБ.".into()); }
    let name = safe_name(name);
    let path = Path::new(&name);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("Вложение");
    let extension = path.extension().and_then(|s| s.to_str());
    for suffix in 0..10000 {
        let candidate = if suffix == 0 { name.clone() } else {
            match extension {
                Some(ext) => format!("{stem} ({suffix}).{ext}"),
                None => format!("{stem} ({suffix})"),
            }
        };
        let destination = directory.join(candidate);
        match OpenOptions::new().write(true).create_new(true).open(&destination) {
            Ok(mut file) => {
                if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
                    drop(file);
                    let _ = std::fs::remove_file(&destination);
                    return Err(format!("Не удалось сохранить вложение: {error}"));
                }
                return Ok(destination);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("Не удалось сохранить вложение в Загрузки: {error}")),
        }
    }
    Err("Не удалось выбрать свободное имя файла в Загрузках.".into())
}

#[tauri::command]
pub async fn save_message_attachment(app: tauri::AppHandle, state: tauri::State<'_, crate::remote::Remote>, message: String, attachment_id: Option<String>) -> Result<String, String> {
    let mut request = serde_json::json!({"op":"attachment_file", "message":message});
    if let Some(id) = attachment_id { request["attachment_id"] = serde_json::json!(id); }
    let response = crate::remote::remote_api(app.clone(), state, request).await?;
    let data = response["data"].as_str().ok_or("Сервер вернул некорректное вложение.")?;
    if data.len() > MAX_BYTES.div_ceil(3) * 4 { return Err("Размер вложения превышает 10 МиБ.".into()); }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| "Сервер вернул повреждённое вложение.")?;
    if bytes.len() > MAX_BYTES { return Err("Размер вложения превышает 10 МиБ.".into()); }
    let name = response["name"].as_str().unwrap_or("Вложение").to_owned();
    save_download(app, name, bytes).await
}

fn sticker_download_name(name: &str, bytes: &[u8]) -> Result<String, String> {
    let extension = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "webp"
    } else {
        return Err("Не удалось прочитать изображение стикера.".into());
    };
    let mut name = safe_name(name);
    name.truncate(name.floor_char_boundary(160 - extension.len() - 1));
    Ok(format!("{name}.{extension}"))
}

#[tauri::command]
pub async fn save_sticker_download(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    name: String,
    data: String,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("Это действие доступно в главном окне Sombra.".into());
    }
    if data.len() > MAX_BYTES.div_ceil(3) * 4 {
        return Err("Размер стикера превышает 10 МиБ.".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| "Не удалось прочитать изображение стикера.")?;
    let name = sticker_download_name(&name, &bytes)?;
    save_download(app, name, bytes).await
}

async fn save_download(app: tauri::AppHandle, name: String, bytes: Vec<u8>) -> Result<String, String> {
    let directory = app.path().download_dir().map_err(|_| "Не удалось найти папку Загрузки.")?;
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&directory).map_err(|error| format!("Не удалось открыть папку Загрузки: {error}"))?;
        save_unique(&directory, &name, &bytes).map(|path| path.to_string_lossy().into_owned())
    }).await.map_err(|_| "Не удалось сохранить вложение.".to_owned())?
}

fn saved_download(downloads: &Path, requested: &Path) -> Result<PathBuf, String> {
    let unavailable = "SAVED_ATTACHMENT_MISSING";
    let root = downloads.canonicalize().map_err(|_| unavailable)?;
    let metadata = requested.symlink_metadata().map_err(|_| unavailable)?;
    let actual = requested.canonicalize().map_err(|_| unavailable)?;
    if !metadata.is_file() || actual.parent() != Some(root.as_path()) {
        return Err(unavailable.into());
    }
    Ok(actual)
}

fn viewable_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| matches!(
            value.to_ascii_lowercase().as_str(),
            "txt" | "log" | "md" | "csv" | "json" | "jsonl" | "pdf" | "docx" | "xlsx" | "pptx"
            | "odt" | "ods" | "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg"
            | "mp3" | "wav" | "ogg" | "flac" | "m4a" | "mp4" | "webm" | "mov" | "mkv"
            | "zip" | "7z" | "rar"
        ))
}

#[tauri::command]
pub async fn open_saved_attachment(window: tauri::WebviewWindow, app: tauri::AppHandle, path: PathBuf, reveal: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Это действие доступно в главном окне Sombra.".into());
    }
    let directory = app.path().download_dir().map_err(|_| "Не удалось найти папку Загрузки.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let actual = saved_download(&directory, &path)?;
        if reveal {
            return tauri_plugin_opener::reveal_item_in_dir(&actual)
                .map_err(|_| "Не удалось показать файл в папке «Загрузки».".into());
        }
        if !viewable_extension(&actual) {
            return Err("Этот тип файла можно показать в папке «Загрузки».".into());
        }
        #[cfg(windows)]
        if actual.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("jsonl")) {
            return tauri_plugin_opener::open_path(&path, Some("notepad.exe"))
                .map_err(|_| "Не удалось открыть файл в Блокноте.".into());
        }
        tauri_plugin_opener::open_path(&path, None::<&str>)
            .map_err(|_| "Не удалось открыть файл. Проверьте приложение для этого формата.".into())
    }).await.map_err(|_| "Не удалось выполнить действие с файлом.".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sticker_download_preserves_image_extension_and_sanitizes_name() {
        let png = b"\x89PNG\r\n\x1a\n";
        assert_eq!(sticker_download_name("../CON", png).unwrap(), "_CON.png");
        let webp = b"RIFF\x00\x00\x00\x00WEBP";
        let long_name = sticker_download_name(&"😀".repeat(45), webp).unwrap();
        assert_eq!(safe_name(&long_name), long_name);
        assert!(long_name.ends_with(".webp"));
        assert!(sticker_download_name("image.png", b"MZ").is_err());
    }

    #[test]
    fn sanitize_paths_devices_and_unicode() {
        assert_eq!(safe_name("../dir\\file:bad?.txt"), "_dir_file_bad_.txt");
        assert_eq!(safe_name("CON.txt"), "_CON.txt");
        assert_eq!(safe_name("lpt1"), "_lpt1");
        assert_eq!(safe_name("COM¹.exe"), "_COM¹.exe");
        assert_eq!(safe_name("...  "), "Вложение");
        assert_eq!(safe_name("a\0b\n.txt "), "a_b_.txt");
        assert!(safe_name(&"😀".repeat(100)).len() <= 160);
    }
    #[test]
    fn saves_without_overwriting_and_caps_bytes() {
        let directory = std::env::temp_dir().join(format!("sombra-attachment-test-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir(&directory).unwrap();
        let first = save_unique(&directory, "test.txt", b"first").unwrap();
        let second = save_unique(&directory, "test.txt", b"second").unwrap();
        assert_ne!(first, second);
        assert_eq!(std::fs::read(&first).unwrap(), b"first");
        assert_eq!(std::fs::read(&second).unwrap(), b"second");
        assert_eq!(saved_download(&directory, &second).unwrap(), second.canonicalize().unwrap());
        assert!(saved_download(&directory, &directory).is_err());
        assert!(saved_download(&directory, directory.parent().unwrap()).is_err());
        assert!(saved_download(&directory, &directory.join("missing.txt")).is_err());
        let subdirectory = directory.join("nested");
        std::fs::create_dir(&subdirectory).unwrap();
        let nested = save_unique(&subdirectory, "test.pdf", b"nested").unwrap();
        assert!(saved_download(&directory, &nested).is_err());
        assert!(viewable_extension(Path::new("sombra-diagnostics (1).JSONL")));
        assert!(!viewable_extension(Path::new("photo.png.exe")));
        assert!(!viewable_extension(Path::new("shortcut.lnk")));
        assert!(save_unique(&directory, "large", &vec![0; MAX_BYTES + 1]).is_err());
        std::fs::remove_dir_all(&directory).unwrap();
    }
}
