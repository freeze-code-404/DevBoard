use devboard_core::{
    activity::{self, ActivityReport},
    catcher::CatcherStatus,
    cleaner::{self, ArtifactEntry, TrashResult},
    clipboard,
    devices::{
        self, AdbStatus, DeployCompatibilityCheck, DeployOptions, DeployTargetInspection,
        ReversePortRule, ScreenshotResult,
    },
    docker::{self, DockerStatus},
    env_inspector::{self, EnvDiffResult, EnvEntry, EnvFileInfo},
    launch::LaunchRun,
    network::{self, DnsLookupResult, HttpResponseResult, TcpCheckResult, TlsCertResult},
    os::{self, BrowseResult, OsInfo},
    ports::{self, PortEntry},
    projects::{self, GitCommitDetail, GitDetails, GitGraphResponse, ProjectAnalytics, ProjectInfo},
    pull_requests::{self, CreatePrRequest, PrCenterStatus, PullRequestDetail, PullRequestSummary},
    runner::{TaskLogsResponse, TaskSummary},
    storage::{
        AppSettings, CatcherConfig, ClipboardEntry, DeployHistoryEntry, DevBoardBackup, HttpStore,
        KeyValuePair, LaunchGroup,
        ProjectMeta, SavedHttpRequest, ScratchpadTab, Snippet,
    },
    telemetry::{self, TelemetrySnapshot},
    AppState,
};
use tauri::{AppHandle, Manager, RunEvent, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

// Plain (non-async) functions below are declared `command(async)`: a bare `#[tauri::command]` would
// run them on the main thread, freezing the window and, worse, outside the Tokio runtime, where
// spawning a process panics and takes the whole app down.

#[tauri::command(async)]
fn get_os_info() -> OsInfo {
    os::get_os_info()
}

#[tauri::command(async)]
fn open_in_ide(state: State<'_, AppState>, path: String, cmd: Option<String>) -> Result<(), String> {
    let ide = cmd.unwrap_or_else(|| state.storage.load_settings().preferred_ide);
    os::open_in_ide(&path, &ide)
}

#[tauri::command(async)]
fn open_in_terminal(state: State<'_, AppState>, path: String, cmd: Option<String>) -> Result<(), String> {
    let term = cmd.unwrap_or_else(|| state.storage.load_settings().preferred_terminal);
    os::open_in_terminal(&path, &term)
}

#[tauri::command(async)]
fn open_in_explorer(path: String) -> Result<(), String> {
    os::open_in_file_manager(&path)
}

#[tauri::command(async)]
fn open_external_url(url: String) -> Result<(), String> {
    os::open_external_url(&url)
}

#[tauri::command(async)]
fn browse_directory(
    path: Option<String>,
    dirs_only: bool,
    extensions: Vec<String>,
) -> Result<BrowseResult, String> {
    os::browse_directory(path.as_deref(), dirs_only, &extensions)
}

#[tauri::command(async)]
fn get_settings(state: State<'_, AppState>) -> AppSettings {
    state.storage.load_settings()
}

#[tauri::command(async)]
fn save_settings(state: State<'_, AppState>, settings: AppSettings) -> Result<AppSettings, String> {
    state.storage.save_settings(&settings)?;
    Ok(settings)
}

#[tauri::command(async)]
fn export_backup(state: State<'_, AppState>) -> DevBoardBackup {
    state.storage.export_backup()
}

#[tauri::command(async)]
fn import_backup(state: State<'_, AppState>, backup: DevBoardBackup) -> Result<(), String> {
    state.storage.import_backup(&backup)
}

#[tauri::command]
async fn get_telemetry() -> Result<TelemetrySnapshot, String> {
    tokio::task::spawn_blocking(telemetry::get_telemetry)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_ports() -> Result<Vec<PortEntry>, String> {
    tokio::task::spawn_blocking(ports::list_listening_ports)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn kill_process(pid: u32, force: bool) -> Result<String, String> {
    tokio::task::spawn_blocking(move || ports::kill_process_safe(pid, force))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_projects(state: State<'_, AppState>) -> Result<Vec<ProjectInfo>, String> {
    let storage = state.storage.clone();
    tokio::task::spawn_blocking(move || projects::scan_projects(&storage))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn save_project_meta(
    state: State<'_, AppState>,
    path: String,
    meta: ProjectMeta,
) -> Result<ProjectMeta, String> {
    projects::update_project_meta(&state.storage, &path, meta)
}

#[tauri::command]
async fn get_git_details(path: String) -> Result<GitDetails, String> {
    tokio::task::spawn_blocking(move || projects::get_git_details(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_quick_action(
    path: String,
    action: String,
    arg: Option<String>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        projects::git_quick_action(&path, &action, arg.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_project_analytics(path: String) -> Result<ProjectAnalytics, String> {
    tokio::task::spawn_blocking(move || projects::get_project_analytics(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_git_graph(path: String, limit: usize) -> Result<GitGraphResponse, String> {
    tokio::task::spawn_blocking(move || projects::get_git_graph(&path, limit))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_commit_detail(path: String, hash: String) -> Result<GitCommitDetail, String> {
    tokio::task::spawn_blocking(move || projects::get_commit_detail(&path, &hash))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_working_diff(
    path: String,
    file_path: Option<String>,
    staged: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        projects::get_working_diff(&path, file_path.as_deref(), staged)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_stage_action(
    path: String,
    action: String,
    file_path: Option<String>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        projects::git_stage_action(&path, &action, file_path.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_commit(path: String, message: String, stage_all: bool) -> Result<String, String> {
    tokio::task::spawn_blocking(move || projects::git_commit(&path, &message, stage_all))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_push(
    path: String,
    set_upstream: bool,
    force_with_lease: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || projects::git_push(&path, set_upstream, force_with_lease))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_create_branch(
    path: String,
    branch_name: String,
    checkout: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || projects::git_create_branch(&path, &branch_name, checkout))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_pull_requests(
    app_state: State<'_, AppState>,
    path: String,
    state: String,
) -> Result<PrCenterStatus, String> {
    Ok(pull_requests::list_pull_requests(&app_state.storage, &path, &state).await)
}

#[tauri::command]
async fn get_pull_request_detail(
    state: State<'_, AppState>,
    path: String,
    number: u64,
) -> Result<PullRequestDetail, String> {
    pull_requests::get_pull_request_detail(&state.storage, &path, number).await
}

#[tauri::command]
async fn create_pull_request(
    state: State<'_, AppState>,
    path: String,
    req: CreatePrRequest,
) -> Result<PullRequestSummary, String> {
    pull_requests::create_pull_request(&state.storage, &path, req).await
}

#[tauri::command]
async fn pr_action(
    state: State<'_, AppState>,
    path: String,
    number: u64,
    action: String,
    body: Option<String>,
) -> Result<String, String> {
    pull_requests::pr_action(&state.storage, &path, number, &action, body.as_deref()).await
}

#[tauri::command(async)]
fn start_task(
    state: State<'_, AppState>,
    label: String,
    command: String,
    cwd: String,
) -> Result<TaskSummary, String> {
    state.runner.start_command(label, command, cwd)
}

#[tauri::command(async)]
fn list_tasks(state: State<'_, AppState>) -> Vec<TaskSummary> {
    state.runner.list_tasks()
}

#[tauri::command(async)]
fn get_task_logs(
    state: State<'_, AppState>,
    id: String,
    since_seq: usize,
) -> Result<TaskLogsResponse, String> {
    state.runner.get_task_logs(&id, since_seq)
}

#[tauri::command(async)]
fn stop_task(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.runner.stop_task(&id)
}

#[tauri::command(async)]
fn clear_task(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.runner.clear_task(&id)
}

#[tauri::command(async)]
fn send_task_input(state: State<'_, AppState>, id: String, text: String) -> Result<(), String> {
    state.runner.send_input(&id, &text)
}

#[tauri::command(async)]
fn get_launch_groups(state: State<'_, AppState>) -> Vec<LaunchGroup> {
    state.storage.load_launch_groups()
}

#[tauri::command(async)]
fn save_launch_groups(
    state: State<'_, AppState>,
    groups: Vec<LaunchGroup>,
) -> Result<Vec<LaunchGroup>, String> {
    state.storage.save_launch_groups(&groups)?;
    Ok(groups)
}

#[tauri::command(async)]
fn list_launch_runs(state: State<'_, AppState>) -> Vec<LaunchRun> {
    state.launches.list()
}

#[tauri::command(async)]
fn start_launch_group(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let group = state
        .storage
        .load_launch_groups()
        .into_iter()
        .find(|g| g.id == id)
        .ok_or("Gruppo non trovato.")?;
    state.launches.start(&state.runner, group)
}

#[tauri::command(async)]
fn stop_launch_group(state: State<'_, AppState>, id: String) -> usize {
    state.launches.stop(&state.runner, &id)
}

#[tauri::command]
async fn get_activity(
    state: State<'_, AppState>,
    days: u32,
    only_mine: bool,
) -> Result<ActivityReport, String> {
    let storage = state.storage.clone();
    tokio::task::spawn_blocking(move || activity::collect_activity(&storage, days, only_mine))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn catcher_status(state: State<'_, AppState>) -> CatcherStatus {
    state.catcher.status()
}

#[tauri::command(async)]
fn save_catcher_config(
    state: State<'_, AppState>,
    config: CatcherConfig,
) -> Result<CatcherStatus, String> {
    state.storage.save_catcher_config(&config)?;
    state.catcher.set_config(config);
    Ok(state.catcher.status())
}

#[tauri::command]
async fn catcher_action(
    state: State<'_, AppState>,
    action: String,
) -> Result<CatcherStatus, String> {
    match action.as_str() {
        "start" => {
            state.catcher.start().await?;
        }
        "stop" => state.catcher.stop().await,
        "clear" => state.catcher.clear(),
        _ => return Err(format!("Azione non supportata: {action}")),
    }
    Ok(state.catcher.status())
}

/// Registers the system-wide hotkey, replacing the previous one. Empty text disables it.
#[tauri::command(async)]
fn set_global_shortcut(app: AppHandle, shortcut: String) -> Result<(), String> {
    register_global_shortcut(&app, &shortcut)
}

#[tauri::command]
async fn list_devices(state: State<'_, AppState>) -> Result<AdbStatus, String> {
    let adb = state.storage.load_settings().adb_path;
    tokio::task::spawn_blocking(move || devices::list_devices(&adb))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn restart_adb(state: State<'_, AppState>) -> Result<String, String> {
    let adb = state.storage.load_settings().adb_path;
    tokio::task::spawn_blocking(move || devices::restart_adb_server(&adb))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn inspect_deploy_target(path: String) -> Result<DeployTargetInspection, String> {
    tokio::task::spawn_blocking(move || devices::inspect_deploy_target(&path))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn check_deploy_compatibility(
    state: State<'_, AppState>,
    serial: String,
    target_path: String,
) -> Result<DeployCompatibilityCheck, String> {
    let adb = state.storage.load_settings().adb_path;
    tokio::task::spawn_blocking(move || {
        devices::check_deploy_compatibility(&adb, &serial, &target_path)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
fn deploy_target(
    state: State<'_, AppState>,
    serial: String,
    target_path: String,
    options: DeployOptions,
) -> Result<String, String> {
    let adb = state.storage.load_settings().adb_path;
    devices::deploy_target(&state.storage, &state.runner, &adb, serial, target_path, options)
}

#[tauri::command(async)]
fn get_deploy_history(state: State<'_, AppState>) -> Vec<DeployHistoryEntry> {
    state.storage.load_deploy_history()
}

#[tauri::command(async)]
fn list_reverse_ports(
    state: State<'_, AppState>,
    serial: String,
) -> Result<Vec<ReversePortRule>, String> {
    let adb = state.storage.load_settings().adb_path;
    devices::list_reverse_ports(&adb, &serial)
}

#[tauri::command(async)]
fn add_reverse_port(
    state: State<'_, AppState>,
    serial: String,
    device_port: u16,
    host_port: u16,
) -> Result<String, String> {
    let adb = state.storage.load_settings().adb_path;
    devices::add_reverse_port(&adb, &serial, device_port, host_port)
}

#[tauri::command(async)]
fn remove_reverse_port(
    state: State<'_, AppState>,
    serial: String,
    device_port: Option<u16>,
    all: bool,
) -> Result<String, String> {
    let adb = state.storage.load_settings().adb_path;
    if all {
        devices::remove_all_reverse_ports(&adb, &serial)
    } else if let Some(dp) = device_port {
        devices::remove_reverse_port(&adb, &serial, dp)
    } else {
        Err("Specify device_port or all=true".into())
    }
}

#[tauri::command]
async fn get_logcat(
    state: State<'_, AppState>,
    serial: String,
    level: String,
    search: String,
    lines: usize,
) -> Result<Vec<String>, String> {
    let adb = state.storage.load_settings().adb_path;
    tokio::task::spawn_blocking(move || devices::get_logcat(&adb, &serial, &level, &search, lines))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
fn clear_logcat(state: State<'_, AppState>, serial: String) -> Result<String, String> {
    let adb = state.storage.load_settings().adb_path;
    devices::clear_logcat(&adb, &serial)
}

#[tauri::command]
async fn list_packages(
    state: State<'_, AppState>,
    serial: String,
    third_party_only: bool,
) -> Result<Vec<String>, String> {
    let adb = state.storage.load_settings().adb_path;
    tokio::task::spawn_blocking(move || devices::list_packages(&adb, &serial, third_party_only))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
fn package_action(
    state: State<'_, AppState>,
    serial: String,
    package: String,
    action: String,
) -> Result<String, String> {
    let adb = state.storage.load_settings().adb_path;
    devices::package_action(&adb, &serial, &package, &action)
}

#[tauri::command]
async fn take_screenshot(
    state: State<'_, AppState>,
    serial: String,
) -> Result<ScreenshotResult, String> {
    let adb = state.storage.load_settings().adb_path;
    let storage = state.storage.clone();
    tokio::task::spawn_blocking(move || devices::take_screenshot(&storage, &adb, &serial))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
fn device_action(
    state: State<'_, AppState>,
    serial: Option<String>,
    action: String,
    value: Option<String>,
    dest: Option<String>,
    port: Option<u16>,
) -> Result<String, String> {
    let adb = state.storage.load_settings().adb_path;
    let s = serial.unwrap_or_default();
    let v = value.unwrap_or_default();
    let d = dest.unwrap_or_else(|| "/sdcard/Download/".into());
    match action.as_str() {
        "open_url" => devices::open_url_on_device(&adb, &s, &v),
        "input_text" => devices::input_text_on_device(&adb, &s, &v),
        "keyevent" => devices::send_keyevent(&adb, &s, &v),
        "push_file" => devices::push_file_to_device(&adb, &s, &v, &d),
        "enable_wifi" => devices::enable_wifi_adb(&adb, &s, port.unwrap_or(5555)),
        "connect_wifi" => devices::connect_wifi_adb(&adb, &v),
        "shell" => devices::run_adb_shell(&adb, &s, &v),
        "reboot" => devices::reboot_device(&adb, &s, &v),
        _ => Err(format!("Unsupported device action: {action}")),
    }
}

#[tauri::command(async)]
fn get_snippets(state: State<'_, AppState>) -> Vec<Snippet> {
    state.storage.load_snippets()
}

#[tauri::command(async)]
fn save_snippets(state: State<'_, AppState>, items: Vec<Snippet>) -> Result<Vec<Snippet>, String> {
    state.storage.save_snippets(&items)?;
    Ok(items)
}

#[tauri::command(async)]
fn get_scratchpads(state: State<'_, AppState>) -> Vec<ScratchpadTab> {
    state.storage.load_scratchpads()
}

#[tauri::command(async)]
fn save_scratchpads(
    state: State<'_, AppState>,
    tabs: Vec<ScratchpadTab>,
) -> Result<Vec<ScratchpadTab>, String> {
    state.storage.save_scratchpads(&tabs)?;
    Ok(tabs)
}

#[tauri::command(async)]
fn get_clipboard_state(state: State<'_, AppState>) -> serde_json::Value {
    let cur = clipboard::read_system_clipboard();
    if let Some(txt) = &cur {
        let _ = clipboard::record_clipboard_item(&state.storage, txt);
    }
    serde_json::json!({
        "current": cur.unwrap_or_default(),
        "history": state.storage.load_clipboard()
    })
}

#[tauri::command(async)]
fn clipboard_action(
    state: State<'_, AppState>,
    action: String,
    id: Option<String>,
    text: Option<String>,
) -> Result<Vec<ClipboardEntry>, String> {
    match action.as_str() {
        "copy" => {
            let t = text.unwrap_or_default();
            let _ = clipboard::write_system_clipboard(&t);
            Ok(clipboard::record_clipboard_item(&state.storage, &t))
        }
        "record" => Ok(clipboard::record_clipboard_item(
            &state.storage,
            text.as_deref().unwrap_or(""),
        )),
        "pin" => Ok(clipboard::toggle_pin(&state.storage, id.as_deref().unwrap_or(""))),
        "delete" => Ok(clipboard::delete_entry(&state.storage, id.as_deref().unwrap_or(""))),
        "clear" => Ok(clipboard::clear_unpinned(&state.storage)),
        _ => Err("Unknown clipboard action".into()),
    }
}

#[tauri::command(async)]
fn get_http_store(state: State<'_, AppState>) -> HttpStore {
    state.storage.load_http_store()
}

#[tauri::command(async)]
fn save_http_saved(
    state: State<'_, AppState>,
    saved: Vec<SavedHttpRequest>,
) -> Result<HttpStore, String> {
    let mut store = state.storage.load_http_store();
    store.saved = saved;
    state.storage.save_http_store(&store)?;
    Ok(store)
}

#[tauri::command(async)]
fn save_http_env_vars(
    state: State<'_, AppState>,
    env_vars: Vec<KeyValuePair>,
) -> Result<HttpStore, String> {
    let mut store = state.storage.load_http_store();
    store.env_vars = env_vars;
    state.storage.save_http_store(&store)?;
    Ok(store)
}

#[tauri::command(async)]
fn clear_http_history(state: State<'_, AppState>) -> Result<HttpStore, String> {
    let mut store = state.storage.load_http_store();
    store.history.clear();
    state.storage.save_http_store(&store)?;
    Ok(store)
}

#[tauri::command]
async fn send_http_request(
    state: State<'_, AppState>,
    req: SavedHttpRequest,
) -> Result<HttpResponseResult, String> {
    Ok(network::send_http_request(&state.storage, req).await)
}

#[tauri::command]
async fn tcp_port_check(host: String, port: u16, timeout_ms: u64) -> Result<TcpCheckResult, String> {
    Ok(network::tcp_port_check(&host, port, timeout_ms).await)
}

#[tauri::command]
async fn batch_port_scan(host: String, ports: Vec<u16>) -> Result<Vec<TcpCheckResult>, String> {
    Ok(network::batch_port_scan(&host, &ports).await)
}

#[tauri::command]
async fn dns_lookup(host: String) -> Result<DnsLookupResult, String> {
    Ok(network::dns_lookup(&host).await)
}

#[tauri::command]
async fn inspect_tls_cert(host: String, port: u16) -> Result<TlsCertResult, String> {
    Ok(network::inspect_tls_cert(&host, port).await)
}

#[tauri::command(async)]
fn list_env_files(project_path: String) -> Vec<EnvFileInfo> {
    env_inspector::list_env_files(&project_path)
}

#[tauri::command(async)]
fn read_env_file(path: String) -> Result<Vec<EnvEntry>, String> {
    env_inspector::read_env_file(&path)
}

#[tauri::command(async)]
fn write_env_file(path: String, entries: Vec<EnvEntry>) -> Result<(), String> {
    env_inspector::write_env_file(&path, &entries)
}

#[tauri::command(async)]
fn diff_env_files(env_path: String, example_path: String) -> Result<EnvDiffResult, String> {
    env_inspector::diff_env_files(&env_path, &example_path)
}

#[tauri::command(async)]
fn create_env_from_example(example_path: String) -> Result<String, String> {
    env_inspector::create_env_from_example(&example_path)
}

#[tauri::command]
async fn scan_artifacts(
    state: State<'_, AppState>,
    roots: Option<Vec<String>>,
) -> Result<Vec<ArtifactEntry>, String> {
    let settings = state.storage.load_settings();
    let targets = roots.filter(|r| !r.is_empty()).unwrap_or(settings.scan_roots);
    tokio::task::spawn_blocking(move || cleaner::scan_artifacts(&targets))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn trash_artifacts(paths: Vec<String>) -> Result<TrashResult, String> {
    tokio::task::spawn_blocking(move || cleaner::trash_artifacts(&paths))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_docker_containers() -> Result<DockerStatus, String> {
    tokio::task::spawn_blocking(docker::list_containers)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn docker_action(id: String, action: String, tail: Option<usize>) -> Result<String, String> {
    if action == "logs" {
        docker::container_logs(&id, tail.unwrap_or(150))
    } else {
        docker::container_action(&id, &action)
    }
}

/// The window has no console: without a file, a crash would leave no trace of what happened.
fn log_panics_to(path: std::path::PathBuf) {
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
            let secs = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_secs());
            let _ = writeln!(
                f,
                "[{secs}] DevBoard {} {}: {info}\n{}\n",
                env!("CARGO_PKG_VERSION"),
                std::env::consts::OS,
                std::backtrace::Backtrace::force_capture()
            );
        }
        default_hook(info);
    }));
}

fn register_global_shortcut(app: &AppHandle, shortcut: &str) -> Result<(), String> {
    let shortcuts = app.global_shortcut();
    shortcuts.unregister_all().map_err(|e| e.to_string())?;
    let shortcut = shortcut.trim();
    if shortcut.is_empty() {
        return Ok(());
    }
    shortcuts
        .on_shortcut(shortcut, |app, _, event| {
            if event.state == ShortcutState::Pressed {
                toggle_main_window(app);
            }
        })
        .map_err(|e| format!("Scorciatoia globale “{shortcut}” non disponibile: {e}"))
}

fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Minimised rather than hidden: without a tray icon a hidden window could be hard to get back.
fn toggle_main_window(app: &AppHandle) {
    match app.get_webview_window("main") {
        Some(w) if w.is_focused().unwrap_or(false) => {
            let _ = w.minimize();
        }
        _ => show_main_window(app),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = AppState::new();
    log_panics_to(app_state.storage.data_dir.join("crash.log"));
    let runner = app_state.runner.clone();
    let cb_storage = app_state.storage.clone();

    std::thread::spawn(move || {
        let mut last_text = String::new();
        loop {
            std::thread::sleep(std::time::Duration::from_millis(1800));
            if let Some(txt) = clipboard::read_system_clipboard() {
                if !txt.trim().is_empty() && txt != last_text {
                    last_text = txt.clone();
                    let s = cb_storage.load_settings();
                    if s.clipboard_watcher && !s.clipboard_paused {
                        let _ = clipboard::record_clipboard_item(&cb_storage, &txt);
                    }
                }
            }
        }
    });

    tauri::Builder::default()
        // Must come first. Two copies running at once would overwrite each other's JSON files.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_main_window(app)))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(app_state)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_os_info,
            open_in_ide,
            open_in_terminal,
            open_in_explorer,
            open_external_url,
            browse_directory,
            get_settings,
            save_settings,
            export_backup,
            import_backup,
            get_telemetry,
            list_ports,
            kill_process,
            list_projects,
            save_project_meta,
            get_git_details,
            git_quick_action,
            get_project_analytics,
            get_git_graph,
            get_commit_detail,
            get_working_diff,
            git_stage_action,
            git_commit,
            git_push,
            git_create_branch,
            list_pull_requests,
            get_pull_request_detail,
            create_pull_request,
            pr_action,
            start_task,
            list_tasks,
            get_task_logs,
            stop_task,
            clear_task,
            send_task_input,
            get_launch_groups,
            save_launch_groups,
            list_launch_runs,
            start_launch_group,
            stop_launch_group,
            get_activity,
            catcher_status,
            save_catcher_config,
            catcher_action,
            set_global_shortcut,
            list_devices,
            restart_adb,
            inspect_deploy_target,
            check_deploy_compatibility,
            deploy_target,
            get_deploy_history,
            list_reverse_ports,
            add_reverse_port,
            remove_reverse_port,
            get_logcat,
            clear_logcat,
            list_packages,
            package_action,
            take_screenshot,
            device_action,
            get_snippets,
            save_snippets,
            get_scratchpads,
            save_scratchpads,
            get_clipboard_state,
            clipboard_action,
            get_http_store,
            save_http_saved,
            save_http_env_vars,
            clear_http_history,
            send_http_request,
            tcp_port_check,
            batch_port_scan,
            dns_lookup,
            inspect_tls_cert,
            list_env_files,
            read_env_file,
            write_env_file,
            diff_env_files,
            create_env_from_example,
            scan_artifacts,
            trash_artifacts,
            list_docker_containers,
            docker_action
        ])
        .setup(|app| {
            let shortcut = app.state::<AppState>().storage.load_settings().global_shortcut;
            if let Err(e) = register_global_shortcut(app.handle(), &shortcut) {
                eprintln!("{e}");
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running DevBoard")
        .run(move |_, event| {
            if let RunEvent::Exit = event {
                runner.shutdown();
            }
        });
}
