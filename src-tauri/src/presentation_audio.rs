//! Explicit presentation-only Windows process loopback. Never capture microphone or
//! fall back from an application to the desktop.
use std::{
    collections::VecDeque,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use wasapi::{AudioClient, Direction, SampleType, StreamMode, WaveFormat};
use windows::Win32::{
    Foundation::{FILETIME, HANDLE, HWND, WAIT_TIMEOUT},
    System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    },
    System::Threading::{
        GetProcessTimes, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_SYNCHRONIZE,
    },
    UI::WindowsAndMessaging::GetWindowThreadProcessId,
};

const RATE: usize = 48_000;
const FRAME: usize = 8; // Float32 LE stereo
const MAX_BYTES: usize = RATE * FRAME * 120 / 1000;
const MAX_PACKET_BYTES: usize = RATE * FRAME;
static WORKER: AtomicBool = AtomicBool::new(false);

#[derive(Clone)]
pub(super) enum AudioSource {
    System,
    App(Arc<WindowProcess>),
}

pub(super) struct WindowProcess {
    owner: OwnedHandle,
    hwnd: usize,
    pid: u32,
    thread: u32,
}

impl AudioSource {
    pub(super) fn window(hwnd: usize, pid: u32, created: u64) -> Option<Self> {
        if pid == 0 || created == 0 || !outside_own_tree(pid) {
            return None;
        }
        let raw = unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                false,
                pid,
            )
        }
        .ok()?;
        let owner = unsafe { OwnedHandle::from_raw_handle(raw.0) };
        if creation_time(&owner) != Some(created) {
            return None;
        }
        let mut actual_pid = 0;
        let thread = unsafe { GetWindowThreadProcessId(HWND(hwnd as _), Some(&mut actual_pid)) };
        let process = WindowProcess {
            owner,
            hwnd,
            pid,
            thread,
        };
        (actual_pid == pid && thread != 0 && process.live()).then_some(Self::App(Arc::new(process)))
    }

    fn live(&self) -> bool {
        match self {
            Self::System => true,
            Self::App(process) => process.live(),
        }
    }

    fn parameters(&self) -> (u32, bool) {
        match self {
            Self::System => (std::process::id(), false), // exclude own tree, including call audio
            Self::App(process) => (process.pid, true),
        }
    }
}

pub(super) fn process_creation(pid: u32) -> Option<u64> {
    let raw = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    creation_time(&unsafe { OwnedHandle::from_raw_handle(raw.0) })
}
fn creation_time(owner: &OwnedHandle) -> Option<u64> {
    let (mut created, mut exited, mut kernel, mut user) = (
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
    );
    unsafe {
        GetProcessTimes(
            HANDLE(owner.as_raw_handle()),
            &mut created,
            &mut exited,
            &mut kernel,
            &mut user,
        )
    }
    .ok()?;
    Some((u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime))
}

// Do not permit a selected Sombra/WebView child window to echo call audio.
pub(crate) fn outside_own_tree(pid: u32) -> bool {
    use std::collections::{HashMap, HashSet};
    let own = std::process::id();
    if pid == own {
        return false;
    }
    let Ok(snapshot) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
        return false;
    };
    let owner = unsafe { OwnedHandle::from_raw_handle(snapshot.0) };
    let snapshot = HANDLE(owner.as_raw_handle());
    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    if unsafe { Process32FirstW(snapshot, &mut entry) }.is_err() {
        return false;
    }
    let mut parents = HashMap::new();
    loop {
        parents.insert(entry.th32ProcessID, entry.th32ParentProcessID);
        if unsafe { Process32NextW(snapshot, &mut entry) }.is_err() {
            break;
        }
    }
    if !parents.contains_key(&pid) {
        return false;
    }
    let mut current = pid;
    let mut seen = HashSet::new();
    while seen.insert(current) {
        if current == own {
            return false;
        }
        let Some(&parent) = parents.get(&current) else {
            break;
        };
        if parent == 0 {
            break;
        }
        current = parent;
    }
    true
}

impl WindowProcess {
    fn live(&self) -> bool {
        let mut actual_pid = 0;
        unsafe {
            WaitForSingleObject(HANDLE(self.owner.as_raw_handle()), 0) == WAIT_TIMEOUT
                && GetWindowThreadProcessId(HWND(self.hwnd as _), Some(&mut actual_pid))
                    == self.thread
                && actual_pid == self.pid
        }
    }
}

