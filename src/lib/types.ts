export type ModuleId =
  | "projects"
  | "ports"
  | "devices"
  | "toolbox"
  | "commands"
  | "http"
  | "env"
  | "scratchpad"
  | "cleaner"
  | "settings";

export interface OsInfo {
  os: "windows" | "linux" | "macos" | string;
  arch: string;
  hostname: string;
  os_version: string;
  home_dir: string;
  username: string;
}

export interface DirEntryItem {
  name: string;
  path: string;
  is_dir: boolean;
  size_bytes: number;
}

export interface BrowseResult {
  current: string;
  parent: string | null;
  entries: DirEntryItem[];
  roots: string[];
}

export interface AppSettings {
  scan_roots: string[];
  manual_projects: string[];
  preferred_ide: string;
  preferred_terminal: string;
  adb_path: string;
  theme: "dark" | "light" | string;
  language: "it" | "en" | string;
  clipboard_watcher: boolean;
  clipboard_paused: boolean;
  mask_env_by_default: boolean;
}

export interface Bookmark {
  id: string;
  label: string;
  url: string;
}

export interface RunPreset {
  id: string;
  name: string;
  command: string;
  cwd_override?: string | null;
}

export interface ProjectMeta {
  pinned: boolean;
  note: string;
  bookmarks: Bookmark[];
  custom_presets: RunPreset[];
  last_opened_at?: number | null;
}

export interface GitInfo {
  is_repo: boolean;
  branch: string;
  dirty_count: number;
  untracked_count: number;
  ahead: number;
  behind: number;
  stash_count: number;
  last_commit_hash: string;
  last_commit_msg: string;
  last_commit_time?: number | null;
}

export interface GitFileChange {
  status: string;
  path: string;
}

export interface GitCommitBrief {
  hash: string;
  message: string;
  author: string;
  timestamp: number;
}

export interface GitDetails {
  branch: string;
  branches: string[];
  changes: GitFileChange[];
  recent_commits: GitCommitBrief[];
  remote_url: string;
}

export interface DiscoveredScript {
  name: string;
  command: string;
  source: string;
}

export interface ProjectInfo {
  name: string;
  path: string;
  stacks: string[];
  git: GitInfo;
  scripts: DiscoveredScript[];
  pinned: boolean;
  note: string;
  bookmarks: Bookmark[];
  custom_presets: RunPreset[];
  last_opened_at?: number | null;
  last_modified_at?: number | null;
  has_env: boolean;
}

export interface ProcessBrief {
  pid: number;
  name: string;
  cpu_percent: number;
  memory_bytes: number;
  cmd: string;
  exe: string;
  is_protected: boolean;
}

export interface TelemetrySnapshot {
  cpu_total_percent: number;
  cpu_per_core: number[];
  cpu_count: number;
  ram_used_bytes: number;
  ram_total_bytes: number;
  swap_used_bytes: number;
  swap_total_bytes: number;
  disk_used_bytes: number;
  disk_total_bytes: number;
  uptime_seconds: number;
  top_processes: ProcessBrief[];
}

export interface PortEntry {
  protocol: string;
  local_addr: string;
  port: number;
  state: string;
  pid: number | null;
  process_name: string;
  cmd: string;
  exe: string;
  memory_bytes: number;
  cpu_percent: number;
  is_protected: boolean;
  category: "dev" | "db" | "system" | "other" | string;
}

export interface LogLine {
  seq: number;
  stream: "stdout" | "stderr" | "system" | string;
  text: string;
  ts: number;
}

export interface TaskSummary {
  id: string;
  label: string;
  command: string;
  cwd: string;
  status: "running" | "exited" | "failed" | "stopped" | string;
  exit_code: number | null;
  started_at: number;
  ended_at: number | null;
  line_count: number;
  pid: number | null;
}

export interface TaskLogsResponse {
  task: TaskSummary;
  lines: LogLine[];
  next_seq: number;
}

export interface AndroidDevice {
  serial: string;
  state: "device" | "unauthorized" | "offline" | string;
  transport: "usb" | "wifi" | "emulator" | string;
  model: string;
  manufacturer: string;
  android_version: string;
  sdk_level: string;
  abi: string;
  battery_level: number | null;
  battery_charging: boolean;
  battery_temp_c: number | null;
  screen_resolution: string;
  ip_address: string;
  raw_info: string;
}

