use crate::os::{command_no_window, find_executable, tokio_command_no_window};
use crate::runner::RunnerManager;
use crate::storage::{DeployHistoryEntry, Storage};
use base64::Engine;
use chrono::Utc;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::time::Instant;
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeployTargetInspection {
    pub path: String,
    pub exists: bool,
    pub target_type: String, // "apk" | "zip_with_apks" | "gradle_android" | "flutter" | "web_static" | "web_project" | "unknown"
    pub name: String,
    pub size_bytes: u64,
    pub apks_found: Vec<String>,
    pub recommended_action: String,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeployOptions {
    pub reinstall: bool,
    pub allow_downgrade: bool,
    pub grant_permissions: bool,
    pub selected_apk: Option<String>,
    pub package_to_launch: Option<String>,
    pub build_if_needed: bool,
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
            // 2 = charging, 5 = full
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
            recommended_action: "Percorso non trovato".into(),
            summary: "Il file o la cartella specificata non esiste.".into(),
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
            return DeployTargetInspection {
                path: raw_path.into(),
                exists: true,
                target_type: "apk".into(),
                name,
                size_bytes,
                apks_found: vec![raw_path.into()],
                recommended_action: "Installazione diretta via adb install".into(),
                summary: "Pacchetto Android pronto per il deploy USB.".into(),
            };
        }

        if ext == "zip" {
            let mut apks = Vec::new();
            let mut has_gradle = false;
            let mut has_flutter = false;
            let mut has_index_html = false;

            if let Ok(file) = std::fs::File::open(p) {
                if let Ok(mut archive) = zip::ZipArchive::new(file) {
                    for i in 0..archive.len() {
                        if let Ok(entry) = archive.by_index(i) {
                            let ename = entry.name().to_string();
                            let lower = ename.to_lowercase();
                            if lower.ends_with(".apk") && !ename.contains("__MACOSX") {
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
                return DeployTargetInspection {
                    path: raw_path.into(),
                    exists: true,
                    target_type: "zip_with_apks".into(),
                    name,
                    size_bytes,
                    summary: if apks.len() == 1 {
                        "Archivio ZIP con 1 file APK rilevato.".into()
                    } else {
                        format!("Archivio ZIP con {} file APK rilevati.", apks.len())
                    },
                    apks_found: apks,
                    recommended_action: "Estrazione sicura e installazione APK via USB".into(),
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
                    recommended_action: "Estrai, compila flutter build apk --debug e installa".into(),
                    summary: "Archivio contenente progetto Flutter.".into(),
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
                    recommended_action: "Estrai, compila gradlew assembleDebug e installa".into(),
                    summary: "Archivio contenente progetto Android Gradle.".into(),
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
                    recommended_action: "Estrai, avvia server HTTP locale + adb reverse + apri sul telefono".into(),
                    summary: "Archivio web statico rilevato (index.html).".into(),
                };
            }
            return DeployTargetInspection {
                path: raw_path.into(),
                exists: true,
                target_type: "unknown".into(),
                name,
                size_bytes,
                apks_found: vec![],
                recommended_action: "Estrai e ispeziona manualmente".into(),
                summary: "Nessun APK, Gradle, Flutter o index.html rilevato nello ZIP.".into(),
            };
        }
    }

    // Directory inspection
    let mut apks_found = Vec::new();
    for entry in WalkDir::new(p).max_depth(6).into_iter().filter_map(|e| e.ok()) {
        let ep = entry.path();
        if ep.is_file() {
            if let Some(ext) = ep.extension().and_then(|e| e.to_str()) {
                if ext.eq_ignore_ascii_case("apk") {
                    apks_found.push(ep.to_string_lossy().to_string());
                }
            }
        }
    }

    if !apks_found.is_empty() && !p.join("pubspec.yaml").exists() && !p.join("gradlew").exists() {
        return DeployTargetInspection {
            path: raw_path.into(),
            exists: true,
            target_type: "zip_with_apks".into(),
            name,
            size_bytes: 0,
            summary: format!("Cartella con {} file APK pronti.", apks_found.len()),
            apks_found,
            recommended_action: "Installa APK selezionato via adb install".into(),
        };
    }

    if p.join("pubspec.yaml").exists() {
        return DeployTargetInspection {
            path: raw_path.into(),
            exists: true,
            target_type: "flutter".into(),
            name,
            size_bytes: 0,
            summary: if apks_found.is_empty() {
                "Progetto Flutter rilevato (build debug necessaria).".into()
            } else {
                format!("Progetto Flutter rilevato ({} APK esistenti).", apks_found.len())
            },
            apks_found,
            recommended_action: "Build APK Flutter (se assente) e installazione USB".into(),
        };
    }

    if p.join("gradlew").exists()
        || p.join("gradlew.bat").exists()
        || p.join("app/build.gradle").exists()
        || p.join("app/build.gradle.kts").exists()
    {
        return DeployTargetInspection {
            path: raw_path.into(),
            exists: true,
            target_type: "gradle_android".into(),
            name,
            size_bytes: 0,
            summary: if apks_found.is_empty() {
                "Progetto Android Gradle rilevato.".into()
            } else {
                format!("Progetto Android Gradle ({} APK già compilati).", apks_found.len())
            },
            apks_found,
            recommended_action: "Build assembleDebug e installazione USB".into(),
        };
    }

    if p.join("index.html").exists() || p.join("dist/index.html").exists() {
        return DeployTargetInspection {
            path: raw_path.into(),
            exists: true,
            target_type: "web_static".into(),
            name,
            size_bytes: 0,
            summary: "App web statica rilevata (può essere testata sul telefono via USB reverse).".into(),
            apks_found,
            recommended_action: "Avvia preview locale + adb reverse + apri browser Android".into(),
        };
    }

    if p.join("package.json").exists() {
        return DeployTargetInspection {
            path: raw_path.into(),
            exists: true,
            target_type: "web_project".into(),
            name,
            size_bytes: 0,
            summary: "Progetto web Node/JS rilevato (usa USB Port Bridge per testarlo sul telefono).".into(),
            apks_found,
            recommended_action: "Inoltra la porta dev via adb reverse e apri sul telefono".into(),
        };
    }

    DeployTargetInspection {
        path: raw_path.into(),
        exists: true,
        target_type: "unknown".into(),
        name,
        size_bytes: 0,
        apks_found,
        recommended_action: "Nessun artefatto Android automatico rilevato".into(),
        summary: "Seleziona un file .apk, un archivio .zip o una cartella progetto Android/Flutter/Web.".into(),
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
        }
    }
    Ok(())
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

    let task_id = runner.create_synthetic_task(
        &format!("Deploy → {serial}"),
        &format!("deploy {}", inspection.name),
        &target_path,
    );

    let data_dir = storage.data_dir.clone();
    let storage_dir = storage.data_dir.clone();
    let runner_bg = runner.clone();
    let tid = task_id.clone();

    tokio::spawn(async move {
        let start = Instant::now();
        runner_bg.append_line(
            &tid,
            "system",
            format!("=== DevBoard Deploy → {} ===", serial),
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
                        device_model: serial,
                        target_path,
                        target_type: inspection.target_type,
                        package_name: options.package_to_launch,
                        status: "success".into(),
                        duration_ms,
                        message: msg,
                        timestamp: Utc::now().timestamp(),
                    },
                );
            }
            Err(err) => {
                runner_bg.append_line(&tid, "stderr", format!("[ERROR] {err}"));
                runner_bg.finish_task(&tid, "failed", Some(1));
                hist.insert(
                    0,
                    DeployHistoryEntry {
                        id: Uuid::new_v4().to_string(),
                        serial: serial.clone(),
                        device_model: serial,
                        target_path,
                        target_type: inspection.target_type,
                        package_name: options.package_to_launch,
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
) -> Result<String, String> {
    let p = Path::new(target_path);

    // 1. Direct APK
    if inspection.target_type == "apk" {
        return install_apk_with_adb(adb, serial, p, options, runner, task_id).await;
    }

    // 2. Determine working directory (extract if zip)
    let work_dir = if p.is_file() && target_path.to_lowercase().ends_with(".zip") {
        let extract_dir = data_dir
            .join("deploy-staging")
            .join(format!("job-{}", Uuid::new_v4()));
        runner.append_line(
            task_id,
            "system",
            format!("Estrazione ZIP in {}...", extract_dir.display()),
        );
        extract_zip_safe(p, &extract_dir)?;
        // Handle single top-level directory inside zip
        let children: Vec<_> = std::fs::read_dir(&extract_dir)
            .map(|r| r.flatten().map(|e| e.path()).collect())
            .unwrap_or_default();
        if children.len() == 1 && children[0].is_dir() {
            children[0].clone()
        } else {
            extract_dir
        }
    } else {
        p.to_path_buf()
    };

    // 3. Find APK if already selected or present
    if let Some(sel) = &options.selected_apk {
        let sel_path = Path::new(sel);
        let resolved = if sel_path.is_absolute() && sel_path.is_file() {
            sel_path.to_path_buf()
        } else {
            work_dir.join(sel_path)
        };
        if resolved.is_file() {
            return install_apk_with_adb(adb, serial, &resolved, options, runner, task_id).await;
        }
    }

    let mut found_apks = Vec::new();
    for entry in WalkDir::new(&work_dir).max_depth(6).into_iter().filter_map(|e| e.ok()) {
        let ep = entry.path();
        if ep.is_file() {
            if let Some(ext) = ep.extension().and_then(|e| e.to_str()) {
                if ext.eq_ignore_ascii_case("apk") {
                    found_apks.push(ep.to_path_buf());
                }
            }
        }
    }

    if !found_apks.is_empty() && !options.build_if_needed {
        return install_apk_with_adb(adb, serial, &found_apks[0], options, runner, task_id).await;
    }

    if !found_apks.is_empty() && inspection.target_type == "zip_with_apks" {
        return install_apk_with_adb(adb, serial, &found_apks[0], options, runner, task_id).await;
    }

    // 4. Build Flutter or Gradle project if needed
    if inspection.target_type == "flutter" || work_dir.join("pubspec.yaml").exists() {
        runner.append_line(task_id, "system", "Esecuzione: flutter build apk --debug ...".to_string());
        let out = tokio_command_no_window(if cfg!(target_os = "windows") { "flutter.bat" } else { "flutter" })
            .args(["build", "apk", "--debug"])
            .current_dir(&work_dir)
            .output()
            .await
            .map_err(|e| format!("Impossibile avviare flutter build: {e}"))?;
        log_output(runner, task_id, &out.stdout, &out.stderr);
        if !out.status.success() {
            return Err("Build Flutter fallita.".into());
        }
        let apk = work_dir.join("build/app/outputs/flutter-apk/app-debug.apk");
        if apk.is_file() {
            return install_apk_with_adb(adb, serial, &apk, options, runner, task_id).await;
        }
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
            runner.append_line(task_id, "system", "Esecuzione: gradlew assembleDebug ...".to_string());
            let out = tokio_command_no_window(&gradlew.to_string_lossy())
                .arg("assembleDebug")
                .current_dir(&work_dir)
                .output()
                .await
                .map_err(|e| format!("Impossibile avviare Gradle: {e}"))?;
            log_output(runner, task_id, &out.stdout, &out.stderr);
            if !out.status.success() {
                return Err("Build Gradle fallita.".into());
            }
            for entry in WalkDir::new(&work_dir).max_depth(8).into_iter().filter_map(|e| e.ok()) {
                let ep = entry.path();
                if ep.is_file() && ep.to_string_lossy().ends_with(".apk") {
                    return install_apk_with_adb(adb, serial, ep, options, runner, task_id).await;
                }
            }
            return Err("Build completata ma nessun APK trovato in output.".into());
        }
    }

    if !found_apks.is_empty() {
        return install_apk_with_adb(adb, serial, &found_apks[0], options, runner, task_id).await;
    }

    if inspection.target_type == "web_static" {
        return Err("Progetto web statico rilevato: avvia il server locale nella tab USB Port Bridge e apri l'URL sul dispositivo.".into());
    }

    Err("Nessun file APK o progetto Android compilabile trovato nel target.".into())
}

fn log_output(runner: &RunnerManager, task_id: &str, stdout: &[u8], stderr: &[u8]) {
    for line in String::from_utf8_lossy(stdout).lines() {
        runner.append_line(task_id, "stdout", line.into());
    }
    for line in String::from_utf8_lossy(stderr).lines() {
        runner.append_line(task_id, "stderr", line.into());
    }
}

async fn install_apk_with_adb(
    adb: &Path,
    serial: &str,
    apk: &Path,
    options: &DeployOptions,
    runner: &RunnerManager,
    task_id: &str,
) -> Result<String, String> {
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
    args.push(apk.to_string_lossy().to_string());

    runner.append_line(task_id, "system", format!("$ adb {}", args.join(" ")));
    let out = tokio_command_no_window(&adb.to_string_lossy())
        .args(&args)
        .output()
        .await
        .map_err(|e| format!("Failed to invoke adb install: {e}"))?;

    log_output(runner, task_id, &out.stdout, &out.stderr);
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    if !out.status.success() || !combined.contains("Success") {
        return Err(format!("Installazione APK fallita: {}", combined.trim()));
    }

    if let Some(pkg) = options.package_to_launch.as_deref().filter(|s| !s.trim().is_empty()) {
        runner.append_line(task_id, "system", format!("Avvio app {pkg}..."));
        let _ = tokio_command_no_window(&adb.to_string_lossy())
            .args([
                "-s",
                serial,
                "shell",
                "monkey",
                "-p",
                pkg,
                "-c",
                "android.intent.category.LAUNCHER",
                "1",
            ])
            .output()
            .await;
    }

    Ok(format!(
        "Installato {} su {}",
        apk.file_name().and_then(|n| n.to_str()).unwrap_or("app.apk"),
        serial
    ))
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
    let out = command_no_window(&adb.to_string_lossy())
        .args([
            "-s", serial, "shell", "am", "start", "-a",
            "android.intent.action.VIEW", "-d", url,
        ])
        .output()
        .map_err(|e| format!("Failed to open URL on device: {e}"))?;
    if out.status.success() {
        Ok(format!("URL aperto su {serial}: {url}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn input_text_on_device(custom_adb: &str, serial: &str, text: &str) -> Result<String, String> {
    let adb = require_adb(custom_adb)?;
    let escaped = text.replace(' ', "%s");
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
}
