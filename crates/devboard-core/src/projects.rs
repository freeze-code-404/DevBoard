use crate::os::command_no_window;
use crate::storage::{Bookmark, ProjectMeta, RunPreset, Storage};
use chrono::{Datelike, Duration, TimeZone, Utc};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitInfo {
    pub is_repo: bool,
    pub branch: String,
    pub dirty_count: usize,
    pub untracked_count: usize,
    pub ahead: usize,
    pub behind: usize,
    pub stash_count: usize,
    pub last_commit_hash: String,
    pub last_commit_msg: String,
    pub last_commit_time: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitFileChange {
    pub status: String,
    pub path: String,
    /// Previous path, for renames.
    #[serde(default)]
    pub orig_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitCommitBrief {
    pub hash: String,
    pub message: String,
    pub author: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitDetails {
    pub branch: String,
    pub branches: Vec<String>,
    pub changes: Vec<GitFileChange>,
    pub recent_commits: Vec<GitCommitBrief>,
    pub remote_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveredScript {
    pub name: String,
    pub command: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectInfo {
    pub name: String,
    pub path: String,
    pub stacks: Vec<String>,
    pub git: GitInfo,
    pub scripts: Vec<DiscoveredScript>,
    pub pinned: bool,
    pub note: String,
    pub bookmarks: Vec<Bookmark>,
    pub custom_presets: Vec<RunPreset>,
    pub last_opened_at: Option<i64>,
    pub last_modified_at: Option<i64>,
    pub has_env: bool,
}

/// Base `git` invocation: readable (unquoted) non-ASCII paths, and never a hidden credential prompt
/// waiting forever on a terminal nobody can see.
pub(crate) fn git_cmd() -> std::process::Command {
    let mut cmd = command_no_window("git");
    cmd.env("GIT_TERMINAL_PROMPT", "0").args(["-c", "core.quotepath=off"]);
    cmd
}

struct StatusEntry {
    index: char,
    worktree: char,
    path: String,
    orig_path: Option<String>,
}

/// Parses `git status --porcelain -z`. The NUL-separated format is the only one where paths with
/// spaces, accents or renames come through verbatim.
fn parse_status_z(raw: &[u8]) -> Vec<StatusEntry> {
    let mut fields = raw.split(|b| *b == 0).filter(|f| !f.is_empty());
    let mut out = Vec::new();
    while let Some(f) = fields.next() {
        if f.len() < 4 {
            continue;
        }
        let (index, worktree) = (f[0] as char, f[1] as char);
        let path = String::from_utf8_lossy(&f[3..]).into_owned();
        let renamed = matches!(index, 'R' | 'C') || matches!(worktree, 'R' | 'C');
        let orig_path = if renamed {
            fields.next().map(|o| String::from_utf8_lossy(o).into_owned())
        } else {
            None
        };
        out.push(StatusEntry { index, worktree, path, orig_path });
    }
    out
}

fn read_status(project_path: &str) -> Vec<StatusEntry> {
    git_cmd()
        .args(["-C", project_path, "status", "--porcelain", "-z", "--untracked-files=all"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| parse_status_z(&o.stdout))
        .unwrap_or_default()
}

fn detect_stacks(dir: &Path) -> Vec<String> {
    let mut stacks = Vec::new();
    let has = |name: &str| dir.join(name).exists();

    if has("Cargo.toml") {
        stacks.push("Rust".into());
    }
    if has("package.json") {
        if has("tsconfig.json") {
            stacks.push("TypeScript".into());
        } else {
            stacks.push("Node.js".into());
        }
    }
    if has("pyproject.toml") || has("requirements.txt") || has("setup.py") {
        stacks.push("Python".into());
    }
    if has("go.mod") {
        stacks.push("Go".into());
    }
    if has("pubspec.yaml") {
        stacks.push("Flutter".into());
    }
    if has("AndroidManifest.xml")
        || dir.join("app").join("build.gradle").exists()
        || dir.join("app").join("build.gradle.kts").exists()
    {
        stacks.push("Android".into());
    } else if has("build.gradle") || has("build.gradle.kts") || has("pom.xml") {
        stacks.push("Java/JVM".into());
    }
    if has("src-tauri/tauri.conf.json") {
        stacks.push("Tauri".into());
    }
    if has("Dockerfile") || has("docker-compose.yml") || has("compose.yaml") || has("compose.yml") {
        stacks.push("Docker".into());
    }
    if let Ok(read) = std::fs::read_dir(dir) {
        for entry in read.flatten() {
            if let Some(ext) = entry.path().extension().and_then(|e| e.to_str()) {
                if ext == "csproj" || ext == "sln" {
                    stacks.push(".NET".into());
                    break;
                }
            }
        }
    }
    stacks
}

fn is_project_dir(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    const MARKERS: &[&str] = &[
        ".git",
        "package.json",
        "Cargo.toml",
        "pyproject.toml",
        "requirements.txt",
        "go.mod",
        "pubspec.yaml",
        "build.gradle",
        "build.gradle.kts",
        "pom.xml",
        "Makefile",
        "Dockerfile",
        "docker-compose.yml",
        "compose.yaml",
        "compose.yml",
    ];
    if MARKERS.iter().any(|m| dir.join(m).exists()) {
        return true;
    }
    if let Ok(read) = std::fs::read_dir(dir) {
        for e in read.flatten() {
            if let Some(ext) = e.path().extension().and_then(|x| x.to_str()) {
                if ext == "csproj" || ext == "sln" {
                    return true;
                }
            }
        }
    }
    false
}

fn read_git_info(dir: &Path) -> GitInfo {
    if !dir.join(".git").exists() {
        return GitInfo {
            is_repo: false,
            branch: String::new(),
            dirty_count: 0,
            untracked_count: 0,
            ahead: 0,
            behind: 0,
            stash_count: 0,
            last_commit_hash: String::new(),
            last_commit_msg: String::new(),
            last_commit_time: None,
        };
    }

    let mut branch = String::new();
    let mut dirty_count = 0usize;
    let mut untracked_count = 0usize;
    let mut ahead = 0usize;
    let mut behind = 0usize;

    if let Ok(out) = git_cmd()
        .args(["-C", &dir.to_string_lossy(), "status", "--porcelain=v2", "--branch"])
        .output()
    {
        if out.status.success() {
            let txt = String::from_utf8_lossy(&out.stdout);
            (branch, dirty_count, untracked_count, ahead, behind) = parse_git_porcelain_v2(&txt);
        }
    }

    let stash_count = git_cmd()
        .args(["-C", &dir.to_string_lossy(), "stash", "list"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .filter(|l| !l.trim().is_empty())
                .count()
        })
        .unwrap_or(0);

    let (last_commit_hash, last_commit_msg, last_commit_time) = git_cmd()
        .args([
            "-C",
            &dir.to_string_lossy(),
            "log",
            "-1",
            "--format=%h%x1f%ct%x1f%s",
        ])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            let line = String::from_utf8_lossy(&o.stdout).trim().to_string();
            let mut parts = line.splitn(3, '\x1f');
            let hash = parts.next().unwrap_or("").to_string();
            let ts = parts.next().and_then(|s| s.parse::<i64>().ok());
            let msg = parts.next().unwrap_or("").to_string();
            (hash, msg, ts)
        })
        .unwrap_or_default();

    GitInfo {
        is_repo: true,
        branch,
        dirty_count,
        untracked_count,
        ahead,
        behind,
        stash_count,
        last_commit_hash,
        last_commit_msg,
        last_commit_time,
    }
}

pub fn get_git_details(project_path: &str) -> Result<GitDetails, String> {
    let dir = Path::new(project_path);
    if !dir.join(".git").exists() {
        return Err("Non è un repository Git.".into());
    }

    let branch = git_cmd()
        .args(["-C", project_path, "rev-parse", "--abbrev-ref", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();

    let branches = git_cmd()
        .args(["-C", project_path, "branch", "--format=%(refname:short)"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let changes = read_status(project_path)
        .into_iter()
        .take(80)
        .map(|e| GitFileChange {
            status: format!("{}{}", e.index, e.worktree).trim().to_string(),
            path: e.path,
            orig_path: e.orig_path,
        })
        .collect();

    let recent_commits = git_cmd()
        .args([
            "-C",
            project_path,
            "log",
            "-8",
            "--format=%h%x1f%s%x1f%an%x1f%ct",
        ])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .filter_map(|line| {
                    let mut p = line.split('\x1f');
                    let hash = p.next()?.to_string();
                    let message = p.next()?.to_string();
                    let author = p.next()?.to_string();
                    let timestamp = p.next()?.trim().parse::<i64>().unwrap_or(0);
                    Some(GitCommitBrief {
                        hash,
                        message,
                        author,
                        timestamp,
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let remote_url = git_cmd()
        .args(["-C", project_path, "remote", "get-url", "origin"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();

    Ok(GitDetails {
        branch,
        branches,
        changes,
        recent_commits,
        remote_url,
    })
}

pub fn git_quick_action(
    project_path: &str,
    action: &str,
    arg: Option<&str>,
) -> Result<String, String> {
    let dir = Path::new(project_path);
    if !dir.join(".git").exists() {
        return Err("Non è un repository Git.".into());
    }
    let args: Vec<&str> = match action {
        "fetch" => vec!["-C", project_path, "fetch", "--prune"],
        "pull" => vec!["-C", project_path, "pull", "--ff-only"],
        "stash" => vec!["-C", project_path, "stash", "push", "-u", "-m", "DevBoard quick stash"],
        "stash_pop" => vec!["-C", project_path, "stash", "pop"],
        "checkout" => {
            let b = arg.filter(|s| !s.trim().is_empty()).ok_or("Specifica un branch")?;
            vec!["-C", project_path, "checkout", b]
        }
        _ => return Err(format!("Azione Git non supportata: {action}")),
    };
    let out = git_cmd()
        .args(&args)
        .output()
        .map_err(|e| format!("Git error: {e}"))?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    if out.status.success() {
        Ok(if combined.is_empty() {
            format!("git {action} completato.")
        } else {
            combined
        })
    } else {
        Err(combined)
    }
}

pub(crate) fn parse_git_porcelain_v2(output: &str) -> (String, usize, usize, usize, usize) {
    let mut branch = String::new();
    let mut dirty = 0usize;
    let mut untracked = 0usize;
    let mut ahead = 0usize;
    let mut behind = 0usize;

    for line in output.lines() {
        if let Some(rest) = line.strip_prefix("# branch.head ") {
            branch = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            for part in rest.split_whitespace() {
                if let Some(a) = part.strip_prefix('+') {
                    ahead = a.parse().unwrap_or(0);
                } else if let Some(b) = part.strip_prefix('-') {
                    behind = b.parse().unwrap_or(0);
                }
            }
        } else if line.starts_with("1 ") || line.starts_with("2 ") || line.starts_with("u ") {
            dirty += 1;
        } else if line.starts_with("? ") {
            untracked += 1;
        }
    }

    (branch, dirty, untracked, ahead, behind)
}

fn detect_js_pkg_manager(dir: &Path) -> &'static str {
    if dir.join("pnpm-lock.yaml").exists() {
        "pnpm run"
    } else if dir.join("yarn.lock").exists() {
        "yarn"
    } else if dir.join("bun.lockb").exists() || dir.join("bun.lock").exists() {
        "bun run"
    } else {
        "npm run"
    }
}

fn discover_scripts(dir: &Path) -> Vec<DiscoveredScript> {
    let mut scripts = Vec::new();

    if let Ok(raw) = std::fs::read_to_string(dir.join("package.json")) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
            let runner = detect_js_pkg_manager(dir);
            if let Some(obj) = json.get("scripts").and_then(|s| s.as_object()) {
                for (name, _val) in obj {
                    scripts.push(DiscoveredScript {
                        name: name.clone(),
                        command: format!("{runner} {name}"),
                        source: "package.json".into(),
                    });
                }
            }
        }
    }

    if dir.join("Cargo.toml").exists() {
        scripts.push(DiscoveredScript {
            name: "cargo check".into(),
            command: "cargo check".into(),
            source: "Cargo.toml".into(),
        });
        scripts.push(DiscoveredScript {
            name: "cargo test".into(),
            command: "cargo test".into(),
            source: "Cargo.toml".into(),
        });
        scripts.push(DiscoveredScript {
            name: "cargo run".into(),
            command: "cargo run".into(),
            source: "Cargo.toml".into(),
        });
    }

    if dir.join("go.mod").exists() {
        scripts.push(DiscoveredScript {
            name: "go test".into(),
            command: "go test ./...".into(),
            source: "go.mod".into(),
        });
    }

    if dir.join("gradlew").exists() || dir.join("gradlew.bat").exists() {
        let cmd = if cfg!(target_os = "windows") {
            "gradlew.bat assembleDebug"
        } else {
            "./gradlew assembleDebug"
        };
        scripts.push(DiscoveredScript {
            name: "assembleDebug".into(),
            command: cmd.into(),
            source: "gradle".into(),
        });
    }

    if dir.join("pubspec.yaml").exists() {
        scripts.push(DiscoveredScript {
            name: "flutter run".into(),
            command: "flutter run".into(),
            source: "pubspec.yaml".into(),
        });
        scripts.push(DiscoveredScript {
            name: "flutter build apk".into(),
            command: "flutter build apk --debug".into(),
            source: "pubspec.yaml".into(),
        });
    }

    if dir.join("Makefile").exists() {
        if let Ok(raw) = std::fs::read_to_string(dir.join("Makefile")) {
            let mut count = 0;
            for line in raw.lines() {
                if count >= 6 {
                    break;
                }
                if let Some((target, _)) = line.split_once(':') {
                    let t = target.trim();
                    if !t.is_empty()
                        && !t.starts_with('.')
                        && !t.contains(' ')
                        && !t.contains('$')
                        && !t.contains('%')
                        && !t.starts_with('#')
                    {
                        scripts.push(DiscoveredScript {
                            name: format!("make {t}"),
                            command: format!("make {t}"),
                            source: "Makefile".into(),
                        });
                        count += 1;
                    }
                }
            }
        }
    }

    scripts
}

fn has_any_env_file(dir: &Path) -> bool {
    let check_dir = |d: &Path| -> bool {
        if let Ok(read) = std::fs::read_dir(d) {
            for e in read.flatten() {
                let n = e.file_name().to_string_lossy().to_string();
                if n == ".env" || n.starts_with(".env.") {
                    return true;
                }
            }
        }
        false
    };
    check_dir(dir) || check_dir(&dir.join("backend")) || check_dir(&dir.join("frontend"))
}

pub fn scan_projects(storage: &Storage) -> Vec<ProjectInfo> {
    let settings = storage.load_settings();
    let meta_map = storage.load_projects_meta();

    let mut candidate_paths: Vec<PathBuf> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for manual in &settings.manual_projects {
        let p = PathBuf::from(manual);
        if p.is_dir() {
            let canonical = p.to_string_lossy().to_string();
            if seen.insert(canonical) {
                candidate_paths.push(p);
            }
        }
    }

    for root in &settings.scan_roots {
        let root_path = Path::new(root);
        if !root_path.is_dir() {
            continue;
        }
        if is_project_dir(root_path) {
            let key = root_path.to_string_lossy().to_string();
            if seen.insert(key) {
                candidate_paths.push(root_path.to_path_buf());
            }
        }
        if let Ok(read) = std::fs::read_dir(root_path) {
            for entry in read.flatten() {
                let p = entry.path();
                if !p.is_dir() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with('.') || name == "node_modules" || name == "target" {
                    continue;
                }
                if is_project_dir(&p) {
                    let key = p.to_string_lossy().to_string();
                    if seen.insert(key) {
                        candidate_paths.push(p);
                    }
                }
            }
        }
    }

    // Each project costs a few `git` processes (slow to spawn on Windows), so read them in parallel.
    let mut results = parallel_map(candidate_paths, |p| read_project(p, &meta_map));

    results.sort_by(|a, b| {
        b.pinned
            .cmp(&a.pinned)
            .then_with(|| b.last_opened_at.unwrap_or(0).cmp(&a.last_opened_at.unwrap_or(0)))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    results
}

/// Runs `f` over `items` on a few threads, keeping the original order.
pub(crate) fn parallel_map<T: Sync, R: Send>(items: Vec<T>, f: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let workers = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(2, 8);
    let chunk = items.len().div_ceil(workers).max(1);
    std::thread::scope(|scope| {
        let handles: Vec<_> = items
            .chunks(chunk)
            .map(|part| scope.spawn(|| part.iter().map(&f).collect::<Vec<R>>()))
            .collect();
        handles
            .into_iter()
            .flat_map(|h| h.join().unwrap_or_else(|e| std::panic::resume_unwind(e)))
            .collect()
    })
}

fn read_project(p: &PathBuf, meta_map: &HashMap<String, ProjectMeta>) -> ProjectInfo {
    let path_str = p.to_string_lossy().to_string();
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path_str.clone());
    let meta: ProjectMeta = meta_map.get(&path_str).cloned().unwrap_or_default();
    let last_modified_at = std::fs::metadata(p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64);

    ProjectInfo {
        name,
        stacks: detect_stacks(p),
        git: read_git_info(p),
        scripts: discover_scripts(p),
        pinned: meta.pinned,
        note: meta.note,
        bookmarks: meta.bookmarks,
        custom_presets: meta.custom_presets,
        last_opened_at: meta.last_opened_at,
        last_modified_at,
        has_env: has_any_env_file(p),
        path: path_str,
    }
}

pub fn update_project_meta(
    storage: &Storage,
    path: &str,
    meta: ProjectMeta,
) -> Result<ProjectMeta, String> {
    let mut map = storage.load_projects_meta();
    map.insert(path.to_string(), meta.clone());
    storage.save_projects_meta(&map)?;
    Ok(meta)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LanguageStat {
    pub name: String,
    pub files: usize,
    pub lines: usize,
    pub bytes: u64,
    pub percent: f32,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderStat {
    pub name: String,
    pub path: String,
    pub files: usize,
    pub lines: usize,
    pub bytes: u64,
    pub kind: String,
    pub children: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchNode {
    pub id: String,
    pub label: String,
    pub subtitle: String,
    pub layer: String, // "entry" | "frontend" | "desktop" | "backend" | "core" | "data" | "infra"
    pub metric: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchEdge {
    pub from: String,
    pub to: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DepSummary {
    pub ecosystem: String,
    pub direct: usize,
    pub dev: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WeeklyActivity {
    pub week_label: String,
    pub commits: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DailyActivity {
    pub date: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthorStat {
    pub name: String,
    pub commits: usize,
    pub percent: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectAnalytics {
    pub project_name: String,
    pub total_files: usize,
    pub total_lines: usize,
    pub total_bytes: u64,
    pub languages: Vec<LanguageStat>,
    pub top_folders: Vec<FolderStat>,
    pub architecture_nodes: Vec<ArchNode>,
    pub architecture_edges: Vec<ArchEdge>,
    pub manifest_deps: Vec<DepSummary>,
    pub activity_weeks: Vec<WeeklyActivity>,
    pub activity_days: Vec<DailyActivity>,
    pub contributors: Vec<AuthorStat>,
    pub total_commits: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitGraphCommit {
    pub full_hash: String,
    pub hash: String,
    pub parents: Vec<String>,
    pub refs: Vec<String>,
    pub message: String,
    pub author: String,
    pub email: String,
    pub timestamp: i64,
    pub is_unpushed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitBranchInfo {
    pub name: String,
    pub is_current: bool,
    pub is_remote: bool,
    pub last_hash: String,
    pub last_msg: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitGraphResponse {
    pub branch: String,
    pub upstream: String,
    pub ahead: usize,
    pub behind: usize,
    pub remote_url: String,
    pub commits: Vec<GitGraphCommit>,
    pub branches: Vec<GitBranchInfo>,
    pub tags: Vec<String>,
    pub stashes: Vec<String>,
    pub staged: Vec<GitFileChange>,
    pub unstaged: Vec<GitFileChange>,
    pub untracked: Vec<GitFileChange>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitDiffFileStat {
    pub path: String,
    pub additions: usize,
    pub deletions: usize,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitCommitDetail {
    pub full_hash: String,
    pub hash: String,
    pub subject: String,
    pub body: String,
    pub author: String,
    pub email: String,
    pub timestamp: i64,
    pub parents: Vec<String>,
    pub files: Vec<GitDiffFileStat>,
    pub diff_preview: String,
    pub diff_truncated: bool,
}

const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".gradle",
    ".venv",
    "venv",
    "__pycache__",
    "vendor",
    "bin",
    "obj",
    "coverage",
    ".idea",
    ".vscode",
    ".turbo",
];

fn classify_language(path: &Path) -> Option<(&'static str, &'static str)> {
    let fname = path.file_name().and_then(|f| f.to_str()).unwrap_or("").to_lowercase();
    if fname == "dockerfile" || fname.starts_with("dockerfile.") {
        return Some(("Docker", "#4fb3d9"));
    }
    if fname == "makefile" {
        return Some(("Makefile", "#8b9bb4"));
    }
    let ext = path.extension().and_then(|e| e.to_str())?.to_lowercase();
    match ext.as_str() {
        "rs" => Some(("Rust", "#e08b55")),
        "ts" | "tsx" | "mts" | "cts" => Some(("TypeScript", "#3b9eff")),
        "js" | "jsx" | "mjs" | "cjs" => Some(("JavaScript", "#e0a546")),
        "css" | "scss" | "sass" | "less" => Some(("CSS / Styles", "#4fb3d9")),
        "html" | "htm" => Some(("HTML", "#e5645e")),
        "py" | "pyi" => Some(("Python", "#3fb97a")),
        "go" => Some(("Go", "#46b7c6")),
        "java" => Some(("Java", "#d68c59")),
        "kt" | "kts" => Some(("Kotlin", "#c7855c")),
        "dart" => Some(("Dart", "#4aa8e0")),
        "cs" => Some(("C#", "#52a373")),
        "c" | "h" => Some(("C", "#7b9bb8")),
        "cpp" | "cc" | "cxx" | "hpp" => Some(("C++", "#6a8db3")),
        "sql" => Some(("SQL", "#68a8ad")),
        "json" => Some(("JSON", "#8b9bb4")),
        "yaml" | "yml" => Some(("YAML", "#8494ad")),
        "toml" => Some(("TOML", "#92a0b8")),
        "xml" | "svg" => Some(("XML / SVG", "#9a95ad")),
        "sh" | "bash" | "zsh" | "ps1" | "bat" | "cmd" => Some(("Shell", "#73b888")),
        "md" | "mdx" => Some(("Markdown", "#7b8ba6")),
        "vue" | "svelte" => Some(("UI SFC", "#44b393")),
        "gradle" => Some(("Gradle", "#6ea89b")),
        _ => None,
    }
}

fn classify_folder_kind(name: &str) -> &'static str {
    match name.to_lowercase().as_str() {
        "src" | "lib" | "app" => "source",
        "crates" | "packages" | "modules" => "workspace",
        "src-tauri" | "tauri" => "desktop",
        "frontend" | "web" | "client" | "ui" => "frontend",
        "backend" | "server" | "api" | "services" => "backend",
        "android" | "ios" => "mobile",
        "sql" | "migrations" | "prisma" | "db" | "database" => "data",
        "tests" | "test" | "__tests__" | "e2e" => "tests",
        "docs" => "docs",
        _ => "module",
    }
}

fn count_cargo_deps_in_file(path: &Path) -> (usize, usize, Vec<String>) {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return (0, 0, vec![]);
    };
    let mut section = String::new();
    let mut direct = 0usize;
    let mut dev = 0usize;
    let mut dep_names = Vec::new();
    for line in raw.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        if t.starts_with('[') && t.ends_with(']') {
            section = t[1..t.len() - 1].trim().to_string();
            continue;
        }
        if let Some((k, _)) = t.split_once('=') {
            let key = k.trim().trim_matches('"');
            if key.is_empty() || key.contains(' ') {
                continue;
            }
            if section == "dependencies" || section == "workspace.dependencies" {
                direct += 1;
                dep_names.push(key.split('.').next().unwrap_or(key).to_string());
            } else if section == "dev-dependencies" || section == "build-dependencies" {
                dev += 1;
            }
        }
    }
    (direct, dev, dep_names)
}

fn parse_cargo_workspace_members(dir: &Path) -> Vec<String> {
    let Ok(raw) = std::fs::read_to_string(dir.join("Cargo.toml")) else {
        return vec![];
    };
    let re = Regex::new(r#"(?s)members\s*=\s*\[(.*?)\]"#).unwrap();
    let Some(cap) = re.captures(&raw) else {
        return vec![];
    };
    let item_re = Regex::new(r#"["']([^"']+)["']"#).unwrap();
    item_re
        .captures_iter(&cap[1])
        .map(|c| c[1].to_string())
        .collect()
}

fn parse_compose_services(dir: &Path) -> Vec<String> {
    let candidate = ["docker-compose.yml", "docker-compose.yaml", "compose.yaml", "compose.yml"]
        .iter()
        .map(|n| dir.join(n))
        .find(|p| p.is_file());
    let Some(path) = candidate else {
        return vec![];
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return vec![];
    };
    let mut in_services = false;
    let mut service_indent: Option<usize> = None;
    let mut services = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let indent = line.chars().take_while(|c| *c == ' ').count();
        if indent == 0 {
            in_services = trimmed == "services:";
            service_indent = None;
            continue;
        }
        if in_services {
            if service_indent.is_none() {
                service_indent = Some(indent);
            }
            if Some(indent) == service_indent && trimmed.ends_with(':') {
                let svc = trimmed.trim_end_matches(':').trim().to_string();
                if !svc.is_empty() {
                    services.push(svc);
                }
            }
        }
    }
    services.truncate(6);
    services
}

pub(crate) fn infer_project_architecture(
    dir: &Path,
    top_folders: &[FolderStat],
) -> (Vec<ArchNode>, Vec<ArchEdge>, Vec<DepSummary>) {
    let mut nodes: Vec<ArchNode> = Vec::new();
    let mut edges: Vec<ArchEdge> = Vec::new();
    let mut deps: Vec<DepSummary> = Vec::new();
    let mut seen_nodes: HashSet<String> = HashSet::new();

    let push_node = |nodes: &mut Vec<ArchNode>, seen: &mut HashSet<String>, n: ArchNode| {
        if seen.insert(n.id.clone()) {
            nodes.push(n);
        }
    };

    let push_edge = |edges: &mut Vec<ArchEdge>, from: &str, to: &str, label: &str| {
        if from != to && !edges.iter().any(|e| e.from == from && e.to == to) {
            edges.push(ArchEdge {
                from: from.to_string(),
                to: to.to_string(),
                label: label.to_string(),
            });
        }
    };

    let folder_loc = |rel: &str| -> String {
        let first = rel.split('/').next().unwrap_or(rel);
        top_folders
            .iter()
            .find(|f| f.name == first)
            .map(|f| format!("{} LOC · {} file", f.lines, f.files))
            .unwrap_or_default()
    };

    // 1. Package.json (Frontend / Node / Fullstack)
    let mut frontend_id: Option<String> = None;
    let mut node_backend_id: Option<String> = None;
    if let Ok(raw) = std::fs::read_to_string(dir.join("package.json")) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
            let direct = json.get("dependencies").and_then(|d| d.as_object());
            let dev = json.get("devDependencies").and_then(|d| d.as_object());
            let d_cnt = direct.map(|m| m.len()).unwrap_or(0);
            let dev_cnt = dev.map(|m| m.len()).unwrap_or(0);
            deps.push(DepSummary {
                ecosystem: "npm / Node".into(),
                direct: d_cnt,
                dev: dev_cnt,
            });
            let has_dep = |name: &str| {
                direct.is_some_and(|m| m.contains_key(name))
                    || dev.is_some_and(|m| m.contains_key(name))
            };
            let fe_stack = if has_dep("next") {
                Some("Next.js")
            } else if has_dep("react") {
                Some(if has_dep("vite") { "React + Vite" } else { "React" })
            } else if has_dep("vue") {
                Some("Vue")
            } else if has_dep("svelte") {
                Some("Svelte")
            } else if has_dep("@angular/core") {
                Some("Angular")
            } else {
                None
            };
            let be_stack = if has_dep("@nestjs/core") {
                Some("NestJS")
            } else if has_dep("express") {
                Some("Express")
            } else if has_dep("fastify") {
                Some("Fastify")
            } else {
                None
            };

            if let Some(stack) = fe_stack {
                let id = "frontend".to_string();
                let src_rel = if dir.join("src").is_dir() { "src" } else { "." };
                push_node(
                    &mut nodes,
                    &mut seen_nodes,
                    ArchNode {
                        id: id.clone(),
                        label: stack.into(),
                        subtitle: if has_dep("typescript") { "TypeScript UI".into() } else { "Web UI".into() },
                        layer: "frontend".into(),
                        metric: folder_loc(src_rel),
                        path: src_rel.into(),
                    },
                );
                frontend_id = Some(id);
            } else if let Some(stack) = be_stack {
                let id = "node-backend".to_string();
                push_node(
                    &mut nodes,
                    &mut seen_nodes,
                    ArchNode {
                        id: id.clone(),
                        label: stack.into(),
                        subtitle: "Node API Server".into(),
                        layer: "backend".into(),
                        metric: format!("{d_cnt} deps"),
                        path: "package.json".into(),
                    },
                );
                node_backend_id = Some(id);
            }
        }
    }

    // 2. Rust Workspace & Single Crate
    let members = parse_cargo_workspace_members(dir);
    let mut crate_deps: Vec<(String, Vec<String>)> = Vec::new();
    let mut crate_ids: Vec<(String, String)> = Vec::new();
    let mut rust_direct = 0usize;
    let mut rust_dev = 0usize;

    if !members.is_empty() {
        let (ws_d, ws_dev, _) = count_cargo_deps_in_file(&dir.join("Cargo.toml"));
        rust_direct += ws_d;
        rust_dev += ws_dev;

        for mem in members.iter().take(8) {
            let mem_dir = dir.join(mem);
            let cargo_path = mem_dir.join("Cargo.toml");
            if !cargo_path.is_file() {
                continue;
            }
            let (md, mdev, mdeps) = count_cargo_deps_in_file(&cargo_path);
            if rust_direct == 0 {
                rust_direct += md;
            }
            rust_dev += mdev;

            let pkg_name = std::fs::read_to_string(&cargo_path)
                .ok()
                .and_then(|raw| {
                    Regex::new(r#"(?m)^\s*name\s*=\s*["']([^"']+)["']"#)
                        .ok()?
                        .captures(&raw)
                        .map(|c| c[1].to_string())
                })
                .unwrap_or_else(|| {
                    mem.rsplit('/').next().unwrap_or(mem).to_string()
                });

            let id = format!("crate:{pkg_name}");
            let is_tauri = mem.contains("tauri") || mdeps.iter().any(|d| d == "tauri");
            let is_server = mem.contains("server")
                || mdeps.iter().any(|d| d == "axum" || d == "actix-web" || d == "warp");
            let layer = if is_tauri {
                "desktop"
            } else if is_server {
                "backend"
            } else if mem.contains("core") || mem.contains("shared") || mem.contains("lib") {
                "core"
            } else {
                "backend"
            };
            let subtitle = if is_tauri {
                "Tauri Desktop Shell"
            } else if is_server {
                "HTTP / Axum Bridge"
            } else if layer == "core" {
                "Shared Rust Core"
            } else {
                "Rust Crate"
            };

            push_node(
                &mut nodes,
                &mut seen_nodes,
                ArchNode {
                    id: id.clone(),
                    label: pkg_name.clone(),
                    subtitle: subtitle.into(),
                    layer: layer.into(),
                    metric: format!("{md} deps"),
                    path: mem.clone(),
                },
            );
            crate_ids.push((pkg_name.clone(), id.clone()));
            crate_deps.push((id, mdeps));
        }

        // Link inter-workspace dependencies
        for (from_id, mdeps) in &crate_deps {
            for d in mdeps {
                if let Some((_, to_id)) = crate_ids.iter().find(|(name, _)| name == d) {
                    push_edge(&mut edges, from_id, to_id, "usa");
                }
            }
        }
        // Connect Frontend -> Desktop / Backend
        if let Some(fe) = &frontend_id {
            for (_, cid) in &crate_ids {
                if let Some(node) = nodes.iter().find(|n| &n.id == cid) {
                    if node.layer == "desktop" {
                        push_edge(&mut edges, fe, cid, "IPC invoke");
                    } else if node.layer == "backend" {
                        push_edge(&mut edges, fe, cid, "HTTP /api");
                    }
                }
            }
        }
        deps.push(DepSummary {
            ecosystem: "Cargo / Rust".into(),
            direct: rust_direct,
            dev: rust_dev,
        });
    } else if dir.join("Cargo.toml").is_file() {
        let (cd, cdev, _) = count_cargo_deps_in_file(&dir.join("Cargo.toml"));
        deps.push(DepSummary {
            ecosystem: "Cargo / Rust".into(),
            direct: cd,
            dev: cdev,
        });
        push_node(
            &mut nodes,
            &mut seen_nodes,
            ArchNode {
                id: "rust-app".into(),
                label: "Rust Crate".into(),
                subtitle: "Cargo Project".into(),
                layer: "core".into(),
                metric: format!("{cd} deps"),
                path: "Cargo.toml".into(),
            },
        );
        if let Some(fe) = &frontend_id {
            push_edge(&mut edges, fe, "rust-app", "collega");
        }
    }

    // 3. Mobile / Python / Go
    if dir.join("pubspec.yaml").is_file() {
        push_node(
            &mut nodes,
            &mut seen_nodes,
            ArchNode {
                id: "flutter".into(),
                label: "Flutter App".into(),
                subtitle: "Dart Mobile/Desktop".into(),
                layer: "frontend".into(),
                metric: folder_loc("lib"),
                path: "pubspec.yaml".into(),
            },
        );
    }
    if dir.join("app/build.gradle.kts").is_file()
        || dir.join("app/build.gradle").is_file()
        || dir.join("AndroidManifest.xml").is_file()
    {
        push_node(
            &mut nodes,
            &mut seen_nodes,
            ArchNode {
                id: "android".into(),
                label: "Android App".into(),
                subtitle: "Gradle / Kotlin".into(),
                layer: "frontend".into(),
                metric: folder_loc("app"),
                path: "app".into(),
            },
        );
    }
    if dir.join("go.mod").is_file() {
        push_node(
            &mut nodes,
            &mut seen_nodes,
            ArchNode {
                id: "go-svc".into(),
                label: "Go Service".into(),
                subtitle: "Backend Module".into(),
                layer: "backend".into(),
                metric: folder_loc("cmd"),
                path: "go.mod".into(),
            },
        );
    }
    if dir.join("pyproject.toml").is_file() || dir.join("requirements.txt").is_file() {
        push_node(
            &mut nodes,
            &mut seen_nodes,
            ArchNode {
                id: "py-svc".into(),
                label: "Python".into(),
                subtitle: "Service / Scripts".into(),
                layer: "backend".into(),
                metric: folder_loc("app"),
                path: if dir.join("pyproject.toml").is_file() { "pyproject.toml" } else { "requirements.txt" }.into(),
            },
        );
    }

    // 4. Data, Env, Docker & CI/CD
    if let Some(data_dir) = ["sql", "migrations", "prisma", "db", "database"]
        .iter()
        .find(|n| dir.join(n).is_dir())
    {
        push_node(
            &mut nodes,
            &mut seen_nodes,
            ArchNode {
                id: "data-layer".into(),
                label: (*data_dir).into(),
                subtitle: "Schema / Migrations".into(),
                layer: "data".into(),
                metric: folder_loc(data_dir),
                path: (*data_dir).into(),
            },
        );
        if let Some(be) = node_backend_id
            .as_ref()
            .or_else(|| nodes.iter().find(|n| n.layer == "core").map(|n| &n.id))
            .or_else(|| nodes.iter().find(|n| n.layer == "backend").map(|n| &n.id))
        {
            push_edge(&mut edges, be, "data-layer", "query");
        }
    }

    if dir.join(".env").exists() || dir.join(".env.example").exists() {
        push_node(
            &mut nodes,
            &mut seen_nodes,
            ArchNode {
                id: "env-cfg".into(),
                label: ".env Config".into(),
                subtitle: "Environment Vars".into(),
                layer: "data".into(),
                metric: if dir.join(".env.example").exists() { "template ok" } else { "locale" }.into(),
                path: ".env".into(),
            },
        );
    }

    let compose_svcs = parse_compose_services(dir);
    if !compose_svcs.is_empty() {
        for svc in &compose_svcs {
            let id = format!("svc:{svc}");
            push_node(
                &mut nodes,
                &mut seen_nodes,
                ArchNode {
                    id: id.clone(),
                    label: svc.clone(),
                    subtitle: "Docker Compose".into(),
                    layer: "infra".into(),
                    metric: "container".into(),
                    path: "docker-compose.yml".into(),
                },
            );
            if let Some(be) = node_backend_id
                .as_ref()
                .or_else(|| nodes.iter().find(|n| n.layer == "backend").map(|n| &n.id))
            {
                push_edge(&mut edges, be, &id, "runtime");
            }
        }
    } else if dir.join("Dockerfile").is_file() {
        push_node(
            &mut nodes,
            &mut seen_nodes,
            ArchNode {
                id: "docker".into(),
                label: "Dockerfile".into(),
                subtitle: "Container Build".into(),
                layer: "infra".into(),
                metric: "image".into(),
                path: "Dockerfile".into(),
            },
        );
    }

    if dir.join(".github/workflows").is_dir() {
        let wf_count = std::fs::read_dir(dir.join(".github/workflows"))
            .map(|r| r.flatten().count())
            .unwrap_or(0);
        if wf_count > 0 {
            push_node(
                &mut nodes,
                &mut seen_nodes,
                ArchNode {
                    id: "ci-cd".into(),
                    label: "GitHub Actions".into(),
                    subtitle: "CI/CD Pipelines".into(),
                    layer: "infra".into(),
                    metric: format!("{wf_count} workflow"),
                    path: ".github/workflows".into(),
                },
            );
            if let Some(target) = nodes
                .iter()
                .find(|n| n.layer == "desktop" || n.layer == "core" || n.layer == "frontend")
                .map(|n| n.id.clone())
            {
                push_edge(&mut edges, "ci-cd", &target, "build");
            }
        }
    }

    // Add entry node pointing to frontend/desktop/root
    if !nodes.is_empty() {
        let entry_target = nodes
            .iter()
            .find(|n| n.layer == "frontend")
            .or_else(|| nodes.iter().find(|n| n.layer == "desktop"))
            .or_else(|| nodes.iter().find(|n| n.layer == "backend"))
            .map(|n| n.id.clone());
        if let Some(tgt) = entry_target {
            push_node(
                &mut nodes,
                &mut seen_nodes,
                ArchNode {
                    id: "user-entry".into(),
                    label: "Utente / OS".into(),
                    subtitle: "Entry Point".into(),
                    layer: "entry".into(),
                    metric: String::new(),
                    path: ".".into(),
                },
            );
            push_edge(&mut edges, "user-entry", &tgt, "usa");
        }
    }

    // Fallback schematic for simple projects without recognized manifests
    if nodes.len() < 2 {
        let root_name = dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("project")
            .to_string();
        push_node(
            &mut nodes,
            &mut seen_nodes,
            ArchNode {
                id: "root".into(),
                label: root_name,
                subtitle: "Root".into(),
                layer: "entry".into(),
                metric: String::new(),
                path: ".".into(),
            },
        );
        for f in top_folders.iter().take(5) {
            let fid = format!("dir:{}", f.name);
            push_node(
                &mut nodes,
                &mut seen_nodes,
                ArchNode {
                    id: fid.clone(),
                    label: f.name.clone(),
                    subtitle: f.kind.clone(),
                    layer: if f.kind == "data" { "data" } else { "core" }.into(),
                    metric: format!("{} LOC", f.lines),
                    path: f.path.clone(),
                },
            );
            push_edge(&mut edges, "root", &fid, "contiene");
        }
    }

    (nodes, edges, deps)
}

pub fn get_project_analytics(project_path: &str) -> Result<ProjectAnalytics, String> {
    let dir = Path::new(project_path);
    if !dir.is_dir() {
        return Err(format!("Cartella progetto non trovata: {project_path}"));
    }

    let project_name = dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(project_path)
        .to_string();

    let mut lang_map: HashMap<&'static str, (usize, usize, u64, &'static str)> = HashMap::new();
    let mut folder_map: HashMap<String, (usize, usize, u64, HashSet<String>)> = HashMap::new();
    let mut total_files = 0usize;
    let mut total_lines = 0usize;
    let mut total_bytes = 0u64;

    let walker = WalkDir::new(dir)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            if e.file_type().is_dir() {
                if SKIP_DIRS.contains(&name.as_ref()) {
                    return false;
                }
                if name.starts_with('.') && name != ".github" {
                    return false;
                }
            }
            true
        });

    for entry in walker.flatten() {
        if total_files >= 4_500 {
            break;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let bytes_len = entry.metadata().map(|m| m.len()).unwrap_or(0);
        total_files += 1;
        total_bytes += bytes_len;

        let mut lines = 0usize;
        let lang_opt = classify_language(path);
        if lang_opt.is_some() && bytes_len <= 512 * 1024 {
            if let Ok(raw) = std::fs::read(path) {
                if !raw.is_empty() && !raw.contains(&0) {
                    lines = raw.iter().filter(|&&b| b == b'\n').count() + 1;
                    total_lines += lines;
                }
            }
        }

        if let Some((lang_name, color)) = lang_opt {
            let slot = lang_map.entry(lang_name).or_insert((0, 0, 0, color));
            slot.0 += 1;
            slot.1 += lines;
            slot.2 += bytes_len;
        }

        if let Ok(rel) = path.strip_prefix(dir) {
            let comps: Vec<String> = rel
                .components()
                .filter_map(|c| match c {
                    Component::Normal(s) => Some(s.to_string_lossy().to_string()),
                    _ => None,
                })
                .collect();
            if comps.len() >= 2 {
                let top = comps[0].clone();
                let entry_f = folder_map
                    .entry(top)
                    .or_insert_with(|| (0, 0, 0, HashSet::new()));
                entry_f.0 += 1;
                entry_f.1 += lines;
                entry_f.2 += bytes_len;
                if comps.len() >= 3 && entry_f.3.len() < 6 {
                    entry_f.3.insert(comps[1].clone());
                }
            }
        }
    }

    let total_lang_lines: usize = lang_map.values().map(|v| v.1).sum::<usize>().max(1);
    let mut languages: Vec<LanguageStat> = lang_map
        .into_iter()
        .map(|(name, (files, lines, bytes, color))| LanguageStat {
            name: name.into(),
            files,
            lines,
            bytes,
            percent: ((lines as f32 / total_lang_lines as f32) * 1000.0).round() / 10.0,
            color: color.into(),
        })
        .collect();
    languages.sort_by(|a, b| b.lines.cmp(&a.lines).then_with(|| b.files.cmp(&a.files)));
    languages.truncate(10);

    let mut top_folders: Vec<FolderStat> = folder_map
        .into_iter()
        .map(|(name, (files, lines, bytes, ch))| {
            let mut children: Vec<String> = ch.into_iter().collect();
            children.sort();
            FolderStat {
                kind: classify_folder_kind(&name).into(),
                path: name.clone(),
                name,
                files,
                lines,
                bytes,
                children,
            }
        })
        .collect();
    top_folders.sort_by(|a, b| b.lines.cmp(&a.lines).then_with(|| b.files.cmp(&a.files)));
    top_folders.truncate(10);

    let (architecture_nodes, architecture_edges, manifest_deps) =
        infer_project_architecture(dir, &top_folders);

    // Git Activity Charts (12 weeks + 56 days heatmap + top contributors)
    let mut activity_weeks: Vec<WeeklyActivity> = Vec::new();
    let mut activity_days: Vec<DailyActivity> = Vec::new();
    let mut contributors: Vec<AuthorStat> = Vec::new();
    let mut total_commits = 0usize;

    let today = Utc::now().date_naive();
    let mut day_counts: BTreeMap<String, usize> = BTreeMap::new();
    for offset in (0..56).rev() {
        let d = today - Duration::days(offset);
        day_counts.insert(d.format("%Y-%m-%d").to_string(), 0);
    }

    let mut week_counts = vec![0usize; 12];
    let mut week_labels = Vec::with_capacity(12);
    for w in (0..12).rev() {
        let d = today - Duration::days(w * 7);
        week_labels.push(format!("{:02}/{:02}", d.day(), d.month()));
    }

    if dir.join(".git").exists() {
        total_commits = git_cmd()
            .args(["-C", project_path, "rev-list", "--count", "HEAD"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<usize>().ok())
            .unwrap_or(0);

        if let Ok(out) = git_cmd()
            .args([
                "-C",
                project_path,
                "log",
                "--since=12 weeks ago",
                "--format=%ct%x1f%an",
            ])
            .output()
        {
            if out.status.success() {
                let mut authors: HashMap<String, usize> = HashMap::new();
                let mut recent_total = 0usize;
                for line in String::from_utf8_lossy(&out.stdout).lines() {
                    let mut p = line.split('\x1f');
                    let Some(ts_str) = p.next() else { continue };
                    let author = p.next().unwrap_or("Unknown").trim().to_string();
                    let Ok(ts) = ts_str.trim().parse::<i64>() else { continue };
                    let Some(dt) = Utc.timestamp_opt(ts, 0).single() else { continue };
                    let d = dt.date_naive();
                    let days_ago = (today - d).num_days();
                    if days_ago >= 0 {
                        if let Some(slot) = day_counts.get_mut(&d.format("%Y-%m-%d").to_string()) {
                            *slot += 1;
                        }
                        let w_idx = (days_ago / 7) as usize;
                        if w_idx < 12 {
                            week_counts[11 - w_idx] += 1;
                        }
                    }
                    *authors.entry(author).or_insert(0) += 1;
                    recent_total += 1;
                }
                let denom = recent_total.max(1) as f32;
                let mut sorted: Vec<(String, usize)> = authors.into_iter().collect();
                sorted.sort_by(|a, b| b.1.cmp(&a.1));
                contributors = sorted
                    .into_iter()
                    .take(8)
                    .map(|(name, commits)| AuthorStat {
                        name,
                        commits,
                        percent: ((commits as f32 / denom) * 1000.0).round() / 10.0,
                    })
                    .collect();
            }
        }
    }

    for (label, cnt) in week_labels.into_iter().zip(week_counts.into_iter()) {
        activity_weeks.push(WeeklyActivity {
            week_label: label,
            commits: cnt,
        });
    }
    for (date, count) in day_counts {
        activity_days.push(DailyActivity { date, count });
    }

    Ok(ProjectAnalytics {
        project_name,
        total_files,
        total_lines,
        total_bytes,
        languages,
        top_folders,
        architecture_nodes,
        architecture_edges,
        manifest_deps,
        activity_weeks,
        activity_days,
        contributors,
        total_commits,
    })
}

pub(crate) fn truncate_utf8(s: String, max_bytes: usize) -> (String, bool) {
    if s.len() <= max_bytes {
        return (s, false);
    }
    let mut end = max_bytes;
    while !s.is_char_boundary(end) && end > 0 {
        end -= 1;
    }
    (s[..end].to_string(), true)
}

pub(crate) fn parse_git_graph_log(
    raw: &str,
    unpushed: &HashSet<String>,
) -> Vec<GitGraphCommit> {
    raw.lines()
        .filter_map(|line| {
            let mut p = line.split('\x1f');
            let full_hash = p.next()?.trim().to_string();
            if full_hash.is_empty() {
                return None;
            }
            let hash = p.next()?.trim().to_string();
            let parents_raw = p.next()?.trim();
            let parents: Vec<String> = if parents_raw.is_empty() {
                vec![]
            } else {
                parents_raw.split_whitespace().map(String::from).collect()
            };
            let refs_raw = p.next()?.trim();
            let refs: Vec<String> = if refs_raw.is_empty() {
                vec![]
            } else {
                refs_raw
                    .split(',')
                    .map(|r| r.trim().to_string())
                    .filter(|r| !r.is_empty())
                    .collect()
            };
            let message = p.next().unwrap_or("").to_string();
            let author = p.next().unwrap_or("").to_string();
            let email = p.next().unwrap_or("").to_string();
            let timestamp = p.next().unwrap_or("0").trim().parse::<i64>().unwrap_or(0);
            let is_unpushed = unpushed.contains(&full_hash);
            Some(GitGraphCommit {
                full_hash,
                hash,
                parents,
                refs,
                message,
                author,
                email,
                timestamp,
                is_unpushed,
            })
        })
        .collect()
}

pub fn get_git_graph(project_path: &str, limit: usize) -> Result<GitGraphResponse, String> {
    let dir = Path::new(project_path);
    if !dir.join(".git").exists() {
        return Err("Non è un repository Git.".into());
    }

    let mut branch = String::new();
    let mut upstream = String::new();
    let mut ahead = 0usize;
    let mut behind = 0usize;

    if let Ok(out) = git_cmd()
        .args(["-C", project_path, "status", "--porcelain=v2", "--branch"])
        .output()
    {
        if out.status.success() {
            let txt = String::from_utf8_lossy(&out.stdout);
            let (b, _, _, a, bh) = parse_git_porcelain_v2(&txt);
            branch = b;
            ahead = a;
            behind = bh;
            for l in txt.lines() {
                if let Some(u) = l.strip_prefix("# branch.upstream ") {
                    upstream = u.trim().to_string();
                }
            }
        }
    }

    let mut staged = Vec::new();
    let mut unstaged = Vec::new();
    let mut untracked = Vec::new();

    for e in read_status(project_path).into_iter().take(500) {
        let change = |status: String| GitFileChange {
            status,
            path: e.path.clone(),
            orig_path: e.orig_path.clone(),
        };
        if e.index == '?' {
            untracked.push(change("??".into()));
            continue;
        }
        if e.index != ' ' {
            staged.push(change(e.index.to_string()));
        }
        if e.worktree != ' ' {
            unstaged.push(change(e.worktree.to_string()));
        }
    }

    let unpushed: HashSet<String> = git_cmd()
        // Also right for a branch without upstream: anything no remote has is still to be pushed.
        .args(["-C", project_path, "rev-list", "--max-count=500", "HEAD", "--not", "--remotes"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();

    let count = limit.clamp(10, 150).to_string();
    let log_raw = git_cmd()
        .args([
            "-C",
            project_path,
            "log",
            "--all",
            "--topo-order",
            "-n",
            &count,
            "--format=%H%x1f%h%x1f%P%x1f%D%x1f%s%x1f%an%x1f%ae%x1f%ct",
        ])
        .output()
        .map_err(|e| format!("Git log error: {e}"))?;
    let commits = parse_git_graph_log(&String::from_utf8_lossy(&log_raw.stdout), &unpushed);

    let branches = git_cmd()
        .args([
            "-C",
            project_path,
            "branch",
            "-a",
            "--format=%(HEAD)\t%(refname:short)\t%(objectname:short)\t%(contents:subject)",
        ])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .filter_map(|l| {
                    let mut p = l.splitn(4, '\t');
                    let head = p.next()?.trim();
                    let name = p.next()?.trim().to_string();
                    if name.is_empty()
                        || name.contains("HEAD ->")
                        || name == "origin"
                        || name == "upstream"
                    {
                        return None;
                    }
                    let last_hash = p.next().unwrap_or("").trim().to_string();
                    let last_msg = p.next().unwrap_or("").trim().to_string();
                    let is_remote = name.starts_with("origin/") || name.starts_with("upstream/");
                    Some(GitBranchInfo {
                        name,
                        is_current: head == "*",
                        is_remote,
                        last_hash,
                        last_msg,
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let tags = git_cmd()
        .args(["-C", project_path, "tag", "--sort=-creatordate"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .take(20)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let stashes = git_cmd()
        .args(["-C", project_path, "stash", "list"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .take(15)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let remote_url = git_cmd()
        .args(["-C", project_path, "remote", "get-url", "origin"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();

    Ok(GitGraphResponse {
        branch,
        upstream,
        ahead,
        behind,
        remote_url,
        commits,
        branches,
        tags,
        stashes,
        staged,
        unstaged,
        untracked,
    })
}

pub fn get_commit_detail(project_path: &str, hash: &str) -> Result<GitCommitDetail, String> {
    let dir = Path::new(project_path);
    if !dir.join(".git").exists() {
        return Err("Non è un repository Git.".into());
    }
    let clean_hash = hash.trim();
    let hash_re = Regex::new(r"^[0-9a-fA-F]{4,40}$").unwrap();
    if !hash_re.is_match(clean_hash) {
        return Err("Hash commit non valido.".into());
    }

    let header_out = git_cmd()
        .args([
            "-C",
            project_path,
            "show",
            "-s",
            "--format=%H%x1f%h%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%ct%x1f%P",
            clean_hash,
        ])
        .output()
        .map_err(|e| format!("Git show error: {e}"))?;
    if !header_out.status.success() {
        return Err(String::from_utf8_lossy(&header_out.stderr).trim().to_string());
    }
    let header_txt = String::from_utf8_lossy(&header_out.stdout);
    let mut hp = header_txt.split('\x1f');
    let full_hash = hp.next().unwrap_or("").trim().to_string();
    let short_hash = hp.next().unwrap_or("").trim().to_string();
    let subject = hp.next().unwrap_or("").trim().to_string();
    let body = hp.next().unwrap_or("").trim().to_string();
    let author = hp.next().unwrap_or("").trim().to_string();
    let email = hp.next().unwrap_or("").trim().to_string();
    let timestamp = hp.next().unwrap_or("0").trim().parse::<i64>().unwrap_or(0);
    let parents: Vec<String> = hp
        .next()
        .unwrap_or("")
        .split_whitespace()
        .map(String::from)
        .collect();

    let mut status_map: HashMap<String, String> = HashMap::new();
    if let Ok(ns) = git_cmd()
        .args(["-C", project_path, "show", "--name-status", "--format=", clean_hash])
        .output()
    {
        for line in String::from_utf8_lossy(&ns.stdout).lines() {
            let mut cols = line.split('\t');
            if let (Some(st), Some(p)) = (cols.next(), cols.next()) {
                let target = cols.next().unwrap_or(p).trim().to_string();
                status_map.insert(target, st.trim().to_string());
            }
        }
    }

    let mut files = Vec::new();
    if let Ok(num) = git_cmd()
        .args(["-C", project_path, "show", "--numstat", "--format=", clean_hash])
        .output()
    {
        for line in String::from_utf8_lossy(&num.stdout).lines() {
            let mut cols = line.split('\t');
            if let (Some(a), Some(d), Some(p)) = (cols.next(), cols.next(), cols.next()) {
                let path = p.trim().to_string();
                let st = status_map.get(&path).cloned().unwrap_or_else(|| "M".into());
                files.push(GitDiffFileStat {
                    path,
                    additions: a.trim().parse().unwrap_or(0),
                    deletions: d.trim().parse().unwrap_or(0),
                    status: st,
                });
            }
        }
    }

    let diff_out = git_cmd()
        .args(["-C", project_path, "show", "--format=", clean_hash])
        .output()
        .map_err(|e| format!("Git diff error: {e}"))?;
    let (diff_preview, diff_truncated) =
        truncate_utf8(String::from_utf8_lossy(&diff_out.stdout).to_string(), 65_536);

    Ok(GitCommitDetail {
        full_hash,
        hash: short_hash,
        subject,
        body,
        author,
        email,
        timestamp,
        parents,
        files,
        diff_preview,
        diff_truncated,
    })
}

fn validate_repo_rel_path(project_path: &str, file_path: &str) -> Result<PathBuf, String> {
    let rel = Path::new(file_path);
    if rel.is_absolute()
        || rel
            .components()
            .any(|c| matches!(c, Component::ParentDir))
    {
        return Err("Percorso file non sicuro.".into());
    }
    Ok(Path::new(project_path).join(rel))
}

pub fn get_working_diff(
    project_path: &str,
    file_path: Option<&str>,
    staged: bool,
) -> Result<String, String> {
    let dir = Path::new(project_path);
    if !dir.join(".git").exists() {
        return Err("Non è un repository Git.".into());
    }

    let mut args = vec!["-C", project_path, "diff"];
    if staged {
        args.push("--cached");
    }
    if let Some(fp) = file_path.filter(|s| !s.trim().is_empty()) {
        args.push("--");
        args.push(fp);
    }

    let out = git_cmd()
        .args(&args)
        .output()
        .map_err(|e| format!("Git diff error: {e}"))?;
    let raw = String::from_utf8_lossy(&out.stdout).to_string();

    if raw.trim().is_empty() {
        if let Some(fp) = file_path.filter(|s| !s.trim().is_empty()) {
            let abs = validate_repo_rel_path(project_path, fp)?;
            if abs.is_file() {
                if let Ok(content) = std::fs::read_to_string(&abs) {
                    let (snippet, trunc) = truncate_utf8(content, 16_384);
                    let mut preview = format!("--- /dev/null\n+++ b/{fp}\n@@ -0,0 +1,{} @@\n", snippet.lines().count());
                    for l in snippet.lines() {
                        preview.push('+');
                        preview.push_str(l);
                        preview.push('\n');
                    }
                    if trunc {
                        preview.push_str("\n... (file troncato a 16 KB)\n");
                    }
                    return Ok(preview);
                }
            }
        }
        return Ok(String::new());
    }

    let (diff_preview, trunc) = truncate_utf8(raw, 65_536);
    Ok(if trunc {
        format!("{diff_preview}\n\n... (diff troncato a 64 KB)")
    } else {
        diff_preview
    })
}

pub fn git_stage_action(
    project_path: &str,
    action: &str,
    file_path: Option<&str>,
) -> Result<String, String> {
    let dir = Path::new(project_path);
    if !dir.join(".git").exists() {
        return Err("Non è un repository Git.".into());
    }

    let rename_source: Option<String>;
    let args: Vec<&str> = match action {
        "stage_all" => vec!["-C", project_path, "add", "-A"],
        "unstage_all" => vec!["-C", project_path, "reset", "HEAD"],
        "stage_file" => {
            let fp = file_path.filter(|s| !s.trim().is_empty()).ok_or("Specifica un file")?;
            validate_repo_rel_path(project_path, fp)?;
            vec!["-C", project_path, "add", "--", fp]
        }
        "unstage_file" => {
            let fp = file_path.filter(|s| !s.trim().is_empty()).ok_or("Specifica un file")?;
            validate_repo_rel_path(project_path, fp)?;
            rename_source = read_status(project_path)
                .into_iter()
                .find(|e| e.path == fp && e.index == 'R')
                .and_then(|e| e.orig_path);
            let mut args = vec!["-C", project_path, "reset", "-q", "HEAD", "--", fp];
            args.extend(rename_source.as_deref());
            args
        }
        "discard_file" => {
            let fp = file_path.filter(|s| !s.trim().is_empty()).ok_or("Specifica un file")?;
            let abs = validate_repo_rel_path(project_path, fp)?;
            // Git keeps no copy of untracked files, so they go to the system trash, not away for good.
            let untracked = git_cmd()
                .args(["-C", project_path, "status", "--porcelain", "-z", "--", fp])
                .output()
                .is_ok_and(|o| o.stdout.starts_with(b"??"));
            if untracked && abs.exists() {
                trash::delete(&abs).map_err(|e| format!("Spostamento nel Cestino fallito: {e}"))?;
                return Ok(format!("Spostato nel Cestino: {fp}"));
            }
            vec!["-C", project_path, "checkout", "--", fp]
        }
        _ => return Err(format!("Azione stage non supportata: {action}")),
    };

    let out = git_cmd()
        .args(&args)
        .output()
        .map_err(|e| format!("Git error: {e}"))?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    if out.status.success() {
        Ok(if combined.is_empty() {
            format!("Operazione '{action}' completata.")
        } else {
            combined
        })
    } else {
        Err(combined)
    }
}

pub fn git_commit(
    project_path: &str,
    message: &str,
    stage_all: bool,
) -> Result<String, String> {
    let dir = Path::new(project_path);
    if !dir.join(".git").exists() {
        return Err("Non è un repository Git.".into());
    }
    let msg = message.trim();
    if msg.is_empty() {
        return Err("Inserisci un messaggio di commit.".into());
    }

    if stage_all {
        let add = git_cmd()
            .args(["-C", project_path, "add", "-A"])
            .output()
            .map_err(|e| format!("git add fallito: {e}"))?;
        if !add.status.success() {
            return Err(String::from_utf8_lossy(&add.stderr).trim().to_string());
        }
    }

    let out = git_cmd()
        .args(["-C", project_path, "commit", "-m", msg])
        .output()
        .map_err(|e| format!("git commit fallito: {e}"))?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    if out.status.success() {
        Ok(combined)
    } else {
        Err(combined)
    }
}

pub fn git_push(
    project_path: &str,
    set_upstream: bool,
    force_with_lease: bool,
) -> Result<String, String> {
    let dir = Path::new(project_path);
    if !dir.join(".git").exists() {
        return Err("Non è un repository Git.".into());
    }

    let branch = git_cmd()
        .args(["-C", project_path, "rev-parse", "--abbrev-ref", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();

    let mut args = vec!["-C".to_string(), project_path.to_string(), "push".to_string()];
    if force_with_lease {
        args.push("--force-with-lease".into());
    }
    if set_upstream && !branch.is_empty() && branch != "HEAD" {
        args.push("-u".into());
        args.push("origin".into());
        args.push(branch.clone());
    }

    let out = git_cmd()
        .args(&args)
        .output()
        .map_err(|e| format!("git push fallito: {e}"))?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    if out.status.success() {
        Ok(if combined.is_empty() {
            format!("Push su '{branch}' completato.")
        } else {
            combined
        })
    } else {
        Err(combined)
    }
}

pub fn git_create_branch(
    project_path: &str,
    branch_name: &str,
    checkout: bool,
) -> Result<String, String> {
    let dir = Path::new(project_path);
    if !dir.join(".git").exists() {
        return Err("Non è un repository Git.".into());
    }
    let name = branch_name.trim();
    if name.is_empty()
        || name.starts_with('-')
        || name.contains("..")
        || name.contains([' ', '~', '^', ':', '?', '*', '[', '\\'])
    {
        return Err("Nome branch non valido.".into());
    }
    let args = if checkout {
        vec!["-C", project_path, "checkout", "-b", name]
    } else {
        vec!["-C", project_path, "branch", name]
    };
    let out = git_cmd()
        .args(&args)
        .output()
        .map_err(|e| format!("git branch error: {e}"))?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    if out.status.success() {
        Ok(if combined.is_empty() {
            format!("Branch '{name}' creato.")
        } else {
            combined
        })
    } else {
        Err(combined)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_git_porcelain_v2() {
        let sample = r#"# branch.oid 1234567890
# branch.head feature/adb-lab
# branch.upstream origin/feature/adb-lab
# branch.ab +3 -1
1 .M N... 100644 100644 100644 aaa bbb src/main.rs
1 M. N... 100644 100644 100644 ccc ddd Cargo.toml
? src/new_file.rs
"#;
        let (branch, dirty, untracked, ahead, behind) = parse_git_porcelain_v2(sample);
        assert_eq!(branch, "feature/adb-lab");
        assert_eq!(dirty, 2);
        assert_eq!(untracked, 1);
        assert_eq!(ahead, 3);
        assert_eq!(behind, 1);
    }

    #[test]
    fn parses_git_graph_log() {
        let raw = "aaaa1111bbbb2222\x1faaaa111\x1fcccc3333dddd4444 eeee5555ffff6666\x1fHEAD -> main, origin/main\x1fmerge: feature\x1fDev\x1fdev@example.com\x1f1700000100\ncccc3333dddd4444\x1fcccc333\x1f\x1f\x1finit\x1fDev\x1fdev@example.com\x1f1700000000\n";
        let mut unpushed = HashSet::new();
        unpushed.insert("aaaa1111bbbb2222".to_string());
        let list = parse_git_graph_log(raw, &unpushed);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].parents.len(), 2);
        assert_eq!(list[0].refs, vec!["HEAD -> main", "origin/main"]);
        assert!(list[0].is_unpushed);
        assert!(!list[1].is_unpushed);
    }

    #[test]
    fn infers_workspace_architecture_and_languages() {
        let base = std::env::temp_dir().join(format!("devboard-arch-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(base.join("crates/core")).unwrap();
        std::fs::create_dir_all(base.join("crates/server")).unwrap();
        std::fs::create_dir_all(base.join("src")).unwrap();
        std::fs::write(
            base.join("Cargo.toml"),
            "[workspace]\nmembers = [\"crates/core\", \"crates/server\"]\n",
        )
        .unwrap();
        std::fs::write(
            base.join("crates/core/Cargo.toml"),
            "[package]\nname = \"demo-core\"\n[dependencies]\nserde = \"1\"\n",
        )
        .unwrap();
        std::fs::write(
            base.join("crates/server/Cargo.toml"),
            "[package]\nname = \"demo-server\"\n[dependencies]\ndemo-core = { path = \"../core\" }\naxum = \"0.8\"\n",
        )
        .unwrap();
        std::fs::write(
            base.join("package.json"),
            r#"{"dependencies":{"react":"19","vite":"6"},"devDependencies":{"typescript":"5"}}"#,
        )
        .unwrap();
        std::fs::write(base.join("crates/core/lib.rs"), "pub fn ok() -> bool { true }\n").unwrap();
        std::fs::write(base.join("src/App.tsx"), "export const App = () => null;\n").unwrap();

        let analytics = get_project_analytics(&base.to_string_lossy()).unwrap();
        assert!(analytics.languages.iter().any(|l| l.name == "Rust"));
        assert!(analytics.languages.iter().any(|l| l.name == "TypeScript"));
        assert!(analytics.architecture_nodes.iter().any(|n| n.id == "crate:demo-core"));
        assert!(analytics.architecture_nodes.iter().any(|n| n.id == "crate:demo-server"));
        assert!(analytics
            .architecture_edges
            .iter()
            .any(|e| e.from == "crate:demo-server" && e.to == "crate:demo-core"));
        assert!(analytics
            .architecture_edges
            .iter()
            .any(|e| e.from == "frontend" && e.to == "crate:demo-server"));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn parses_status_with_spaces_accents_and_renames() {
        let raw = "R  nuovo nome.sql\0vecchio.sql\0 M src/città.rs\0MM both.rs\0?? note libere.txt\0";
        let list = parse_status_z(raw.as_bytes());
        assert_eq!(list.len(), 4);
        assert_eq!(list[0].path, "nuovo nome.sql");
        assert_eq!(list[0].orig_path.as_deref(), Some("vecchio.sql"));
        assert_eq!((list[1].index, list[1].worktree), (' ', 'M'));
        assert_eq!(list[1].path, "src/città.rs");
        assert_eq!(list[3].index, '?');
        assert_eq!(list[3].path, "note libere.txt");
    }

    #[test]
    fn stages_unstages_and_reads_a_real_repository() {
        let dir = std::env::temp_dir().join(format!("devboard-git-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.to_string_lossy().to_string();
        let git = |args: &[&str]| {
            let out = git_cmd().arg("-C").arg(&dir).args(args).output().unwrap();
            assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["config", "user.email", "test@example.com"]);
        git(&["config", "user.name", "Test"]);
        std::fs::write(dir.join("vecchio.txt"), "riga uno\nriga due\nriga tre\n").unwrap();
        git_commit(&path, "feat: uno | due", true).unwrap();

        let info = read_git_info(&dir);
        assert_eq!(info.last_commit_msg, "feat: uno | due");
        assert!(info.last_commit_time.is_some());

        let accented = "perché no.txt";
        std::fs::write(dir.join(accented), "ciao\n").unwrap();
        git_stage_action(&path, "stage_file", Some(accented)).unwrap();
        git(&["mv", "vecchio.txt", "nuovo.txt"]);
        let g = get_git_graph(&path, 20).unwrap();
        assert!(g.commits[0].is_unpushed, "senza remote ogni commit è da pushare");
        assert!(g.staged.iter().any(|f| f.path == accented));
        let renamed = g.staged.iter().find(|f| f.path == "nuovo.txt").unwrap();
        assert_eq!(renamed.orig_path.as_deref(), Some("vecchio.txt"));

        git_stage_action(&path, "unstage_file", Some(accented)).unwrap();
        git_stage_action(&path, "unstage_file", Some("nuovo.txt")).unwrap();
        let g = get_git_graph(&path, 20).unwrap();
        assert!(g.staged.is_empty(), "{:?}", g.staged);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