export interface AdbStatus {
  available: boolean;
  path: string | null;
  version: string | null;
  devices: AndroidDevice[];
  error: string | null;
}

export interface DeployTargetInspection {
  path: string;
  exists: boolean;
  target_type:
    | "apk"
    | "split_apks"
    | "zip_with_apks"
    | "gradle_android"
    | "flutter"
    | "web_static"
    | "web_project"
    | "unknown"
    | string;
  name: string;
  size_bytes: number;
  apks_found: string[];
  detected_package?: string | null;
  recommended_action: string;
  summary: string;
}

export interface DeployOptions {
  reinstall: boolean;
  allow_downgrade: boolean;
  grant_permissions: boolean;
  selected_apk: string | null;
  package_to_launch: string | null;
  build_if_needed: boolean;
}

export interface DeployHistoryEntry {
  id: string;
  serial: string;
  device_model: string;
  target_path: string;
  target_type: string;
  package_name: string | null;
  status: "success" | "failed" | string;
  duration_ms: number;
  message: string;
  timestamp: number;
}

export interface ReversePortRule {
  raw: string;
  device_port: number;
  host_port: number;
  protocol: string;
}

export interface ScreenshotResult {
  saved_path: string;
  data_url: string;
  size_bytes: number;
  timestamp: number;
}

export interface Snippet {
  id: string;
  title: string;
  command: string;
  description: string;
  category: string;
  tags: string[];
  favorite: boolean;
  updated_at: number;
}

export interface ScratchpadTab {
  id: string;
  title: string;
  content: string;
  mode: "markdown" | "json" | "sql" | "text" | string;
  updated_at: number;
}

export interface ClipboardEntry {
  id: string;
  content: string;
  kind: string;
  pinned: boolean;
  created_at: number;
}

export interface KeyValuePair {
  key: string;
  value: string;
  enabled: boolean;
}

export interface SavedHttpRequest {
  id: string;
  name: string;
  method: string;
  url: string;
  headers: KeyValuePair[];
  params: KeyValuePair[];
  body: string;
  auth_type: "none" | "bearer" | "basic" | string;
  auth_token: string;
  auth_user: string;
  auth_pass: string;
  folder: string;
  updated_at: number;
}

export interface HttpHistoryEntry {
  id: string;
  method: string;
  url: string;
  status: number;
  duration_ms: number;
  size_bytes: number;
  timestamp: number;
  request: SavedHttpRequest;
}

export interface HttpStore {
  saved: SavedHttpRequest[];
  history: HttpHistoryEntry[];
  env_vars: KeyValuePair[];
}

export interface HttpResponseResult {
  status: number;
  status_text: string;
  duration_ms: number;
  size_bytes: number;
  headers: Record<string, string>;
  body: string;
  content_type: string;
  error: string | null;
}

export interface TcpCheckResult {
  host: string;
  port: number;
  open: boolean;
  latency_ms: number;
  message: string;
}

export interface DnsLookupResult {
  host: string;
  addresses: string[];
  duration_ms: number;
  error: string | null;
}

export interface TlsCertResult {
  host: string;
  port: number;
  valid: boolean;
  subject: string;
  issuer: string;
  valid_from: string;
  valid_until: string;
  days_remaining: number;
  is_expired: boolean;
  sans: string[];
  trust_warning?: string | null;
  error: string | null;
}

export interface EnvFileInfo {
  name: string;
  path: string;
  rel_path: string;
  key_count: number;
  is_example: boolean;
}

export interface EnvEntry {
  key: string;
  value: string;
  line_number: number;
  is_secret: boolean;
}

export interface EnvDiffResult {
  env_path: string;
  example_path: string;
  missing_in_env: string[];
  extra_in_env: string[];
  empty_in_env: string[];
  matched_count: number;
}

export interface ArtifactEntry {
  path: string;
  name: string;
  project_name: string;
  size_bytes: number;
  file_count: number;
  last_modified_days_ago: number;
  kind: string;
}

export interface TrashResult {
  removed: string[];
  failed: string[];
  freed_bytes: number;
}

export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  status: string;
  state: string;
  ports: string;
  created_at: string;
}

export interface DockerStatus {
  cli_available: boolean;
  daemon_running: boolean;
  containers: DockerContainer[];
  error: string | null;
}

export interface ToastMessage {
  id: string;
  kind: "success" | "error" | "info";
  text: string;
}
