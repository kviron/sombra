//! Process-local copy reservation and cancellation for private Scene cache writes.
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex,
    },
    time::{Duration, Instant},
};

const LOW_SPACE: &str = "Not enough free disk space or another scene is currently saving.";
const INVALID: &str = "Scene copy was canceled or unavailable.";
const KEEP_FREE: u64 = 512 * 1024 * 1024;
const MAX_COPY_REQUESTS: usize = 64;
const CANCEL_LIFETIME: Duration = Duration::from_secs(120);
static RESERVATIONS: LazyLock<Mutex<HashMap<PathBuf, u64>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
struct Slot {
    stop: Arc<AtomicBool>,
    registered: bool,
    at: Instant,
}
static REQUESTS: LazyLock<Mutex<HashMap<String, Slot>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn valid_request(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit())
}

fn clear_canceled(slots: &mut HashMap<String, Slot>, now: Instant) {
    slots.retain(|_, slot| {
        slot.registered || now.saturating_duration_since(slot.at) < CANCEL_LIFETIME
    });
}

pub(crate) struct SceneCopy {
    key: String,
    stop: Arc<AtomicBool>,
}
impl SceneCopy {
    pub(crate) fn register(id: String) -> Result<Self, String> {
        if !valid_request(&id) {
            return Err(INVALID.into());
        }
        let mut slots = REQUESTS.lock().map_err(|_| INVALID)?;
        let now = Instant::now();
        clear_canceled(&mut slots, now);
        if slots.len() >= MAX_COPY_REQUESTS || slots.contains_key(&id) {
            return Err(INVALID.into());
        }
        let stop = Arc::new(AtomicBool::new(false));
        slots.insert(
            id.clone(),
            Slot {
                stop: stop.clone(),
                registered: true,
                at: now,
            },
        );
        Ok(Self { key: id, stop })
    }
    pub(crate) fn canceled(&self) -> bool {
        self.stop.load(Ordering::Acquire)
    }
}
impl Drop for SceneCopy {
    fn drop(&mut self) {
        if let Ok(mut slots) = REQUESTS.lock() {
            slots.remove(&self.key);
        }
    }
}

fn cancel(id: &str) -> Result<(), String> {
    if !valid_request(id) {
        return Err(INVALID.into());
    }
    let mut slots = REQUESTS.lock().map_err(|_| INVALID)?;
    let now = Instant::now();
    clear_canceled(&mut slots, now);
    if let Some(slot) = slots.get(id) {
        slot.stop.store(true, Ordering::Release);
    } else if slots.len() < MAX_COPY_REQUESTS {
        slots.insert(
            id.to_owned(),
            Slot {
                stop: Arc::new(AtomicBool::new(true)),
                registered: false,
                at: now,
            },
        );
    }
    Ok(())
}

#[tauri::command]
pub fn cancel_wallpaper_scene_copy(
    window: tauri::WebviewWindow,
    request: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err(INVALID.into());
    }
    cancel(&request)
}

/// Reserve against actual available disk space and concurrent copies, not a package MiB cutoff.
pub(crate) struct DiskReservation {
    root: PathBuf,
    amount: u64,
}
impl DiskReservation {
    pub(crate) fn reserve(root: &Path, amount: u64) -> Result<Self, String> {
        let root = root.canonicalize().map_err(|_| LOW_SPACE)?;
        Self::reserve_with_free(root.clone(), amount, || available_space(&root))
    }
    #[cfg(all(windows, target_arch = "x86_64"))]
    pub(crate) fn reserve_download(root: &Path, stage: &Path, expected: Option<u64>) -> Result<Self, String> {
        let root = root.canonicalize().map_err(|_| LOW_SPACE)?;
        let stage = stage.canonicalize().map_err(|_| LOW_SPACE)?;
        // Use the same app-owned volume and key as scene copying. No new
        // free-space floor is imposed on the downloader itself.
        if !stage.starts_with(&root) { return Err(LOW_SPACE.into()); }
        Self::grant(root, expected, 0, || available_space(&stage))
    }

    pub(crate) fn reserve_metadata(root: &Path, location: &Path, expected: u64) -> Result<Self, String> {
        let root = root.canonicalize().map_err(|_| LOW_SPACE)?;
        let location = location.canonicalize().map_err(|_| LOW_SPACE)?;
        if !location.starts_with(&root) { return Err(LOW_SPACE.into()); }
        Self::grant(root, Some(expected), 0, || available_space(&location))
    }

    #[cfg(all(windows, target_arch = "x86_64"))]
    pub(crate) fn amount(&self) -> u64 { self.amount }

    pub(crate) fn applies_in(root: &Path) -> bool {
        let Ok(root) = root.canonicalize() else {
            return true;
        };
        RESERVATIONS
            .lock()
            .map_or(true, |table| table.contains_key(&root))
    }

    fn reserve_with_free(
        root: PathBuf,
        amount: u64,
        free: impl FnOnce() -> Option<u64>,
    ) -> Result<Self, String> {
        Self::grant(root, Some(amount), KEEP_FREE, free)
    }

