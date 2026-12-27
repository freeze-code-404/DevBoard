use crate::os::{command_no_window, find_executable, tokio_command_no_window};
use crate::projects::{git_push, truncate_utf8, GitCommitBrief, GitDiffFileStat};
use crate::storage::Storage;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrCheckRun {
    pub name: String,
    pub status: String,
    pub conclusion: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrComment {
    pub id: String,
    pub author: String,
    pub body: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PullRequestSummary {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub is_draft: bool,
    pub author: String,
    pub head_branch: String,
    pub base_branch: String,
    pub url: String,
    pub created_at: String,
    pub updated_at: String,
    pub additions: u64,
    pub deletions: u64,
    pub changed_files: u64,
    pub review_decision: String,
    pub mergeable: String,
    pub checks_summary: String, // "pass" | "fail" | "pending" | "none"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PullRequestDetail {
    pub summary: PullRequestSummary,
    pub body: String,
    pub comments: Vec<PrComment>,
    pub files: Vec<GitDiffFileStat>,
    pub commits: Vec<GitCommitBrief>,
    pub checks: Vec<PrCheckRun>,
    pub diff_preview: String,
    pub diff_truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrCenterStatus {
    pub provider: String, // "gh" | "api" | "none"
    pub gh_available: bool,
    pub gh_authenticated: bool,
    pub has_token: bool,
    pub repo_slug: Option<String>,
    pub current_branch: String,
    pub default_branch: String,
    pub local_branches: Vec<String>,
    pub pull_requests: Vec<PullRequestSummary>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreatePrRequest {
    pub title: String,
    pub body: String,
    pub base: String,
    pub head: String,
    pub draft: bool,
    pub push_first: bool,
}

pub(crate) fn parse_github_remote(url: &str) -> Option<(String, String)> {
    let trimmed = url.trim().trim_end_matches('/').trim_end_matches(".git");
    let https_re = Regex::new(r"^https?://(?:[^@]+@)?github\.com/([^/]+)/([^/]+)$").ok()?;
    if let Some(cap) = https_re.captures(trimmed) {
        return Some((cap[1].to_string(), cap[2].to_string()));
    }
    let ssh_re = Regex::new(r"^(?:ssh://)?git@github\.com[:/]([^/]+)/([^/]+)$").ok()?;
    if let Some(cap) = ssh_re.captures(trimmed) {
        return Some((cap[1].to_string(), cap[2].to_string()));
    }
    None
}

fn detect_gh() -> Option<PathBuf> {
    let bin = if cfg!(target_os = "windows") { "gh.exe" } else { "gh" };
    if let Some(p) = find_executable(bin) {
        return Some(p);
    }
    if let Some(p) = find_executable("gh") {
        return Some(p);
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(pf) = std::env::var("ProgramFiles") {
            let c = PathBuf::from(pf).join("GitHub CLI").join("gh.exe");
            if c.is_file() {
                return Some(c);
            }
        }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let c = PathBuf::from(local).join("Programs").join("GitHub CLI").join("gh.exe");
            if c.is_file() {
                return Some(c);
            }
        }
    }
    None
}

fn is_gh_authenticated(gh: &PathBuf) -> bool {
    command_no_window(&gh.to_string_lossy())
        .args(["auth", "status"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn read_git_repo_context(project_path: &str) -> (Option<String>, String, String, Vec<String>) {
    let remote_url = command_no_window("git")
        .args(["-C", project_path, "remote", "get-url", "origin"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    let slug = parse_github_remote(&remote_url).map(|(o, r)| format!("{o}/{r}"));

    let current_branch = command_no_window("git")
        .args(["-C", project_path, "rev-parse", "--abbrev-ref", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();

    let local_branches = command_no_window("git")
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

    let default_branch = command_no_window("git")
        .args(["-C", project_path, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .trim()
                .trim_start_matches("origin/")
                .to_string()
        })
        .filter(|s| !s.is_empty())
        .or_else(|| {
            if local_branches.iter().any(|b| b == "main") {
                Some("main".into())
            } else if local_branches.iter().any(|b| b == "master") {
                Some("master".into())
            } else {
                local_branches.first().cloned()
            }
        })
        .unwrap_or_else(|| "main".into());

    (slug, current_branch, default_branch, local_branches)
}

fn summarize_checks(rollup: Option<&Value>) -> (Vec<PrCheckRun>, String) {
    let Some(arr) = rollup.and_then(|v| v.as_array()) else {
        return (vec![], "none".into());
    };
    let mut checks = Vec::new();
    let mut any_fail = false;
    let mut any_pending = false;
    for item in arr {
        let name = item
            .get("name")
            .or_else(|| item.get("context"))
            .and_then(|v| v.as_str())
            .unwrap_or("check")
            .to_string();
        let status = item
            .get("status")
            .or_else(|| item.get("state"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_uppercase();
        let conclusion = item
            .get("conclusion")
            .or_else(|| item.get("state"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_uppercase();
        let url = item
            .get("detailsUrl")
            .or_else(|| item.get("targetUrl"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if matches!(conclusion.as_str(), "FAILURE" | "ERROR" | "TIMED_OUT" | "CANCELLED") {
            any_fail = true;
        } else if matches!(status.as_str(), "QUEUED" | "IN_PROGRESS" | "PENDING") || conclusion.is_empty() {
            any_pending = true;
        }
        checks.push(PrCheckRun {
            name,
            status,
            conclusion,
            url,
        });
    }
    let summary = if checks.is_empty() {
        "none"
    } else if any_fail {
        "fail"
    } else if any_pending {
        "pending"
    } else {
        "pass"
    };
    (checks, summary.into())
}

pub(crate) fn parse_gh_pr_list_json(raw: &str) -> Result<Vec<PullRequestSummary>, String> {
    let val: Value = serde_json::from_str(raw).map_err(|e| format!("JSON gh pr list invalido: {e}"))?;
    let arr = val.as_array().ok_or("Risposta gh pr list non è un array")?;
    let mut list = Vec::new();
    for item in arr {
        let (_, checks_summary) = summarize_checks(item.get("statusCheckRollup"));
        let author = item
            .get("author")
            .and_then(|a| a.get("login"))
            .and_then(|v| v.as_str())
            .unwrap_or("unknown")
            .to_string();
        list.push(PullRequestSummary {
            number: item.get("number").and_then(|v| v.as_u64()).unwrap_or(0),
            title: item.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            state: item.get("state").and_then(|v| v.as_str()).unwrap_or("OPEN").to_uppercase(),
            is_draft: item.get("isDraft").and_then(|v| v.as_bool()).unwrap_or(false),
            author,
            head_branch: item.get("headRefName").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            base_branch: item.get("baseRefName").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            url: item.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            created_at: item.get("createdAt").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            updated_at: item.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            additions: item.get("additions").and_then(|v| v.as_u64()).unwrap_or(0),
            deletions: item.get("deletions").and_then(|v| v.as_u64()).unwrap_or(0),
            changed_files: item.get("changedFiles").and_then(|v| v.as_u64()).unwrap_or(0),
            review_decision: item.get("reviewDecision").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            mergeable: item.get("mergeable").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            checks_summary,
        });
    }
    Ok(list)
}

fn build_gh_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("DevBoard/0.3.0")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))
}

fn api_headers(token: &str, accept: &str) -> reqwest::header::HeaderMap {
    let mut headers = reqwest::header::HeaderMap::new();
    if let Ok(v) = reqwest::header::HeaderValue::from_str(accept) {
        headers.insert(reqwest::header::ACCEPT, v);
    }
    headers.insert(
        "X-GitHub-Api-Version",
        reqwest::header::HeaderValue::from_static("2022-11-28"),
    );
    if !token.trim().is_empty() {
        if let Ok(v) = reqwest::header::HeaderValue::from_str(&format!("Bearer {}", token.trim())) {
            headers.insert(reqwest::header::AUTHORIZATION, v);
        }
    }
    headers
}

fn parse_api_pr_summary(item: &Value) -> PullRequestSummary {
    let state_raw = item.get("state").and_then(|v| v.as_str()).unwrap_or("open");
    let merged = item.get("merged_at").is_some_and(|v| !v.is_null());
    let state = if merged {
        "MERGED"
    } else if state_raw.eq_ignore_ascii_case("closed") {
        "CLOSED"
    } else {
        "OPEN"
    };
    PullRequestSummary {
        number: item.get("number").and_then(|v| v.as_u64()).unwrap_or(0),
        title: item.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        state: state.into(),
        is_draft: item.get("draft").and_then(|v| v.as_bool()).unwrap_or(false),
        author: item
            .get("user")
            .and_then(|u| u.get("login"))
            .and_then(|v| v.as_str())
            .unwrap_or("unknown")
            .to_string(),
        head_branch: item
            .get("head")
            .and_then(|h| h.get("ref"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        base_branch: item
            .get("base")
            .and_then(|b| b.get("ref"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        url: item.get("html_url").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        created_at: item.get("created_at").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        updated_at: item.get("updated_at").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        additions: item.get("additions").and_then(|v| v.as_u64()).unwrap_or(0),
        deletions: item.get("deletions").and_then(|v| v.as_u64()).unwrap_or(0),
        changed_files: item.get("changed_files").and_then(|v| v.as_u64()).unwrap_or(0),
        review_decision: String::new(),
        mergeable: item
            .get("mergeable_state")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_uppercase(),
        checks_summary: "none".into(),
    }
}

pub async fn list_pull_requests(
    storage: &Storage,
    project_path: &str,
    state: &str,
) -> PrCenterStatus {
    let token = storage.load_settings().github_token;
    let has_token = !token.trim().is_empty();
    let (repo_slug, current_branch, default_branch, local_branches) =
        read_git_repo_context(project_path);

    let gh_opt = detect_gh();
    let gh_available = gh_opt.is_some();
    let gh_authenticated = gh_opt.as_ref().is_some_and(is_gh_authenticated);

    let Some(slug) = repo_slug.clone() else {
        return PrCenterStatus {
            provider: "none".into(),
            gh_available,
            gh_authenticated,
            has_token,
            repo_slug: None,
            current_branch,
            default_branch,
            local_branches,
            pull_requests: vec![],
            error: Some("Nessun remote GitHub (origin) configurato per questo repository.".into()),
        };
    };

    let clean_state = match state {
        "closed" | "all" => state,
        _ => "open",
    };

    if gh_authenticated {
        if let Some(gh) = gh_opt {
            let out = tokio_command_no_window(&gh.to_string_lossy())
                .args([
                    "pr",
                    "list",
                    "--repo",
                    &slug,
                    "--state",
                    clean_state,
                    "--limit",
                    "30",
                    "--json",
                    "number,title,state,isDraft,headRefName,baseRefName,author,createdAt,updatedAt,url,additions,deletions,changedFiles,mergeable,reviewDecision,statusCheckRollup",
                ])
                .output()
                .await;
            match out {
                Ok(o) if o.status.success() => {
                    match parse_gh_pr_list_json(&String::from_utf8_lossy(&o.stdout)) {
                        Ok(prs) => {
                            return PrCenterStatus {
                                provider: "gh".into(),
                                gh_available,
                                gh_authenticated,
                                has_token,
                                repo_slug,
                                current_branch,
                                default_branch,
                                local_branches,
                                pull_requests: prs,
                                error: None,
                            };
                        }
                        Err(e) => {
                            return PrCenterStatus {
                                provider: "gh".into(),
                                gh_available,
                                gh_authenticated,
                                has_token,
                                repo_slug,
                                current_branch,
                                default_branch,
                                local_branches,
                                pull_requests: vec![],
                                error: Some(e),
                            };
                        }
                    }
                }
                Ok(o) => {
                    let err_msg = String::from_utf8_lossy(&o.stderr).trim().to_string();
                    // Fall through to REST API only if gh failed for auth/network
                    if !has_token {
                        return PrCenterStatus {
                            provider: "gh".into(),
                            gh_available,
                            gh_authenticated,
                            has_token,
                            repo_slug,
                            current_branch,
                            default_branch,
                            local_branches,
                            pull_requests: vec![],
                            error: Some(err_msg),
                        };
                    }
                }
                Err(_) => {}
            }
        }
    }

    // Fallback: GitHub REST API v3
    let client = match build_gh_client() {
        Ok(c) => c,
        Err(e) => {
            return PrCenterStatus {
                provider: "none".into(),
                gh_available,
                gh_authenticated,
                has_token,
                repo_slug,
                current_branch,
                default_branch,
                local_branches,
                pull_requests: vec![],
                error: Some(e),
            };
        }
    };

    let url = format!("https://api.github.com/repos/{slug}/pulls?state={clean_state}&per_page=30");
    match client
        .get(&url)
        .headers(api_headers(&token, "application/vnd.github+json"))
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(arr) = resp.json::<Vec<Value>>().await {
                let prs = arr.iter().map(parse_api_pr_summary).collect();
                return PrCenterStatus {
                    provider: "api".into(),
                    gh_available,
                    gh_authenticated,
                    has_token,
                    repo_slug,
                    current_branch,
                    default_branch,
                    local_branches,
                    pull_requests: prs,
                    error: None,
                };
            }
        }
        Ok(resp) => {
            let status = resp.status();
            let msg = if status.as_u16() == 404 || status.as_u16() == 401 {
                "Repository privato o non autenticato. Installa/autentica `gh auth login` oppure inserisci un GitHub Token nelle Impostazioni.".into()
            } else {
                format!("GitHub API HTTP {status}")
            };
            return PrCenterStatus {
                provider: "none".into(),
                gh_available,
                gh_authenticated,
                has_token,
                repo_slug,
                current_branch,
                default_branch,
                local_branches,
                pull_requests: vec![],
                error: Some(msg),
            };
        }
        Err(e) => {
            return PrCenterStatus {
                provider: "none".into(),
                gh_available,
                gh_authenticated,
                has_token,
                repo_slug,
                current_branch,
                default_branch,
                local_branches,
                pull_requests: vec![],
                error: Some(format!("Errore connessione GitHub API: {e}")),
            };
        }
    }

    PrCenterStatus {
        provider: "none".into(),
        gh_available,
        gh_authenticated,
        has_token,
        repo_slug,
        current_branch,
        default_branch,
        local_branches,
        pull_requests: vec![],
        error: Some("Impossibile caricare le Pull Request.".into()),
    }
}

pub async fn get_pull_request_detail(
    storage: &Storage,
    project_path: &str,
    number: u64,
) -> Result<PullRequestDetail, String> {
    let token = storage.load_settings().github_token;
    let (repo_slug, _, _, _) = read_git_repo_context(project_path);
    let slug = repo_slug.ok_or("Nessun remote GitHub origin trovato.")?;

    let gh_opt = detect_gh();
    if let Some(gh) = gh_opt.filter(is_gh_authenticated) {
        let out = tokio_command_no_window(&gh.to_string_lossy())
            .args([
                "pr",
                "view",
                &number.to_string(),
                "--repo",
                &slug,
                "--json",
                "number,title,body,state,isDraft,headRefName,baseRefName,author,createdAt,updatedAt,url,additions,deletions,changedFiles,mergeable,reviewDecision,comments,files,commits,statusCheckRollup",
            ])
            .output()
            .await
            .map_err(|e| format!("gh pr view error: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let val: Value = serde_json::from_slice(&out.stdout)
            .map_err(|e| format!("Errore JSON gh pr view: {e}"))?;
        let (checks, checks_summary) = summarize_checks(val.get("statusCheckRollup"));
        let summary = PullRequestSummary {
            number: val.get("number").and_then(|v| v.as_u64()).unwrap_or(number),
            title: val.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            state: val.get("state").and_then(|v| v.as_str()).unwrap_or("OPEN").to_uppercase(),
            is_draft: val.get("isDraft").and_then(|v| v.as_bool()).unwrap_or(false),
            author: val.get("author").and_then(|a| a.get("login")).and_then(|v| v.as_str()).unwrap_or("unknown").to_string(),
            head_branch: val.get("headRefName").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            base_branch: val.get("baseRefName").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            url: val.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            created_at: val.get("createdAt").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            updated_at: val.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            additions: val.get("additions").and_then(|v| v.as_u64()).unwrap_or(0),
            deletions: val.get("deletions").and_then(|v| v.as_u64()).unwrap_or(0),
            changed_files: val.get("changedFiles").and_then(|v| v.as_u64()).unwrap_or(0),
            review_decision: val.get("reviewDecision").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            mergeable: val.get("mergeable").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            checks_summary,
        };
        let body = val.get("body").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let comments = val
            .get("comments")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|c| PrComment {
                        id: c.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        author: c.get("author").and_then(|a| a.get("login")).and_then(|v| v.as_str()).unwrap_or("user").to_string(),
                        body: c.get("body").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        created_at: c.get("createdAt").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    })
                    .collect()
            })
            .unwrap_or_default();
        let files = val
            .get("files")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|f| GitDiffFileStat {
                        path: f.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        additions: f.get("additions").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                        deletions: f.get("deletions").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                        status: "M".into(),
                    })
                    .collect()
            })
            .unwrap_or_default();
        let commits = val
            .get("commits")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|c| {
                        let oid = c.get("oid").and_then(|v| v.as_str()).unwrap_or("");
                        let author = c
                            .get("authors")
                            .and_then(|a| a.as_array())
                            .and_then(|a| a.first())
                            .and_then(|u| u.get("login").or_else(|| u.get("name")))
                            .and_then(|v| v.as_str())
                            .unwrap_or("dev")
                            .to_string();
                        GitCommitBrief {
                            hash: oid.chars().take(7).collect(),
                            message: c.get("messageHeadline").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                            author,
                            timestamp: 0,
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();

        let diff_raw = tokio_command_no_window(&gh.to_string_lossy())
            .args(["pr", "diff", &number.to_string(), "--repo", &slug])
            .output()
            .await
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();
        let (diff_preview, diff_truncated) = truncate_utf8(diff_raw, 65_536);

        return Ok(PullRequestDetail {
            summary,
            body,
            comments,
            files,
            commits,
            checks,
            diff_preview,
            diff_truncated,
        });
    }

    // REST API Fallback
    let client = build_gh_client()?;
    let headers = api_headers(&token, "application/vnd.github+json");
    let pr_resp = client
        .get(format!("https://api.github.com/repos/{slug}/pulls/{number}"))
        .headers(headers.clone())
        .send()
        .await
        .map_err(|e| format!("Errore API GitHub: {e}"))?;
    if !pr_resp.status().is_success() {
        return Err(format!("GitHub API HTTP {}", pr_resp.status()));
    }
    let pr_val: Value = pr_resp.json().await.map_err(|e| e.to_string())?;
    let summary = parse_api_pr_summary(&pr_val);
    let body = pr_val.get("body").and_then(|v| v.as_str()).unwrap_or("").to_string();

    let files = client
        .get(format!("https://api.github.com/repos/{slug}/pulls/{number}/files?per_page=50"))
        .headers(headers.clone())
        .send()
        .await
        .ok()
        .and_then(|r| if r.status().is_success() { Some(r) } else { None });
    let files = match files {
        Some(r) => r
            .json::<Vec<Value>>()
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|f| GitDiffFileStat {
                path: f.get("filename").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                additions: f.get("additions").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                deletions: f.get("deletions").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                status: f.get("status").and_then(|v| v.as_str()).unwrap_or("M").chars().next().unwrap_or('M').to_uppercase().to_string(),
            })
            .collect(),
        None => vec![],
    };

    let commits = match client
        .get(format!("https://api.github.com/repos/{slug}/pulls/{number}/commits?per_page=50"))
        .headers(headers.clone())
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r
            .json::<Vec<Value>>()
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|c| {
                let sha = c.get("sha").and_then(|v| v.as_str()).unwrap_or("");
                let msg = c
                    .get("commit")
                    .and_then(|cm| cm.get("message"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .lines()
                    .next()
                    .unwrap_or("")
                    .to_string();
                let author = c
                    .get("author")
                    .and_then(|a| a.get("login"))
                    .or_else(|| c.get("commit").and_then(|cm| cm.get("author")).and_then(|a| a.get("name")))
                    .and_then(|v| v.as_str())
                    .unwrap_or("dev")
                    .to_string();
                GitCommitBrief {
                    hash: sha.chars().take(7).collect(),
                    message: msg,
                    author,
                    timestamp: 0,
                }
            })
            .collect(),
        _ => vec![],
    };

    let comments = match client
        .get(format!("https://api.github.com/repos/{slug}/issues/{number}/comments?per_page=50"))
        .headers(headers)
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r
            .json::<Vec<Value>>()
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|c| PrComment {
                id: c.get("id").and_then(|v| v.as_u64()).map(|n| n.to_string()).unwrap_or_default(),
                author: c.get("user").and_then(|u| u.get("login")).and_then(|v| v.as_str()).unwrap_or("user").to_string(),
                body: c.get("body").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                created_at: c.get("created_at").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            })
            .collect(),
        _ => vec![],
    };

    let diff_raw = client
        .get(format!("https://api.github.com/repos/{slug}/pulls/{number}"))
        .headers(api_headers(&token, "application/vnd.github.v3.diff"))
        .send()
        .await
        .ok()
        .filter(|r| r.status().is_success());
    let diff_str = match diff_raw {
        Some(r) => r.text().await.unwrap_or_default(),
        None => String::new(),
    };
    let (diff_preview, diff_truncated) = truncate_utf8(diff_str, 65_536);

    Ok(PullRequestDetail {
        summary,
        body,
        comments,
        files,
        commits,
        checks: vec![],
        diff_preview,
        diff_truncated,
    })
}

pub async fn create_pull_request(
    storage: &Storage,
    project_path: &str,
    req: CreatePrRequest,
) -> Result<PullRequestSummary, String> {
    if req.title.trim().is_empty() {
        return Err("Inserisci un titolo per la Pull Request.".into());
    }
    if req.base.trim().is_empty() || req.head.trim().is_empty() {
        return Err("Specifica branch base e head.".into());
    }
    if req.push_first {
        let p = project_path.to_string();
        tokio::task::spawn_blocking(move || git_push(&p, true, false))
            .await
            .map_err(|e| e.to_string())??;
    }

    let token = storage.load_settings().github_token;
    let (repo_slug, _, _, _) = read_git_repo_context(project_path);
    let slug = repo_slug.ok_or("Nessun remote GitHub origin trovato.")?;

    if let Some(gh) = detect_gh().filter(is_gh_authenticated) {
        let mut args = vec![
            "pr".to_string(),
            "create".to_string(),
            "--repo".to_string(),
            slug.clone(),
            "--title".to_string(),
            req.title.trim().to_string(),
            "--body".to_string(),
            req.body.clone(),
            "--base".to_string(),
            req.base.trim().to_string(),
            "--head".to_string(),
            req.head.trim().to_string(),
        ];
        if req.draft {
            args.push("--draft".into());
        }
        let out = tokio_command_no_window(&gh.to_string_lossy())
            .args(&args)
            .output()
            .await
            .map_err(|e| format!("gh pr create error: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let url = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let num = url
            .rsplit('/')
            .next()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        return Ok(PullRequestSummary {
            number: num,
            title: req.title.trim().to_string(),
            state: "OPEN".into(),
            is_draft: req.draft,
            author: "me".into(),
            head_branch: req.head.trim().to_string(),
            base_branch: req.base.trim().to_string(),
            url,
            created_at: String::new(),
            updated_at: String::new(),
            additions: 0,
            deletions: 0,
            changed_files: 0,
            review_decision: String::new(),
            mergeable: String::new(),
            checks_summary: "none".into(),
        });
    }

    if token.trim().is_empty() {
        return Err("Per creare una PR autentica `gh auth login` oppure imposta un GitHub Token nelle Impostazioni.".into());
    }
    let client = build_gh_client()?;
    let payload = serde_json::json!({
        "title": req.title.trim(),
        "body": req.body,
        "head": req.head.trim(),
        "base": req.base.trim(),
        "draft": req.draft,
    });
    let resp = client
        .post(format!("https://api.github.com/repos/{slug}/pulls"))
        .headers(api_headers(&token, "application/vnd.github+json"))
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Errore creazione PR: {e}"))?;
    if !resp.status().is_success() {
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("GitHub API error: {txt}"));
    }
    let val: Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(parse_api_pr_summary(&val))
}

pub async fn pr_action(
    storage: &Storage,
    project_path: &str,
    number: u64,
    action: &str,
    body: Option<&str>,
) -> Result<String, String> {
    let token = storage.load_settings().github_token;
    let (repo_slug, _, _, _) = read_git_repo_context(project_path);
    let slug = repo_slug.ok_or("Nessun remote GitHub origin trovato.")?;
    let gh_auth = detect_gh().filter(is_gh_authenticated);

    if action == "checkout" {
        if let Some(gh) = gh_auth {
            let out = tokio_command_no_window(&gh.to_string_lossy())
                .current_dir(project_path)
                .args(["pr", "checkout", &number.to_string()])
                .output()
                .await
                .map_err(|e| format!("gh pr checkout error: {e}"))?;
            let msg = format!(
                "{}\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            )
            .trim()
            .to_string();
            return if out.status.success() {
                Ok(if msg.is_empty() { format!("Checkout PR #{number} completato.") } else { msg })
            } else {
                Err(msg)
            };
        }
        // Pure git fallback without gh CLI!
        let local_branch = format!("pr-{number}");
        let fetch = tokio_command_no_window("git")
            .args(["-C", project_path, "fetch", "origin", &format!("pull/{number}/head:{local_branch}")])
            .output()
            .await
            .map_err(|e| format!("git fetch PR fallito: {e}"))?;
        if !fetch.status.success() {
            return Err(String::from_utf8_lossy(&fetch.stderr).trim().to_string());
        }
        let co = tokio_command_no_window("git")
            .args(["-C", project_path, "checkout", &local_branch])
            .output()
            .await
            .map_err(|e| format!("git checkout PR fallito: {e}"))?;
        return if co.status.success() {
            Ok(format!("Checkout locale sul branch '{local_branch}' completato."))
        } else {
            Err(String::from_utf8_lossy(&co.stderr).trim().to_string())
        };
    }

    if let Some(gh) = gh_auth {
        let num_s = number.to_string();
        let comment_txt = body.unwrap_or("").trim().to_string();
        let args: Vec<String> = match action {
            "merge_squash" => vec!["pr".into(), "merge".into(), num_s, "--repo".into(), slug, "--squash".into()],
            "merge_commit" => vec!["pr".into(), "merge".into(), num_s, "--repo".into(), slug, "--merge".into()],
            "merge_rebase" => vec!["pr".into(), "merge".into(), num_s, "--repo".into(), slug, "--rebase".into()],
            "close" => vec!["pr".into(), "close".into(), num_s, "--repo".into(), slug],
            "reopen" => vec!["pr".into(), "reopen".into(), num_s, "--repo".into(), slug],
            "ready" => vec!["pr".into(), "ready".into(), num_s, "--repo".into(), slug],
            "comment" => {
                if comment_txt.is_empty() {
                    return Err("Inserisci un testo per il commento.".into());
                }
                vec!["pr".into(), "comment".into(), num_s, "--repo".into(), slug, "--body".into(), comment_txt]
            }
            "approve" => {
                let mut v = vec!["pr".into(), "review".into(), num_s, "--repo".into(), slug, "--approve".into()];
                if !comment_txt.is_empty() {
                    v.push("--body".into());
                    v.push(comment_txt);
                }
                v
            }
            _ => return Err(format!("Azione PR non supportata: {action}")),
        };
        let out = tokio_command_no_window(&gh.to_string_lossy())
            .args(&args)
            .output()
            .await
            .map_err(|e| format!("gh error: {e}"))?;
        let msg = format!(
            "{}\n{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        )
        .trim()
        .to_string();
        return if out.status.success() {
            Ok(if msg.is_empty() { format!("Azione '{action}' su PR #{number} completata.") } else { msg })
        } else {
            Err(msg)
        };
    }

    if token.trim().is_empty() {
        return Err("Autenticazione richiesta (`gh auth login` o GitHub Token nelle Impostazioni).".into());
    }

    let client = build_gh_client()?;
    let headers = api_headers(&token, "application/vnd.github+json");
    let resp = match action {
        "merge_squash" | "merge_commit" | "merge_rebase" => {
            let method = match action {
                "merge_squash" => "squash",
                "merge_rebase" => "rebase",
                _ => "merge",
            };
            client
                .put(format!("https://api.github.com/repos/{slug}/pulls/{number}/merge"))
                .headers(headers)
                .json(&serde_json::json!({ "merge_method": method }))
                .send()
                .await
        }
        "close" => {
            client
                .patch(format!("https://api.github.com/repos/{slug}/pulls/{number}"))
                .headers(headers)
                .json(&serde_json::json!({ "state": "closed" }))
                .send()
                .await
        }
        "reopen" => {
            client
                .patch(format!("https://api.github.com/repos/{slug}/pulls/{number}"))
                .headers(headers)
                .json(&serde_json::json!({ "state": "open" }))
                .send()
                .await
        }
        "comment" => {
            let txt = body.unwrap_or("").trim();
            if txt.is_empty() {
                return Err("Inserisci un testo per il commento.".into());
            }
            client
                .post(format!("https://api.github.com/repos/{slug}/issues/{number}/comments"))
                .headers(headers)
                .json(&serde_json::json!({ "body": txt }))
                .send()
                .await
        }
        "approve" => {
            client
                .post(format!("https://api.github.com/repos/{slug}/pulls/{number}/reviews"))
                .headers(headers)
                .json(&serde_json::json!({
                    "event": "APPROVE",
                    "body": body.unwrap_or("LGTM"),
                }))
                .send()
                .await
        }
        _ => return Err(format!("Azione PR non supportata via REST API: {action}")),
    }
    .map_err(|e| format!("GitHub API error: {e}"))?;

    if resp.status().is_success() {
        Ok(format!("Azione '{action}' su PR #{number} completata."))
    } else {
        let status = resp.status();
        let txt = resp.text().await.unwrap_or_default();
        Err(format!("GitHub API HTTP {status}: {txt}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_github_remote_urls() {
        assert_eq!(
            parse_github_remote("https://github.com/freeze-code-404/DevBoard.git"),
            Some(("freeze-code-404".into(), "DevBoard".into()))
        );
        assert_eq!(
            parse_github_remote("git@github.com:octocat/hello-world.git"),
            Some(("octocat".into(), "hello-world".into()))
        );
        assert_eq!(
            parse_github_remote("ssh://git@github.com/org/repo/"),
            Some(("org".into(), "repo".into()))
        );
        assert_eq!(parse_github_remote("https://gitlab.com/a/b.git"), None);
    }

    #[test]
    fn parses_gh_pr_list_json() {
        let sample = r#"[
            {
                "number": 42,
                "title": "feat: add git graph",
                "state": "OPEN",
                "isDraft": false,
                "headRefName": "feat/graph",
                "baseRefName": "main",
                "author": {"login": "lorenzo"},
                "createdAt": "2026-12-27T08:00:00Z",
                "updatedAt": "2026-12-27T09:00:00Z",
                "url": "https://github.com/a/b/pull/42",
                "additions": 120,
                "deletions": 15,
                "changedFiles": 4,
                "mergeable": "MERGEABLE",
                "reviewDecision": "APPROVED",
                "statusCheckRollup": [{"name":"build","status":"COMPLETED","conclusion":"SUCCESS"}]
            }
        ]"#;
        let prs = parse_gh_pr_list_json(sample).unwrap();
        assert_eq!(prs.len(), 1);
        assert_eq!(prs[0].number, 42);
        assert_eq!(prs[0].checks_summary, "pass");
        assert_eq!(prs[0].author, "lorenzo");
    }
}