struct Slot {
    pcm: VecDeque<u8>,
    failed: Option<String>,
    last_read: Instant,
}
impl Default for Slot {
    fn default() -> Self {
        Self {
            pcm: VecDeque::new(),
            failed: None,
            last_read: Instant::now(),
        }
    }
}

impl Slot {
    fn put(&mut self, pcm: &[u8]) {
        debug_assert_eq!(pcm.len() % FRAME, 0);
        let pcm = &pcm[pcm.len().saturating_sub(MAX_BYTES)..];
        let discard = self
            .pcm
            .len()
            .saturating_add(pcm.len())
            .saturating_sub(MAX_BYTES);
        self.pcm.drain(..discard);
        self.pcm.extend(pcm);
    }
}

pub(super) struct AudioCapture {
    stop: Arc<AtomicBool>,
    slot: Arc<Mutex<Slot>>,
    source: AudioSource,
}
impl Drop for AudioCapture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Ok(mut slot) = self.slot.lock() {
            slot.pcm.clear();
        }
    }
}

struct WorkerPermit;
impl Drop for WorkerPermit {
    fn drop(&mut self) {
        WORKER.store(false, Ordering::Release);
    }
}
struct Com;
impl Drop for Com {
    fn drop(&mut self) {
        unsafe {
            wasapi::deinitialize();
        }
    }
}

pub(super) struct AudioReady {
    result: mpsc::Receiver<Result<(), String>>,
    stop: Arc<AtomicBool>,
}
impl AudioReady {
    pub(super) fn wait(self) -> Result<(), String> {
        self.wait_for(Duration::from_millis(2200))
    }

    fn wait_for(self, deadline: Duration) -> Result<(), String> {
        let result = self
            .result
            .recv_timeout(deadline)
            .map_err(|_| "Presentation audio activation timed out".to_string())
            .and_then(|value| value);
        if result.is_err() {
            self.stop.store(true, Ordering::Release);
        }
        if self.stop.load(Ordering::Acquire) && result.is_ok() {
            return Err("Presentation audio ended".into());
        }
        result
    }
}
impl AudioCapture {
    pub(super) fn start(
        source: AudioSource,
        video_live: impl Fn() -> bool + Send + 'static,
    ) -> Result<(Self, AudioReady), String> {
        if !source.live() || !video_live() {
            return Err("Presentation source is no longer available".into());
        }
        WORKER
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| "Previous presentation audio is stopping")?;
        let permit = WorkerPermit;
        let stop = Arc::new(AtomicBool::new(false));
        let slot = Arc::new(Mutex::new(Slot::default()));
        let cancel = stop.clone();
        let data = slot.clone();
        let worker_source = source.clone();
        let (ready, result) = mpsc::sync_channel(1);
        thread::Builder::new()
            .name("presentation-audio".into())
            .spawn(move || {
                let _permit = permit;
                let result = record(worker_source, &cancel, &data, video_live, &ready);
                let error = result
                    .err()
                    .unwrap_or_else(|| "Presentation audio ended".into());
                let _ = ready.try_send(Err(error.clone()));
                if let Ok(mut data) = data.lock() {
                    data.pcm.clear();
                    data.failed = Some(error);
                }
            })
            .map_err(|error| error.to_string())?;
        Ok((
            Self {
                stop: stop.clone(),
                slot,
                source,
            },
            AudioReady { result, stop },
        ))
    }

    pub(super) fn read(&self) -> Result<Vec<u8>, String> {
        let mut slot = self
            .slot
            .lock()
            .map_err(|_| "Presentation audio unavailable")?;
        if !self.source.live() {
            slot.pcm.clear();
            self.stop.store(true, Ordering::Release);
            return Err("Presentation audio source ended".into());
        }
        slot.last_read = Instant::now();
        if let Some(error) = &slot.failed {
            return Err(error.clone());
        }
        Ok(slot.pcm.drain(..).collect())
    }
}

