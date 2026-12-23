use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;

#[derive(Default)]
pub struct UpdateStore(Mutex<Pending>);
#[derive(Default)]
struct Pending {
    preview: bool,
    manual: bool,
    update: Option<Update>,
    verified_bytes: Option<Vec<u8>>,
}
#[derive(Clone, Serialize)]
pub struct UpdateInfo {
    version: String,
    body: Option<String>,
}
#[derive(Clone, Serialize)]
pub struct Progress {
    received: u64,
    total: Option<u64>,
}

fn preview_version(tag: &str) -> Option<semver::Version> {
    let v = semver::Version::parse(tag.strip_prefix('v')?).ok()?;
    let n = v.pre.as_str().strip_prefix("beta.")?.parse::<u32>().ok()?;
    (n > 0 && v.build.is_empty()).then_some(v)
}

async fn github_preview() -> Option<semver::Version> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .user_agent("Sombra-Updater")
        .timeout(Duration::from_secs(8))
        .build()
        .ok()?;
    let bytes = client
        .get("https://api.github.com/repos/kviron/sombra/releases?per_page=30")
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .bytes()
        .await
        .ok()?;
    let releases: Vec<serde_json::Value> = serde_json::from_slice(&bytes).ok()?;
    releases
        .iter()
        .filter(|r| r["prerelease"] == true && r["draft"] == false)
        .filter_map(|r| preview_version(r["tag_name"].as_str()?))
        .max()
}

async fn check_channel(app: &AppHandle, preview: bool) -> Result<Option<Update>, String> {
    let mut builder = app
        .updater_builder()
        .timeout(Duration::from_secs(15))
        .version_comparator(move |current, remote| {
            remote.version > current
                && if preview {
                    preview_version(&format!("v{}", remote.version)).is_some()
                } else {
                    remote.version.pre.is_empty()
                }
        });
    if preview {
        let mut endpoints = Vec::new();
        if let Some(version) = github_preview().await {
            endpoints.push(
                tauri::Url::parse(&format!(
                    "https://github.com/kviron/sombra/releases/download/v{version}/latest.json"
                ))
                .map_err(|e| e.to_string())?,
            );
        }
        endpoints
            .push(tauri::Url::parse("https://sombra.mi-nerva.ru/updates/preview.json").unwrap());
        builder = builder.endpoints(endpoints).map_err(|e| e.to_string())?;
    }
    builder
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())
}

