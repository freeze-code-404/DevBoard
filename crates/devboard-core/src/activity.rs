//! "What did I do?": your commits and pending work across every project.

use crate::projects::{git_cmd, parallel_map, scan_projects, ProjectInfo};
use crate::storage::Storage;
use chrono::{Duration, Local, NaiveTime, TimeZone};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct ActivityCommit {
    pub hash: String,
    pub message: String,
    pub author: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ActivityProject {
    pub name: String,
    pub path: String,
    pub branch: String,
    pub note: String,
    pub commits: Vec<ActivityCommit>,
    pub changed_files: usize,
    pub ahead: usize,
    pub stash_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct ActivityReport {
    /// Start of the period: local midnight, as a Unix timestamp.
    pub since: i64,
    /// Only the projects with commits in the period or with work left pending.
    pub projects: Vec<ActivityProject>,
}

/// `days` = 0 means "since midnight today", 1 "since yesterday", and so on.
pub fn collect_activity(storage: &Storage, days: u32, only_mine: bool) -> ActivityReport {
    let start_day = Local::now().date_naive() - Duration::days(days.min(366).into());
    let since = Local
        .from_local_datetime(&start_day.and_time(NaiveTime::MIN))
        .earliest()
        .map_or(0, |d| d.timestamp());

    let repos: Vec<ProjectInfo> =
        scan_projects(storage).into_iter().filter(|p| p.git.is_repo).collect();
    let mut projects: Vec<ActivityProject> =
        parallel_map(repos, |p| read_activity(p, since, only_mine))
            .into_iter()
            .filter(|p| {
                !p.commits.is_empty() || p.changed_files + p.ahead + p.stash_count > 0
            })
            .collect();
    projects.sort_by_key(|p| std::cmp::Reverse(p.commits.first().map_or(0, |c| c.timestamp)));
    ActivityReport { since, projects }
}

fn read_activity(p: &ProjectInfo, since: i64, only_mine: bool) -> ActivityProject {
    ActivityProject {
        name: p.name.clone(),
        path: p.path.clone(),
        branch: p.git.branch.clone(),
        note: p.note.clone(),
        commits: read_commits(&p.path, since, only_mine),
        changed_files: p.git.dirty_count + p.git.untracked_count,
        ahead: p.git.ahead,
        stash_count: p.git.stash_count,
    }
}

fn read_commits(path: &str, since: i64, only_mine: bool) -> Vec<ActivityCommit> {
    let mut cmd = git_cmd();
    cmd.args(["-C", path, "log", "--branches", "--no-merges", "-n", "200"])
        .arg(format!("--since=@{since}"))
        .arg("--format=%h%x1f%ct%x1f%an%x1f%s");
    if only_mine {
        // The e-mail configured for this very repository: many people use a different one at work.
        let email = git_cmd()
            .args(["-C", path, "config", "user.email"])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .unwrap_or_default();
        if email.is_empty() {
            return Vec::new();
        }
        cmd.arg("--fixed-strings").arg(format!("--author=<{email}>"));
    }
    let Ok(out) = cmd.output() else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            let mut f = line.splitn(4, '\x1f');
            Some(ActivityCommit {
                hash: f.next()?.to_string(),
                timestamp: f.next()?.parse().ok()?,
                author: f.next()?.to_string(),
                message: f.next()?.to_string(),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_only_my_recent_commits_and_pending_work() {
        let root = std::env::temp_dir().join(format!("devboard-act-{}", uuid::Uuid::new_v4()));
        let repo = root.join("ws/api");
        std::fs::create_dir_all(&repo).unwrap();
        let commit = |email: &str, msg: &str, when: i64| {
            std::fs::write(repo.join("f.txt"), msg).unwrap();
            for args in [vec!["add", "-A"], vec!["commit", "-q", "-m", msg]] {
                let date = format!("@{when} +0000");
                let ok = git_cmd()
                    .arg("-C")
                    .arg(&repo)
                    .args(args)
                    .env("GIT_AUTHOR_NAME", "Dev")
                    .env("GIT_COMMITTER_NAME", "Dev")
                    .env("GIT_AUTHOR_EMAIL", email)
                    .env("GIT_COMMITTER_EMAIL", email)
                    .env("GIT_AUTHOR_DATE", &date)
                    .env("GIT_COMMITTER_DATE", &date)
                    .status()
                    .unwrap();
                assert!(ok.success());
            }
        };
        for args in [vec!["init", "-q", "-b", "main"], vec!["config", "user.email", "io@x.dev"]] {
            assert!(git_cmd().arg("-C").arg(&repo).args(args).status().unwrap().success());
        }
        let now = chrono::Utc::now().timestamp();
        commit("io@x.dev", "vecchio", now - 40 * 86_400);
        commit("altri@x.dev", "di un collega", now - 60);
        commit("io@x.dev", "mio | recente", now - 30);
        std::fs::write(repo.join("wip.txt"), "x").unwrap();

        let storage = Storage::new(root.join("data"));
        let mut settings = storage.load_settings();
        settings.scan_roots = vec![root.join("ws").to_string_lossy().to_string()];
        storage.save_settings(&settings).unwrap();

        let mine = collect_activity(&storage, 1, true);
        assert_eq!(mine.projects.len(), 1);
        let messages: Vec<_> = mine.projects[0].commits.iter().map(|c| c.message.as_str()).collect();
        assert_eq!(messages, ["mio | recente"]);
        assert_eq!(mine.projects[0].changed_files, 1);
        assert_eq!(collect_activity(&storage, 1, false).projects[0].commits.len(), 2);
        let _ = std::fs::remove_dir_all(root);
    }
}
