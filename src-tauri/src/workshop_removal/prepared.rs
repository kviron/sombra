//! Short, scoped transaction between native ownership preflight and accepted removal.
use super::{held_owned_target, hold_directory, retirement::Retirement, RemovalOutcome, IN_USE, UNAVAILABLE};
use crate::{wallpaper_catalog, wallpapers, workshop_file, workshop_video};
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
use tauri::WebviewWindow;

const UNKNOWN_ORIGIN: &str = "workshop-origin-unconfirmed";
const PREPARED_TTL: Duration = Duration::from_secs(8);
const MAX_PREPARED: usize = 6;
struct Prepared {
    cache: PathBuf,
    id: String,
    asset: String,
    target: PathBuf,
    handle: fs::File,
    until: Instant,
}
impl Prepared {
    fn snapshot(&self) -> Result<Self, String> {
        Ok(Self {
            cache: self.cache.clone(), id: self.id.clone(), asset: self.asset.clone(),
            target: self.target.clone(),
            handle: self.handle.try_clone().map_err(|_| UNAVAILABLE)?,
            until: self.until,
        })
    }
}

static PREPARED: LazyLock<Mutex<HashMap<String, Prepared>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn prepared_now() -> Result<std::sync::MutexGuard<'static, HashMap<String, Prepared>>, String> {
    let mut pending = PREPARED.lock().map_err(|_| UNAVAILABLE)?;
    let now = Instant::now();
    pending.retain(|_, plan| plan.until > now);
    Ok(pending)
}

fn release_plan(ticket: &str) -> Result<(), String> {
    prepared_now()?.remove(ticket);
    Ok(())
}

pub(super) fn expire() -> Result<(), String> {
    drop(prepared_now()?);
    Ok(())
}

fn preflight(cache: &Path, id: &str, asset: &str) -> Result<String, String> {
    if !wallpaper_catalog::valid_id(id) {
        return Err(UNAVAILABLE.into());
    }
    let _operation = workshop_video::MANAGED_MEDIA
        .lock()
        .map_err(|_| UNAVAILABLE)?;
    let base = wallpaper_catalog::managed_workshop(cache)?;
    let target = wallpaper_catalog::managed_project_path(&base, id).ok_or(UNAVAILABLE)?;
    let hold = held_owned_target(&target, id)?;
    if !wallpapers::is_exact_workshop_reference(cache, asset, id, target.parent() != Some(base.as_path())) {
        return Err(UNKNOWN_ORIGIN.into());
    }
    if wallpapers::has_other_workshop_reference(cache, id, Some(asset))? {
        return Err(IN_USE.into());
    }
    let mut pending = prepared_now()?;
    if pending.len() >= MAX_PREPARED {
        return Err(IN_USE.into());
    }
    let ticket = uuid::Uuid::new_v4().simple().to_string();
    pending.insert(
        ticket.clone(),
        Prepared {
            cache: cache.canonicalize().map_err(|_| UNAVAILABLE)?,
            id: id.into(),
            asset: asset.into(),
            target,
            handle: hold,
            until: Instant::now() + PREPARED_TTL,
        },
    );
    Ok(ticket)
}

fn commit_prepared(
    cache: &Path,
    ticket: &str,
    unlink: impl FnMut(&Path) -> io::Result<()>,
) -> Result<RemovalOutcome, String> {
    if ticket.len() != 32 {
        return Err(UNAVAILABLE.into());
    }
    let _operation = workshop_video::MANAGED_MEDIA
        .lock()
        .map_err(|_| UNAVAILABLE)?;
    // Cancellation must not wait for directory/receipt/reference validation.
    let plan = prepared_now()?.get(ticket).ok_or(UNAVAILABLE)?.snapshot()?;
    if cache.canonicalize().ok().as_ref() != Some(&plan.cache) {
        return Err(UNAVAILABLE.into());
    }
    let base = wallpaper_catalog::managed_workshop(cache)?;
    let _base = hold_directory(&base)?;
    let target = wallpaper_catalog::managed_project_path(&base, &plan.id).ok_or(UNAVAILABLE)?;
    if target != plan.target {
        return Err(UNAVAILABLE.into());
    }
    let parent = target.parent().ok_or(UNAVAILABLE)?;
    let _parent = (parent != base)
        .then(|| hold_directory(parent))
        .transpose()?;
    let hold = held_owned_target(&target, &plan.id)?;
    if workshop_file::value_from_handle(&plan.handle, &target)? != workshop_file::value_from_handle(&hold, &target)? {
        return Err(UNAVAILABLE.into());
    }
    if !wallpapers::is_exact_workshop_reference(cache, &plan.asset, &plan.id, parent != base)
        || wallpapers::has_other_workshop_reference(cache, &plan.id, Some(&plan.asset))?
        || workshop_video::has_open_file_in(&target)
    {
        return Err(IN_USE.into());
    }
    let retirement = Retirement::begin(cache, &plan.asset, &plan.id, &target)?;
    // Linearization point: if release/expiry wins, no files can be moved.
    // Once removed from the pending table, this validated plan owns the commit.
    let consumed = prepared_now()?.remove(ticket).ok_or(UNAVAILABLE)?;
    drop(consumed.handle);
    drop(plan.handle);
    drop(hold);
    retirement.hide(cache, &base, &target, unlink)
}

