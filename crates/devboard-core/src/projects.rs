use crate::os::command_no_window;
use crate::storage::{Bookmark, ProjectMeta, RunPreset, Storage};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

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
    if has("Dockerfile") || has("docker-compose.yml") || has("compose.yaml") {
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

    if let Ok(out) = command_no_window("git")
        .args(["-C", &dir.to_string_lossy(), "status", "--porcelain=v2", "--branch"])
        .output()
    {
        if out.status.success() {
            let txt = String::from_utf8_lossy(&out.stdout);
            (branch, dirty_count, untracked_count, ahead, behind) = parse_git_porcelain_v2(&txt);
        }
    }

    let stash_count = command_no_window("git")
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

    let (last_commit_hash, last_commit_msg, last_commit_time) = command_no_window("git")
        .args([
            "-C",
            &dir.to_string_lossy(),
            "log",
            "-1",
            "--format=%h|%s|%ct",
        ])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            let line = String::from_utf8_lossy(&o.stdout).trim().to_string();
            let mut parts = line.splitn(3, '|');
            let hash = parts.next().unwrap_or("").to_string();
            let msg = parts.next().unwrap_or("").to_string();
            let ts = parts.next().and_then(|s| s.parse::<i64>().ok());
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

    let branch = command_no_window("git")
        .args(["-C", project_path, "rev-parse", "--abbrev-ref", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();

    let branches = command_no_window("git")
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

    let changes = command_no_window("git")
        .args(["-C", project_path, "status", "--porcelain"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .filter(|l| l.len() >= 4)
                .map(|l| GitFileChange {
                    status: l[..2].trim().to_string(),
                    path: l[3..].trim().to_string(),
                })
                .take(80)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let recent_commits = command_no_window("git")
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

    let remote_url = command_no_window("git")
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
    let out = command_no_window("git")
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

    let mut results: Vec<ProjectInfo> = candidate_paths
        .into_iter()
        .map(|p| {
            let path_str = p.to_string_lossy().to_string();
            let name = p
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| path_str.clone());
            let meta: ProjectMeta = meta_map.get(&path_str).cloned().unwrap_or_default();
            let last_modified_at = std::fs::metadata(&p)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64);

            ProjectInfo {
                name,
                stacks: detect_stacks(&p),
                git: read_git_info(&p),
                scripts: discover_scripts(&p),
                pinned: meta.pinned,
                note: meta.note,
                bookmarks: meta.bookmarks,
                custom_presets: meta.custom_presets,
                last_opened_at: meta.last_opened_at,
                last_modified_at,
                has_env: has_any_env_file(&p),
                path: path_str,
            }
        })
        .collect();

    results.sort_by(|a, b| {
        b.pinned
            .cmp(&a.pinned)
            .then_with(|| b.last_opened_at.unwrap_or(0).cmp(&a.last_opened_at.unwrap_or(0)))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    results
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
}
