use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use sysinfo::{Disks, ProcessesToUpdate, System};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessBrief {
    pub pid: u32,
    pub name: String,
    pub cpu_percent: f32,
    pub memory_bytes: u64,
    pub cmd: String,
    pub exe: String,
    pub is_protected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelemetrySnapshot {
    pub cpu_total_percent: f32,
    pub cpu_per_core: Vec<f32>,
    pub cpu_count: usize,
    pub ram_used_bytes: u64,
    pub ram_total_bytes: u64,
    pub swap_used_bytes: u64,
    pub swap_total_bytes: u64,
    pub disk_used_bytes: u64,
    pub disk_total_bytes: u64,
    pub uptime_seconds: u64,
    pub top_processes: Vec<ProcessBrief>,
}

static SHARED_SYS: OnceLock<Mutex<System>> = OnceLock::new();

fn shared_system() -> &'static Mutex<System> {
    SHARED_SYS.get_or_init(|| {
        let mut sys = System::new_all();
        sys.refresh_cpu_usage();
        std::thread::sleep(std::time::Duration::from_millis(80));
        sys.refresh_cpu_usage();
        Mutex::new(sys)
    })
}

pub fn is_protected_process(pid: u32, name: &str) -> bool {
    if pid <= 4 {
        return true;
    }
    let lower = name.to_lowercase();
    const PROTECTED: &[&str] = &[
        "system",
        "registry",
        "smss.exe",
        "csrss.exe",
        "wininit.exe",
        "winlogon.exe",
        "services.exe",
        "lsass.exe",
        "svchost.exe",
        "dwm.exe",
        "explorer.exe",
        "sihost.exe",
        "systemd",
        "init",
        "launchd",
        "windowserver",
        "kernel_task",
        "sshd",
        "dbus-daemon",
        "xorg",
        "wayland",
    ];
    PROTECTED.iter().any(|p| lower == *p)
}

/// Returns a map of PID -> (name, cmd, exe, memory_bytes, cpu_percent) reusing the persistent System.
pub(crate) fn snapshot_process_map() -> HashMap<u32, (String, String, String, u64, f32)> {
    let mut sys = shared_system().lock().unwrap_or_else(|e| e.into_inner());
    sys.refresh_processes(ProcessesToUpdate::All, true);
    let mut map = HashMap::new();
    for (pid, p) in sys.processes() {
        let pid_u32 = pid.as_u32();
        let name = p.name().to_string_lossy().to_string();
        let cmd = p
            .cmd()
            .iter()
            .map(|s| s.to_string_lossy())
            .collect::<Vec<_>>()
            .join(" ");
        let exe = p
            .exe()
            .map(|e| e.to_string_lossy().to_string())
            .unwrap_or_default();
        map.insert(pid_u32, (name, cmd, exe, p.memory(), p.cpu_usage()));
    }
    map
}

pub fn get_telemetry() -> TelemetrySnapshot {
    let mut sys = shared_system().lock().unwrap_or_else(|e| e.into_inner());
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    sys.refresh_processes(ProcessesToUpdate::All, true);

    let cpu_per_core: Vec<f32> = sys.cpus().iter().map(|c| c.cpu_usage()).collect();
    let cpu_total_percent = if cpu_per_core.is_empty() {
        0.0
    } else {
        cpu_per_core.iter().sum::<f32>() / cpu_per_core.len() as f32
    };

    let disks = Disks::new_with_refreshed_list();
    let (mut disk_total, mut disk_avail) = (0u64, 0u64);
    let mut seen_disks = HashSet::new();
    for disk in disks.list() {
        let mount = disk.mount_point().to_string_lossy().to_string();
        if mount.starts_with("/snap")
            || mount.starts_with("/boot")
            || mount.starts_with("/dev")
            || mount.starts_with("/run")
        {
            continue;
        }
        // Deduplicate by (device_name, mount_point) so unlabeled Windows volumes (C:\, D:\) are all counted.
        let key = (disk.name().to_string_lossy().to_string(), mount);
        if seen_disks.insert(key) {
            disk_total = disk_total.saturating_add(disk.total_space());
            disk_avail = disk_avail.saturating_add(disk.available_space());
        }
    }
    let disk_used = disk_total.saturating_sub(disk_avail);

    let mut procs: Vec<ProcessBrief> = sys
        .processes()
        .iter()
        .map(|(pid, p)| {
            let pid_u32 = pid.as_u32();
            let name = p.name().to_string_lossy().to_string();
            let cmd = p
                .cmd()
                .iter()
                .map(|s| s.to_string_lossy())
                .collect::<Vec<_>>()
                .join(" ");
            let exe = p
                .exe()
                .map(|e| e.to_string_lossy().to_string())
                .unwrap_or_default();
            ProcessBrief {
                pid: pid_u32,
                is_protected: is_protected_process(pid_u32, &name),
                name,
                cpu_percent: p.cpu_usage(),
                memory_bytes: p.memory(),
                cmd,
                exe,
            }
        })
        .collect();

    procs.sort_by(|a, b| b.memory_bytes.cmp(&a.memory_bytes));
    procs.truncate(15);

    TelemetrySnapshot {
        cpu_total_percent,
        cpu_count: cpu_per_core.len(),
        cpu_per_core,
        ram_used_bytes: sys.used_memory(),
        ram_total_bytes: sys.total_memory(),
        swap_used_bytes: sys.used_swap(),
        swap_total_bytes: sys.total_swap(),
        disk_used_bytes: disk_used,
        disk_total_bytes: disk_total,
        uptime_seconds: System::uptime(),
        top_processes: procs,
    }
}
