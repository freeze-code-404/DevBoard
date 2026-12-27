import { invoke } from "@tauri-apps/api/core";
import type {
  ActivityReport,
  CatcherConfig,
  CatcherStatus,
  LaunchGroup,
  LaunchRun,
  AdbStatus,
  AppSettings,
  ArtifactEntry,
  BrowseResult,
  ClipboardEntry,
  CreatePrRequest,
  DeployCompatibilityCheck,
  DeployHistoryEntry,
  DeployOptions,
  DeployTargetInspection,
  DnsLookupResult,
  DockerStatus,
  EnvDiffResult,
  EnvEntry,
  EnvFileInfo,
  GitCommitDetail,
  GitDetails,
  GitGraphResponse,
  HttpResponseResult,
  HttpStore,
  KeyValuePair,
  OsInfo,
  PortEntry,
  PrCenterStatus,
  ProjectAnalytics,
  ProjectInfo,
  ProjectMeta,
  PullRequestDetail,
  PullRequestSummary,
  ReversePortRule,
  SavedHttpRequest,
  ScratchpadTab,
  ScreenshotResult,
  Snippet,
  TaskLogsResponse,
  TaskSummary,
  TcpCheckResult,
  TelemetrySnapshot,
  TlsCertResult,
  TrashResult,
} from "./types";

export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const apiBase = "/api";

