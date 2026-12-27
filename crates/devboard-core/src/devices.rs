use crate::os::{
    command_no_window, find_executable, isolate_process_group, pump_lines, tokio_command_no_window,
};
use crate::runner::{terminate_child, RunnerManager};
use crate::storage::{DeployHistoryEntry, Storage};
use base64::Engine;
use chrono::Utc;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use uuid::Uuid;
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdbStatus {
    pub available: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub devices: Vec<AndroidDevice>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AndroidDevice {
    pub serial: String,
    pub state: String, // "device" | "unauthorized" | "offline"
    pub transport: String, // "usb" | "wifi" | "emulator"
    pub model: String,
    pub manufacturer: String,
    pub android_version: String,
    pub sdk_level: String,
    pub abi: String,
    pub battery_level: Option<u8>,
    pub battery_charging: bool,
    pub battery_temp_c: Option<f32>,
    pub screen_resolution: String,
    pub ip_address: String,
    pub raw_info: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ApkMetadata {
    pub package_name: Option<String>,
    pub app_label: Option<String>,
    pub version_name: Option<String>,
    pub version_code: Option<String>,
    pub min_sdk: Option<u32>,
    pub target_sdk: Option<u32>,
    pub launchable_activity: Option<String>,
    pub permissions: Vec<String>,
    pub dangerous_permissions: Vec<String>,
    pub native_abis: Vec<String>,
    pub signing_schemes: Vec<String>,
    pub dex_count: usize,
    pub entry_count: usize,
    pub has_resources: bool,
    pub is_debuggable: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApkArtifactItem {
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub abis: Vec<String>,
    pub is_base: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ProjectDeployMeta {
    pub build_system: String,
    pub framework: String,
    pub build_variants: Vec<String>,
    pub default_task: String,
    pub min_sdk: Option<u32>,
    pub target_sdk: Option<u32>,
    pub version_name: Option<String>,
    pub version_code: Option<String>,
    pub permissions: Vec<String>,
    pub tool_available: bool,
    pub tool_hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeployCompatibilityCheck {
    pub compatible: bool,
    pub device_sdk: Option<u32>,
    pub device_abi: String,
    pub installed_version_name: Option<String>,
    pub installed_version_code: Option<String>,
    pub is_already_installed: bool,
    pub is_downgrade: bool,
    pub issues: Vec<String>,
    pub warnings: Vec<String>,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeployTargetInspection {
    pub path: String,
    pub exists: bool,
    pub target_type: String, // "apk" | "split_apks" | "zip_with_apks" | "gradle_android" | "flutter" | "web_static" | "web_project" | "unknown"
    pub name: String,
    pub size_bytes: u64,
    pub apks_found: Vec<String>,
    #[serde(default)]
    pub detected_package: Option<String>,
    pub recommended_action: String,
    pub summary: String,
    #[serde(default)]
    pub apk_meta: Option<ApkMetadata>,
    #[serde(default)]
    pub apk_items: Vec<ApkArtifactItem>,
    #[serde(default)]
    pub project_meta: Option<ProjectDeployMeta>,
    #[serde(default)]
    pub archive_entries_preview: Vec<String>,
    #[serde(default)]
    pub warnings: Vec<String>,
}

fn default_true() -> bool {
    true
}

fn default_build_mode() -> String {
    "debug".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeployOptions {
    pub reinstall: bool,
    pub allow_downgrade: bool,
    pub grant_permissions: bool,
    pub selected_apk: Option<String>,
    pub package_to_launch: Option<String>,
    pub build_if_needed: bool,
    #[serde(default = "default_true")]
    pub allow_test_only: bool,
    #[serde(default)]
    pub clear_data_before: bool,
    #[serde(default)]
    pub uninstall_first: bool,
    #[serde(default = "default_build_mode")]
    pub build_mode: String,
    #[serde(default)]
    pub custom_build_command: Option<String>,
    #[serde(default = "default_true")]
    pub auto_launch: bool,
    #[serde(default)]
    pub launch_activity: Option<String>,
    #[serde(default)]
    pub selected_apks: Vec<String>,
}

impl Default for DeployOptions {
    fn default() -> Self {
        Self {
            reinstall: true,
            allow_downgrade: false,
            grant_permissions: true,
            selected_apk: None,
            package_to_launch: None,
            build_if_needed: true,
            allow_test_only: true,
            clear_data_before: false,
            uninstall_first: false,
            build_mode: "debug".into(),
            custom_build_command: None,
            auto_launch: true,
            launch_activity: None,
            selected_apks: vec![],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReversePortRule {
    pub raw: String,
    pub device_port: u16,
    pub host_port: u16,
    pub protocol: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenshotResult {
    pub saved_path: String,
    pub data_url: String,
    pub size_bytes: usize,
    pub timestamp: i64,
}

pub fn detect_adb(custom_path: &str) -> Option<PathBuf> {
    let custom = custom_path.trim();
    if !custom.is_empty() {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Some(p);
        }
    }

    let bin_name = if cfg!(target_os = "windows") { "adb.exe" } else { "adb" };
    if let Some(p) = find_executable(bin_name) {
        return Some(p);
    }
    if let Some(p) = find_executable("adb") {
        return Some(p);
    }

    let mut candidates = Vec::new();
    for env_key in ["ANDROID_HOME", "ANDROID_SDK_ROOT"] {
        if let Ok(sdk) = std::env::var(env_key) {
            candidates.push(PathBuf::from(sdk).join("platform-tools").join(bin_name));
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            candidates.push(PathBuf::from(&local).join("Android").join("Sdk").join("platform-tools").join("adb.exe"));
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            candidates.push(PathBuf::from(&profile).join("scoop").join("shims").join("adb.exe"));
            candidates.push(PathBuf::from(&profile).join("AppData").join("Local").join("Android").join("Sdk").join("platform-tools").join("adb.exe"));
        }
        candidates.push(PathBuf::from(r"C:\platform-tools\adb.exe"));
        candidates.push(PathBuf::from(r"C:\Android\platform-tools\adb.exe"));
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(base) = directories::BaseDirs::new() {
            candidates.push(base.home_dir().join("Library/Android/sdk/platform-tools/adb"));
        }
        candidates.push(PathBuf::from("/opt/homebrew/bin/adb"));
        candidates.push(PathBuf::from("/usr/local/bin/adb"));
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        candidates.push(PathBuf::from("/opt/android-sdk/platform-tools/adb"));
        candidates.push(PathBuf::from("/usr/bin/adb"));
        candidates.push(PathBuf::from("/usr/lib/android-sdk/platform-tools/adb"));
        if let Some(base) = directories::BaseDirs::new() {
            candidates.push(base.home_dir().join("Android/Sdk/platform-tools/adb"));
        }
    }

    candidates.into_iter().find(|p| p.is_file())
}

fn detect_aapt2() -> Option<PathBuf> {
    let bin = if cfg!(target_os = "windows") { "aapt2.exe" } else { "aapt2" };
    if let Some(p) = find_executable(bin) {
        return Some(p);
    }
    let mut sdk_roots = Vec::new();
    for k in ["ANDROID_HOME", "ANDROID_SDK_ROOT"] {
        if let Ok(v) = std::env::var(k) {
            sdk_roots.push(PathBuf::from(v));
        }
    }
    #[cfg(target_os = "windows")]
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        sdk_roots.push(PathBuf::from(local).join("Android").join("Sdk"));
    }
    #[cfg(target_os = "macos")]
    if let Some(base) = directories::BaseDirs::new() {
        sdk_roots.push(base.home_dir().join("Library/Android/sdk"));
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        sdk_roots.push(PathBuf::from("/opt/android-sdk"));
        if let Some(base) = directories::BaseDirs::new() {
            sdk_roots.push(base.home_dir().join("Android/Sdk"));
        }
    }

    for sdk in sdk_roots {
        let bt = sdk.join("build-tools");
        if let Ok(read) = std::fs::read_dir(bt) {
            let mut vers: Vec<PathBuf> = read.flatten().map(|e| e.path()).collect();
            vers.sort();
            vers.reverse();
            for v in vers {
                let candidate = v.join(bin);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

fn detect_package_from_apk(apk: &Path) -> Option<String> {
    let aapt2 = detect_aapt2()?;
    let out = command_no_window(&aapt2.to_string_lossy())
        .args(["dump", "packagename", &apk.to_string_lossy()])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let pkg = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !pkg.is_empty() && pkg.contains('.') {
        Some(pkg)
    } else {
        None
    }
}

pub(crate) fn detect_package_from_project_dir(dir: &Path) -> Option<String> {
    let app_id_re = Regex::new(r#"applicationId\s*=?\s*["']([A-Za-z0-9_.]+)["']"#).ok()?;
    let pkg_re = Regex::new(r#"package\s*=\s*["']([A-Za-z0-9_.]+)["']"#).ok()?;

    let gradle_candidates = [
        dir.join("app/build.gradle.kts"),
        dir.join("app/build.gradle"),
        dir.join("android/app/build.gradle.kts"),
        dir.join("android/app/build.gradle"),
    ];
    for g in gradle_candidates {
        if let Ok(raw) = std::fs::read_to_string(&g) {
            if let Some(cap) = app_id_re.captures(&raw) {
                return Some(cap[1].to_string());
            }
        }
    }

    let manifest_candidates = [
        dir.join("app/src/main/AndroidManifest.xml"),
        dir.join("android/app/src/main/AndroidManifest.xml"),
        dir.join("AndroidManifest.xml"),
    ];
    for m in manifest_candidates {
        if let Ok(raw) = std::fs::read_to_string(&m) {
            if let Some(cap) = pkg_re.captures(&raw) {
                return Some(cap[1].to_string());
            }
        }
    }
    None
}

fn require_adb(custom_path: &str) -> Result<PathBuf, String> {
    detect_adb(custom_path).ok_or_else(|| {
        "ADB non trovato sul sistema. Installa Android Platform Tools o imposta il percorso nelle Impostazioni.".into()
    })
}

pub fn list_devices(custom_adb: &str) -> AdbStatus {
    let Some(adb) = detect_adb(custom_adb) else {
        return AdbStatus {
            available: false,
            path: None,
            version: None,
            devices: vec![],
            error: Some("Android Debug Bridge (adb) non rilevato nel PATH o nei percorsi SDK standard.".into()),
        };
    };

    let version = command_no_window(&adb.to_string_lossy())
        .arg("version")
        .output()
        .ok()
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .next()
                .unwrap_or("")
                .trim()
                .to_string()
        });

    let out = match command_no_window(&adb.to_string_lossy())
        .args(["devices", "-l"])
        .output()
    {
        Ok(o) => o,
        Err(e) => {
            return AdbStatus {
                available: true,
                path: Some(adb.to_string_lossy().to_string()),
                version,
                devices: vec![],
                error: Some(format!("Impossibile eseguire adb: {e}")),
            };
        }
    };

    let txt = String::from_utf8_lossy(&out.stdout);
    let mut devices = parse_adb_devices(&txt);

    for dev in &mut devices {
        if dev.state == "device" {
            enrich_device(&adb, dev);
        }
    }

    AdbStatus {
        available: true,
        path: Some(adb.to_string_lossy().to_string()),
        version,
        devices,
        error: None,
    }
}

pub(crate) fn parse_adb_devices(output: &str) -> Vec<AndroidDevice> {
    let mut list = Vec::new();
    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("List of devices")
            || trimmed.starts_with('*')
        {
            continue;
        }
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() < 2 {
            continue;
        }
        let serial = parts[0].to_string();
        let state = parts[1].to_string();
        let raw_info = parts[2..].join(" ");
        let transport = if serial.starts_with("emulator-") {
            "emulator"
        } else if serial.contains(':') {
            "wifi"
        } else {
            "usb"
        }
        .to_string();

        let model = parts[2..]
            .iter()
            .find_map(|p| p.strip_prefix("model:"))
            .map(|m| m.replace('_', " "))
            .unwrap_or_else(|| serial.clone());

        list.push(AndroidDevice {
            serial,
            state,
            transport,
            model,
            manufacturer: String::new(),
            android_version: String::new(),
            sdk_level: String::new(),
            abi: String::new(),
            battery_level: None,
            battery_charging: false,
            battery_temp_c: None,
            screen_resolution: String::new(),
            ip_address: String::new(),
            raw_info,
        });
    }
    list
}

pub(crate) fn parse_battery_dump(output: &str) -> (Option<u8>, bool, Option<f32>) {
    let mut level = None;
    let mut charging = false;
    let mut temp = None;
    for line in output.lines() {
        let t = line.trim();
        if let Some(v) = t.strip_prefix("level:") {
            level = v.trim().parse::<u8>().ok();
        } else if let Some(v) = t.strip_prefix("status:") {
            let code = v.trim();
            charging = code == "2" || code == "5";
        } else if let Some(v) = t.strip_prefix("temperature:") {
            if let Ok(raw) = v.trim().parse::<f32>() {
                temp = Some(raw / 10.0);
            }
        }
    }
    (level, charging, temp)
}

fn adb_shell_quick(adb: &Path, serial: &str, cmd: &str) -> String {
    command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "shell", cmd])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

fn enrich_device(adb: &Path, dev: &mut AndroidDevice) {
    let m = adb_shell_quick(adb, &dev.serial, "getprop ro.product.model");
    if !m.is_empty() {
        dev.model = m;
    }
    dev.manufacturer = adb_shell_quick(adb, &dev.serial, "getprop ro.product.manufacturer");
    dev.android_version = adb_shell_quick(adb, &dev.serial, "getprop ro.build.version.release");
    dev.sdk_level = adb_shell_quick(adb, &dev.serial, "getprop ro.build.version.sdk");
    dev.abi = adb_shell_quick(adb, &dev.serial, "getprop ro.product.cpu.abi");

    let battery = adb_shell_quick(adb, &dev.serial, "dumpsys battery");
    let (lvl, chg, tmp) = parse_battery_dump(&battery);
    dev.battery_level = lvl;
    dev.battery_charging = chg;
    dev.battery_temp_c = tmp;

    let wm = adb_shell_quick(adb, &dev.serial, "wm size");
    if let Some(res) = wm.lines().find_map(|l| l.split(':').nth(1)) {
        dev.screen_resolution = res.trim().to_string();
    }

    let ip_out = adb_shell_quick(adb, &dev.serial, "ip route");
    let ip_re = Regex::new(r"src (\d+\.\d+\.\d+\.\d+)").unwrap();
    if let Some(cap) = ip_re.captures(&ip_out) {
        dev.ip_address = cap[1].to_string();
    }
}

pub fn restart_adb_server(custom_adb: &str) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let _ = command_no_window(&adb.to_string_lossy()).arg("kill-server").output();
    let out = command_no_window(&adb.to_string_lossy())
        .arg("start-server")
        .output()
        .map_err(|e| format!("Failed to start ADB server: {e}"))?;
    let msg = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    if out.status.success() {
        Ok(if msg.is_empty() { "ADB server riavviato con successo.".into() } else { msg })
    } else {
        Err(msg)
    }
}

fn looks_like_split_apks(apks: &[String]) -> bool {
    if apks.len() < 2 {
        return false;
    }
    apks.iter().any(|a| {
        let lower = a.to_lowercase();
        lower.ends_with("base.apk") || lower.contains("split_config") || lower.contains("config.")
    })
}

const DANGEROUS_PERMS: &[&str] = &[
    "CAMERA",
    "RECORD_AUDIO",
    "ACCESS_FINE_LOCATION",
    "ACCESS_COARSE_LOCATION",
    "ACCESS_BACKGROUND_LOCATION",
    "READ_CONTACTS",
    "WRITE_CONTACTS",
    "READ_EXTERNAL_STORAGE",
    "WRITE_EXTERNAL_STORAGE",
    "READ_MEDIA_IMAGES",
    "READ_MEDIA_VIDEO",
    "POST_NOTIFICATIONS",
    "CALL_PHONE",
    "READ_SMS",
    "SEND_SMS",
    "READ_PHONE_STATE",
    "BLUETOOTH_CONNECT",
    "BLUETOOTH_SCAN",
];

fn is_dangerous_permission(perm: &str) -> bool {
    let short = perm.rsplit('.').next().unwrap_or(perm);
    DANGEROUS_PERMS.contains(&short)
}

fn has_apk_sig_block_v2(apk_path: &Path) -> bool {
    use std::io::{Seek, SeekFrom};
    let Ok(mut f) = std::fs::File::open(apk_path) else {
        return false;
    };
    let Ok(meta) = f.metadata() else {
        return false;
    };
    let len = meta.len();
    let window = len.min(131_072);
    if f.seek(SeekFrom::End(-(window as i64))).is_err() {
        return false;
    }
    let mut buf = Vec::with_capacity(window as usize);
    if f.read_to_end(&mut buf).is_err() {
        return false;
    }
    let magic = b"APK Sig Block 42";
    buf.windows(magic.len()).any(|w| w == magic)
}

pub(crate) fn inspect_apk_zip_structure(apk: &Path) -> ApkMetadata {
    let mut meta = ApkMetadata::default();
    let mut abis = std::collections::BTreeSet::new();
    let mut has_v1 = false;

    if let Ok(file) = std::fs::File::open(apk) {
        if let Ok(mut archive) = zip::ZipArchive::new(file) {
            meta.entry_count = archive.len();
            for i in 0..archive.len() {
                let Ok(entry) = archive.by_index(i) else {
                    continue;
                };
                let name = entry.name();
                let lower = name.to_lowercase();
                if lower.ends_with(".dex") && !lower.contains('/') {
                    meta.dex_count += 1;
                } else if lower == "resources.arsc" {
                    meta.has_resources = true;
                } else if let Some(rest) = name.strip_prefix("lib/") {
                    if let Some((abi, file_part)) = rest.split_once('/') {
                        if file_part.ends_with(".so") && !abi.is_empty() {
                            abis.insert(abi.to_string());
                        }
                    }
                } else if lower.starts_with("meta-inf/")
                    && (lower.ends_with(".rsa") || lower.ends_with(".dsa") || lower.ends_with(".ec"))
                {
                    has_v1 = true;
                }
            }
        }
    }

    meta.native_abis = abis.into_iter().collect();
    if has_v1 {
        meta.signing_schemes.push("v1 (JAR)".into());
    }
    if has_apk_sig_block_v2(apk) {
        meta.signing_schemes.push("v2/v3 (APK Sig Block)".into());
    }
    meta
}

pub(crate) fn parse_aapt2_badging(output: &str, meta: &mut ApkMetadata) {
    let pkg_re = Regex::new(r#"package:\s*name='([^']+)'.*?versionCode='([^']*)'.*?versionName='([^']*)'"#).unwrap();
    let sdk_re = Regex::new(r#"sdkVersion:'(\d+)'"#).unwrap();
    let target_re = Regex::new(r#"targetSdkVersion:'(\d+)'"#).unwrap();
    let label_re = Regex::new(r#"(?m)^application-label:'([^']+)'"#).unwrap();
    let launch_re = Regex::new(r#"launchable-activity:\s*name='([^']+)'"#).unwrap();
    let perm_re = Regex::new(r#"uses-permission:\s*name='([^']+)'"#).unwrap();
    let native_re = Regex::new(r#"native-code:\s*(.+)$"#).unwrap();
    let quoted_re = Regex::new(r#"'([^']+)'"#).unwrap();

    if let Some(cap) = pkg_re.captures(output) {
        meta.package_name = Some(cap[1].to_string());
        if !cap[2].is_empty() {
            meta.version_code = Some(cap[2].to_string());
        }
        if !cap[3].is_empty() {
            meta.version_name = Some(cap[3].to_string());
        }
    }
    if let Some(cap) = sdk_re.captures(output) {
        meta.min_sdk = cap[1].parse().ok();
    }
    if let Some(cap) = target_re.captures(output) {
        meta.target_sdk = cap[1].parse().ok();
    }
    if let Some(cap) = label_re.captures(output) {
        meta.app_label = Some(cap[1].to_string());
    }
    if let Some(cap) = launch_re.captures(output) {
        meta.launchable_activity = Some(cap[1].to_string());
    }
    if output.contains("application-debuggable") {
        meta.is_debuggable = Some(true);
    }

    let mut perms_set = std::collections::BTreeSet::new();
    for cap in perm_re.captures_iter(output) {
        perms_set.insert(cap[1].to_string());
    }
    meta.permissions = perms_set.into_iter().collect();
    meta.dangerous_permissions = meta
        .permissions
        .iter()
        .filter(|p| is_dangerous_permission(p))
        .cloned()
        .collect();

    if meta.native_abis.is_empty() {
        for line in output.lines() {
            if let Some(cap) = native_re.captures(line) {
                meta.native_abis = quoted_re
                    .captures_iter(&cap[1])
                    .map(|c| c[1].to_string())
                    .collect();
                break;
            }
        }
    }
}

fn inspect_apk_full(apk: &Path) -> ApkMetadata {
    let mut meta = inspect_apk_zip_structure(apk);
    if let Some(aapt2) = detect_aapt2() {
        if let Ok(out) = command_no_window(&aapt2.to_string_lossy())
            .args(["dump", "badging", &apk.to_string_lossy()])
            .output()
        {
            if out.status.success() {
                parse_aapt2_badging(&String::from_utf8_lossy(&out.stdout), &mut meta);
            }
        }
    }
    if meta.package_name.is_none() {
        meta.package_name = detect_package_from_apk(apk);
    }
    meta
}

fn inspect_single_apk_from_zip(zip_path: &Path, entry_name: &str) -> Option<ApkMetadata> {
    let file = std::fs::File::open(zip_path).ok()?;
    let mut archive = zip::ZipArchive::new(file).ok()?;
    let mut entry = archive.by_name(entry_name).ok()?;
    let tmp = std::env::temp_dir().join(format!("devboard-insp-{}.apk", Uuid::new_v4().simple()));
    let mut out = std::fs::File::create(&tmp).ok()?;
    std::io::copy(&mut entry, &mut out).ok()?;
    drop(out);
    let meta = inspect_apk_full(&tmp);
    let _ = std::fs::remove_file(&tmp);
    Some(meta)
}

fn inspect_gradle_or_flutter_meta(dir: &Path, is_flutter: bool) -> ProjectDeployMeta {
    let mut meta = ProjectDeployMeta {
        build_system: if is_flutter { "Flutter / Gradle".into() } else { "Gradle".into() },
        framework: if is_flutter { "Flutter (Dart)".into() } else { "Android Native".into() },
        default_task: if is_flutter {
            "build apk --debug".into()
        } else {
            "assembleDebug".into()
        },
        ..Default::default()
    };

    if is_flutter {
        let bin = if cfg!(target_os = "windows") { "flutter.bat" } else { "flutter" };
        meta.tool_available = find_executable(bin).is_some() || find_executable("flutter").is_some();
        meta.tool_hint = if meta.tool_available {
            "Flutter CLI rilevato".into()
        } else {
            "Flutter CLI non trovato nel PATH".into()
        };
        if let Ok(pubspec) = std::fs::read_to_string(dir.join("pubspec.yaml")) {
            if let Ok(re) = Regex::new(r#"(?m)^version:\s*([^\s+#]+)(?:\+(\d+))?"#) {
                if let Some(cap) = re.captures(&pubspec) {
                    meta.version_name = Some(cap[1].to_string());
                    meta.version_code = cap.get(2).map(|m| m.as_str().to_string());
                }
            }
        }
        meta.build_variants = vec!["debug".into(), "profile".into(), "release".into()];
    } else {
        let has_gradlew = dir.join("gradlew").exists() || dir.join("gradlew.bat").exists();
        meta.tool_available = has_gradlew;
        meta.tool_hint = if has_gradlew {
            "Gradle wrapper (gradlew) pronto".into()
        } else {
            "gradlew non trovato nella cartella progetto".into()
        };
    }

    let gradle_candidates = [
        dir.join("app/build.gradle.kts"),
        dir.join("app/build.gradle"),
        dir.join("android/app/build.gradle.kts"),
        dir.join("android/app/build.gradle"),
    ];
    for g in gradle_candidates {
        let Ok(raw) = std::fs::read_to_string(&g) else {
            continue;
        };
        if let Some(cap) = Regex::new(r#"minSdk(?:Version)?\s*[= ]?\s*(\d+)"#).ok().and_then(|r| r.captures(&raw)) {
            meta.min_sdk = cap[1].parse().ok();
        }
        if let Some(cap) = Regex::new(r#"targetSdk(?:Version)?\s*[= ]?\s*(\d+)"#).ok().and_then(|r| r.captures(&raw)) {
            meta.target_sdk = cap[1].parse().ok();
        }
        if meta.version_name.is_none() {
            if let Some(cap) = Regex::new(r#"versionName\s*=?\s*["']([^"']+)["']"#).ok().and_then(|r| r.captures(&raw)) {
                meta.version_name = Some(cap[1].to_string());
            }
        }
        if meta.version_code.is_none() {
            if let Some(cap) = Regex::new(r#"versionCode\s*=?\s*(\d+)"#).ok().and_then(|r| r.captures(&raw)) {
                meta.version_code = Some(cap[1].to_string());
            }
        }
        // Detect productFlavors block using balanced braces so nested flavor blocks are preserved
        if let Some(pf_re) = Regex::new(r#"productFlavors\s*\{"#).ok() {
            if let Some(m) = pf_re.find(&raw) {
                let tail = &raw[m.end()..];
                let mut depth = 1i32;
                let mut end_idx = tail.len();
                for (bi, ch) in tail.char_indices() {
                    match ch {
                        '{' => depth += 1,
                        '}' => {
                            depth -= 1;
                            if depth == 0 {
                                end_idx = bi;
                                break;
                            }
                        }
                        _ => {}
                    }
                }
                let flav_body = &tail[..end_idx];
                let mut flavors = Vec::new();
                for pat in [
                    r#"(?:create|register)\s*\(\s*["']([A-Za-z0-9_]+)["']\s*\)"#,
                    r#"(?m)^\s*([A-Za-z][A-Za-z0-9_]*)\s*\{"#,
                ] {
                    if let Ok(fr) = Regex::new(pat) {
                        for fc in fr.captures_iter(flav_body) {
                            let name = fc[1].to_string();
                            if !["register", "create", "getByName", "named", "dimension", "all", "configureEach"]
                                .contains(&name.as_str())
                                && !flavors.contains(&name)
                            {
                                flavors.push(name);
                            }
                        }
                    }
                }
                if !flavors.is_empty() && !is_flutter {
                    let mut variants = Vec::new();
                    for fl in flavors {
                        let cap_fl = {
                            let mut c = fl.chars();
                            match c.next() {
                                Some(first) => first.to_uppercase().collect::<String>() + c.as_str(),
                                None => fl,
                            }
                        };
                        variants.push(format!("assemble{cap_fl}Debug"));
                        variants.push(format!("assemble{cap_fl}Release"));
                    }
                    meta.build_variants = variants;
                }
            }
        }
        break;
    }

    if meta.build_variants.is_empty() {
        meta.build_variants = vec!["assembleDebug".into(), "assembleRelease".into()];
    }

    let manifest_candidates = [
        dir.join("app/src/main/AndroidManifest.xml"),
        dir.join("android/app/src/main/AndroidManifest.xml"),
        dir.join("AndroidManifest.xml"),
    ];
    let perm_re = Regex::new(r#"android:name\s*=\s*["'](android\.permission\.[A-Z0-9_]+)["']"#).unwrap();
    for m in manifest_candidates {
        if let Ok(raw) = std::fs::read_to_string(&m) {
            let mut perms = std::collections::BTreeSet::new();
            for cap in perm_re.captures_iter(&raw) {
                perms.insert(cap[1].to_string());
            }
            meta.permissions = perms.into_iter().collect();
            break;
        }
    }

    meta
}

fn abi_matches_device(apk_abis: &[String], device_abi: &str) -> bool {
    if apk_abis.is_empty() || device_abi.is_empty() {
        return true;
    }
    if apk_abis.iter().any(|a| a == device_abi) {
        return true;
    }
    // 64-bit ARM/x86 devices usually run 32-bit fallback too
    if device_abi == "arm64-v8a" && apk_abis.iter().any(|a| a == "armeabi-v7a") {
        return true;
    }
    if device_abi == "x86_64" && apk_abis.iter().any(|a| a == "x86") {
        return true;
    }
    false
}

pub(crate) fn evaluate_compatibility(
    inspection: &DeployTargetInspection,
    device_sdk: Option<u32>,
    device_abi: &str,
    installed_vname: Option<String>,
    installed_vcode: Option<String>,
) -> DeployCompatibilityCheck {
    let mut issues = Vec::new();
    let mut warnings = inspection.warnings.clone();
    let mut notes = Vec::new();

    let min_sdk = inspection
        .apk_meta
        .as_ref()
        .and_then(|m| m.min_sdk)
        .or_else(|| inspection.project_meta.as_ref().and_then(|m| m.min_sdk));
    let target_vcode = inspection
        .apk_meta
        .as_ref()
        .and_then(|m| m.version_code.as_deref())
        .or_else(|| inspection.project_meta.as_ref().and_then(|m| m.version_code.as_deref()));
    let target_vname = inspection
        .apk_meta
        .as_ref()
        .and_then(|m| m.version_name.as_deref())
        .or_else(|| inspection.project_meta.as_ref().and_then(|m| m.version_name.as_deref()));

    if let (Some(ms), Some(ds)) = (min_sdk, device_sdk) {
        if ms > ds {
            issues.push(format!(
                "minSdk {ms} dell'app è superiore all'API {ds} del dispositivo collegato."
            ));
        }
    }

    if let Some(meta) = &inspection.apk_meta {
        if !meta.native_abis.is_empty() && !abi_matches_device(&meta.native_abis, device_abi) {
            issues.push(format!(
                "Nessuna ABI compatibile: APK ha [{}], dispositivo è {device_abi}.",
                meta.native_abis.join(", ")
            ));
        } else if device_abi == "arm64-v8a"
            && !meta.native_abis.is_empty()
            && !meta.native_abis.iter().any(|a| a == "arm64-v8a")
        {
            warnings.push("L'APK contiene solo librerie 32-bit (eseguirà in compatibilità).".into());
        }
    }

    let is_already_installed = installed_vcode.is_some() || installed_vname.is_some();
    let mut is_downgrade = false;
    if is_already_installed {
        let inst_num = installed_vcode.as_deref().and_then(|s| s.parse::<u64>().ok());
        let new_num = target_vcode.and_then(|s| s.parse::<u64>().ok());
        if let (Some(i_n), Some(n_n)) = (inst_num, new_num) {
            if n_n < i_n {
                is_downgrade = true;
                warnings.push(format!(
                    "Downgrade rilevato: installato versionCode {i_n} → target {n_n}. Attiva il flag -d (Downgrade)."
                ));
            } else if n_n == i_n {
                notes.push(format!(
                    "Stessa versione già installata ({} / code {i_n}). Verrà reinstallata con -r.",
                    installed_vname.as_deref().unwrap_or("?")
                ));
            } else {
                notes.push(format!(
                    "Aggiornamento da v{} ({i_n}) → v{} ({n_n}).",
                    installed_vname.as_deref().unwrap_or("?"),
                    target_vname.unwrap_or("?")
                ));
            }
        } else {
            notes.push(format!(
                "App già installata (v{}). Usa -r per sovrascrivere mantenendo i dati.",
                installed_vname.as_deref().unwrap_or("?")
            ));
        }
    }

    DeployCompatibilityCheck {
        compatible: issues.is_empty(),
        device_sdk,
        device_abi: device_abi.to_string(),
        installed_version_name: installed_vname,
        installed_version_code: installed_vcode,
        is_already_installed,
        is_downgrade,
        issues,
        warnings,
        notes,
    }
}

pub fn check_deploy_compatibility(
    custom_adb: &str,
    serial: &str,
    target_path: &str,
) -> Result<DeployCompatibilityCheck, String> {
    let adb = require_adb(custom_adb)?;
    let inspection = inspect_deploy_target(target_path);
    if !inspection.exists {
        return Err("Target non trovato.".into());
    }
    let sdk_str = adb_shell_quick(&adb, serial, "getprop ro.build.version.sdk");
    let device_sdk = sdk_str.trim().parse::<u32>().ok();
    let device_abi = adb_shell_quick(&adb, serial, "getprop ro.product.cpu.abi");

    let mut installed_vname = None;
    let mut installed_vcode = None;
    let pkg = inspection
        .detected_package
        .as_deref()
        .or_else(|| inspection.apk_meta.as_ref().and_then(|m| m.package_name.as_deref()));

    if let Some(pkg_name) = pkg.filter(|s| !s.trim().is_empty()) {
        let dump = adb_shell_quick(&adb, serial, &format!("dumpsys package {pkg_name}"));
        if let Some(cap) = Regex::new(r#"versionCode=(\d+)"#).ok().and_then(|r| r.captures(&dump)) {
            installed_vcode = Some(cap[1].to_string());
        }
        if let Some(cap) = Regex::new(r#"versionName=([^\s]+)"#).ok().and_then(|r| r.captures(&dump)) {
            installed_vname = Some(cap[1].to_string());
        }
    }

    Ok(evaluate_compatibility(
        &inspection,
        device_sdk,
        &device_abi,
        installed_vname,
        installed_vcode,
    ))
}

pub(crate) fn diagnose_adb_install_error(raw: &str) -> String {
    if raw.contains("INSTALL_FAILED_UPDATE_INCOMPATIBLE") {
        "Firma APK diversa dall'app già installata: attiva 'Disinstalla prima' e riprova.".into()
    } else if raw.contains("INSTALL_FAILED_VERSION_DOWNGRADE") {
        "Versione inferiore a quella già installata: attiva il flag -d (Downgrade).".into()
    } else if raw.contains("INSTALL_FAILED_TEST_ONLY") {
        "APK marcato testOnly: attiva il flag -t (Consenti testOnly).".into()
    } else if raw.contains("INSTALL_FAILED_NO_MATCHING_ABIS") {
        "Librerie native (ABI) incompatibili con la CPU del dispositivo.".into()
    } else if raw.contains("INSTALL_FAILED_INSUFFICIENT_STORAGE") {
        "Spazio insufficiente nella memoria del dispositivo Android.".into()
    } else if raw.contains("INSTALL_PARSE_FAILED_NO_CERTIFICATES") {
        "APK non firmato o certificato mancante: genera una build firmata/debug.".into()
    } else if raw.contains("INSTALL_FAILED_OLDER_SDK") {
        "minSdk richiesto dall'APK è superiore alla versione Android del dispositivo.".into()
    } else {
        String::new()
    }
}

pub fn inspect_deploy_target(raw_path: &str) -> DeployTargetInspection {
    let p = Path::new(raw_path.trim());
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| raw_path.to_string());

    if !p.exists() {
        return DeployTargetInspection {
            path: raw_path.into(),
            exists: false,
            target_type: "unknown".into(),
            name,
            size_bytes: 0,
            apks_found: vec![],
            detected_package: None,
            recommended_action: "Percorso non trovato".into(),
            summary: "Il file o la cartella specificata non esiste.".into(),
            apk_meta: None,
            apk_items: vec![],
            project_meta: None,
            archive_entries_preview: vec![],
            warnings: vec![],
        };
    }

    let meta = std::fs::metadata(p).ok();
    let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);

    if p.is_file() {
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_lowercase())
            .unwrap_or_default();

        if ext == "apk" {
            let apk_meta = inspect_apk_full(p);
            let mut warnings = Vec::new();
            if apk_meta.signing_schemes.is_empty() {
                warnings.push("Nessuna firma APK rilevata (v1/v2/v3) — adb install potrebbe rifiutarlo.".into());
            }
            let apk_items = vec![ApkArtifactItem {
                path: raw_path.into(),
                name: name.clone(),
                size_bytes,
                abis: apk_meta.native_abis.clone(),
                is_base: true,
            }];
            return DeployTargetInspection {
                path: raw_path.into(),
                exists: true,
                target_type: "apk".into(),
                name,
                size_bytes,
                apks_found: vec![raw_path.into()],
                detected_package: apk_meta.package_name.clone(),
                recommended_action: "Installazione diretta via adb install".into(),
                summary: format!(
                    "Pacchetto Android pronto ({} file interni, {} DEX{}).",
                    apk_meta.entry_count,
                    apk_meta.dex_count,
                    if apk_meta.native_abis.is_empty() {
                        String::new()
                    } else {
                        format!(", ABI: {}", apk_meta.native_abis.join("/"))
                    }
                ),
                apk_meta: Some(apk_meta),
                apk_items,
                project_meta: None,
                archive_entries_preview: vec![],
                warnings,
            };
        }

        if matches!(ext.as_str(), "zip" | "apks" | "xapk") {
            let mut apks = Vec::new();
            let mut apk_items = Vec::new();
            let mut preview = Vec::new();
            let mut has_gradle = false;
            let mut has_flutter = false;
            let mut has_index_html = false;

            if let Ok(file) = std::fs::File::open(p) {
                if let Ok(mut archive) = zip::ZipArchive::new(file) {
                    for i in 0..archive.len() {
                        if let Ok(entry) = archive.by_index(i) {
                            let ename = entry.name().to_string();
                            let lower = ename.to_lowercase();
                            if ename.contains("__MACOSX") {
                                continue;
                            }
                            if preview.len() < 18 && !entry.is_dir() {
                                preview.push(ename.clone());
                            }
                            if lower.ends_with(".apk") {
                                let short = ename.rsplit('/').next().unwrap_or(&ename).to_string();
                                let is_base = short.eq_ignore_ascii_case("base.apk") || apks.is_empty();
                                apk_items.push(ApkArtifactItem {
                                    path: ename.clone(),
                                    name: short,
                                    size_bytes: entry.size(),
                                    abis: vec![],
                                    is_base,
                                });
                                apks.push(ename);
                            } else if lower.ends_with("build.gradle") || lower.ends_with("build.gradle.kts") {
                                has_gradle = true;
                            } else if lower.ends_with("pubspec.yaml") {
                                has_flutter = true;
                            } else if lower == "index.html" || lower.ends_with("/index.html") {
                                has_index_html = true;
                            }
                        }
                    }
                }
            }

            if !apks.is_empty() {
                let is_split = ext == "apks" || ext == "xapk" || looks_like_split_apks(&apks);
                let base_entry = apk_items
                    .iter()
                    .find(|it| it.is_base)
                    .map(|it| it.path.clone())
                    .unwrap_or_else(|| apks[0].clone());
                let apk_meta = inspect_single_apk_from_zip(p, &base_entry);
                let detected_package = apk_meta.as_ref().and_then(|m| m.package_name.clone());
                let mut warnings = Vec::new();
                if let Some(m) = &apk_meta {
                    if m.signing_schemes.is_empty() {
                        warnings.push("L'APK principale nell'archivio sembra non firmato.".into());
                    }
                }
                return DeployTargetInspection {
                    path: raw_path.into(),
                    exists: true,
                    target_type: if is_split { "split_apks".into() } else { "zip_with_apks".into() },
                    name,
                    size_bytes,
                    detected_package,
                    summary: if is_split {
                        format!("Bundle Split-APK con {} pacchetti (install-multiple).", apks.len())
                    } else if apks.len() == 1 {
                        "Archivio ZIP con 1 file APK rilevato.".into()
                    } else {
                        format!("Archivio ZIP con {} file APK rilevati.", apks.len())
                    },
                    apks_found: apks,
                    recommended_action: if is_split {
                        "Estrazione sicura e installazione multipla (adb install-multiple)".into()
                    } else {
                        "Estrazione sicura e installazione APK via USB".into()
                    },
                    apk_meta,
                    apk_items,
                    project_meta: None,
                    archive_entries_preview: preview,
                    warnings,
                };
            }
            if has_flutter {
                return DeployTargetInspection {
                    path: raw_path.into(),
                    exists: true,
                    target_type: "flutter".into(),
                    name,
                    size_bytes,
                    apks_found: vec![],
                    detected_package: None,
                    recommended_action: "Estrai, compila flutter build apk e installa".into(),
                    summary: "Archivio contenente progetto Flutter.".into(),
                    apk_meta: None,
                    apk_items: vec![],
                    project_meta: None,
                    archive_entries_preview: preview,
                    warnings: vec![],
                };
            }
            if has_gradle {
                return DeployTargetInspection {
                    path: raw_path.into(),
                    exists: true,
                    target_type: "gradle_android".into(),
                    name,
                    size_bytes,
                    apks_found: vec![],
                    detected_package: None,
                    recommended_action: "Estrai, compila gradlew e installa".into(),
                    summary: "Archivio contenente progetto Android Gradle.".into(),
                    apk_meta: None,
                    apk_items: vec![],
                    project_meta: None,
                    archive_entries_preview: preview,
                    warnings: vec![],
                };
            }
            if has_index_html {
                return DeployTargetInspection {
                    path: raw_path.into(),
                    exists: true,
                    target_type: "web_static".into(),
                    name,
                    size_bytes,
                    apks_found: vec![],
                    detected_package: None,
                    recommended_action: "Avvia server HTTP locale + adb reverse + apri sul browser Android".into(),
                    summary: "Archivio web statico rilevato (index.html) — pronto per test live USB.".into(),
                    apk_meta: None,
                    apk_items: vec![],
                    project_meta: None,
                    archive_entries_preview: preview,
                    warnings: vec![],
                };
            }
            return DeployTargetInspection {
                path: raw_path.into(),
                exists: true,
                target_type: "unknown".into(),
                name,
                size_bytes,
                apks_found: vec![],
                detected_package: None,
                recommended_action: "Estrai e ispeziona manualmente".into(),
                summary: "Nessun APK, Gradle, Flutter o index.html rilevato nello ZIP.".into(),
                apk_meta: None,
                apk_items: vec![],
                project_meta: None,
                archive_entries_preview: preview,
                warnings: vec![],
            };
        }
    }

    // Directory inspection
    let mut apks_found = Vec::new();
    let mut apk_items = Vec::new();
    for entry in WalkDir::new(p).max_depth(6).into_iter().filter_map(|e| e.ok()) {
        let ep = entry.path();
        if ep.is_file() {
            if let Some(ext) = ep.extension().and_then(|e| e.to_str()) {
                if ext.eq_ignore_ascii_case("apk") {
                    let s_path = ep.to_string_lossy().to_string();
                    let sz = ep.metadata().map(|m| m.len()).unwrap_or(0);
                    let fname = ep.file_name().and_then(|n| n.to_str()).unwrap_or("app.apk").to_string();
                    let zip_info = inspect_apk_zip_structure(ep);
                    let is_base = fname.eq_ignore_ascii_case("base.apk") || apks_found.is_empty();
                    apk_items.push(ApkArtifactItem {
                        path: s_path.clone(),
                        name: fname,
                        size_bytes: sz,
                        abis: zip_info.native_abis,
                        is_base,
                    });
                    apks_found.push(s_path);
                }
            }
        }
    }

    let first_apk_meta = apks_found.first().map(|a| inspect_apk_full(Path::new(a)));
    let detected_package = detect_package_from_project_dir(p)
        .or_else(|| first_apk_meta.as_ref().and_then(|m| m.package_name.clone()));

    if !apks_found.is_empty() && !p.join("pubspec.yaml").exists() && !p.join("gradlew").exists() && !p.join("gradlew.bat").exists() {
        let is_split = looks_like_split_apks(&apks_found);
        return DeployTargetInspection {
            path: raw_path.into(),
            exists: true,
            target_type: if is_split { "split_apks".into() } else { "zip_with_apks".into() },
            name,
            size_bytes: 0,
            detected_package,
            summary: if apks_found.len() == 1 {
                "Cartella con 1 file APK pronto.".into()
            } else {
                format!("Cartella con {} file APK pronti.", apks_found.len())
            },
            apks_found,
            recommended_action: if is_split {
                "Installa split APK via adb install-multiple".into()
            } else {
                "Installa APK selezionato via adb install".into()
            },
            apk_meta: first_apk_meta,
            apk_items,
            project_meta: None,
            archive_entries_preview: vec![],
            warnings: vec![],
        };
    }

    if p.join("pubspec.yaml").exists() {
        let project_meta = inspect_gradle_or_flutter_meta(p, true);
        let mut warnings = Vec::new();
        if !project_meta.tool_available {
            warnings.push(project_meta.tool_hint.clone());
        }
        return DeployTargetInspection {
            path: raw_path.into(),
            exists: true,
            target_type: "flutter".into(),
            name,
            size_bytes: 0,
            detected_package,
            summary: if apks_found.is_empty() {
                "Progetto Flutter rilevato (build necessaria prima dell'installazione).".into()
            } else {
                format!("Progetto Flutter rilevato ({} APK già compilati).", apks_found.len())
            },
            apks_found,
            recommended_action: "Build APK Flutter e installazione USB".into(),
            apk_meta: first_apk_meta,
            apk_items,
            project_meta: Some(project_meta),
            archive_entries_preview: vec![],
            warnings,
        };
    }

    if p.join("gradlew").exists()
        || p.join("gradlew.bat").exists()
        || p.join("app/build.gradle").exists()
        || p.join("app/build.gradle.kts").exists()
    {
        let project_meta = inspect_gradle_or_flutter_meta(p, false);
        let mut warnings = Vec::new();
        if !project_meta.tool_available {
            warnings.push(project_meta.tool_hint.clone());
        }
        return DeployTargetInspection {
            path: raw_path.into(),
            exists: true,
            target_type: "gradle_android".into(),
            name,
            size_bytes: 0,
            detected_package,
            summary: if apks_found.is_empty() {
                "Progetto Android Gradle rilevato.".into()
            } else {
                format!("Progetto Android Gradle ({} APK già compilati).", apks_found.len())
            },
            apks_found,
            recommended_action: "Build Gradle e installazione USB".into(),
            apk_meta: first_apk_meta,
            apk_items,
            project_meta: Some(project_meta),
            archive_entries_preview: vec![],
            warnings,
        };
    }

    if p.join("index.html").exists() || p.join("dist/index.html").exists() {
        return DeployTargetInspection {
            path: raw_path.into(),
            exists: true,
            target_type: "web_static".into(),
            name,
            size_bytes: 0,
            detected_package: None,
            summary: "App web statica rilevata — DevBoard avvierà un server locale + adb reverse + apertura sul telefono.".into(),
            apks_found,
            recommended_action: "Avvia preview live USB e apri browser Android".into(),
            apk_meta: None,
            apk_items: vec![],
            project_meta: Some(ProjectDeployMeta {
                build_system: "Static HTML/JS".into(),
                framework: "Web App".into(),
                tool_available: true,
                tool_hint: "Server HTTP effimero integrato in DevBoard".into(),
                ..Default::default()
            }),
            archive_entries_preview: vec![],
            warnings: vec![],
        };
    }

    if p.join("package.json").exists() {
        let project_meta = ProjectDeployMeta {
            build_system: "npm / Node".into(),
            framework: "Web Project".into(),
            default_task: "npm run build".into(),
            build_variants: vec!["build".into()],
            tool_available: find_executable("npm").is_some() || find_executable("npm.cmd").is_some(),
            tool_hint: "Compila in dist/ e avvia preview USB via adb reverse".into(),
            ..Default::default()
        };
        return DeployTargetInspection {
            path: raw_path.into(),
            exists: true,
            target_type: "web_project".into(),
            name,
            size_bytes: 0,
            detected_package: None,
            summary: "Progetto web Node/JS rilevato: DevBoard può compilarlo e servirlo live su Android via USB.".into(),
            apks_found,
            recommended_action: "Compila web app e apri in preview USB".into(),
            apk_meta: None,
            apk_items: vec![],
            project_meta: Some(project_meta),
            archive_entries_preview: vec![],
            warnings: vec![],
        };
    }

    DeployTargetInspection {
        path: raw_path.into(),
        exists: true,
        target_type: "unknown".into(),
        name,
        size_bytes: 0,
        detected_package: None,
        apks_found,
        recommended_action: "Nessun artefatto Android automatico rilevato".into(),
        summary: "Seleziona un file .apk, un archivio .zip/.apks o una cartella progetto Android/Flutter/Web.".into(),
        apk_meta: None,
        apk_items: vec![],
        project_meta: None,
        archive_entries_preview: vec![],
        warnings: vec![],
    }
}

/// Safe ZIP extraction guarding against Zip Slip path traversal.
fn extract_zip_safe(zip_path: &Path, dest: &Path) -> Result<(), String> {
    let file = std::fs::File::open(zip_path).map_err(|e| format!("Failed to open zip: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Invalid zip archive: {e}"))?;
    std::fs::create_dir_all(dest).map_err(|e| format!("Failed to create extract dir: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| format!("Zip entry error: {e}"))?;
        let name = entry.name().to_string();
        if name.contains("__MACOSX") {
            continue;
        }
        let rel_path = Path::new(&name);
        let safe_rel: PathBuf = rel_path
            .components()
            .filter(|c| matches!(c, Component::Normal(_)))
            .collect();
        if safe_rel.as_os_str().is_empty() {
            continue;
        }
        let out_path = dest.join(safe_rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&out_path).map_err(|e| format!("mkdir error: {e}"))?;
        } else {
            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("mkdir error: {e}"))?;
            }
            let mut out_file =
                std::fs::File::create(&out_path).map_err(|e| format!("create file error: {e}"))?;
            let mut buf = Vec::new();
            entry.read_to_end(&mut buf).map_err(|e| format!("read zip entry error: {e}"))?;
            std::io::Write::write_all(&mut out_file, &buf).map_err(|e| format!("write error: {e}"))?;
            // Keep the executable bit, otherwise a zipped `gradlew` cannot be launched.
            #[cfg(unix)]
            if let Some(mode) = entry.unix_mode() {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&out_path, std::fs::Permissions::from_mode(mode | 0o600));
            }
        }
    }
    Ok(())
}

fn cleanup_old_staging(data_dir: &Path) {
    let staging = data_dir.join("deploy-staging");
    let Ok(read) = std::fs::read_dir(&staging) else {
        return;
    };
    let cutoff = std::time::SystemTime::now()
        .checked_sub(Duration::from_secs(24 * 3600))
        .unwrap_or(std::time::UNIX_EPOCH);
    for entry in read.flatten() {
        if let Ok(meta) = entry.metadata() {
            if let Ok(modified) = meta.modified() {
                if modified < cutoff {
                    let _ = std::fs::remove_dir_all(entry.path());
                }
            }
        }
    }
}

/// Runs a subprocess while streaming stdout & stderr live into RunnerManager, supporting cancellation.
async fn run_streaming_step(
    program: &str,
    args: &[String],
    cwd: Option<&Path>,
    runner: &RunnerManager,
    task_id: &str,
    kill_rx: &mut oneshot::Receiver<()>,
) -> Result<(bool, String), String> {
    let mut cmd = tokio_command_no_window(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    isolate_process_group(&mut cmd);
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Impossibile avviare '{program}': {e}"))?;
    let pid = child.id();
    runner.set_task_pid(task_id, pid);

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let captured = std::sync::Arc::new(std::sync::Mutex::new(String::new()));

    let r_out = runner.clone();
    let tid_out = task_id.to_string();
    let cap_out = captured.clone();
    let h_out = tokio::spawn(async move {
        if let Some(s) = stdout {
            pump_lines(s, |l| {
                let mut cap = cap_out.lock().unwrap_or_else(|e| e.into_inner());
                cap.push_str(&l);
                cap.push('\n');
                drop(cap);
                r_out.append_line(&tid_out, "stdout", l);
            })
            .await;
        }
    });

    let r_err = runner.clone();
    let tid_err = task_id.to_string();
    let cap_err = captured.clone();
    let h_err = tokio::spawn(async move {
        if let Some(s) = stderr {
            pump_lines(s, |l| {
                let mut cap = cap_err.lock().unwrap_or_else(|e| e.into_inner());
                cap.push_str(&l);
                cap.push('\n');
                drop(cap);
                r_err.append_line(&tid_err, "stderr", l);
            })
            .await;
        }
    });

    tokio::select! {
        res = child.wait() => {
            let _ = tokio::time::timeout(Duration::from_millis(600), h_out).await;
            let _ = tokio::time::timeout(Duration::from_millis(600), h_err).await;
            runner.set_task_pid(task_id, None);
            let status = res.map_err(|e| format!("Errore processo: {e}"))?;
            let text = captured.lock().unwrap_or_else(|e| e.into_inner()).clone();
            Ok((status.success(), text))
        }
        _ = &mut *kill_rx => {
            terminate_child(&mut child).await;
            runner.set_task_pid(task_id, None);
            Err("Deploy annullato dall'utente.".into())
        }
    }
}

/// Embedded lightweight static HTTP file server for testing web projects on Android via USB adb reverse.
async fn serve_static_web_on_device(
    adb: &Path,
    serial: &str,
    web_root: &Path,
    runner: &RunnerManager,
    task_id: &str,
    kill_rx: &mut oneshot::Receiver<()>,
) -> Result<String, String> {
    let serve_dir = if web_root.join("dist/index.html").exists() && !web_root.join("index.html").exists() {
        web_root.join("dist")
    } else {
        web_root.to_path_buf()
    };

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("Impossibile aprire porta locale per preview web: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();

    runner.append_line(
        task_id,
        "system",
        format!("Server statico avviato su http://127.0.0.1:{port} ({})", serve_dir.display()),
    );

    let rev_out = tokio_command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "reverse", &format!("tcp:{port}"), &format!("tcp:{port}")])
        .output()
        .await
        .map_err(|e| format!("adb reverse fallito: {e}"))?;
    if !rev_out.status.success() {
        return Err(format!(
            "adb reverse fallito: {}",
            String::from_utf8_lossy(&rev_out.stderr).trim()
        ));
    }

    let url = format!("http://localhost:{port}");
    runner.append_line(task_id, "system", format!("USB Bridge attivo: telefono:{port} → PC:{port}"));
    let _ = tokio_command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", &url])
        .output()
        .await;
    runner.append_line(
        task_id,
        "system",
        format!("Aperto {url} sul browser Android! Premi Stop nella Console quando hai finito di testare."),
    );

    let canonical_root = std::fs::canonicalize(&serve_dir).unwrap_or(serve_dir);
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                if let Ok((mut socket, _)) = accepted {
                    let root = canonical_root.clone();
                    tokio::spawn(async move {
                        let mut buf = [0u8; 4096];
                        if let Ok(n) = socket.read(&mut buf).await {
                            let req = String::from_utf8_lossy(&buf[..n]);
                            let raw_path = req
                                .lines()
                                .next()
                                .and_then(|l| l.split_whitespace().nth(1))
                                .unwrap_or("/");
                            let clean_path = raw_path.split('?').next().unwrap_or("/").trim_start_matches('/');
                            let rel = if clean_path.is_empty() { "index.html" } else { clean_path };
                            let safe_rel: PathBuf = Path::new(rel)
                                .components()
                                .filter(|c| matches!(c, Component::Normal(_)))
                                .collect();
                            let mut target = root.join(safe_rel);
                            if target.is_dir() {
                                target = target.join("index.html");
                            }
                            if let Ok(bytes) = tokio::fs::read(&target).await {
                                let mime = guess_mime(&target);
                                let header = format!(
                                    "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
                                    bytes.len()
                                );
                                let _ = socket.write_all(header.as_bytes()).await;
                                let _ = socket.write_all(&bytes).await;
                            } else {
                                let body = b"404 Not Found";
                                let header = format!(
                                    "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                    body.len()
                                );
                                let _ = socket.write_all(header.as_bytes()).await;
                                let _ = socket.write_all(body).await;
                            }
                        }
                    });
                }
            }
            _ = &mut *kill_rx => {
                let _ = tokio_command_no_window(&adb.to_string_lossy())
                    .args(["-s", serial, "reverse", "--remove", &format!("tcp:{port}")])
                    .output()
                    .await;
                runner.append_line(task_id, "system", format!("Preview server fermato e regola tcp:{port} rimossa."));
                return Ok(format!("Sessione preview web su {url} terminata."));
            }
        }
    }
}

fn guess_mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}

pub fn deploy_target(
    storage: &Storage,
    runner: &RunnerManager,
    custom_adb: &str,
    serial: String,
    target_path: String,
    options: DeployOptions,
) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let inspection = inspect_deploy_target(&target_path);
    if !inspection.exists {
        return Err(format!("Target does not exist: {target_path}"));
    }

    let device_model = {
        let m = adb_shell_quick(&adb, &serial, "getprop ro.product.model");
        if m.is_empty() { serial.clone() } else { m }
    };

    let (task_id, mut kill_rx) = runner.create_cancellable_task(
        &format!("Deploy → {device_model}"),
        &format!("deploy {}", inspection.name),
        &target_path,
    );

    let data_dir = storage.data_dir.clone();
    let storage_dir = storage.data_dir.clone();
    let runner_bg = runner.clone();
    let tid = task_id.clone();

    tokio::spawn(async move {
        cleanup_old_staging(&data_dir);
        let start = Instant::now();
        runner_bg.append_line(
            &tid,
            "system",
            format!("=== DevBoard Deploy → {} ({}) ===", device_model, serial),
        );
        runner_bg.append_line(
            &tid,
            "system",
            format!("Target: {} ({})", inspection.name, inspection.target_type),
        );

        let result = execute_deploy_flow(
            &adb,
            &serial,
            &target_path,
            &inspection,
            &options,
            &data_dir,
            &runner_bg,
            &tid,
            &mut kill_rx,
        )
        .await;

        let duration_ms = start.elapsed().as_millis() as u64;
        let st = Storage::new(storage_dir);
        let mut hist = st.load_deploy_history();

        match result {
            Ok(msg) => {
                runner_bg.append_line(&tid, "system", format!("[OK] {msg} ({duration_ms}ms)"));
                runner_bg.finish_task(&tid, "exited", Some(0));
                hist.insert(
                    0,
                    DeployHistoryEntry {
                        id: Uuid::new_v4().to_string(),
                        serial: serial.clone(),
                        device_model,
                        target_path,
                        target_type: inspection.target_type,
                        package_name: options.package_to_launch.or(inspection.detected_package),
                        status: "success".into(),
                        duration_ms,
                        message: msg,
                        timestamp: Utc::now().timestamp(),
                    },
                );
            }
            Err(err) => {
                let status = if err.contains("annullato") { "stopped" } else { "failed" };
                runner_bg.append_line(&tid, "stderr", format!("[ERROR] {err}"));
                runner_bg.finish_task(&tid, status, Some(1));
                hist.insert(
                    0,
                    DeployHistoryEntry {
                        id: Uuid::new_v4().to_string(),
                        serial: serial.clone(),
                        device_model,
                        target_path,
                        target_type: inspection.target_type,
                        package_name: options.package_to_launch.or(inspection.detected_package),
                        status: "failed".into(),
                        duration_ms,
                        message: err,
                        timestamp: Utc::now().timestamp(),
                    },
                );
            }
        }
        hist.truncate(30);
        let _ = st.save_deploy_history(&hist);
    });

    Ok(task_id)
}

fn emit_step(runner: &RunnerManager, task_id: &str, stage: &str, state: &str) {
    runner.append_line(task_id, "system", format!("[STEP:{stage}:{state}]"));
}

fn split_custom_args(raw: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for ch in raw.trim().chars() {
        match quote {
            Some(q) if ch == q => quote = None,
            Some(_) => cur.push(ch),
            None if ch == '\'' || ch == '"' => quote = Some(ch),
            None if ch.is_whitespace() => {
                if !cur.is_empty() {
                    args.push(std::mem::take(&mut cur));
                }
            }
            None => cur.push(ch),
        }
    }
    if !cur.is_empty() {
        args.push(cur);
    }
    args
}

fn detect_web_pkg_manager(dir: &Path) -> &'static str {
    if dir.join("pnpm-lock.yaml").exists() {
        if cfg!(target_os = "windows") { "pnpm.cmd" } else { "pnpm" }
    } else if dir.join("yarn.lock").exists() {
        if cfg!(target_os = "windows") { "yarn.cmd" } else { "yarn" }
    } else if dir.join("bun.lockb").exists() || dir.join("bun.lock").exists() {
        "bun"
    } else if cfg!(target_os = "windows") {
        "npm.cmd"
    } else {
        "npm"
    }
}

fn resolve_candidate_apk(
    raw: &str,
    extract_root: Option<&Path>,
    work_dir: &Path,
) -> Option<PathBuf> {
    let sel_path = Path::new(raw.trim());
    if sel_path.as_os_str().is_empty() {
        return None;
    }
    let candidates = [
        if sel_path.is_absolute() {
            Some(sel_path.to_path_buf())
        } else {
            None
        },
        extract_root.map(|er| er.join(sel_path)),
        Some(work_dir.join(sel_path)),
    ];
    candidates.into_iter().flatten().find(|c| c.is_file())
}

fn pick_best_built_apk(work_dir: &Path, build_mode: &str) -> Option<PathBuf> {
    let mode_lower = build_mode.to_lowercase();
    let mut apks: Vec<PathBuf> = WalkDir::new(work_dir)
        .max_depth(8)
        .into_iter()
        .filter_map(|e| e.ok())
        .map(|e| e.path().to_path_buf())
        .filter(|ep| {
            ep.is_file()
                && ep
                    .extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case("apk"))
        })
        .collect();
    if apks.is_empty() {
        return None;
    }
    apks.sort_by_key(|p| {
        let s = p.to_string_lossy().to_lowercase();
        let mode_match = if mode_lower == "release" {
            s.contains("release")
        } else {
            s.contains("debug")
        };
        let unsigned = s.contains("unsigned");
        (!mode_match, unsigned, s)
    });
    apks.into_iter().next()
}

#[allow(clippy::too_many_arguments)]
async fn execute_deploy_flow(
    adb: &Path,
    serial: &str,
    target_path: &str,
    inspection: &DeployTargetInspection,
    options: &DeployOptions,
    data_dir: &Path,
    runner: &RunnerManager,
    task_id: &str,
    kill_rx: &mut oneshot::Receiver<()>,
) -> Result<String, String> {
    let p = Path::new(target_path);
    emit_step(runner, task_id, "prepare", "running");

    // 1. Direct APK
    if inspection.target_type == "apk" {
        emit_step(runner, task_id, "prepare", "done");
        emit_step(runner, task_id, "build", "skipped");
        return install_apk_with_adb(
            adb,
            serial,
            p,
            inspection.detected_package.as_deref(),
            options,
            runner,
            task_id,
            kill_rx,
        )
        .await;
    }

    // 2. Determine working directory (extract if zip/apks/xapk)
    let lower_path = target_path.to_lowercase();
    let is_archive = p.is_file()
        && (lower_path.ends_with(".zip")
            || lower_path.ends_with(".apks")
            || lower_path.ends_with(".xapk"));
    let (extract_root, work_dir) = if is_archive {
        let extract_dir = data_dir
            .join("deploy-staging")
            .join(format!("job-{}", Uuid::new_v4()));
        runner.append_line(
            task_id,
            "system",
            format!("Estrazione archivio in {}...", extract_dir.display()),
        );
        if let Err(e) = extract_zip_safe(p, &extract_dir) {
            emit_step(runner, task_id, "prepare", "error");
            return Err(e);
        }
        let children: Vec<_> = std::fs::read_dir(&extract_dir)
            .map(|r| r.flatten().map(|e| e.path()).collect())
            .unwrap_or_default();
        let inner = if children.len() == 1 && children[0].is_dir() {
            children[0].clone()
        } else {
            extract_dir.clone()
        };
        (Some(extract_dir), inner)
    } else {
        (None, p.to_path_buf())
    };
    emit_step(runner, task_id, "prepare", "done");

    // 2b. Static Web Live USB Preview
    if inspection.target_type == "web_static" {
        emit_step(runner, task_id, "build", "skipped");
        emit_step(runner, task_id, "preclean", "skipped");
        emit_step(runner, task_id, "install", "running");
        let res = serve_static_web_on_device(adb, serial, &work_dir, runner, task_id, kill_rx).await;
        emit_step(runner, task_id, "launch", if res.is_ok() { "done" } else { "error" });
        return res;
    }

    // 2c. Web Project (build + live USB preview)
    if inspection.target_type == "web_project" {
        if options.build_if_needed && work_dir.join("package.json").exists() {
            emit_step(runner, task_id, "build", "running");
            let pm = detect_web_pkg_manager(&work_dir);
            let args = if let Some(custom) = options
                .custom_build_command
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let mut parts = split_custom_args(custom);
                if matches!(parts.first().map(|s| s.as_str()), Some("npm" | "pnpm" | "yarn" | "bun" | "npm.cmd" | "pnpm.cmd" | "yarn.cmd")) {
                    parts.remove(0);
                }
                parts
            } else {
                vec!["run".into(), "build".into()]
            };
            runner.append_line(task_id, "system", format!("$ {pm} {}", args.join(" ")));
            let (ok, _) =
                run_streaming_step(pm, &args, Some(&work_dir), runner, task_id, kill_rx).await?;
            if !ok {
                emit_step(runner, task_id, "build", "error");
                return Err("Build progetto web fallita.".into());
            }
            emit_step(runner, task_id, "build", "done");
        } else {
            emit_step(runner, task_id, "build", "skipped");
        }
        let preview_root = ["dist", "build", "out", "public"]
            .into_iter()
            .map(|d| work_dir.join(d))
            .find(|d| d.join("index.html").is_file())
            .unwrap_or_else(|| work_dir.clone());
        emit_step(runner, task_id, "preclean", "skipped");
        emit_step(runner, task_id, "install", "running");
        let res =
            serve_static_web_on_device(adb, serial, &preview_root, runner, task_id, kill_rx).await;
        emit_step(runner, task_id, "launch", if res.is_ok() { "done" } else { "error" });
        return res;
    }

    // 3. Collect extracted / existing APKs
    let mut found_apks = Vec::new();
    for entry in WalkDir::new(&work_dir)
        .max_depth(6)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        let ep = entry.path();
        if ep.is_file() {
            if let Some(ext) = ep.extension().and_then(|e| e.to_str()) {
                if ext.eq_ignore_ascii_case("apk") {
                    found_apks.push(ep.to_path_buf());
                }
            }
        }
    }

    // 3a. Multi-select APKs from UI checkboxes
    if !options.selected_apks.is_empty() {
        let resolved: Vec<PathBuf> = options
            .selected_apks
            .iter()
            .filter_map(|raw| resolve_candidate_apk(raw, extract_root.as_deref(), &work_dir))
            .collect();
        if resolved.len() >= 2 {
            emit_step(runner, task_id, "build", "skipped");
            return install_multiple_apks_with_adb(
                adb,
                serial,
                &resolved,
                inspection.detected_package.as_deref(),
                options,
                runner,
                task_id,
                kill_rx,
            )
            .await;
        } else if let Some(single) = resolved.into_iter().next() {
            emit_step(runner, task_id, "build", "skipped");
            return install_apk_with_adb(
                adb,
                serial,
                &single,
                inspection.detected_package.as_deref(),
                options,
                runner,
                task_id,
                kill_rx,
            )
            .await;
        }
    }

    // 3b. Split APK bundle (install-multiple)
    if inspection.target_type == "split_apks" && found_apks.len() >= 2 {
        emit_step(runner, task_id, "build", "skipped");
        return install_multiple_apks_with_adb(
            adb,
            serial,
            &found_apks,
            inspection.detected_package.as_deref(),
            options,
            runner,
            task_id,
            kill_rx,
        )
        .await;
    }

    // 3c. Single explicitly selected APK
    if let Some(sel) = &options.selected_apk {
        if let Some(resolved) = resolve_candidate_apk(sel, extract_root.as_deref(), &work_dir) {
            emit_step(runner, task_id, "build", "skipped");
            return install_apk_with_adb(
                adb,
                serial,
                &resolved,
                inspection.detected_package.as_deref(),
                options,
                runner,
                task_id,
                kill_rx,
            )
            .await;
        }
    }

    if !found_apks.is_empty()
        && (!options.build_if_needed || inspection.target_type == "zip_with_apks")
    {
        emit_step(runner, task_id, "build", "skipped");
        return install_apk_with_adb(
            adb,
            serial,
            &found_apks[0],
            inspection.detected_package.as_deref(),
            options,
            runner,
            task_id,
            kill_rx,
        )
        .await;
    }

    // 4. Build Flutter or Gradle project if needed (streaming live!)
    let mode_release = options.build_mode.eq_ignore_ascii_case("release");
    if inspection.target_type == "flutter" || work_dir.join("pubspec.yaml").exists() {
        let flutter_bin = if cfg!(target_os = "windows") {
            "flutter.bat"
        } else {
            "flutter"
        };
        let args = if let Some(custom) = options
            .custom_build_command
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let mut parts = split_custom_args(custom);
            if matches!(
                parts.first().map(|s| s.to_lowercase()).as_deref(),
                Some("flutter" | "flutter.bat")
            ) {
                parts.remove(0);
            }
            parts
        } else {
            vec![
                "build".into(),
                "apk".into(),
                if mode_release { "--release" } else { "--debug" }.into(),
            ]
        };
        emit_step(runner, task_id, "build", "running");
        runner.append_line(task_id, "system", format!("$ flutter {}", args.join(" ")));
        let (ok, _) =
            run_streaming_step(flutter_bin, &args, Some(&work_dir), runner, task_id, kill_rx)
                .await?;
        if !ok {
            emit_step(runner, task_id, "build", "error");
            return Err("Build Flutter fallita.".into());
        }
        emit_step(runner, task_id, "build", "done");
        let preferred = if mode_release {
            work_dir.join("build/app/outputs/flutter-apk/app-release.apk")
        } else {
            work_dir.join("build/app/outputs/flutter-apk/app-debug.apk")
        };
        let apk = if preferred.is_file() {
            Some(preferred)
        } else {
            pick_best_built_apk(&work_dir, &options.build_mode)
        };
        if let Some(apk_path) = apk {
            return install_apk_with_adb(
                adb,
                serial,
                &apk_path,
                inspection.detected_package.as_deref(),
                options,
                runner,
                task_id,
                kill_rx,
            )
            .await;
        }
        return Err("Build Flutter completata ma nessun APK trovato in output.".into());
    }

    if inspection.target_type == "gradle_android"
        || work_dir.join("gradlew").exists()
        || work_dir.join("gradlew.bat").exists()
    {
        let gradlew = if cfg!(target_os = "windows") {
            work_dir.join("gradlew.bat")
        } else {
            work_dir.join("gradlew")
        };
        if gradlew.exists() {
            let args = if let Some(custom) = options
                .custom_build_command
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let mut parts = split_custom_args(custom);
                if matches!(
                    parts.first().map(|s| s.to_lowercase()).as_deref(),
                    Some("gradlew" | "./gradlew" | "gradlew.bat" | ".\\gradlew.bat")
                ) {
                    parts.remove(0);
                }
                parts
            } else {
                vec![if mode_release {
                    "assembleRelease".into()
                } else {
                    "assembleDebug".into()
                }]
            };
            emit_step(runner, task_id, "build", "running");
            runner.append_line(task_id, "system", format!("$ gradlew {}", args.join(" ")));
            let (ok, _) = run_streaming_step(
                &gradlew.to_string_lossy(),
                &args,
                Some(&work_dir),
                runner,
                task_id,
                kill_rx,
            )
            .await?;
            if !ok {
                emit_step(runner, task_id, "build", "error");
                return Err("Build Gradle fallita.".into());
            }
            emit_step(runner, task_id, "build", "done");
            if let Some(apk_path) = pick_best_built_apk(&work_dir, &options.build_mode) {
                return install_apk_with_adb(
                    adb,
                    serial,
                    &apk_path,
                    inspection.detected_package.as_deref(),
                    options,
                    runner,
                    task_id,
                    kill_rx,
                )
                .await;
            }
            return Err("Build completata ma nessun APK trovato in output.".into());
        }
    }

    if !found_apks.is_empty() {
        emit_step(runner, task_id, "build", "skipped");
        return install_apk_with_adb(
            adb,
            serial,
            &found_apks[0],
            inspection.detected_package.as_deref(),
            options,
            runner,
            task_id,
            kill_rx,
        )
        .await;
    }

    Err("Nessun file APK o progetto Android compilabile trovato nel target.".into())
}

async fn run_preclean_if_needed(
    adb: &Path,
    serial: &str,
    pkg: Option<&str>,
    options: &DeployOptions,
    runner: &RunnerManager,
    task_id: &str,
    kill_rx: &mut oneshot::Receiver<()>,
) -> Result<(), String> {
    if !options.uninstall_first && !options.clear_data_before {
        emit_step(runner, task_id, "preclean", "skipped");
        return Ok(());
    }
    let Some(p) = pkg.map(str::trim).filter(|s| !s.is_empty()) else {
        runner.append_line(
            task_id,
            "system",
            "Pre-pulizia saltata: package ID non rilevato.".into(),
        );
        emit_step(runner, task_id, "preclean", "skipped");
        return Ok(());
    };

    emit_step(runner, task_id, "preclean", "running");
    if options.uninstall_first {
        let args = vec!["-s".into(), serial.into(), "uninstall".into(), p.into()];
        runner.append_line(task_id, "system", format!("$ adb {}", args.join(" ")));
        let (ok, _) =
            run_streaming_step(&adb.to_string_lossy(), &args, None, runner, task_id, kill_rx)
                .await?;
        if !ok {
            runner.append_line(
                task_id,
                "system",
                format!("Nota: {p} non era installato o rimozione saltata."),
            );
        }
    } else if options.clear_data_before {
        let args = vec![
            "-s".into(),
            serial.into(),
            "shell".into(),
            "pm".into(),
            "clear".into(),
            p.into(),
        ];
        runner.append_line(task_id, "system", format!("$ adb {}", args.join(" ")));
        let (ok, _) =
            run_streaming_step(&adb.to_string_lossy(), &args, None, runner, task_id, kill_rx)
                .await?;
        if !ok {
            runner.append_line(
                task_id,
                "system",
                format!("Nota: pm clear su {p} saltato (app non presente?)."),
            );
        }
    }
    emit_step(runner, task_id, "preclean", "done");
    Ok(())
}

async fn maybe_launch_package(
    adb: &Path,
    serial: &str,
    pkg: Option<&str>,
    options: &DeployOptions,
    runner: &RunnerManager,
    task_id: &str,
) {
    if !options.auto_launch {
        emit_step(runner, task_id, "launch", "skipped");
        return;
    }
    let Some(p) = pkg.map(str::trim).filter(|s| !s.is_empty()) else {
        emit_step(runner, task_id, "launch", "skipped");
        return;
    };

    emit_step(runner, task_id, "launch", "running");
    let custom_activity = options
        .launch_activity
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let mut launched = false;
    if let Some(act) = custom_activity {
        let component = if act.contains('/') {
            act.to_string()
        } else {
            format!("{p}/{act}")
        };
        runner.append_line(task_id, "system", format!("Avvio activity {component}..."));
        if let Ok(o) = tokio_command_no_window(&adb.to_string_lossy())
            .args(["-s", serial, "shell", "am", "start", "-n", &component])
            .output()
            .await
        {
            let combined = format!(
                "{}{}",
                String::from_utf8_lossy(&o.stdout),
                String::from_utf8_lossy(&o.stderr)
            );
            launched = o.status.success() && !combined.contains("Error:");
        }
    }

    if !launched {
        runner.append_line(task_id, "system", format!("Avvio app {p}..."));
        let _ = tokio_command_no_window(&adb.to_string_lossy())
            .args([
                "-s",
                serial,
                "shell",
                "monkey",
                "-p",
                p,
                "-c",
                "android.intent.category.LAUNCHER",
                "1",
            ])
            .output()
            .await;
    }
    emit_step(runner, task_id, "launch", "done");
}

#[allow(clippy::too_many_arguments)]
async fn install_apk_with_adb(
    adb: &Path,
    serial: &str,
    apk: &Path,
    detected_pkg: Option<&str>,
    options: &DeployOptions,
    runner: &RunnerManager,
    task_id: &str,
    kill_rx: &mut oneshot::Receiver<()>,
) -> Result<String, String> {
    let pkg = options
        .package_to_launch
        .clone()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| detected_pkg.map(String::from))
        .or_else(|| detect_package_from_apk(apk));

    run_preclean_if_needed(adb, serial, pkg.as_deref(), options, runner, task_id, kill_rx).await?;

    let mut args = vec!["-s".to_string(), serial.to_string(), "install".to_string()];
    if options.reinstall {
        args.push("-r".into());
    }
    if options.allow_downgrade {
        args.push("-d".into());
    }
    if options.grant_permissions {
        args.push("-g".into());
    }
    if options.allow_test_only {
        args.push("-t".into());
    }
    args.push(apk.to_string_lossy().to_string());

    emit_step(runner, task_id, "install", "running");
    runner.append_line(task_id, "system", format!("$ adb {}", args.join(" ")));
    let (ok, combined) =
        run_streaming_step(&adb.to_string_lossy(), &args, None, runner, task_id, kill_rx).await?;

    if !ok || !combined.contains("Success") {
        emit_step(runner, task_id, "install", "error");
        let diag = diagnose_adb_install_error(&combined);
        let msg = if diag.is_empty() {
            format!("Installazione APK fallita: {}", combined.trim())
        } else {
            format!("Installazione APK fallita: {}\n[DIAG] {diag}", combined.trim())
        };
        return Err(msg);
    }

    emit_step(runner, task_id, "install", "done");
    maybe_launch_package(adb, serial, pkg.as_deref(), options, runner, task_id).await;

    Ok(format!(
        "Installato {} su {}",
        apk.file_name().and_then(|n| n.to_str()).unwrap_or("app.apk"),
        serial
    ))
}

#[allow(clippy::too_many_arguments)]
async fn install_multiple_apks_with_adb(
    adb: &Path,
    serial: &str,
    apks: &[PathBuf],
    detected_pkg: Option<&str>,
    options: &DeployOptions,
    runner: &RunnerManager,
    task_id: &str,
    kill_rx: &mut oneshot::Receiver<()>,
) -> Result<String, String> {
    let pkg = options
        .package_to_launch
        .clone()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| detected_pkg.map(String::from))
        .or_else(|| {
            apks.iter()
                .find(|a| {
                    a.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.eq_ignore_ascii_case("base.apk"))
                })
                .or_else(|| apks.first())
                .and_then(|a| detect_package_from_apk(a))
        });

    run_preclean_if_needed(adb, serial, pkg.as_deref(), options, runner, task_id, kill_rx).await?;

    let mut args = vec![
        "-s".to_string(),
        serial.to_string(),
        "install-multiple".to_string(),
    ];
    if options.reinstall {
        args.push("-r".into());
    }
    if options.allow_downgrade {
        args.push("-d".into());
    }
    if options.grant_permissions {
        args.push("-g".into());
    }
    if options.allow_test_only {
        args.push("-t".into());
    }
    for apk in apks {
        args.push(apk.to_string_lossy().to_string());
    }

    emit_step(runner, task_id, "install", "running");
    runner.append_line(
        task_id,
        "system",
        format!("$ adb install-multiple ({} APK)", apks.len()),
    );
    let (ok, combined) =
        run_streaming_step(&adb.to_string_lossy(), &args, None, runner, task_id, kill_rx).await?;
    if !ok || !combined.contains("Success") {
        emit_step(runner, task_id, "install", "error");
        let diag = diagnose_adb_install_error(&combined);
        let msg = if diag.is_empty() {
            format!("Installazione Split-APK fallita: {}", combined.trim())
        } else {
            format!(
                "Installazione Split-APK fallita: {}\n[DIAG] {diag}",
                combined.trim()
            )
        };
        return Err(msg);
    }

    emit_step(runner, task_id, "install", "done");
    maybe_launch_package(adb, serial, pkg.as_deref(), options, runner, task_id).await;
    Ok(format!("Installati {} split APK su {serial}", apks.len()))
}

