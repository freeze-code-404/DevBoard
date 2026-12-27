use axum::{
    extract::{DefaultBodyLimit, Multipart, Query, Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use devboard_core::{
    activity, cleaner, clipboard,
    devices::{self, DeployOptions},
    docker, env_inspector, network, os, ports, projects,
    pull_requests::{self, CreatePrRequest},
    storage::{
        AppSettings, CatcherConfig, DevBoardBackup, KeyValuePair, LaunchGroup, ProjectMeta, SavedHttpRequest, ScratchpadTab,
        Snippet,
    },
    telemetry, AppState,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::net::SocketAddr;
use tower_http::services::ServeDir;
use uuid::Uuid;

fn err_resp(msg: String) -> (StatusCode, Json<serde_json::Value>) {
    (StatusCode::BAD_REQUEST, Json(json!({ "error": msg })))
}

/// This API runs commands and reads secrets, so a web page open in the browser must not be able to
/// reach it. `Host` must be the loopback address (defeats DNS rebinding) and, when the browser says
/// where the request comes from, it must be DevBoard's own page or its Vite dev server.
fn is_trusted_request(headers: &HeaderMap, port: u16) -> bool {
    let get = |name| headers.get(name).and_then(|v| v.to_str().ok());
    let own = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    let vite = ["127.0.0.1:5173", "localhost:5173"];
    let known = |host: &str| own.iter().any(|h| h == host) || vite.contains(&host);

    if !get(header::HOST.as_str()).is_some_and(known) {
        return false;
    }
    if let Some(origin) = get(header::ORIGIN.as_str()) {
        return origin.strip_prefix("http://").is_some_and(known);
    }
    // Navigations and <img>/<script> tags carry no Origin, but browsers do send this one.
    !matches!(get("sec-fetch-site"), Some("cross-site" | "same-site"))
}

async fn guard(State(port): State<u16>, req: Request, next: Next) -> Response {
    if is_trusted_request(req.headers(), port) {
        next.run(req).await
    } else {
        (StatusCode::FORBIDDEN, Json(json!({ "error": "Origine non autorizzata." }))).into_response()
    }
}

async fn health(State(state): State<AppState>) -> impl IntoResponse {
    Json(json!({
        "ok": true,
        "service": "devboard-server",
        "version": env!("CARGO_PKG_VERSION"),
        "os": os::get_os_info(),
        "data_dir": state.storage.data_dir.to_string_lossy(),
    }))
}

async fn get_os_info() -> impl IntoResponse {
    Json(os::get_os_info())
}

#[derive(Deserialize)]
struct OpenPathReq {
    path: String,
    cmd: Option<String>,
}

async fn open_ide(
    State(state): State<AppState>,
    Json(req): Json<OpenPathReq>,
) -> impl IntoResponse {
    let settings = state.storage.load_settings();
    let cmd = req.cmd.unwrap_or(settings.preferred_ide);
    match os::open_in_ide(&req.path, &cmd) {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))),
        Err(e) => err_resp(e),
    }
}

async fn open_terminal(
    State(state): State<AppState>,
    Json(req): Json<OpenPathReq>,
) -> impl IntoResponse {
    let settings = state.storage.load_settings();
    let cmd = req.cmd.unwrap_or(settings.preferred_terminal);
    match os::open_in_terminal(&req.path, &cmd) {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))),
        Err(e) => err_resp(e),
    }
}

async fn open_explorer(Json(req): Json<OpenPathReq>) -> impl IntoResponse {
    match os::open_in_file_manager(&req.path) {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct OpenUrlReq {
    url: String,
}

async fn open_url(Json(req): Json<OpenUrlReq>) -> impl IntoResponse {
    match os::open_external_url(&req.url) {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct BrowseQuery {
    path: Option<String>,
    dirs_only: Option<bool>,
    ext: Option<String>,
}

async fn browse_fs(Query(q): Query<BrowseQuery>) -> impl IntoResponse {
    let exts: Vec<String> = q
        .ext
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    match os::browse_directory(q.path.as_deref(), q.dirs_only.unwrap_or(false), &exts) {
        Ok(res) => (StatusCode::OK, Json(serde_json::to_value(res).unwrap())),
        Err(e) => err_resp(e),
    }
}

// Settings & Backup
async fn get_settings(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.storage.load_settings())
}

async fn save_settings(
    State(state): State<AppState>,
    Json(settings): Json<AppSettings>,
) -> impl IntoResponse {
    match state.storage.save_settings(&settings) {
        Ok(()) => (StatusCode::OK, Json(serde_json::to_value(settings).unwrap())),
        Err(e) => err_resp(e),
    }
}

async fn export_backup(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.storage.export_backup())
}

async fn import_backup(
    State(state): State<AppState>,
    Json(backup): Json<DevBoardBackup>,
) -> impl IntoResponse {
    match state.storage.import_backup(&backup) {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))),
        Err(e) => err_resp(e),
    }
}