fn selected_release(value: &str) -> Result<semver::Version, String> {
    let v = semver::Version::parse(value).map_err(|e| e.to_string())?;
    if !v.build.is_empty() || v.to_string() != value {
        return Err("Invalid release".into());
    }
    Ok(v)
}
fn release_asset(version: &semver::Version, url: &tauri::Url) -> bool {
    let base = format!("https://github.com/kviron/sombra/releases/download/v{version}/");
    url.as_str()
        .strip_prefix(&base)
        .is_some_and(|file| !file.contains(['/', '?', '#']) && file.ends_with(".exe"))
}
async fn check_release(app: &AppHandle, requested: &str) -> Result<Update, String> {
    let version = selected_release(requested)?;
    let endpoint = tauri::Url::parse(&format!(
        "https://github.com/kviron/sombra/releases/download/v{version}/latest.json"
    ))
    .map_err(|e| e.to_string())?;
    let expected = version.clone();
    let update = app
        .updater_builder()
        .timeout(Duration::from_secs(15))
        .endpoints(vec![endpoint])
        .map_err(|e| e.to_string())?
        .version_comparator(move |current, remote| {
            remote.version == expected && current != expected
        })
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or("Release unavailable")?;
    if update.version != requested || !release_asset(&version, &update.download_url) {
        return Err("Unexpected release asset".into());
    }
    Ok(update)
}
#[test]
fn history_only_accepts_assets_for_the_requested_release() {
    for invalid in [
        "v0.1.67",
        "../0.1.67",
        "0.1.67/other",
        "0.1.67+build",
        "0.1.67?x",
    ] {
        assert!(selected_release(invalid).is_err());
    }
    let v = selected_release("0.1.64-beta.3").unwrap();
    let url = format!("https://github.com/kviron/sombra/releases/download/v{v}/Sombra_setup.exe");
    assert!(release_asset(&v, &url.parse().unwrap()));
    for other in [
        url.replace("github.com", "example.org"),
        url.replace("beta.3", "beta.4"),
        url.replace("exe", "zip"),
    ] {
        assert!(!release_asset(&v, &other.parse().unwrap()));
    }
}
#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    state: State<'_, UpdateStore>,
    preview: bool,
    version: Option<String>,
) -> Result<Option<UpdateInfo>, String> {
    if !crate::updater_configured(app.clone()) {
        return Err("Update channel is not configured".into());
    }
    let mut pending = state
        .0
        .try_lock()
        .map_err(|_| "Update operation in progress")?;
    if version.is_none()
        && !pending.manual
        && pending.verified_bytes.is_some()
        && pending.preview == preview
    {
        return Err("An update is already ready to install".into());
    }
    *pending = Pending {
        preview,
        manual: version.is_some(),
        ..Default::default()
    };
    let update = if let Some(requested) = version {
        Some(check_release(&app, &requested).await?)
    } else if preview {
        let (stable, beta) = tokio::join!(check_channel(&app, false), check_channel(&app, true));
        match (stable, beta) {
            (Ok(Some(a)), Ok(Some(b))) => {
                let parse =
                    |u: &Update| semver::Version::parse(&u.version).map_err(|e| e.to_string());
                Some(if parse(&a)? > parse(&b)? { a } else { b })
            }
            (Ok(Some(u)), _) | (_, Ok(Some(u))) => Some(u),
            (Err(e), _) | (_, Err(e)) => return Err(e),
            _ => None,
        }
    } else {
        check_channel(&app, false).await?
    };
    let info = update.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        body: u.body.clone(),
    });
    pending.update = update;
    Ok(info)
}

#[test]
fn preview_tags_are_numeric_and_upgrade_to_stable() {
    for tag in [
        "v0.1.64",
        "v0.1.64-beta.1/path",
        "v0.1.64-beta.0",
        "v0.1.64-alpha.2",
        "v0.1.64-beta.1+build",
    ] {
        assert!(preview_version(tag).is_none())
    }
    let first = preview_version("v0.1.64-beta.1").unwrap();
    let next = preview_version("v0.1.64-beta.10").unwrap();
    assert!(
        first > semver::Version::new(0, 1, 63)
            && first < next
            && next < semver::Version::new(0, 1, 64)
    );
}

#[tauri::command]
pub async fn download_update(
    state: State<'_, UpdateStore>,
    progress: Channel<Progress>,
    version: String,
) -> Result<(), String> {
    let mut pending = state
        .0
        .try_lock()
        .map_err(|_| "Update operation in progress")?;
    if pending.update.as_ref().map(|u| &u.version) != Some(&version) {
        return Err("Release changed".into());
    }
    pending.verified_bytes = None;
    let update = pending.update.as_mut().ok_or("Check for an update first")?;
    update.timeout = Some(std::time::Duration::from_secs(600));
    let mut received = 0u64;
    let mut last_progress: Option<Instant> = None;
    // The official plugin verifies the signature before returning bytes.
    let bytes = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                if last_progress.is_none_or(|last| last.elapsed() >= Duration::from_millis(100)) {
                    let _ = progress.send(Progress { received, total });
                    last_progress = Some(Instant::now());
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    pending.verified_bytes = Some(bytes);
    Ok(())
}

#[tauri::command]
pub async fn install_update(state: State<'_, UpdateStore>, version: String) -> Result<(), String> {
    let pending = state
        .0
        .try_lock()
        .map_err(|_| "Update operation in progress")?;
    let update = pending.update.as_ref().ok_or("No update selected")?;
    if update.version != version {
        return Err("Release changed".into());
    }
    let bytes = pending
        .verified_bytes
        .as_ref()
        .ok_or("Download and verify the update first")?;
    update.install(bytes).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.restart();
}