pub fn list_reverse_ports(custom_adb: &str, serial: &str) -> Result<Vec<ReversePortRule>, String> {
    let adb = require_adb(custom_adb)?;
    let out = command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "reverse", "--list"])
        .output()
        .map_err(|e| format!("Failed to list reverse ports: {e}"))?;
    let txt = String::from_utf8_lossy(&out.stdout);
    Ok(parse_reverse_list(&txt))
}

pub(crate) fn parse_reverse_list(output: &str) -> Vec<ReversePortRule> {
    let mut rules = Vec::new();
    for line in output.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() >= 3 {
            let device_spec = cols[1];
            let host_spec = cols[2];
            if let (Some((proto, dp)), Some((_, hp))) =
                (device_spec.split_once(':'), host_spec.split_once(':'))
            {
                if let (Ok(device_port), Ok(host_port)) = (dp.parse::<u16>(), hp.parse::<u16>()) {
                    rules.push(ReversePortRule {
                        raw: line.trim().to_string(),
                        device_port,
                        host_port,
                        protocol: proto.to_string(),
                    });
                }
            }
        }
    }
    rules
}

pub fn add_reverse_port(
    custom_adb: &str,
    serial: &str,
    device_port: u16,
    host_port: u16,
) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let out = command_no_window(&adb.to_string_lossy())
        .args([
            "-s",
            serial,
            "reverse",
            &format!("tcp:{device_port}"),
            &format!("tcp:{host_port}"),
        ])
        .output()
        .map_err(|e| format!("Failed to add adb reverse: {e}"))?;
    if out.status.success() {
        Ok(format!("USB bridge attivo: telefono:{device_port} → PC:{host_port}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn remove_reverse_port(
    custom_adb: &str,
    serial: &str,
    device_port: u16,
) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let out = command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "reverse", "--remove", &format!("tcp:{device_port}")])
        .output()
        .map_err(|e| format!("Failed to remove adb reverse: {e}"))?;
    if out.status.success() {
        Ok(format!("Rimossa regola reverse tcp:{device_port}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn remove_all_reverse_ports(custom_adb: &str, serial: &str) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let out = command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "reverse", "--remove-all"])
        .output()
        .map_err(|e| format!("Failed to clear adb reverse rules: {e}"))?;
    if out.status.success() {
        Ok("Tutte le regole adb reverse rimosse.".into())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn get_logcat(
    custom_adb: &str,
    serial: &str,
    level: &str,
    search: &str,
    lines: usize,
) -> Result<Vec<String>, String> {
    let adb = require_adb(custom_adb)?;
    let lvl_spec = match level.to_uppercase().as_str() {
        "V" | "D" | "I" | "W" | "E" | "F" => format!("*:{}", level.to_uppercase()),
        _ => "*:V".to_string(),
    };
    let count = lines.clamp(20, 1500).to_string();
    let out = command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "logcat", "-d", "-t", &count, "-v", "time", &lvl_spec])
        .output()
        .map_err(|e| format!("Failed to read logcat: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let query = search.to_lowercase();
    let result: Vec<String> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| query.is_empty() || l.to_lowercase().contains(&query))
        .map(String::from)
        .collect();
    Ok(result)
}

pub fn clear_logcat(custom_adb: &str, serial: &str) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let out = command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "logcat", "-c"])
        .output()
        .map_err(|e| format!("Failed to clear logcat: {e}"))?;
    if out.status.success() {
        Ok("Buffer logcat pulito.".into())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn list_packages(
    custom_adb: &str,
    serial: &str,
    third_party_only: bool,
) -> Result<Vec<String>, String> {
    let adb = require_adb(custom_adb)?;
    let mut args = vec!["-s", serial, "shell", "pm", "list", "packages"];
    if third_party_only {
        args.push("-3");
    }
    let out = command_no_window(&adb.to_string_lossy())
        .args(&args)
        .output()
        .map_err(|e| format!("Failed to list packages: {e}"))?;
    let mut pkgs: Vec<String> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| l.trim().strip_prefix("package:").map(String::from))
        .collect();
    pkgs.sort();
    Ok(pkgs)
}

pub fn package_action(
    custom_adb: &str,
    serial: &str,
    package: &str,
    action: &str,
) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let args: Vec<&str> = match action {
        "launch" => vec![
            "-s", serial, "shell", "monkey", "-p", package, "-c",
            "android.intent.category.LAUNCHER", "1",
        ],
        "stop" => vec!["-s", serial, "shell", "am", "force-stop", package],
        "clear" => vec!["-s", serial, "shell", "pm", "clear", package],
        "uninstall" => vec!["-s", serial, "uninstall", package],
        _ => return Err(format!("Unsupported package action: {action}")),
    };
    let out = command_no_window(&adb.to_string_lossy())
        .args(&args)
        .output()
        .map_err(|e| format!("ADB command failed: {e}"))?;
    let msg = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    if out.status.success() {
        Ok(if msg.is_empty() { format!("Azione '{action}' eseguita su {package}") } else { msg })
    } else {
        Err(msg)
    }
}