    fn grant(
        root: PathBuf,
        expected: Option<u64>,
        floor: u64,
        free: impl FnOnce() -> Option<u64>,
    ) -> Result<Self, String> {
        let mut table = RESERVATIONS.lock().map_err(|_| LOW_SPACE)?;
        // A copy can publish and release its reservation at any time. Pair the
        // operating system free-space sample with this reservation-table snapshot.
        let available = free().ok_or(LOW_SPACE)?;
        let already = table.get(&root).copied().unwrap_or(0);
        let room = available.saturating_sub(floor).saturating_sub(already);
        let amount = expected.unwrap_or(room);
        if amount == 0 || amount > room {
            return Err(LOW_SPACE.into());
        }
        let total = already.checked_add(amount).ok_or(LOW_SPACE)?;
        table.insert(root.clone(), total);
        Ok(Self { root, amount })
    }
}
impl Drop for DiskReservation {
    fn drop(&mut self) {
        if let Ok(mut table) = RESERVATIONS.lock() {
            if let Some(current) = table.get_mut(&self.root) {
                *current = current.saturating_sub(self.amount);
                if *current == 0 {
                    table.remove(&self.root);
                }
            }
        }
    }
}

#[cfg(windows)]
fn available_space(path: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{core::PCWSTR, Win32::Storage::FileSystem::GetDiskFreeSpaceExW};
    let name: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut free = 0;
    unsafe { GetDiskFreeSpaceExW(PCWSTR(name.as_ptr()), Some(&mut free), None, None).ok()? };
    Some(free)
}
#[cfg(unix)]
fn available_space(path: &Path) -> Option<u64> {
    use std::{ffi::CString, mem::MaybeUninit, os::unix::ffi::OsStrExt};
    let name = CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut info = MaybeUninit::<libc::statvfs>::uninit();
    if unsafe { libc::statvfs(name.as_ptr(), info.as_mut_ptr()) } != 0 {
        return None;
    }
    let info = unsafe { info.assume_init() };
    (info.f_bavail as u64).checked_mul(info.f_frsize as u64)
}

pub(crate) fn copy_result<T>(result: std::io::Result<T>, pending: &Path) -> Result<T, String> {
    result.map_err(|error| {
        let _ = fs::remove_file(pending);
        match error.kind() {
            std::io::ErrorKind::StorageFull => LOW_SPACE.into(),
            _ => INVALID.into(),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reservations_share_a_disk_budget_and_release_without_package_cap() {
        let root = PathBuf::from("fixture-scene-budget");
        let a = 300 * 1024 * 1024;
        let space = KEEP_FREE + a;
        let first = DiskReservation::reserve_with_free(root.clone(), a, || Some(space)).unwrap();
        assert!(DiskReservation::reserve_with_free(root.clone(), 1, || Some(space)).is_err());
        drop(first);
        assert!(DiskReservation::reserve_with_free(root, a, || Some(space)).is_ok());
    }
    #[test]
    fn download_grants_use_the_same_live_volume_budget_without_a_fixed_size_ceiling() {
        let root = PathBuf::from("sombra-disk-grants-test");
        let mib = 1024 * 1024;
        let free = 900 * mib;
        let known = DiskReservation::grant(root.clone(), Some(650 * mib), 0, || Some(free)).unwrap();
        assert_eq!(known.amount, 650 * mib);
        assert!(DiskReservation::grant(root.clone(), Some(251 * mib), 0, || Some(free)).is_err());

        let unknown = DiskReservation::grant(root.clone(), None, 0, || Some(free)).unwrap();
        assert_eq!(unknown.amount, 250 * mib, "unknown length may only use unreserved current room");
        assert!(DiskReservation::grant(root.clone(), None, 0, || Some(free)).is_err());
        assert!(DiskReservation::reserve_with_free(root.clone(), 1, || Some(free)).is_err());
        drop(unknown);
        drop(known);
        assert_eq!(DiskReservation::grant(root.clone(), Some(free), 0, || Some(free)).unwrap().amount, free);
        assert!(DiskReservation::grant(root, None, 0, || None).is_err());
    }

    #[test]
    fn sample_is_taken_under_the_same_lock_as_reservation_release() {
        let root = PathBuf::from("fixture-scene-budget-interleave");
        let initial =
            DiskReservation::reserve_with_free(root.clone(), 1, || Some(KEEP_FREE + 5)).unwrap();
        let other = DiskReservation::reserve_with_free(root, 1, || {
            // The real copy's Drop cannot interleave between this free-space
            // sample and its corresponding quota decision.
            assert!(RESERVATIONS.try_lock().is_err());
            Some(KEEP_FREE + 1)
        });
        assert!(other.is_err());
        drop(initial);
    }

    #[test]
    fn cancellation_beats_copy_registration_and_stops_an_active_request() {
        let early = uuid::Uuid::new_v4().simple().to_string();
        cancel(&early).unwrap();
        assert!(SceneCopy::register(early).is_err());
        let next = uuid::Uuid::new_v4().simple().to_string();
        let request = SceneCopy::register(next.clone()).unwrap();
        assert!(!request.canceled());
        cancel(&next).unwrap();
        assert!(request.canceled());
    }
}