#[tauri::command]
pub async fn prepare_workshop_removal(
    window: WebviewWindow,
    id: String,
    asset: String,
) -> Result<String, String> {
    let cache = wallpapers::root(&window)?;
    let token = tauri::async_runtime::spawn_blocking(move || preflight(&cache, &id, &asset))
        .await
        .map_err(|_| UNAVAILABLE)??;
    // A renderer reload must not leave the directory locked until another removal.
    let expired = token.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(PREPARED_TTL).await;
        let _ = release_plan(&expired);
    });
    Ok(token)
}

#[tauri::command]
pub async fn commit_workshop_removal(
    window: WebviewWindow,
    ticket: String,
) -> Result<RemovalOutcome, String> {
    let cache = wallpapers::root(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        commit_prepared(&cache, &ticket, |path| fs::remove_file(path))
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
pub fn release_workshop_removal(window: WebviewWindow, ticket: String) -> Result<(), String> {
    if window.label() != "main" || ticket.len() != 32 {
        return Err(UNAVAILABLE.into());
    }
    release_plan(&ticket)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workshop_ownership as ownership;
    #[test]
    fn prepared_removal_is_bound_to_the_exact_owned_copy_and_refuses_other_selections() {
        let tmp = std::env::temp_dir().join(format!(
            "sombra-workshop-preflight-{}", uuid::Uuid::new_v4()
        ));
        fs::create_dir(&tmp).unwrap();
        let base = wallpaper_catalog::managed_workshop(&tmp).unwrap();
        let target = base.join("51");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("poster.jpg"), b"owned").unwrap();
        ownership::mark_published(&target, "51").unwrap();

        let unbound = "a".repeat(32);
        let unbound_ref = tmp.join(format!("{unbound}.workshop_ref"));
        let other_ref = tmp.join(format!("{}.workshop_ref", "b".repeat(32)));
        fs::write(&unbound_ref, b"51").unwrap();
        assert_eq!(preflight(&tmp, "51", &unbound), Err(UNKNOWN_ORIGIN.into()), "historic copied asset has no physical origin");
        fs::remove_file(&unbound_ref).unwrap();
        let asset = wallpapers::save_bytes(&tmp, b"\x89PNG\r\n\x1a\nharmless fixture").unwrap();
        let tracked = wallpapers::track_workshop_copy(&tmp, asset, "51", false).unwrap();
        let serialized = serde_json::to_value(tracked).unwrap();
        let selected = serialized["id"].as_str().unwrap();
        let selected_ref = tmp.join(format!("{selected}.workshop_ref"));
        fs::write(&other_ref, b"51").unwrap();
        assert_eq!(preflight(&tmp, "51", selected), Err(IN_USE.into()));
        fs::remove_file(&other_ref).unwrap();

        // Keep native commit queued behind a legitimate competing operation;
        // release must not acquire that media lock or let the queued delete win.
        let canceled = preflight(&tmp, "51", selected).unwrap();
        let gate = workshop_video::MANAGED_MEDIA.lock().unwrap();
        let queued_root = tmp.clone();
        let queued_token = canceled.clone();
        let queued = std::thread::spawn(move || {
            commit_prepared(&queued_root, &queued_token, |p| fs::remove_file(p))
        });
        release_plan(&canceled).unwrap();
        drop(gate);
        assert!(queued.join().unwrap().is_err());
        assert!(target.join("poster.jpg").exists());

        let ticket = preflight(&tmp, "51", selected).unwrap();
        fs::write(&other_ref, b"51").unwrap();
        assert_eq!(commit_prepared(&tmp, &ticket, |p| fs::remove_file(p)), Err(IN_USE.into()));
        assert!(target.join("poster.jpg").exists());
        assert!(selected_ref.exists(), "selection cache remains outside native removal");
        fs::remove_file(&other_ref).unwrap();
        assert_eq!(commit_prepared(&tmp, &ticket, |p| fs::remove_file(p)), Ok(RemovalOutcome::Removed));
        assert!(!target.exists());
        assert!(selected_ref.exists());
        assert!(commit_prepared(&tmp, &ticket, |p| fs::remove_file(p)).is_err(), "one-shot ticket");
        fs::remove_dir_all(&tmp).unwrap();
    }

}