pub fn take_screenshot(
    storage: &Storage,
    custom_adb: &str,
    serial: &str,
) -> Result<ScreenshotResult, String> {
    let adb = require_adb(custom_adb)?;
    let out = command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "exec-out", "screencap", "-p"])
        .output()
        .map_err(|e| format!("Failed to capture screenshot: {e}"))?;
    if !out.status.success() || out.stdout.is_empty() {
        return Err(format!(
            "Screenshot fallito: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let ts = Utc::now().timestamp();
    let safe_serial = serial.replace([':', '/', '\\'], "_");
    let filename = format!("screenshot_{safe_serial}_{ts}.png");
    let save_path = storage.screenshots_dir().join(&filename);
    std::fs::write(&save_path, &out.stdout).map_err(|e| format!("Save screenshot error: {e}"))?;

    let b64 = base64::engine::general_purpose::STANDARD.encode(&out.stdout);
    Ok(ScreenshotResult {
        saved_path: save_path.to_string_lossy().to_string(),
        data_url: format!("data:image/png;base64,{b64}"),
        size_bytes: out.stdout.len(),
        timestamp: ts,
    })
}

pub fn open_url_on_device(custom_adb: &str, serial: &str, url: &str) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let safe_url = format!("'{}'", url.replace('\'', "'\\''"));
    let out = command_no_window(&adb.to_string_lossy())
        .args([
            "-s", serial, "shell", "am", "start", "-a",
            "android.intent.action.VIEW", "-d", &safe_url,
        ])
        .output()
        .map_err(|e| format!("Failed to open URL on device: {e}"))?;
    if out.status.success() {
        Ok(format!("URL aperto su {serial}: {url}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

/// Safely escapes text for Android `input text` via adb shell without allowing shell injection.
pub(crate) fn escape_adb_input_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len() * 2);
    for ch in text.chars() {
        match ch {
            ' ' => out.push_str("%s"),
            '\\' | '"' | '\'' | '&' | ';' | '|' | '$' | '`' | '(' | ')' | '<' | '>' | '?' | '*' | '~' | '!' | '#' => {
                out.push('\\');
                out.push(ch);
            }
            '\n' | '\r' => {}
            _ => out.push(ch),
        }
    }
    out
}

pub fn input_text_on_device(custom_adb: &str, serial: &str, text: &str) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let escaped = escape_adb_input_text(text);
    let out = command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "shell", "input", "text", &escaped])
        .output()
        .map_err(|e| format!("Failed to send text input: {e}"))?;
    if out.status.success() {
        Ok("Testo inviato al dispositivo.".into())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn send_keyevent(custom_adb: &str, serial: &str, keycode: &str) -> Result<String, String> {
    const ALLOWED: &[&str] = &[
        "KEYCODE_HOME",
        "KEYCODE_BACK",
        "KEYCODE_APP_SWITCH",
        "KEYCODE_POWER",
        "KEYCODE_WAKEUP",
        "KEYCODE_SLEEP",
        "KEYCODE_VOLUME_UP",
        "KEYCODE_VOLUME_DOWN",
        "KEYCODE_ENTER",
    ];
    if !ALLOWED.contains(&keycode) {
        return Err(format!("Keycode non consentito: {keycode}"));
    }
    let adb = require_adb(custom_adb)?;
    let out = command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "shell", "input", "keyevent", keycode])
        .output()
        .map_err(|e| format!("Failed to send keyevent: {e}"))?;
    if out.status.success() {
        Ok(format!("Inviato {keycode}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn push_file_to_device(
    custom_adb: &str,
    serial: &str,
    local_path: &str,
    remote_dir: &str,
) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let p = Path::new(local_path.trim());
    if !p.exists() {
        return Err(format!("File locale non trovato: {local_path}"));
    }
    let dest = if remote_dir.trim().is_empty() {
        "/sdcard/Download/"
    } else {
        remote_dir.trim()
    };
    let out = command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "push", &p.to_string_lossy(), dest])
        .output()
        .map_err(|e| format!("adb push fallito: {e}"))?;
    let msg = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    if out.status.success() {
        Ok(if msg.is_empty() { format!("File inviato in {dest}") } else { msg })
    } else {
        Err(msg)
    }
}