async function httpJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 140)}`);
      }
      throw new Error(`Risposta non valida dal backend (HTTP ${res.status})`);
    }
  }
  if (!res.ok) {
    const errMsg =
      data && typeof data === "object" && "error" in data && typeof (data as { error?: unknown }).error === "string"
        ? (data as { error: string }).error
        : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

export const backend = {
  async getOsInfo(): Promise<OsInfo> {
    if (isTauri()) return invoke("get_os_info");
    return httpJson("/os");
  },

  async openInIde(path: string, cmd?: string): Promise<void> {
    if (isTauri()) return invoke("open_in_ide", { path, cmd });
    await httpJson("/os/open-ide", { method: "POST", body: JSON.stringify({ path, cmd }) });
  },

  async openInTerminal(path: string, cmd?: string): Promise<void> {
    if (isTauri()) return invoke("open_in_terminal", { path, cmd });
    await httpJson("/os/open-terminal", { method: "POST", body: JSON.stringify({ path, cmd }) });
  },

  async openInExplorer(path: string): Promise<void> {
    if (isTauri()) return invoke("open_in_explorer", { path });
    await httpJson("/os/open-explorer", { method: "POST", body: JSON.stringify({ path }) });
  },

  async openExternalUrl(url: string): Promise<void> {
    if (isTauri()) return invoke("open_external_url", { url });
    await httpJson("/os/open-url", { method: "POST", body: JSON.stringify({ url }) });
  },

  async browseDirectory(
    path?: string,
    dirsOnly = false,
    extensions: string[] = []
  ): Promise<BrowseResult> {
    if (isTauri()) return invoke("browse_directory", { path, dirsOnly, extensions });
    const q = new URLSearchParams();
    if (path) q.set("path", path);
    if (dirsOnly) q.set("dirs_only", "true");
    if (extensions.length) q.set("ext", extensions.join(","));
    return httpJson(`/fs/browse?${q.toString()}`);
  },

  async pickNativePath(opts: {
    directory?: boolean;
    title?: string;
    extensions?: string[];
  }): Promise<string | null> {
    if (!isTauri()) return null;
    const { open } = await import("@tauri-apps/plugin-dialog");
    const res = await open({
      directory: !!opts.directory,
      multiple: false,
      title: opts.title,
      filters: opts.extensions?.length
        ? [{ name: "Target", extensions: opts.extensions }]
        : undefined,
    });
    return typeof res === "string" ? res : null;
  },

  async getSettings(): Promise<AppSettings> {
    if (isTauri()) return invoke("get_settings");
    return httpJson("/settings");
  },

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    if (isTauri()) return invoke("save_settings", { settings });
    return httpJson("/settings", { method: "POST", body: JSON.stringify(settings) });
  },

  async exportBackup(): Promise<unknown> {
    if (isTauri()) return invoke("export_backup");
    return httpJson("/backup/export");
  },

  async importBackup(backup: unknown): Promise<void> {
    if (isTauri()) return invoke("import_backup", { backup });
    await httpJson("/backup/import", { method: "POST", body: JSON.stringify(backup) });
  },

  async getTelemetry(): Promise<TelemetrySnapshot> {
    if (isTauri()) return invoke("get_telemetry");
    return httpJson("/telemetry");
  },

  async listPorts(): Promise<PortEntry[]> {
    if (isTauri()) return invoke("list_ports");
    return httpJson("/ports");
  },

  async killProcess(pid: number, force = false): Promise<string> {
    if (isTauri()) return invoke("kill_process", { pid, force });
    const res = await httpJson<{ message: string }>("/ports/kill", {
      method: "POST",
      body: JSON.stringify({ pid, force }),
    });
    return res.message;
  },

  async listProjects(): Promise<ProjectInfo[]> {
    if (isTauri()) return invoke("list_projects");
    return httpJson("/projects");
  },

  async saveProjectMeta(path: string, meta: ProjectMeta): Promise<ProjectMeta> {
    if (isTauri()) return invoke("save_project_meta", { path, meta });
    return httpJson("/projects/meta", { method: "POST", body: JSON.stringify({ path, meta }) });
  },

  async getGitDetails(path: string): Promise<GitDetails> {
    if (isTauri()) return invoke("get_git_details", { path });
    return httpJson(`/projects/git?path=${encodeURIComponent(path)}`);
  },

  async gitQuickAction(
    path: string,
    action: "fetch" | "pull" | "stash" | "stash_pop" | "checkout",
    arg?: string
  ): Promise<string> {
    if (isTauri()) return invoke("git_quick_action", { path, action, arg });
    const r = await httpJson<{ message: string }>("/projects/git/action", {
      method: "POST",
      body: JSON.stringify({ path, action, arg }),
    });
    return r.message;
  },

  async getProjectAnalytics(path: string): Promise<ProjectAnalytics> {
    if (isTauri()) return invoke("get_project_analytics", { path });
    return httpJson(`/projects/analytics?path=${encodeURIComponent(path)}`);
  },

  async getGitGraph(path: string, limit = 60): Promise<GitGraphResponse> {
    if (isTauri()) return invoke("get_git_graph", { path, limit });
    return httpJson(`/projects/git/graph?path=${encodeURIComponent(path)}&limit=${limit}`);
  },

  async getCommitDetail(path: string, hash: string): Promise<GitCommitDetail> {
    if (isTauri()) return invoke("get_commit_detail", { path, hash });
    return httpJson(
      `/projects/git/commit?path=${encodeURIComponent(path)}&hash=${encodeURIComponent(hash)}`
    );
  },

  async getWorkingDiff(path: string, filePath?: string, staged = false): Promise<string> {
    if (isTauri()) return invoke("get_working_diff", { path, filePath, staged });
    const q = new URLSearchParams({ path, staged: String(staged) });
    if (filePath) q.set("file_path", filePath);
    const r = await httpJson<{ diff: string }>(`/projects/git/diff?${q.toString()}`);
    return r.diff;
  },

  async gitStageAction(
    path: string,
    action: "stage_all" | "unstage_all" | "stage_file" | "unstage_file" | "discard_file",
    filePath?: string
  ): Promise<string> {
    if (isTauri()) return invoke("git_stage_action", { path, action, filePath });
    const r = await httpJson<{ message: string }>("/projects/git/stage", {
      method: "POST",
      body: JSON.stringify({ path, action, file_path: filePath }),
    });
    return r.message;
  },

  async gitCommit(path: string, message: string, stageAll = false): Promise<string> {
    if (isTauri()) return invoke("git_commit", { path, message, stageAll });
    const r = await httpJson<{ message: string }>("/projects/git/commit", {
      method: "POST",
      body: JSON.stringify({ path, message, stage_all: stageAll }),
    });
    return r.message;
  },

  async gitPush(path: string, setUpstream = false, forceWithLease = false): Promise<string> {
    if (isTauri()) return invoke("git_push", { path, setUpstream, forceWithLease });
    const r = await httpJson<{ message: string }>("/projects/git/push", {
      method: "POST",
      body: JSON.stringify({ path, set_upstream: setUpstream, force_with_lease: forceWithLease }),
    });
    return r.message;
  },

  async gitCreateBranch(path: string, branchName: string, checkout = true): Promise<string> {
    if (isTauri()) return invoke("git_create_branch", { path, branchName, checkout });
    const r = await httpJson<{ message: string }>("/projects/git/branch", {
      method: "POST",
      body: JSON.stringify({ path, branch_name: branchName, checkout }),
    });
    return r.message;
  },

  async listPullRequests(
    path: string,
    state: "open" | "closed" | "all" = "open"
  ): Promise<PrCenterStatus> {
    if (isTauri()) return invoke("list_pull_requests", { path, state });
    return httpJson(`/projects/prs?path=${encodeURIComponent(path)}&state=${encodeURIComponent(state)}`);
  },

  async getPullRequestDetail(path: string, number: number): Promise<PullRequestDetail> {
    if (isTauri()) return invoke("get_pull_request_detail", { path, number });
    return httpJson(`/projects/prs/detail?path=${encodeURIComponent(path)}&number=${number}`);
  },

  async createPullRequest(path: string, req: CreatePrRequest): Promise<PullRequestSummary> {
    if (isTauri()) return invoke("create_pull_request", { path, req });
    return httpJson("/projects/prs/create", {
      method: "POST",
      body: JSON.stringify({ path, req }),
    });
  },

  async prAction(
    path: string,
    number: number,
    action:
      | "checkout"
      | "merge_squash"
      | "merge_commit"
      | "merge_rebase"
      | "close"
      | "reopen"
      | "ready"
      | "comment"
      | "approve",
    body?: string
  ): Promise<string> {
    if (isTauri()) return invoke("pr_action", { path, number, action, body });
    const r = await httpJson<{ message: string }>("/projects/prs/action", {
      method: "POST",
      body: JSON.stringify({ path, number, action, body }),
    });
    return r.message;
  },

  async startTask(label: string, command: string, cwd: string): Promise<TaskSummary> {
    if (isTauri()) return invoke("start_task", { label, command, cwd });
    return httpJson("/tasks/start", {
      method: "POST",
      body: JSON.stringify({ label, command, cwd }),
    });
  },

  async sendTaskInput(id: string, text: string): Promise<void> {
    if (isTauri()) return invoke("send_task_input", { id, text });
    await httpJson("/tasks/input", { method: "POST", body: JSON.stringify({ id, text }) });
  },

  async getLaunchGroups(): Promise<LaunchGroup[]> {
    if (isTauri()) return invoke("get_launch_groups");
    return httpJson("/launch/groups");
  },

  async saveLaunchGroups(groups: LaunchGroup[]): Promise<LaunchGroup[]> {
    if (isTauri()) return invoke("save_launch_groups", { groups });
    return httpJson("/launch/groups", { method: "POST", body: JSON.stringify(groups) });
  },

  async listLaunchRuns(): Promise<LaunchRun[]> {
    if (isTauri()) return invoke("list_launch_runs");
    return httpJson("/launch/runs");
  },

  async startLaunchGroup(id: string): Promise<void> {
    if (isTauri()) return invoke("start_launch_group", { id });
    await httpJson("/launch/start", { method: "POST", body: JSON.stringify({ id }) });
  },

  async stopLaunchGroup(id: string): Promise<void> {
    if (isTauri()) {
      await invoke("stop_launch_group", { id });
      return;
    }
    await httpJson("/launch/stop", { method: "POST", body: JSON.stringify({ id }) });
  },

  async getActivity(days: number, onlyMine: boolean): Promise<ActivityReport> {
    if (isTauri()) return invoke("get_activity", { days, onlyMine });
    return httpJson(`/activity?days=${days}&only_mine=${onlyMine}`);
  },

  async getCatcherStatus(): Promise<CatcherStatus> {
    if (isTauri()) return invoke("catcher_status");
    return httpJson("/catcher");
  },

  async saveCatcherConfig(config: CatcherConfig): Promise<CatcherStatus> {
    if (isTauri()) return invoke("save_catcher_config", { config });
    return httpJson("/catcher/config", { method: "POST", body: JSON.stringify(config) });
  },

  async catcherAction(action: "start" | "stop" | "clear"): Promise<CatcherStatus> {
    if (isTauri()) return invoke("catcher_action", { action });
    return httpJson("/catcher/action", { method: "POST", body: JSON.stringify({ action }) });
  },

  /** Desktop only: in the browser there is no system-wide hotkey to register. */
  async setGlobalShortcut(shortcut: string): Promise<void> {
    if (isTauri()) await invoke("set_global_shortcut", { shortcut });
  },

  async listTasks(): Promise<TaskSummary[]> {
    if (isTauri()) return invoke("list_tasks");
    return httpJson("/tasks");
  },

  async getTaskLogs(id: string, sinceSeq = 0): Promise<TaskLogsResponse> {
    if (isTauri()) return invoke("get_task_logs", { id, sinceSeq });
    return httpJson(`/tasks/logs?id=${encodeURIComponent(id)}&since=${sinceSeq}`);
  },

  async stopTask(id: string): Promise<void> {
    if (isTauri()) return invoke("stop_task", { id });
    await httpJson("/tasks/stop", { method: "POST", body: JSON.stringify({ id }) });
  },

  async clearTask(id: string): Promise<void> {
    if (isTauri()) return invoke("clear_task", { id });
    await httpJson("/tasks/clear", { method: "POST", body: JSON.stringify({ id }) });
  },

  async listDevices(): Promise<AdbStatus> {
    if (isTauri()) return invoke("list_devices");
    return httpJson("/devices");
  },

  async restartAdb(): Promise<string> {
    if (isTauri()) return invoke("restart_adb");
    const r = await httpJson<{ message: string }>("/devices/restart-adb", { method: "POST" });
    return r.message;
  },

  async inspectDeployTarget(path: string): Promise<DeployTargetInspection> {
    if (isTauri()) return invoke("inspect_deploy_target", { path });
    return httpJson("/devices/inspect", { method: "POST", body: JSON.stringify({ path }) });
  },

  async checkDeployCompatibility(
    serial: string,
    targetPath: string
  ): Promise<DeployCompatibilityCheck> {
    if (isTauri()) return invoke("check_deploy_compatibility", { serial, targetPath });
    return httpJson("/devices/compatibility", {
      method: "POST",
      body: JSON.stringify({ serial, target_path: targetPath }),
    });
  },

  async uploadAndInspectFile(file: File): Promise<DeployTargetInspection> {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`${apiBase}/devices/upload-inspect`, { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || "Upload failed");
    return data as DeployTargetInspection;
  },

  async deployTarget(
    serial: string,
    targetPath: string,
    options: DeployOptions
  ): Promise<string> {
    if (isTauri()) return invoke("deploy_target", { serial, targetPath, options });
    const r = await httpJson<{ task_id: string }>("/devices/deploy", {
      method: "POST",
      body: JSON.stringify({ serial, target_path: targetPath, options }),
    });
    return r.task_id;
  },

  async getDeployHistory(): Promise<DeployHistoryEntry[]> {
    if (isTauri()) return invoke("get_deploy_history");
    return httpJson("/devices/history");
  },

  async listReversePorts(serial: string): Promise<ReversePortRule[]> {
    if (isTauri()) return invoke("list_reverse_ports", { serial });
    return httpJson(`/devices/reverse?serial=${encodeURIComponent(serial)}`);
  },

  async addReversePort(serial: string, devicePort: number, hostPort: number): Promise<string> {
    if (isTauri()) return invoke("add_reverse_port", { serial, devicePort, hostPort });
    const r = await httpJson<{ message: string }>("/devices/reverse", {
      method: "POST",
      body: JSON.stringify({ serial, device_port: devicePort, host_port: hostPort }),
    });
    return r.message;
  },

  async removeReversePort(serial: string, devicePort?: number, all = false): Promise<string> {
    if (isTauri()) return invoke("remove_reverse_port", { serial, devicePort, all });
    const r = await httpJson<{ message: string }>("/devices/reverse/remove", {
      method: "POST",
      body: JSON.stringify({ serial, device_port: devicePort, all }),
    });
    return r.message;
  },

  async getLogcat(serial: string, level = "V", search = "", lines = 250): Promise<string[]> {
    if (isTauri()) return invoke("get_logcat", { serial, level, search, lines });
    const q = new URLSearchParams({ serial, level, search, lines: String(lines) });
    return httpJson(`/devices/logcat?${q.toString()}`);
  },

  async clearLogcat(serial: string): Promise<string> {
    if (isTauri()) return invoke("clear_logcat", { serial });
    const r = await httpJson<{ message: string }>("/devices/logcat/clear", {
      method: "POST",
      body: JSON.stringify({ serial }),
    });
    return r.message;
  },

  async listPackages(serial: string, thirdPartyOnly = true): Promise<string[]> {
    if (isTauri()) return invoke("list_packages", { serial, thirdPartyOnly });
    return httpJson(
      `/devices/packages?serial=${encodeURIComponent(serial)}&third_party=${thirdPartyOnly}`
    );
  },

  async packageAction(serial: string, pkg: string, action: string): Promise<string> {
    if (isTauri()) return invoke("package_action", { serial, package: pkg, action });
    const r = await httpJson<{ message: string }>("/devices/packages/action", {
      method: "POST",
      body: JSON.stringify({ serial, package: pkg, action }),
    });
    return r.message;
  },

  async takeScreenshot(serial: string): Promise<ScreenshotResult> {
    if (isTauri()) return invoke("take_screenshot", { serial });
    return httpJson("/devices/screenshot", { method: "POST", body: JSON.stringify({ serial }) });
  },

  async deviceAction(
    action:
      | "open_url"
      | "input_text"
      | "keyevent"
      | "push_file"
      | "enable_wifi"
      | "connect_wifi"
      | "shell"
      | "reboot",
    opts: { serial?: string; value?: string; dest?: string; port?: number }
  ): Promise<string> {
    if (isTauri()) return invoke("device_action", { action, ...opts });
    const r = await httpJson<{ message: string }>("/devices/action", {
      method: "POST",
      body: JSON.stringify({ action, ...opts }),
    });
    return r.message;
  },

  async getSnippets(): Promise<Snippet[]> {
    if (isTauri()) return invoke("get_snippets");
    return httpJson("/snippets");
  },

  async saveSnippets(items: Snippet[]): Promise<Snippet[]> {
    if (isTauri()) return invoke("save_snippets", { items });
    return httpJson("/snippets", { method: "POST", body: JSON.stringify(items) });
  },

  async getScratchpads(): Promise<ScratchpadTab[]> {
    if (isTauri()) return invoke("get_scratchpads");
    return httpJson("/scratchpads");
  },

  async saveScratchpads(tabs: ScratchpadTab[]): Promise<ScratchpadTab[]> {
    if (isTauri()) return invoke("save_scratchpads", { tabs });
    return httpJson("/scratchpads", { method: "POST", body: JSON.stringify(tabs) });
  },

  async getClipboardState(): Promise<{ current: string; history: ClipboardEntry[] }> {
    if (isTauri()) return invoke("get_clipboard_state");
    return httpJson("/clipboard");
  },

  async clipboardAction(
    action: "copy" | "record" | "pin" | "delete" | "clear",
    opts?: { id?: string; text?: string }
  ): Promise<ClipboardEntry[]> {
    if (isTauri()) return invoke("clipboard_action", { action, ...opts });
    return httpJson("/clipboard", {
      method: "POST",
      body: JSON.stringify({ action, ...opts }),
    });
  },

  async getHttpStore(): Promise<HttpStore> {
    if (isTauri()) return invoke("get_http_store");
    return httpJson("/http/store");
  },

  async saveHttpSaved(saved: SavedHttpRequest[]): Promise<HttpStore> {
    if (isTauri()) return invoke("save_http_saved", { saved });
    return httpJson("/http/saved", { method: "POST", body: JSON.stringify(saved) });
  },

  async saveHttpEnvVars(envVars: KeyValuePair[]): Promise<HttpStore> {
    if (isTauri()) return invoke("save_http_env_vars", { envVars });
    return httpJson("/http/env", { method: "POST", body: JSON.stringify(envVars) });
  },

  async clearHttpHistory(): Promise<HttpStore> {
    if (isTauri()) return invoke("clear_http_history");
    return httpJson("/http/history/clear", { method: "POST" });
  },

  async sendHttpRequest(req: SavedHttpRequest): Promise<HttpResponseResult> {
    if (isTauri()) return invoke("send_http_request", { req });
    return httpJson("/http/send", { method: "POST", body: JSON.stringify(req) });
  },

  async tcpPortCheck(host: string, port: number, timeoutMs = 3000): Promise<TcpCheckResult> {
    if (isTauri()) return invoke("tcp_port_check", { host, port, timeoutMs });
    return httpJson(
      `/net/tcp?host=${encodeURIComponent(host)}&port=${port}&timeout_ms=${timeoutMs}`
    );
  },

  async batchPortScan(host: string, ports: number[]): Promise<TcpCheckResult[]> {
    if (isTauri()) return invoke("batch_port_scan", { host, ports });
    return httpJson("/net/scan", { method: "POST", body: JSON.stringify({ host, ports }) });
  },

  async dnsLookup(host: string): Promise<DnsLookupResult> {
    if (isTauri()) return invoke("dns_lookup", { host });
    return httpJson(`/net/dns?host=${encodeURIComponent(host)}`);
  },

  async inspectTlsCert(host: string, port = 443): Promise<TlsCertResult> {
    if (isTauri()) return invoke("inspect_tls_cert", { host, port });
    return httpJson(`/net/tls?host=${encodeURIComponent(host)}&port=${port}`);
  },

  async listEnvFiles(projectPath: string): Promise<EnvFileInfo[]> {
    if (isTauri()) return invoke("list_env_files", { projectPath });
    return httpJson(`/env/list?project_path=${encodeURIComponent(projectPath)}`);
  },

  async readEnvFile(path: string): Promise<EnvEntry[]> {
    if (isTauri()) return invoke("read_env_file", { path });
    return httpJson(`/env/read?path=${encodeURIComponent(path)}`);
  },

  async writeEnvFile(path: string, entries: EnvEntry[]): Promise<void> {
    if (isTauri()) return invoke("write_env_file", { path, entries });
    await httpJson("/env/write", { method: "POST", body: JSON.stringify({ path, entries }) });
  },

  async diffEnvFiles(envPath: string, examplePath: string): Promise<EnvDiffResult> {
    if (isTauri()) return invoke("diff_env_files", { envPath, examplePath });
    return httpJson(
      `/env/diff?env_path=${encodeURIComponent(envPath)}&example_path=${encodeURIComponent(examplePath)}`
    );
  },

  async createEnvFromExample(examplePath: string): Promise<string> {
    if (isTauri()) return invoke("create_env_from_example", { examplePath });
    const r = await httpJson<{ path: string }>("/env/create-from-example", {
      method: "POST",
      body: JSON.stringify({ example_path: examplePath }),
    });
    return r.path;
  },

  async scanArtifacts(roots?: string[]): Promise<ArtifactEntry[]> {
    if (isTauri()) return invoke("scan_artifacts", { roots });
    return httpJson("/cleaner/scan", { method: "POST", body: JSON.stringify({ roots }) });
  },

  async trashArtifacts(paths: string[]): Promise<TrashResult> {
    if (isTauri()) return invoke("trash_artifacts", { paths });
    return httpJson("/cleaner/trash", { method: "POST", body: JSON.stringify({ paths }) });
  },

  async listDockerContainers(): Promise<DockerStatus> {
    if (isTauri()) return invoke("list_docker_containers");
    return httpJson("/docker");
  },

  async dockerAction(id: string, action: "start" | "stop" | "restart" | "logs", tail = 150): Promise<string> {
    if (isTauri()) return invoke("docker_action", { id, action, tail });
    const r = await httpJson<{ message: string }>("/docker/action", {
      method: "POST",
      body: JSON.stringify({ id, action, tail }),
    });
    return r.message;
  },
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatRelativeTime(ts?: number | null): string {
  if (!ts) return "—";
  const now = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, now - ts);
  if (diff < 60) return `${diff}s fa`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m fa`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h fa`;
  return `${Math.floor(diff / 86400)}g fa`;
}

export function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(() => backend.clipboardAction("copy", { text }).then(() => undefined));
  }
  return backend.clipboardAction("copy", { text }).then(() => undefined);
}
