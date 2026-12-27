use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::path::Path;
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtifactEntry {
    pub path: String,
    pub name: String,
    pub project_name: String,
    pub size_bytes: u64,
    pub file_count: usize,
    pub last_modified_days_ago: i64,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrashResult {
    pub removed: Vec<String>,
    pub failed: Vec<String>,
    pub freed_bytes: u64,
}

const ARTIFACT_NAMES: &[&str] = &[
    "node_modules",
    "target",
    ".venv",
    "venv",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".gradle",
    "__pycache__",
    ".pytest_cache",
    "bin",
    "obj",
];

fn dir_stats(dir: &Path) -> (u64, usize, i64) {
    let mut size = 0u64;
    let mut count = 0usize;
    let mut newest_ts = 0i64;

    for entry in WalkDir::new(dir).follow_links(false).into_iter().filter_map(|e| e.ok()) {
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                size = size.saturating_add(meta.len());
                count += 1;
            }
            if let Ok(mod_t) = meta.modified() {
                if let Ok(dur) = mod_t.duration_since(std::time::UNIX_EPOCH) {
                    newest_ts = newest_ts.max(dur.as_secs() as i64);
                }
            }
        }
    }

    let days_ago = if newest_ts > 0 {
        ((Utc::now().timestamp() - newest_ts).max(0)) / 86_400
    } else {
        0
    };
    (size, count, days_ago)
}

/// True when the folder holds files committed to Git (e.g. a `build/` with hand-written scripts):
/// those are sources, not something a build can regenerate.
fn is_tracked_by_git(dir: &Path) -> bool {
    let (Some(parent), Some(name)) = (dir.parent(), dir.file_name()) else {
        return false;
    };
    crate::projects::git_cmd()
        .arg("-C")
        .arg(parent)
        .args(["ls-files", "-z", "--"])
        .arg(name)
        .output()
        .is_ok_and(|o| o.status.success() && !o.stdout.is_empty())
}

pub fn scan_artifacts(roots: &[String]) -> Vec<ArtifactEntry> {
    let mut results = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for root_str in roots {
        let root = Path::new(root_str);
        if !root.is_dir() {
            continue;
        }
        let mut walker = WalkDir::new(root).max_depth(5).follow_links(false).into_iter();
        while let Some(entry_res) = walker.next() {
            let Ok(entry) = entry_res else {
                continue;
            };
            if !entry.file_type().is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name == ".git" {
                walker.skip_current_dir();
                continue;
            }
            if ARTIFACT_NAMES.contains(&name.as_str()) {
                let p = entry.path();
                // Guard against deleting tiny unrelated system bin/obj folders
                let has_project_parent = p
                    .parent()
                    .map(|par| {
                        par.join("package.json").exists()
                            || par.join("Cargo.toml").exists()
                            || par.join("pyproject.toml").exists()
                            || par.join("build.gradle").exists()
                            || par.join("build.gradle.kts").exists()
                            || par.join("pubspec.yaml").exists()
                            || std::fs::read_dir(par)
                                .ok()
                                .map(|mut r| {
                                    r.any(|f| {
                                        f.ok()
                                            .and_then(|fe| {
                                                fe.path()
                                                    .extension()
                                                    .and_then(|e| e.to_str())
                                                    .map(|s| s == "csproj")
                                            })
                                            .unwrap_or(false)
                                    })
                                })
                                .unwrap_or(false)
                    })
                    .unwrap_or(false);

                if (name == "bin" || name == "obj") && !has_project_parent {
                    continue;
                }
                if is_tracked_by_git(p) {
                    walker.skip_current_dir();
                    continue;
                }

                let path_str = p.to_string_lossy().to_string();
                if seen.insert(path_str.clone()) {
                    let (size_bytes, file_count, last_modified_days_ago) = dir_stats(p);
                    if size_bytes >= 64 * 1024 {
                        let project_name = p
                            .parent()
                            .and_then(|par| par.file_name())
                            .map(|n| n.to_string_lossy().to_string())
                            .unwrap_or_else(|| "project".into());
                        results.push(ArtifactEntry {
                            path: path_str,
                            kind: name.clone(),
                            name,
                            project_name,
                            size_bytes,
                            file_count,
                            last_modified_days_ago,
                        });
                    }
                }
                walker.skip_current_dir();
            }
        }
    }

    results.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    results
}

pub fn trash_artifacts(paths: &[String]) -> TrashResult {
    let mut removed = Vec::new();
    let mut failed = Vec::new();
    let mut freed_bytes = 0u64;

    for raw in paths {
        let p = Path::new(raw);
        let dir_name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("");
        if !ARTIFACT_NAMES.contains(&dir_name) {
            failed.push(format!("{raw}: tipo cartella non consentito per pulizia"));
            continue;
        }
        if !p.exists() {
            failed.push(format!("{raw}: cartella non trovata"));
            continue;
        }
        if is_tracked_by_git(p) {
            failed.push(format!("{raw}: contiene file versionati in Git, non viene toccata"));
            continue;
        }
        let (size, _, _) = dir_stats(p);
        match trash::delete(p) {
            Ok(()) => {
                freed_bytes = freed_bytes.saturating_add(size);
                removed.push(raw.clone());
            }
            Err(e) => {
                failed.push(format!("{raw}: {e}"));
            }
        }
    }

    TrashResult {
        removed,
        failed,
        freed_bytes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_offers_folders_committed_to_git() {
        let root = std::env::temp_dir().join(format!("devboard-clean-{}", uuid::Uuid::new_v4()));
        for d in ["app/build", "app/dist"] {
            std::fs::create_dir_all(root.join(d)).unwrap();
            std::fs::write(root.join(d).join("f.js"), vec![b'x'; 100 * 1024]).unwrap();
        }
        let git = |args: &[&str]| {
            assert!(crate::projects::git_cmd().arg("-C").arg(root.join("app")).args(args).output().unwrap().status.success());
        };
        git(&["init", "-q"]);
        git(&["add", "build"]);
        let found = scan_artifacts(&[root.to_string_lossy().to_string()]);
        assert_eq!(found.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), ["dist"]);
        let res = trash_artifacts(&[root.join("app/build").to_string_lossy().to_string()]);
        assert!(res.removed.is_empty() && res.failed.len() == 1);
        assert!(root.join("app/build/f.js").exists());
        let _ = std::fs::remove_dir_all(root);
    }
}