pub fn enable_wifi_adb(custom_adb: &str, serial: &str, port: u16) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let out = command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "tcpip", &port.to_string()])
        .output()
        .map_err(|e| format!("Failed to enable tcpip: {e}"))?;
    if out.status.success() {
        Ok(format!("ADB Wi-Fi abilitato sulla porta {port}. Ora puoi scollegare il cavo e connetterti via IP:{port}."))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn connect_wifi_adb(custom_adb: &str, ip_port: &str) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let target = if ip_port.contains(':') {
        ip_port.trim().to_string()
    } else {
        format!("{}:5555", ip_port.trim())
    };
    let out = command_no_window(&adb.to_string_lossy())
        .args(["connect", &target])
        .output()
        .map_err(|e| format!("Failed to connect Wi-Fi ADB: {e}"))?;
    let msg = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    if out.status.success() && !msg.contains("cannot connect") && !msg.contains("failed") {
        Ok(msg)
    } else {
        Err(msg)
    }
}

pub fn run_adb_shell(custom_adb: &str, serial: &str, command: &str) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let out = command_no_window(&adb.to_string_lossy())
        .args(["-s", serial, "shell", command])
        .output()
        .map_err(|e| format!("Failed to run adb shell: {e}"))?;
    let combined = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    Ok(combined)
}