fn record(
    source: AudioSource,
    stop: &AtomicBool,
    data: &Mutex<Slot>,
    video_live: impl Fn() -> bool,
    ready: &mpsc::SyncSender<Result<(), String>>,
) -> Result<(), String> {
    let live = || {
        !stop.load(Ordering::Acquire)
            && source.live()
            && video_live()
            && data
                .lock()
                .is_ok_and(|slot| slot.last_read.elapsed() < Duration::from_secs(3))
    };
    if !live() {
        return Ok(());
    }
    wasapi::initialize_mta()
        .ok()
        .map_err(|error| error.to_string())?;
    let _com = Com;
    let (pid, include_tree) = source.parameters();
    let mut client = AudioClient::new_application_loopback_client(pid, include_tree)
        .map_err(|_| "Windows process loopback is unavailable for this source")?;
    if !live() {
        return Ok(());
    }
    let format = WaveFormat::new(32, 32, SampleType::Float, RATE as usize, 2, None);
    client
        .initialize_client(
            &format,
            Direction::Capture,
            StreamMode::EventsShared {
                autoconvert: true,
                buffer_duration_hns: 0,
            },
            None,
        )
        .map_err(|error| error.to_string())?;
    let event = client
        .set_get_eventhandle()
        .map_err(|error| error.to_string())?;
    let capture = client
        .get_audiocaptureclient()
        .map_err(|error| error.to_string())?;
    if !live() {
        return Ok(());
    }
    client.start_stream().map_err(|error| error.to_string())?;
    let result = (|| {
        if !live() {
            return Ok(());
        }
        if ready.try_send(Ok(())).is_err() {
            return Err("Presentation audio activation abandoned".into());
        }
        let mut scratch = vec![0; MAX_PACKET_BYTES];
        while live() {
            for _ in 0..16 {
                if !live() {
                    return Ok(());
                }
                let frames = capture
                    .get_next_packet_size()
                    .map_err(|error| error.to_string())?
                    .unwrap_or(0) as usize;
                if frames == 0 {
                    break;
                }
                if frames > MAX_PACKET_BYTES / FRAME {
                    return Err("Oversized presentation audio packet".into());
                }
                let (read, _) = capture
                    .read_from_device(&mut scratch[..frames * FRAME])
                    .map_err(|error| error.to_string())?;
                if !live() {
                    return Ok(());
                }
                let mut slot = data.lock().map_err(|_| "Presentation audio unavailable")?;
                if stop.load(Ordering::Acquire) {
                    return Ok(());
                }
                slot.put(&scratch[..read as usize * FRAME]);
            }
            // Timeout also bounds cancellation while Windows produces no samples.
            let _ = event.wait_for_event(40);
        }
        Ok(())
    })();
    let _ = client.stop_stream();
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn activation_failure_and_cancel_never_report_ready() {
        let stop = Arc::new(AtomicBool::new(false));
        let (send, result) = mpsc::sync_channel(1);
        send.send(Err("unsupported".into())).unwrap();
        assert_eq!(
            AudioReady {
                result,
                stop: stop.clone()
            }
            .wait(),
            Err("unsupported".into())
        );
        assert!(stop.load(Ordering::Acquire));
        let (send, result) = mpsc::sync_channel(1);
        send.send(Ok(())).unwrap();
        assert!(AudioReady { result, stop }.wait().is_err());
    }
    #[test]
    fn activation_timeout_cancels_and_rejects_late_acknowledgment() {
        let stop = Arc::new(AtomicBool::new(false));
        let (send, result) = mpsc::sync_channel(1);
        assert_eq!(
            AudioReady {
                result,
                stop: stop.clone()
            }
            .wait_for(Duration::ZERO),
            Err("Presentation audio activation timed out".into())
        );
        assert!(stop.load(Ordering::Acquire));
        assert!(send.try_send(Ok(())).is_err());
    }
    #[test]
    fn queue_retains_only_recent_aligned_stereo_frames() {
        let mut slot = Slot::default();
        slot.put(&vec![1; MAX_BYTES]);
        slot.put(&[2; FRAME]);
        assert_eq!(slot.pcm.len(), MAX_BYTES);
        assert_eq!(slot.pcm.back(), Some(&2));
        slot.put(&vec![3; MAX_BYTES + FRAME]);
        assert!(slot.pcm.iter().all(|value| *value == 3));
    }
}
