use std::{
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::{json, Value};
use tokio::sync::Mutex;

use super::{s, server_admin, Backend, PRESENCE_TTL};

pub(super) const READ: &str = "admin_server_metrics";
const SAMPLE_INTERVAL: Duration = Duration::from_secs(10);
const STALE_AFTER: u64 = 45;

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
struct Usage {
    used_bytes: u64,
    total_bytes: u64,
}

#[cfg(any(target_os = "linux", test))]
impl Usage {
    fn new(used_bytes: u64, total_bytes: u64) -> Option<Self> {
        (total_bytes > 0 && used_bytes <= total_bytes).then_some(Self {
            used_bytes,
            total_bytes,
        })
    }
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
struct Sample<T> {
    value: T,
    checked_at: u64,
}

#[derive(Clone, Copy, Default, Serialize)]
pub(super) struct HostMetrics {
    cpu: Option<Sample<f64>>,
    memory: Option<Sample<Usage>>,
    disk: Option<Sample<Usage>>,
}

impl HostMetrics {
    fn update(&mut self, measured: Self) {
        self.cpu = measured.cpu.or(self.cpu);
        self.memory = measured.memory.or(self.memory);
        self.disk = measured.disk.or(self.disk);
    }
}

#[derive(Default)]
struct CachedHost {
    attempted: Option<Instant>,
    metrics: HostMetrics,
}

pub(super) struct Metrics {
    data_directory: PathBuf,
    host: Mutex<CachedHost>,
    hermes_failure: AtomicU64,
}

impl Metrics {
    pub(super) fn new(data_path: &Path) -> Self {
        Self {
            data_directory: data_path
                .parent()
                .filter(|path| !path.as_os_str().is_empty())
                .unwrap_or_else(|| Path::new("."))
                .into(),
            host: Mutex::default(),
            hermes_failure: AtomicU64::default(),
        }
    }

    pub(super) async fn host(&self) -> HostMetrics {
        let mut cache = self.host.lock().await;
        if cache
            .attempted
            .is_none_or(|attempted| attempted.elapsed() >= SAMPLE_INTERVAL)
        {
            cache
                .metrics
                .update(sample_host(&self.data_directory).await);
            cache.attempted = Some(Instant::now());
        }
        cache.metrics
    }

    pub(super) fn report(
        &self,
        host: HostMetrics,
        heartbeat: Option<u64>,
        api_failure: Option<(u64, u16)>,
        checked_at: u64,
    ) -> Value {
        let hermes_status = match heartbeat {
            Some(seen) if checked_at.saturating_sub(seen) >= PRESENCE_TTL => {
                self.hermes_failure
                    .fetch_max(seen.saturating_add(PRESENCE_TTL), Ordering::Relaxed);
                "unavailable"
            }
            Some(_) => "available",
            None => "missing",
        };
        let hermes_failure = self.hermes_failure.load(Ordering::Relaxed);
        json!({
            "checkedAt": checked_at,
            "staleAfterSeconds": STALE_AFTER,
            "cpu": host.cpu,
            "memory": host.memory,
            "disk": host.disk,
            "api": {
                "status": "available",
                "lastFailureAt": api_failure.map(|(time, _)| time),
                "lastFailureStatus": api_failure.map(|(_, status)| status)
            },
            "hermes": {
                "status": hermes_status,
                "lastSeenAt": heartbeat,
                "lastFailureAt": (hermes_failure > 0).then_some(hermes_failure)
            }
        })
    }
}

impl Backend {
    pub(super) fn hermes_metrics_heartbeat(&self) -> Option<u64> {
        let id = self
            .admin_hermes_bot_id
            .clone()
            .or_else(|| server_admin::configured_id("SOMBRA_STICKER_BOT_ID"))?;
        let bot = self.db["bots"]
            .as_array()?
            .iter()
            .find(|bot| s(bot, "id") == id && bot["enabled"] != false)?;
        self.presence
            .get(&id)
            .copied()
            .or_else(|| bot["last_seen"].as_u64())
            .filter(|&seen| seen > 0)
    }
}

#[cfg(target_os = "linux")]
async fn sample_host(directory: &Path) -> HostMetrics {
    let cpu = async {
        let before = cpu_counters(&tokio::fs::read_to_string("/proc/stat").await.ok()?)?;
        tokio::time::sleep(Duration::from_millis(150)).await;
        let after = cpu_counters(&tokio::fs::read_to_string("/proc/stat").await.ok()?)?;
        cpu_percent(before, after)
    };
    let memory = async { memory_usage(&tokio::fs::read_to_string("/proc/meminfo").await.ok()?) };
    let disk = async {
        let output = tokio::time::timeout(
            Duration::from_secs(2),
            tokio::process::Command::new("df")
                .env("LC_ALL", "C")
                .args(["--output=size,used", "--block-size=1", "--"])
                .arg(directory)
                .kill_on_drop(true)
                .output(),
        )
        .await
        .ok()?
        .ok()?;
        if !output.status.success() {
            return None;
        }
        disk_usage(std::str::from_utf8(&output.stdout).ok()?)
    };
    let (cpu, memory, disk) = tokio::join!(cpu, memory, disk);
    let checked_at = super::now();
    HostMetrics {
        cpu: cpu.map(|value| Sample { value, checked_at }),
        memory: memory.map(|value| Sample { value, checked_at }),
        disk: disk.map(|value| Sample { value, checked_at }),
    }
}

#[cfg(not(target_os = "linux"))]
async fn sample_host(_directory: &Path) -> HostMetrics {
    HostMetrics::default()
}

#[cfg(any(target_os = "linux", test))]
fn cpu_counters(input: &str) -> Option<(u64, u64)> {
    let mut fields = input.lines().next()?.split_whitespace();
    if fields.next()? != "cpu" {
        return None;
    }
    // Guest time is already counted in user and nice.
    let values = fields
        .take(8)
        .map(str::parse::<u64>)
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    let idle = values.get(3)?.checked_add(*values.get(4)?)?;
    let total = values.into_iter().try_fold(0u64, u64::checked_add)?;
    Some((total, idle))
}

#[cfg(any(target_os = "linux", test))]
fn cpu_percent(before: (u64, u64), after: (u64, u64)) -> Option<f64> {
    let total = after.0.checked_sub(before.0).filter(|total| *total > 0)?;
    let idle = after.1.checked_sub(before.1)?;
    Some(100.0 * (total.checked_sub(idle)? as f64) / (total as f64))
}

#[cfg(any(target_os = "linux", test))]
fn memory_usage(input: &str) -> Option<Usage> {
    let bytes = |key| -> Option<u64> {
        let line = input.lines().find_map(|line| line.strip_prefix(key))?;
        line.split_whitespace()
            .next()?
            .parse::<u64>()
            .ok()?
            .checked_mul(1024)
    };
    let total = bytes("MemTotal:")?;
    Usage::new(total.checked_sub(bytes("MemAvailable:")?)?, total)
}

#[cfg(any(target_os = "linux", test))]
fn disk_usage(input: &str) -> Option<Usage> {
    let mut fields = input.lines().nth(1)?.split_whitespace();
    let total = fields.next()?.parse().ok()?;
    let used = fields.next()?.parse().ok()?;
    Usage::new(used, total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_host_samples_and_rejects_missing_or_inconsistent_data() {
        let first = cpu_counters("cpu  10 5 5 60 10 4 3 3 40 30\ncpu0 0").unwrap();
        let second = cpu_counters("cpu  20 5 10 70 15 4 3 3 90 60").unwrap();
        assert_eq!(cpu_percent(first, second), Some(50.0));
        assert_eq!(cpu_percent(first, first), None);
        assert_eq!(cpu_counters("cpu 1 2"), None);
        assert!(memory_usage("MemTotal: 1024 kB").is_none());
        assert_eq!(
            memory_usage("MemTotal: 1024 kB\nMemAvailable: 256 kB")
                .unwrap()
                .used_bytes,
            768 * 1024
        );
        assert_eq!(
            disk_usage("1B-blocks Used\n1024 256").unwrap().used_bytes,
            256
        );
        assert!(disk_usage("1B-blocks Used\n1024 9999").is_none());
    }

    #[test]
    fn keeps_aged_samples_and_the_last_observed_hermes_outage() {
        let metrics = Metrics::new(Path::new("data/mines-db.json"));
        let mut host = HostMetrics {
            cpu: Some(Sample {
                value: 12.0,
                checked_at: 1,
            }),
            ..HostMetrics::default()
        };
        host.update(HostMetrics::default());
        let unavailable = metrics.report(host, Some(10), Some((54, 503)), 55);
        assert_eq!(unavailable["cpu"]["checkedAt"], 1);
        assert_eq!(unavailable["memory"], Value::Null);
        assert_eq!(unavailable["hermes"]["status"], "unavailable");
        assert_eq!(unavailable["hermes"]["lastFailureAt"], 55);
        assert_eq!(unavailable["api"]["lastFailureStatus"], 503);
        let recovered = metrics.report(host, Some(60), None, 60);
        assert_eq!(recovered["hermes"]["status"], "available");
        assert_eq!(recovered["hermes"]["lastFailureAt"], 55);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn collects_real_linux_host_metrics() {
        let host = sample_host(Path::new(".")).await;
        assert!(host.cpu.is_some());
        assert!(host.memory.is_some());
        assert!(host.disk.is_some());
    }
}