pub fn reboot_device(custom_adb: &str, serial: &str, mode: &str) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let mut args = vec!["-s", serial, "reboot"];
    if matches!(mode, "bootloader" | "recovery") {
        args.push(mode);
    }
    let out = command_no_window(&adb.to_string_lossy())
        .args(&args)
        .output()
        .map_err(|e| format!("Failed to reboot device: {e}"))?;
    if out.status.success() {
        Ok(format!("Riavvio dispositivo ({}) avviato.", if mode.is_empty() { "system" } else { mode }))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_adb_devices_list() {
        let sample = r#"List of devices attached
R5CT30ABCDE            device usb:1-2 product:dm3q model:SM_S918B device:dm3q transport_id:4
192.168.1.44:5555      unauthorized transport_id:5
emulator-5554          device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 transport_id:6
"#;
        let devs = parse_adb_devices(sample);
        assert_eq!(devs.len(), 3);
        assert_eq!(devs[0].serial, "R5CT30ABCDE");
        assert_eq!(devs[0].model, "SM S918B");
        assert_eq!(devs[0].transport, "usb");
        assert_eq!(devs[1].state, "unauthorized");
        assert_eq!(devs[1].transport, "wifi");
        assert_eq!(devs[2].transport, "emulator");
    }

    #[test]
    fn parses_battery_and_reverse() {
        let bat = "  level: 84\n  status: 2\n  temperature: 315\n";
        assert_eq!(parse_battery_dump(bat), (Some(84), true, Some(31.5)));

        let rev = "UsbFfs tcp:3000 tcp:3000\nUsbFfs tcp:8080 tcp:47890\n";
        let rules = parse_reverse_list(rev);
        assert_eq!(rules.len(), 2);
        assert_eq!(rules[1].device_port, 8080);
        assert_eq!(rules[1].host_port, 47890);
    }

    #[test]
    fn escapes_adb_input_text_safely() {
        assert_eq!(
            escape_adb_input_text("https://a.it?x=1&y=2;rm -rf"),
            r"https://a.it\?x=1\&y=2\;rm%s-rf"
        );
    }

    #[test]
    fn inspects_web_static_and_gradle_package() {
        let base = std::env::temp_dir().join(format!("devboard-dev-test-{}", Uuid::new_v4()));
        let web_dir = base.join("web");
        std::fs::create_dir_all(&web_dir).unwrap();
        std::fs::write(web_dir.join("index.html"), "<h1>ok</h1>").unwrap();
        let web_res = inspect_deploy_target(&web_dir.to_string_lossy());
        assert_eq!(web_res.target_type, "web_static");
        assert!(web_res.exists);

        let gradle_dir = base.join("android-app");
        std::fs::create_dir_all(gradle_dir.join("app")).unwrap();
        std::fs::write(gradle_dir.join("settings.gradle.kts"), "rootProject.name = \"demo\"").unwrap();
        std::fs::write(
            gradle_dir.join("app/build.gradle.kts"),
            "android { defaultConfig { applicationId = \"dev.devboard.demo\" } }",
        )
        .unwrap();
        let gradle_res = inspect_deploy_target(&gradle_dir.to_string_lossy());
        assert_eq!(gradle_res.target_type, "gradle_android");
        assert_eq!(gradle_res.detected_package.as_deref(), Some("dev.devboard.demo"));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn parses_aapt2_badging_metadata() {
        let sample = r#"package: name='dev.devboard.sample' versionCode='42' versionName='2.1.0' compileSdkVersion='35'
sdkVersion:'24'
targetSdkVersion:'34'
application-label:'DevBoard Demo'
application-debuggable
launchable-activity: name='dev.devboard.sample.MainActivity' label='' icon=''
uses-permission: name='android.permission.INTERNET'
uses-permission: name='android.permission.CAMERA'
uses-permission: name='android.permission.ACCESS_FINE_LOCATION'
native-code: 'arm64-v8a' 'armeabi-v7a'
"#;
        let mut meta = ApkMetadata::default();
        parse_aapt2_badging(sample, &mut meta);
        assert_eq!(meta.package_name.as_deref(), Some("dev.devboard.sample"));
        assert_eq!(meta.version_code.as_deref(), Some("42"));
        assert_eq!(meta.version_name.as_deref(), Some("2.1.0"));
        assert_eq!(meta.min_sdk, Some(24));
        assert_eq!(meta.target_sdk, Some(34));
        assert_eq!(meta.app_label.as_deref(), Some("DevBoard Demo"));
        assert_eq!(meta.launchable_activity.as_deref(), Some("dev.devboard.sample.MainActivity"));
        assert_eq!(meta.is_debuggable, Some(true));
        assert_eq!(meta.permissions.len(), 3);
        assert_eq!(meta.dangerous_permissions.len(), 2);
        assert_eq!(meta.native_abis, vec!["arm64-v8a", "armeabi-v7a"]);
    }

    #[test]
    fn inspects_synthetic_apk_zip_structure() {
        use std::io::Write;
        let apk_path = std::env::temp_dir().join(format!("devboard-apk-test-{}.apk", Uuid::new_v4()));
        {
            let file = std::fs::File::create(&apk_path).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            let opts = zip::write::SimpleFileOptions::default();
            zip.start_file("classes.dex", opts).unwrap();
            zip.write_all(b"dex\n035").unwrap();
            zip.start_file("classes2.dex", opts).unwrap();
            zip.write_all(b"dex\n035").unwrap();
            zip.start_file("resources.arsc", opts).unwrap();
            zip.write_all(b"arsc").unwrap();
            zip.start_file("lib/arm64-v8a/libapp.so", opts).unwrap();
            zip.write_all(b"so").unwrap();
            zip.start_file("lib/armeabi-v7a/libapp.so", opts).unwrap();
            zip.write_all(b"so").unwrap();
            zip.start_file("META-INF/CERT.RSA", opts).unwrap();
            zip.write_all(b"cert").unwrap();
            zip.finish().unwrap();
        }
        let meta = inspect_apk_zip_structure(&apk_path);
        assert_eq!(meta.dex_count, 2);
        assert!(meta.has_resources);
        assert_eq!(meta.native_abis, vec!["arm64-v8a", "armeabi-v7a"]);
        assert!(meta.signing_schemes.iter().any(|s| s.contains("v1")));
        let _ = std::fs::remove_file(&apk_path);
    }

    #[test]
    fn diagnoses_adb_install_errors() {
        assert!(diagnose_adb_install_error("Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE]").contains("Disinstalla prima"));
        assert!(diagnose_adb_install_error("Failure [INSTALL_FAILED_VERSION_DOWNGRADE]").contains("-d"));
        assert!(diagnose_adb_install_error("Failure [INSTALL_FAILED_TEST_ONLY]").contains("-t"));
        assert!(diagnose_adb_install_error("Failure [INSTALL_FAILED_NO_MATCHING_ABIS]").contains("ABI"));
        assert!(diagnose_adb_install_error("Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]").contains("Spazio"));
        assert!(diagnose_adb_install_error("Failure [INSTALL_PARSE_FAILED_NO_CERTIFICATES]").contains("non firmato"));
        assert!(diagnose_adb_install_error("Failure [INSTALL_FAILED_OLDER_SDK]").contains("minSdk"));
        assert!(diagnose_adb_install_error("Unknown failure").is_empty());
    }

    #[test]
    fn evaluates_device_compatibility() {
        let inspection = DeployTargetInspection {
            path: "/tmp/demo.apk".into(),
            exists: true,
            target_type: "apk".into(),
            name: "demo.apk".into(),
            size_bytes: 1024,
            apks_found: vec![],
            detected_package: Some("dev.devboard.demo".into()),
            recommended_action: "".into(),
            summary: "".into(),
            apk_meta: Some(ApkMetadata {
                package_name: Some("dev.devboard.demo".into()),
                version_name: Some("1.0.0".into()),
                version_code: Some("10".into()),
                min_sdk: Some(29),
                native_abis: vec!["x86_64".into()],
                ..Default::default()
            }),
            apk_items: vec![],
            project_meta: None,
            archive_entries_preview: vec![],
            warnings: vec![],
        };
        let chk = evaluate_compatibility(
            &inspection,
            Some(28),
            "arm64-v8a",
            Some("2.0.0".into()),
            Some("20".into()),
        );
        assert!(!chk.compatible);
        assert!(chk.is_already_installed);
        assert!(chk.is_downgrade);
        assert_eq!(chk.issues.len(), 2);
        assert!(!chk.warnings.is_empty());
    }
}
