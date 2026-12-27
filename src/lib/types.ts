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
  | "launch"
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
  github_token?: string;
  /** System-wide hotkey (desktop only, empty = disabled). */
  global_shortcut?: string;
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
  orig_path?: string | null;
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

export interface LanguageStat {
  name: string;
  files: number;
  lines: number;
  bytes: number;
  percent: number;
  color: string;
}

export interface FolderStat {
  name: string;
  path: string;
  files: number;
  lines: number;
  bytes: number;
  kind: string;
  children: string[];
}

export interface ArchNode {
  id: string;
  label: string;
  subtitle: string;
  layer: "entry" | "frontend" | "desktop" | "backend" | "core" | "data" | "infra" | string;
  metric: string;
  path: string;
}

export interface ArchEdge {
  from: string;
  to: string;
  label: string;
}

export interface DepSummary {
  ecosystem: string;
  direct: number;
  dev: number;
}

export interface WeeklyActivity {
  week_label: string;
  commits: number;
}

export interface DailyActivity {
  date: string;
  count: number;
}

export interface AuthorStat {
  name: string;
  commits: number;
  percent: number;
}

export interface ProjectAnalytics {
  project_name: string;
  total_files: number;
  total_lines: number;
  total_bytes: number;
  languages: LanguageStat[];
  top_folders: FolderStat[];
  architecture_nodes: ArchNode[];
  architecture_edges: ArchEdge[];
  manifest_deps: DepSummary[];
  activity_weeks: WeeklyActivity[];
  activity_days: DailyActivity[];
  contributors: AuthorStat[];
  total_commits: number;
}

export interface GitGraphCommit {
  full_hash: string;
  hash: string;
  parents: string[];
  refs: string[];
  message: string;
  author: string;
  email: string;
  timestamp: number;
  is_unpushed: boolean;
}

export interface GitBranchInfo {
  name: string;
  is_current: boolean;
  is_remote: boolean;
  last_hash: string;
  last_msg: string;
}

export interface GitGraphResponse {
  branch: string;
  upstream: string;
  ahead: number;
  behind: number;
  remote_url: string;
  commits: GitGraphCommit[];
  branches: GitBranchInfo[];
  tags: string[];
  stashes: string[];
  staged: GitFileChange[];
  unstaged: GitFileChange[];
  untracked: GitFileChange[];
}

export interface GitDiffFileStat {
  path: string;
  additions: number;
  deletions: number;
  status: string;
}

export interface GitCommitDetail {
  full_hash: string;
  hash: string;
  subject: string;
  body: string;
  author: string;
  email: string;
  timestamp: number;
  parents: string[];
  files: GitDiffFileStat[];
  diff_preview: string;
  diff_truncated: boolean;
}

export interface PrCheckRun {
  name: string;
  status: string;
  conclusion: string;
  url: string;
}

export interface PrComment {
  id: string;
  author: string;
  body: string;
  created_at: string;
}

export interface PullRequestSummary {
  number: number;
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED" | string;
  is_draft: boolean;
  author: string;
  head_branch: string;
  base_branch: string;
  url: string;
  created_at: string;
  updated_at: string;
  additions: number;
  deletions: number;
  changed_files: number;
  review_decision: string;
  mergeable: string;
  checks_summary: "pass" | "fail" | "pending" | "none" | string;
}

export interface PullRequestDetail {
  summary: PullRequestSummary;
  body: string;
  comments: PrComment[];
  files: GitDiffFileStat[];
  commits: GitCommitBrief[];
  checks: PrCheckRun[];
  diff_preview: string;
  diff_truncated: boolean;
}

export interface PrCenterStatus {
  provider: "gh" | "api" | "none" | string;
  gh_available: boolean;
  gh_authenticated: boolean;
  has_token: boolean;
  repo_slug: string | null;
  current_branch: string;
  default_branch: string;
  local_branches: string[];
  pull_requests: PullRequestSummary[];
  error: string | null;
}

export interface CreatePrRequest {
  title: string;
  body: string;
  base: string;
  head: string;
  draft: boolean;
  push_first: boolean;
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
  group_id?: string | null;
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

export interface ApkMetadata {
  package_name: string | null;
  app_label: string | null;
  version_name: string | null;
  version_code: string | null;
  min_sdk: number | null;
  target_sdk: number | null;
  launchable_activity: string | null;
  permissions: string[];
  dangerous_permissions: string[];
  native_abis: string[];
  signing_schemes: string[];
  dex_count: number;
  entry_count: number;
  has_resources: boolean;
  is_debuggable: boolean | null;
}

export interface ApkArtifactItem {
  path: string;
  name: string;
  size_bytes: number;
  abis: string[];
  is_base: boolean;
}

export interface ProjectDeployMeta {
  build_system: string;
  framework: string;
  build_variants: string[];
  default_task: string;
  min_sdk: number | null;
  target_sdk: number | null;
  version_name: string | null;
  version_code: string | null;
  permissions: string[];
  tool_available: boolean;
  tool_hint: string;
}

export interface DeployCompatibilityCheck {
  compatible: boolean;
  device_sdk: number | null;
  device_abi: string;
  installed_version_name: string | null;
  installed_version_code: string | null;
  is_already_installed: boolean;
  is_downgrade: boolean;
  issues: string[];
  warnings: string[];
  notes: string[];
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
  apk_meta?: ApkMetadata | null;
  apk_items?: ApkArtifactItem[];
  project_meta?: ProjectDeployMeta | null;
  archive_entries_preview?: string[];
  warnings?: string[];
}

export interface DeployOptions {
  reinstall: boolean;
  allow_downgrade: boolean;
  grant_permissions: boolean;
  selected_apk: string | null;
  package_to_launch: string | null;
  build_if_needed: boolean;
  allow_test_only?: boolean;
  clear_data_before?: boolean;
  uninstall_first?: boolean;
  build_mode?: "debug" | "release" | string;
  custom_build_command?: string | null;
  auto_launch?: boolean;
  launch_activity?: string | null;
  selected_apks?: string[];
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

export interface LaunchStep {
  id: string;
  label: string;
  command: string;
  cwd: string;
  /** What to wait for before starting the next step. */
  wait: "none" | "port" | "exit";
  port?: number | null;
}

export interface LaunchGroup {
  id: string;
  name: string;
  steps: LaunchStep[];
  updated_at: number;
}

export interface LaunchRun {
  group_id: string;
  state: "launching" | "ready" | "failed" | "stopped";
  step: number;
  message: string;
}

export interface ActivityCommit {
  hash: string;
  message: string;
  author: string;
  timestamp: number;
}

export interface ActivityProject {
  name: string;
  path: string;
  branch: string;
  note: string;
  commits: ActivityCommit[];
  changed_files: number;
  ahead: number;
  stash_count: number;
}

export interface ActivityReport {
  since: number;
  projects: ActivityProject[];
}

export interface MockRule {
  id: string;
  enabled: boolean;
  method: string;
  path: string;
  status: number;
  content_type: string;
  body: string;
  delay_ms: number;
}

export interface CatcherConfig {
  port: number;
  cors: boolean;
  rules: MockRule[];
}

export interface CapturedRequest {
  id: string;
  timestamp_ms: number;
  method: string;
  path: string;
  query: string;
  headers: [string, string][];
  body: string;
  body_size: number;
  body_truncated: boolean;
  body_binary: boolean;
  status: number;
  matched_rule: string | null;
}

export interface CatcherStatus {
  running: boolean;
  port: number;
  config: CatcherConfig;
  requests: CapturedRequest[];
}