// Telemetry & Ports
async fn get_telemetry() -> impl IntoResponse {
    let snap = tokio::task::spawn_blocking(telemetry::get_telemetry)
        .await
        .unwrap();
    Json(snap)
}

async fn list_ports() -> impl IntoResponse {
    let res = tokio::task::spawn_blocking(ports::list_listening_ports)
        .await
        .unwrap();
    match res {
        Ok(list) => (StatusCode::OK, Json(serde_json::to_value(list).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct KillReq {
    pid: u32,
    force: Option<bool>,
}

async fn kill_port_process(Json(req): Json<KillReq>) -> impl IntoResponse {
    let force = req.force.unwrap_or(false);
    let res = tokio::task::spawn_blocking(move || ports::kill_process_safe(req.pid, force))
        .await
        .unwrap();
    match res {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

// Projects
async fn list_projects(State(state): State<AppState>) -> impl IntoResponse {
    let list = tokio::task::spawn_blocking(move || projects::scan_projects(&state.storage))
        .await
        .unwrap();
    Json(list)
}

#[derive(Deserialize)]
struct ProjectMetaReq {
    path: String,
    meta: ProjectMeta,
}

async fn save_project_meta(
    State(state): State<AppState>,
    Json(req): Json<ProjectMetaReq>,
) -> impl IntoResponse {
    match projects::update_project_meta(&state.storage, &req.path, req.meta) {
        Ok(m) => (StatusCode::OK, Json(serde_json::to_value(m).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct GitDetailsQuery {
    path: String,
}

async fn project_git_details(Query(q): Query<GitDetailsQuery>) -> impl IntoResponse {
    let res = tokio::task::spawn_blocking(move || projects::get_git_details(&q.path))
        .await
        .unwrap();
    match res {
        Ok(d) => (StatusCode::OK, Json(serde_json::to_value(d).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct GitActionReq {
    path: String,
    action: String,
    arg: Option<String>,
}

async fn project_git_action(Json(req): Json<GitActionReq>) -> impl IntoResponse {
    let res = tokio::task::spawn_blocking(move || {
        projects::git_quick_action(&req.path, &req.action, req.arg.as_deref())
    })
    .await
    .unwrap();
    match res {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

async fn project_analytics(Query(q): Query<GitDetailsQuery>) -> impl IntoResponse {
    let res = tokio::task::spawn_blocking(move || projects::get_project_analytics(&q.path))
        .await
        .unwrap();
    match res {
        Ok(data) => (StatusCode::OK, Json(serde_json::to_value(data).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct GitGraphQuery {
    path: String,
    limit: Option<usize>,
}

async fn project_git_graph(Query(q): Query<GitGraphQuery>) -> impl IntoResponse {
    let limit = q.limit.unwrap_or(60);
    let res = tokio::task::spawn_blocking(move || projects::get_git_graph(&q.path, limit))
        .await
        .unwrap();
    match res {
        Ok(data) => (StatusCode::OK, Json(serde_json::to_value(data).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct GitCommitQuery {
    path: String,
    hash: String,
}

async fn project_git_commit_detail(Query(q): Query<GitCommitQuery>) -> impl IntoResponse {
    let res = tokio::task::spawn_blocking(move || projects::get_commit_detail(&q.path, &q.hash))
        .await
        .unwrap();
    match res {
        Ok(data) => (StatusCode::OK, Json(serde_json::to_value(data).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct GitDiffQuery {
    path: String,
    file_path: Option<String>,
    staged: Option<bool>,
}

async fn project_git_diff(Query(q): Query<GitDiffQuery>) -> impl IntoResponse {
    let staged = q.staged.unwrap_or(false);
    let res = tokio::task::spawn_blocking(move || {
        projects::get_working_diff(&q.path, q.file_path.as_deref(), staged)
    })
    .await
    .unwrap();
    match res {
        Ok(diff) => (StatusCode::OK, Json(json!({ "diff": diff }))),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct GitStageReq {
    path: String,
    action: String,
    file_path: Option<String>,
}

async fn project_git_stage(Json(req): Json<GitStageReq>) -> impl IntoResponse {
    let res = tokio::task::spawn_blocking(move || {
        projects::git_stage_action(&req.path, &req.action, req.file_path.as_deref())
    })
    .await
    .unwrap();
    match res {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct GitCommitReq {
    path: String,
    message: String,
    stage_all: Option<bool>,
}

async fn project_git_commit(Json(req): Json<GitCommitReq>) -> impl IntoResponse {
    let stage_all = req.stage_all.unwrap_or(false);
    let res = tokio::task::spawn_blocking(move || {
        projects::git_commit(&req.path, &req.message, stage_all)
    })
    .await
    .unwrap();
    match res {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct GitPushReq {
    path: String,
    set_upstream: Option<bool>,
    force_with_lease: Option<bool>,
}

async fn project_git_push(Json(req): Json<GitPushReq>) -> impl IntoResponse {
    let set_up = req.set_upstream.unwrap_or(false);
    let fwl = req.force_with_lease.unwrap_or(false);
    let res = tokio::task::spawn_blocking(move || projects::git_push(&req.path, set_up, fwl))
        .await
        .unwrap();
    match res {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct GitBranchReq {
    path: String,
    branch_name: String,
    checkout: Option<bool>,
}

async fn project_git_branch(Json(req): Json<GitBranchReq>) -> impl IntoResponse {
    let co = req.checkout.unwrap_or(true);
    let res = tokio::task::spawn_blocking(move || {
        projects::git_create_branch(&req.path, &req.branch_name, co)
    })
    .await
    .unwrap();
    match res {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct PrListQuery {
    path: String,
    state: Option<String>,
}

async fn project_prs_list(
    State(state): State<AppState>,
    Query(q): Query<PrListQuery>,
) -> impl IntoResponse {
    let pr_state = q.state.unwrap_or_else(|| "open".into());
    Json(pull_requests::list_pull_requests(&state.storage, &q.path, &pr_state).await)
}

#[derive(Deserialize)]
struct PrDetailQuery {
    path: String,
    number: u64,
}

async fn project_prs_detail(
    State(state): State<AppState>,
    Query(q): Query<PrDetailQuery>,
) -> impl IntoResponse {
    match pull_requests::get_pull_request_detail(&state.storage, &q.path, q.number).await {
        Ok(d) => (StatusCode::OK, Json(serde_json::to_value(d).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct PrCreateBody {
    path: String,
    req: CreatePrRequest,
}

async fn project_prs_create(
    State(state): State<AppState>,
    Json(body): Json<PrCreateBody>,
) -> impl IntoResponse {
    match pull_requests::create_pull_request(&state.storage, &body.path, body.req).await {
        Ok(pr) => (StatusCode::OK, Json(serde_json::to_value(pr).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct PrActionReq {
    path: String,
    number: u64,
    action: String,
    body: Option<String>,
}

async fn project_prs_action(
    State(state): State<AppState>,
    Json(req): Json<PrActionReq>,
) -> impl IntoResponse {
    match pull_requests::pr_action(
        &state.storage,
        &req.path,
        req.number,
        &req.action,
        req.body.as_deref(),
    )
    .await
    {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

// Runner Tasks
#[derive(Deserialize)]
struct RunTaskReq {
    label: String,
    command: String,
    cwd: String,
}

async fn start_task(
    State(state): State<AppState>,
    Json(req): Json<RunTaskReq>,
) -> impl IntoResponse {
    match state.runner.start_command(req.label, req.command, req.cwd) {
        Ok(summary) => (StatusCode::OK, Json(serde_json::to_value(summary).unwrap())),
        Err(e) => err_resp(e),
    }
}

async fn list_tasks(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.runner.list_tasks())
}

#[derive(Deserialize)]
struct TaskLogsQuery {
    id: String,
    since: Option<usize>,
}

async fn task_logs(
    State(state): State<AppState>,
    Query(q): Query<TaskLogsQuery>,
) -> impl IntoResponse {
    match state.runner.get_task_logs(&q.id, q.since.unwrap_or(0)) {
        Ok(resp) => (StatusCode::OK, Json(serde_json::to_value(resp).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct TaskIdReq {
    id: String,
}

async fn stop_task(
    State(state): State<AppState>,
    Json(req): Json<TaskIdReq>,
) -> impl IntoResponse {
    match state.runner.stop_task(&req.id) {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct TaskInputReq {
    id: String,
    text: String,
}

async fn task_input(
    State(state): State<AppState>,
    Json(req): Json<TaskInputReq>,
) -> impl IntoResponse {
    match state.runner.send_input(&req.id, &req.text) {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))),
        Err(e) => err_resp(e),
    }
}

// Launch groups
async fn get_launch_groups(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.storage.load_launch_groups())
}

async fn save_launch_groups(
    State(state): State<AppState>,
    Json(groups): Json<Vec<LaunchGroup>>,
) -> impl IntoResponse {
    match state.storage.save_launch_groups(&groups) {
        Ok(()) => (StatusCode::OK, Json(serde_json::to_value(groups).unwrap())),
        Err(e) => err_resp(e),
    }
}

async fn list_launch_runs(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.launches.list())
}

async fn start_launch_group(
    State(state): State<AppState>,
    Json(req): Json<TaskIdReq>,
) -> impl IntoResponse {
    let group = state.storage.load_launch_groups().into_iter().find(|g| g.id == req.id);
    match group
        .ok_or("Gruppo non trovato.".to_string())
        .and_then(|g| state.launches.start(&state.runner, g))
    {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))),
        Err(e) => err_resp(e),
    }
}

async fn stop_launch_group(
    State(state): State<AppState>,
    Json(req): Json<TaskIdReq>,
) -> impl IntoResponse {
    Json(json!({ "stopped": state.launches.stop(&state.runner, &req.id) }))
}

// Activity log
#[derive(Deserialize)]
struct ActivityQuery {
    days: u32,
    only_mine: bool,
}

async fn get_activity(
    State(state): State<AppState>,
    Query(q): Query<ActivityQuery>,
) -> impl IntoResponse {
    let report = tokio::task::spawn_blocking(move || {
        activity::collect_activity(&state.storage, q.days, q.only_mine)
    })
    .await
    .unwrap();
    Json(report)
}

// Webhook catcher & mock server
async fn catcher_status(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.catcher.status())
}

async fn catcher_config(
    State(state): State<AppState>,
    Json(config): Json<CatcherConfig>,
) -> impl IntoResponse {
    match state.storage.save_catcher_config(&config) {
        Ok(()) => {
            state.catcher.set_config(config);
            (StatusCode::OK, Json(serde_json::to_value(state.catcher.status()).unwrap()))
        }
        Err(e) => err_resp(e),
    }
}

async fn catcher_action(
    State(state): State<AppState>,
    Json(req): Json<CatcherActionReq>,
) -> impl IntoResponse {
    match req.action.as_str() {
        "start" => {
            if let Err(e) = state.catcher.start().await {
                return err_resp(e);
            }
        }
        "stop" => state.catcher.stop().await,
        "clear" => state.catcher.clear(),
        _ => return err_resp(format!("Azione non supportata: {}", req.action)),
    }
    (StatusCode::OK, Json(serde_json::to_value(state.catcher.status()).unwrap()))
}

#[derive(Deserialize)]
struct CatcherActionReq {
    action: String,
}

async fn clear_task(
    State(state): State<AppState>,
    Json(req): Json<TaskIdReq>,
) -> impl IntoResponse {
    match state.runner.clear_task(&req.id) {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))),
        Err(e) => err_resp(e),
    }
}

// Device Lab (Android USB / ADB)
async fn list_devices(State(state): State<AppState>) -> impl IntoResponse {
    let custom_adb = state.storage.load_settings().adb_path;
    let status = tokio::task::spawn_blocking(move || devices::list_devices(&custom_adb))
        .await
        .unwrap();
    Json(status)
}

async fn restart_adb(State(state): State<AppState>) -> impl IntoResponse {
    let custom_adb = state.storage.load_settings().adb_path;
    let res = tokio::task::spawn_blocking(move || devices::restart_adb_server(&custom_adb))
        .await
        .unwrap();
    match res {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct InspectTargetReq {
    path: String,
}

async fn inspect_target(Json(req): Json<InspectTargetReq>) -> impl IntoResponse {
    let path = req.path;
    let res = tokio::task::spawn_blocking(move || devices::inspect_deploy_target(&path))
        .await
        .unwrap();
    Json(res)
}

#[derive(Deserialize)]
struct CompatibilityReq {
    serial: String,
    target_path: String,
}

async fn device_compatibility(
    State(state): State<AppState>,
    Json(req): Json<CompatibilityReq>,
) -> impl IntoResponse {
    let custom_adb = state.storage.load_settings().adb_path;
    let res = tokio::task::spawn_blocking(move || {
        devices::check_deploy_compatibility(&custom_adb, &req.serial, &req.target_path)
    })
    .await
    .unwrap();
    match res {
        Ok(c) => (StatusCode::OK, Json(serde_json::to_value(c).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct DeployReq {
    serial: String,
    target_path: String,
    options: Option<DeployOptions>,
}

async fn deploy_target(
    State(state): State<AppState>,
    Json(req): Json<DeployReq>,
) -> impl IntoResponse {
    let custom_adb = state.storage.load_settings().adb_path;
    match devices::deploy_target(
        &state.storage,
        &state.runner,
        &custom_adb,
        req.serial,
        req.target_path,
        req.options.unwrap_or_default(),
    ) {
        Ok(task_id) => (StatusCode::OK, Json(json!({ "ok": true, "task_id": task_id }))),
        Err(e) => err_resp(e),
    }
}

async fn upload_and_inspect(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> impl IntoResponse {
    let upload_dir = state.storage.data_dir.join("uploads");
    let _ = std::fs::create_dir_all(&upload_dir);
    let mut saved_path = None;

    while let Ok(Some(field)) = multipart.next_field().await {
        let filename = field
            .file_name()
            .map(|n| n.replace(['/', '\\'], "_"))
            .unwrap_or_else(|| format!("upload-{}.bin", Uuid::new_v4()));
        if let Ok(bytes) = field.bytes().await {
            let dest = upload_dir.join(format!("{}_{}", Uuid::new_v4().simple(), filename));
            if std::fs::write(&dest, &bytes).is_ok() {
                saved_path = Some(dest.to_string_lossy().to_string());
                break;
            }
        }
    }

    match saved_path {
        Some(p) => {
            let insp = devices::inspect_deploy_target(&p);
            (StatusCode::OK, Json(serde_json::to_value(insp).unwrap()))
        }
        None => err_resp("Nessun file ricevuto.".into()),
    }
}

async fn deploy_history(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.storage.load_deploy_history())
}

#[derive(Deserialize)]
struct SerialQuery {
    serial: String,
    third_party: Option<bool>,
    level: Option<String>,
    search: Option<String>,
    lines: Option<usize>,
}

async fn reverse_list(
    State(state): State<AppState>,
    Query(q): Query<SerialQuery>,
) -> impl IntoResponse {
    let adb = state.storage.load_settings().adb_path;
    match devices::list_reverse_ports(&adb, &q.serial) {
        Ok(list) => (StatusCode::OK, Json(serde_json::to_value(list).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct ReverseAddReq {
    serial: String,
    device_port: u16,
    host_port: u16,
}

async fn reverse_add(
    State(state): State<AppState>,
    Json(req): Json<ReverseAddReq>,
) -> impl IntoResponse {
    let adb = state.storage.load_settings().adb_path;
    match devices::add_reverse_port(&adb, &req.serial, req.device_port, req.host_port) {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct ReverseRemoveReq {
    serial: String,
    device_port: Option<u16>,
    all: Option<bool>,
}

async fn reverse_remove(
    State(state): State<AppState>,
    Json(req): Json<ReverseRemoveReq>,
) -> impl IntoResponse {
    let adb = state.storage.load_settings().adb_path;
    let res = if req.all.unwrap_or(false) {
        devices::remove_all_reverse_ports(&adb, &req.serial)
    } else if let Some(dp) = req.device_port {
        devices::remove_reverse_port(&adb, &req.serial, dp)
    } else {
        Err("Specifica device_port o all=true".into())
    };
    match res {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

async fn logcat_get(
    State(state): State<AppState>,
    Query(q): Query<SerialQuery>,
) -> impl IntoResponse {
    let adb = state.storage.load_settings().adb_path;
    let level = q.level.unwrap_or_else(|| "V".into());
    let search = q.search.unwrap_or_default();
    let lines = q.lines.unwrap_or(200);
    let res = tokio::task::spawn_blocking(move || {
        devices::get_logcat(&adb, &q.serial, &level, &search, lines)
    })
    .await
    .unwrap();
    match res {
        Ok(lines) => (StatusCode::OK, Json(serde_json::to_value(lines).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct SerialReq {
    serial: String,
}

async fn logcat_clear(
    State(state): State<AppState>,
    Json(req): Json<SerialReq>,
) -> impl IntoResponse {
    let adb = state.storage.load_settings().adb_path;
    match devices::clear_logcat(&adb, &req.serial) {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

async fn packages_list(
    State(state): State<AppState>,
    Query(q): Query<SerialQuery>,
) -> impl IntoResponse {
    let adb = state.storage.load_settings().adb_path;
    let tp = q.third_party.unwrap_or(true);
    let res = tokio::task::spawn_blocking(move || devices::list_packages(&adb, &q.serial, tp))
        .await
        .unwrap();
    match res {
        Ok(pkgs) => (StatusCode::OK, Json(serde_json::to_value(pkgs).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct PackageActionReq {
    serial: String,
    package: String,
    action: String,
}

async fn package_action(
    State(state): State<AppState>,
    Json(req): Json<PackageActionReq>,
) -> impl IntoResponse {
    let adb = state.storage.load_settings().adb_path;
    match devices::package_action(&adb, &req.serial, &req.package, &req.action) {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

async fn device_screenshot(
    State(state): State<AppState>,
    Json(req): Json<SerialReq>,
) -> impl IntoResponse {
    let adb = state.storage.load_settings().adb_path;
    let storage = state.storage.clone();
    let res = tokio::task::spawn_blocking(move || {
        devices::take_screenshot(&storage, &adb, &req.serial)
    })
    .await
    .unwrap();
    match res {
        Ok(s) => (StatusCode::OK, Json(serde_json::to_value(s).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct DeviceActionReq {
    serial: Option<String>,
    action: String,
    value: Option<String>,
    dest: Option<String>,
    port: Option<u16>,
}

async fn device_action(
    State(state): State<AppState>,
    Json(req): Json<DeviceActionReq>,
) -> impl IntoResponse {
    let adb = state.storage.load_settings().adb_path;
    let serial = req.serial.unwrap_or_default();
    let value = req.value.unwrap_or_default();
    let dest = req.dest.unwrap_or_else(|| "/sdcard/Download/".into());
    let res = match req.action.as_str() {
        "open_url" => devices::open_url_on_device(&adb, &serial, &value),
        "input_text" => devices::input_text_on_device(&adb, &serial, &value),
        "keyevent" => devices::send_keyevent(&adb, &serial, &value),
        "push_file" => devices::push_file_to_device(&adb, &serial, &value, &dest),
        "enable_wifi" => devices::enable_wifi_adb(&adb, &serial, req.port.unwrap_or(5555)),
        "connect_wifi" => devices::connect_wifi_adb(&adb, &value),
        "shell" => devices::run_adb_shell(&adb, &serial, &value),
        "reboot" => devices::reboot_device(&adb, &serial, &value),
        _ => Err(format!("Unsupported device action: {}", req.action)),
    };
    match res {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

// Snippets & Scratchpad
async fn get_snippets(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.storage.load_snippets())
}

async fn save_snippets(
    State(state): State<AppState>,
    Json(items): Json<Vec<Snippet>>,
) -> impl IntoResponse {
    match state.storage.save_snippets(&items) {
        Ok(()) => (StatusCode::OK, Json(serde_json::to_value(items).unwrap())),
        Err(e) => err_resp(e),
    }
}

async fn get_scratchpads(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.storage.load_scratchpads())
}

async fn save_scratchpads(
    State(state): State<AppState>,
    Json(tabs): Json<Vec<ScratchpadTab>>,
) -> impl IntoResponse {
    match state.storage.save_scratchpads(&tabs) {
        Ok(()) => (StatusCode::OK, Json(serde_json::to_value(tabs).unwrap())),
        Err(e) => err_resp(e),
    }
}

// Clipboard
async fn get_clipboard(State(state): State<AppState>) -> impl IntoResponse {
    let sys_text = clipboard::read_system_clipboard();
    if let Some(txt) = &sys_text {
        let _ = clipboard::record_clipboard_item(&state.storage, txt);
    }
    Json(json!({
        "current": sys_text.unwrap_or_default(),
        "history": state.storage.load_clipboard(),
    }))
}

#[derive(Deserialize)]
struct ClipboardReq {
    action: String,
    id: Option<String>,
    text: Option<String>,
}

async fn clipboard_action(
    State(state): State<AppState>,
    Json(req): Json<ClipboardReq>,
) -> impl IntoResponse {
    match req.action.as_str() {
        "copy" => {
            if let Some(t) = req.text {
                let _ = clipboard::write_system_clipboard(&t);
                let items = clipboard::record_clipboard_item(&state.storage, &t);
                return (StatusCode::OK, Json(serde_json::to_value(items).unwrap()));
            }
            err_resp("Missing text".into())
        }
        "record" => {
            let items = clipboard::record_clipboard_item(&state.storage, req.text.as_deref().unwrap_or(""));
            (StatusCode::OK, Json(serde_json::to_value(items).unwrap()))
        }
        "pin" => {
            let items = clipboard::toggle_pin(&state.storage, req.id.as_deref().unwrap_or(""));
            (StatusCode::OK, Json(serde_json::to_value(items).unwrap()))
        }
        "delete" => {
            let items = clipboard::delete_entry(&state.storage, req.id.as_deref().unwrap_or(""));
            (StatusCode::OK, Json(serde_json::to_value(items).unwrap()))
        }
        "clear" => {
            let items = clipboard::clear_unpinned(&state.storage);
            (StatusCode::OK, Json(serde_json::to_value(items).unwrap()))
        }
        _ => err_resp("Unknown clipboard action".into()),
    }
}

// HTTP & Network Inspector
async fn http_store_get(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.storage.load_http_store())
}

async fn http_store_save(
    State(state): State<AppState>,
    Json(saved): Json<Vec<SavedHttpRequest>>,
) -> impl IntoResponse {
    let mut store = state.storage.load_http_store();
    store.saved = saved;
    match state.storage.save_http_store(&store) {
        Ok(()) => (StatusCode::OK, Json(serde_json::to_value(store).unwrap())),
        Err(e) => err_resp(e),
    }
}

async fn http_env_save(
    State(state): State<AppState>,
    Json(env_vars): Json<Vec<KeyValuePair>>,
) -> impl IntoResponse {
    let mut store = state.storage.load_http_store();
    store.env_vars = env_vars;
    match state.storage.save_http_store(&store) {
        Ok(()) => (StatusCode::OK, Json(serde_json::to_value(store).unwrap())),
        Err(e) => err_resp(e),
    }
}

async fn http_history_clear(State(state): State<AppState>) -> impl IntoResponse {
    let mut store = state.storage.load_http_store();
    store.history.clear();
    match state.storage.save_http_store(&store) {
        Ok(()) => (StatusCode::OK, Json(serde_json::to_value(store).unwrap())),
        Err(e) => err_resp(e),
    }
}

async fn http_send(
    State(state): State<AppState>,
    Json(req): Json<SavedHttpRequest>,
) -> impl IntoResponse {
    let res = network::send_http_request(&state.storage, req).await;
    Json(res)
}

#[derive(Deserialize)]
struct NetQuery {
    host: String,
    port: Option<u16>,
    timeout_ms: Option<u64>,
}

async fn net_tcp(Query(q): Query<NetQuery>) -> impl IntoResponse {
    Json(network::tcp_port_check(&q.host, q.port.unwrap_or(80), q.timeout_ms.unwrap_or(3000)).await)
}

#[derive(Deserialize)]
struct NetScanReq {
    host: String,
    ports: Vec<u16>,
}

async fn net_scan(Json(req): Json<NetScanReq>) -> impl IntoResponse {
    Json(network::batch_port_scan(&req.host, &req.ports).await)
}

async fn net_dns(Query(q): Query<NetQuery>) -> impl IntoResponse {
    Json(network::dns_lookup(&q.host).await)
}

async fn net_tls(Query(q): Query<NetQuery>) -> impl IntoResponse {
    Json(network::inspect_tls_cert(&q.host, q.port.unwrap_or(443)).await)
}

// .env Inspector
#[derive(Deserialize)]
struct EnvListQuery {
    project_path: String,
}

async fn env_list(Query(q): Query<EnvListQuery>) -> impl IntoResponse {
    Json(env_inspector::list_env_files(&q.project_path))
}

#[derive(Deserialize)]
struct EnvPathQuery {
    path: String,
}

async fn env_read(Query(q): Query<EnvPathQuery>) -> impl IntoResponse {
    match env_inspector::read_env_file(&q.path) {
        Ok(entries) => (StatusCode::OK, Json(serde_json::to_value(entries).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct EnvWriteReq {
    path: String,
    entries: Vec<env_inspector::EnvEntry>,
}

async fn env_write(Json(req): Json<EnvWriteReq>) -> impl IntoResponse {
    match env_inspector::write_env_file(&req.path, &req.entries) {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct EnvDiffQuery {
    env_path: String,
    example_path: String,
}

async fn env_diff(Query(q): Query<EnvDiffQuery>) -> impl IntoResponse {
    match env_inspector::diff_env_files(&q.env_path, &q.example_path) {
        Ok(d) => (StatusCode::OK, Json(serde_json::to_value(d).unwrap())),
        Err(e) => err_resp(e),
    }
}

#[derive(Deserialize)]
struct EnvCreateReq {
    example_path: String,
}

async fn env_create_from_example(Json(req): Json<EnvCreateReq>) -> impl IntoResponse {
    match env_inspector::create_env_from_example(&req.example_path) {
        Ok(path) => (StatusCode::OK, Json(json!({ "ok": true, "path": path }))),
        Err(e) => err_resp(e),
    }
}

// Cleaner & Docker
#[derive(Deserialize)]
struct CleanerScanReq {
    roots: Option<Vec<String>>,
}

async fn cleaner_scan(
    State(state): State<AppState>,
    Json(req): Json<CleanerScanReq>,
) -> impl IntoResponse {
    let settings = state.storage.load_settings();
    let roots = req.roots.filter(|r| !r.is_empty()).unwrap_or(settings.scan_roots);
    let res = tokio::task::spawn_blocking(move || cleaner::scan_artifacts(&roots))
        .await
        .unwrap();
    Json(res)
}

#[derive(Deserialize)]
struct CleanerTrashReq {
    paths: Vec<String>,
}

async fn cleaner_trash(Json(req): Json<CleanerTrashReq>) -> impl IntoResponse {
    let res = tokio::task::spawn_blocking(move || cleaner::trash_artifacts(&req.paths))
        .await
        .unwrap();
    Json(res)
}

async fn docker_list() -> impl IntoResponse {
    let status = tokio::task::spawn_blocking(docker::list_containers)
        .await
        .unwrap();
    Json(status)
}

#[derive(Deserialize)]
struct DockerActionReq {
    id: String,
    action: String,
    tail: Option<usize>,
}

async fn docker_action(Json(req): Json<DockerActionReq>) -> impl IntoResponse {
    let res = if req.action == "logs" {
        docker::container_logs(&req.id, req.tail.unwrap_or(150))
    } else {
        docker::container_action(&req.id, &req.action)
    };
    match res {
        Ok(msg) => (StatusCode::OK, Json(json!({ "ok": true, "message": msg }))),
        Err(e) => err_resp(e),
    }
}

#[derive(Serialize)]
struct StartupBanner {
    url: String,
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();
    let state = AppState::new();
    let runner = state.runner.clone();
    let port: u16 = std::env::var("DEVBOARD_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(47890);

    let api = Router::new()
        .route("/health", get(health))
        .route("/os", get(get_os_info))
        .route("/os/open-ide", post(open_ide))
        .route("/os/open-terminal", post(open_terminal))
        .route("/os/open-explorer", post(open_explorer))
        .route("/os/open-url", post(open_url))
        .route("/fs/browse", get(browse_fs))
        .route("/settings", get(get_settings).post(save_settings))
        .route("/backup/export", get(export_backup))
        .route("/backup/import", post(import_backup))
        .route("/telemetry", get(get_telemetry))
        .route("/ports", get(list_ports))
        .route("/ports/kill", post(kill_port_process))
        .route("/projects", get(list_projects))
        .route("/projects/meta", post(save_project_meta))
        .route("/projects/git", get(project_git_details))
        .route("/projects/git/action", post(project_git_action))
        .route("/projects/analytics", get(project_analytics))
        .route("/projects/git/graph", get(project_git_graph))
        .route("/projects/git/commit", get(project_git_commit_detail).post(project_git_commit))
        .route("/projects/git/diff", get(project_git_diff))
        .route("/projects/git/stage", post(project_git_stage))
        .route("/projects/git/push", post(project_git_push))
        .route("/projects/git/branch", post(project_git_branch))
        .route("/projects/prs", get(project_prs_list))
        .route("/projects/prs/detail", get(project_prs_detail))
        .route("/projects/prs/create", post(project_prs_create))
        .route("/projects/prs/action", post(project_prs_action))
        .route("/tasks", get(list_tasks))
        .route("/tasks/start", post(start_task))
        .route("/tasks/logs", get(task_logs))
        .route("/tasks/stop", post(stop_task))
        .route("/tasks/clear", post(clear_task))
        .route("/tasks/input", post(task_input))
        .route("/launch/groups", get(get_launch_groups).post(save_launch_groups))
        .route("/launch/runs", get(list_launch_runs))
        .route("/launch/start", post(start_launch_group))
        .route("/launch/stop", post(stop_launch_group))
        .route("/activity", get(get_activity))
        .route("/catcher", get(catcher_status))
        .route("/catcher/config", post(catcher_config))
        .route("/catcher/action", post(catcher_action))
        .route("/devices", get(list_devices))
        .route("/devices/restart-adb", post(restart_adb))
        .route("/devices/inspect", post(inspect_target))
        .route("/devices/compatibility", post(device_compatibility))
        .route("/devices/upload-inspect", post(upload_and_inspect).layer(DefaultBodyLimit::max(512 * 1024 * 1024)))
        .route("/devices/deploy", post(deploy_target))
        .route("/devices/history", get(deploy_history))
        .route("/devices/reverse", get(reverse_list).post(reverse_add).delete(reverse_remove))
        .route("/devices/reverse/remove", post(reverse_remove))
        .route("/devices/logcat", get(logcat_get))
        .route("/devices/logcat/clear", post(logcat_clear))
        .route("/devices/packages", get(packages_list))
        .route("/devices/packages/action", post(package_action))
        .route("/devices/screenshot", post(device_screenshot))
        .route("/devices/action", post(device_action))
        .route("/snippets", get(get_snippets).post(save_snippets))
        .route("/scratchpads", get(get_scratchpads).post(save_scratchpads))
        .route("/clipboard", get(get_clipboard).post(clipboard_action))
        .route("/http/store", get(http_store_get))
        .route("/http/saved", post(http_store_save))
        .route("/http/env", post(http_env_save))
        .route("/http/history/clear", post(http_history_clear))
        .route("/http/send", post(http_send))
        .route("/net/tcp", get(net_tcp))
        .route("/net/scan", post(net_scan))
        .route("/net/dns", get(net_dns))
        .route("/net/tls", get(net_tls))
        .route("/env/list", get(env_list))
        .route("/env/read", get(env_read))
        .route("/env/write", post(env_write))
        .route("/env/diff", get(env_diff))
        .route("/env/create-from-example", post(env_create_from_example))
        .route("/cleaner/scan", post(cleaner_scan))
        .route("/cleaner/trash", post(cleaner_trash))
        .route("/docker", get(docker_list))
        .route("/docker/action", post(docker_action))
        .with_state(state);

    let api = api.layer(middleware::from_fn_with_state(port, guard));
    let mut app = Router::new().nest("/api", api);
    let dist_path = std::path::PathBuf::from("dist");
    if dist_path.is_dir() {
        app = app.fallback_service(ServeDir::new(dist_path));
    }

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let banner = StartupBanner {
        url: format!("http://{addr}"),
    };
    println!("DevBoard server listening on {}", banner.url);

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind DevBoard server port");
    tokio::select! {
        res = async { axum::serve(listener, app).await } => res.expect("Server error"),
        _ = tokio::signal::ctrl_c() => {}
    }
    runner.shutdown();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        pairs.iter().map(|(k, v)| (k.parse().unwrap(), v.parse().unwrap())).collect()
    }

    #[test]
    fn only_devboard_pages_reach_the_api() {
        let ok = |h: &[(&'static str, &'static str)]| is_trusted_request(&headers(h), 47890);
        let host = ("host", "127.0.0.1:47890");
        assert!(ok(&[host]));
        assert!(ok(&[host, ("origin", "http://localhost:47890")]));
        assert!(ok(&[host, ("origin", "http://127.0.0.1:5173")]));
        assert!(!ok(&[host, ("origin", "https://evil.example")]));
        assert!(!ok(&[host, ("origin", "http://localhost:3000")]));
        assert!(!ok(&[host, ("origin", "null")]));
        assert!(!ok(&[host, ("sec-fetch-site", "cross-site")]));
        assert!(!ok(&[("host", "evil.example:47890")]));
        assert!(!ok(&[]));
    }
}
