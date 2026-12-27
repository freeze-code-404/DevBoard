use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet, VecDeque};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvFileInfo {
    pub name: String,
    pub path: String,
    pub rel_path: String,
    pub key_count: usize,
    pub is_example: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvEntry {
    pub key: String,
    pub value: String,
    pub line_number: usize,
    pub is_secret: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvDiffResult {
    pub env_path: String,
    pub example_path: String,
    pub missing_in_env: Vec<String>,
    pub extra_in_env: Vec<String>,
    pub empty_in_env: Vec<String>,
    pub matched_count: usize,
}

fn looks_secret_key(key: &str) -> bool {
    let up = key.to_uppercase();
    [
        "SECRET", "TOKEN", "KEY", "PASS", "PWD", "PRIVATE", "CREDENTIAL", "AUTH", "DATABASE_URL",
        "WEBHOOK", "DSN", "SIGNATURE",
    ]
    .iter()
    .any(|m| up.contains(m))
}

pub fn list_env_files(project_path: &str) -> Vec<EnvFileInfo> {
    let root = Path::new(project_path);
    if !root.is_dir() {
        return vec![];
    }

    let mut found = Vec::new();
    let search_dirs = [
        root.to_path_buf(),
        root.join("backend"),
        root.join("frontend"),
        root.join("server"),
        root.join("api"),
        root.join("apps/web"),
        root.join("apps/api"),
    ];

    for dir in search_dirs {
        let Ok(read) = std::fs::read_dir(&dir) else {
            continue;
        };
        for item in read.flatten() {
            let p = item.path();
            if !p.is_file() {
                continue;
            }
            let name = item.file_name().to_string_lossy().to_string();
            if name == ".env" || name.starts_with(".env.") {
                let raw = std::fs::read_to_string(&p).unwrap_or_default();
                let entries = parse_env_content(&raw);
                let rel_path = p
                    .strip_prefix(root)
                    .map(|r| r.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_else(|_| name.clone());
                let lower = name.to_lowercase();
                let is_example = lower.contains("example") || lower.contains("sample") || lower.contains("template");
                found.push(EnvFileInfo {
                    name,
                    path: p.to_string_lossy().to_string(),
                    rel_path,
                    key_count: entries.len(),
                    is_example,
                });
            }
        }
    }

    found.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    found
}

/// One `KEY=value` assignment located in the source file.
struct Assignment {
    /// Range of source lines `[start, end)`: quoted values may span several lines.
    start: usize,
    end: usize,
    export: bool,
    key: String,
    value: String,
    quote: Option<char>,
    /// Whatever follows the value on its last line, e.g. `  # inline comment`.
    trailing: String,
}

/// Finds the closing quote in `text`, honouring backslash escapes inside double quotes.
fn find_closing_quote(text: &str, quote: char) -> Option<usize> {
    let mut escaped = false;
    for (i, c) in text.char_indices() {
        if escaped {
            escaped = false;
        } else if c == '\\' && quote == '"' {
            escaped = true;
        } else if c == quote {
            return Some(i);
        }
    }
    None
}

fn parse_assignments(lines: &[&str]) -> Vec<Assignment> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let start = i;
        i += 1;
        let trimmed = lines[start].trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let (export, body) = match trimmed.strip_prefix("export ") {
            Some(rest) => (true, rest),
            None => (false, trimmed),
        };
        let Some((k, v)) = body.split_once('=') else {
            continue;
        };
        let key = k.trim().to_string();
        if key.is_empty() {
            continue;
        }
        let raw = v.trim_start();
        let mut push = |end, value, quote, trailing| {
            out.push(Assignment { start, end, export, key: key.clone(), value, quote, trailing })
        };

        if let Some(q) = raw.chars().next().filter(|c| matches!(c, '"' | '\'')) {
            let mut text = raw[1..].to_string();
            let mut end = start + 1;
            let mut close = find_closing_quote(&text, q);
            while close.is_none() && end < lines.len() {
                text.push('\n');
                text.push_str(lines[end]);
                end += 1;
                close = find_closing_quote(&text, q);
            }
            if let Some(pos) = close {
                let inner = &text[..pos];
                let value = if q == '"' { inner.replace("\\\"", "\"") } else { inner.to_string() };
                push(end, value, Some(q), text[pos + 1..].to_string());
                i = end;
                continue;
            }
            // Unbalanced quote: fall through and read it as a plain single-line value.
        }

        // An unquoted value ends at the first `#` preceded by whitespace.
        let cut = raw
            .char_indices()
            .find(|(p, c)| {
                *c == '#' && (*p == 0 || raw[..*p].ends_with(char::is_whitespace))
            })
            .map_or(raw.len(), |(p, _)| p);
        let value = raw[..cut].trim_end().to_string();
        let trailing = raw[value.len()..].trim_end().to_string();
        push(start + 1, value, None, trailing);
    }
    out
}

pub(crate) fn parse_env_content(raw: &str) -> Vec<EnvEntry> {
    let lines: Vec<&str> = raw.lines().collect();
    parse_assignments(&lines)
        .into_iter()
        .map(|a| EnvEntry {
            is_secret: looks_secret_key(&a.key),
            key: a.key,
            value: a.value,
            line_number: a.start + 1,
        })
        .collect()
}

pub fn read_env_file(file_path: &str) -> Result<Vec<EnvEntry>, String> {
    let raw = std::fs::read_to_string(file_path)
        .map_err(|e| format!("Impossibile leggere {file_path}: {e}"))?;
    Ok(parse_env_content(&raw))
}

pub fn write_env_file(file_path: &str, entries: &[EnvEntry]) -> Result<(), String> {
    let existing = match std::fs::read_to_string(file_path) {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("Impossibile leggere {file_path}: {e}")),
    };
    std::fs::write(file_path, merge_env_content(&existing, entries))
        .map_err(|e| format!("Impossibile salvare {file_path}: {e}"))
}

/// Applies `entries` to `existing`, touching only the assignments whose value really changed.
/// Everything else (comments, quoting, inline notes, multi-line keys, line endings) stays identical.
fn merge_env_content(existing: &str, entries: &[EnvEntry]) -> String {
    let eol = if existing.contains("\r\n") { "\r\n" } else { "\n" };
    let lines: Vec<&str> = existing.lines().collect();
    let assignments = parse_assignments(&lines);

    // A key may legitimately appear twice, so values are matched to lines in order.
    let mut desired: BTreeMap<&str, VecDeque<&str>> = BTreeMap::new();
    for e in entries {
        let key = e.key.trim();
        if !key.is_empty() {
            desired.entry(key).or_default().push_back(&e.value);
        }
    }

    let mut out: Vec<String> = Vec::new();
    let mut cursor = 0;
    for a in &assignments {
        out.extend(lines[cursor..a.start].iter().map(|l| l.to_string()));
        cursor = a.end;
        let Some(value) = desired.get_mut(a.key.as_str()).and_then(|q| q.pop_front()) else {
            continue; // the key was deleted
        };
        if value == a.value {
            out.extend(lines[a.start..a.end].iter().map(|l| l.to_string()));
        } else {
            let export = if a.export { "export " } else { "" };
            let formatted = format_env_value(value, a.quote);
            out.push(format!("{export}{}={formatted}{}", a.key, a.trailing));
        }
    }
    out.extend(lines[cursor..].iter().map(|l| l.to_string()));

    for e in entries {
        let key = e.key.trim();
        if let Some(value) = desired.get_mut(key).and_then(|q| q.pop_front()) {
            out.push(format!("{key}={}", format_env_value(value, None)));
        }
    }

    let mut text = out.join(eol);
    text.push_str(eol);
    text
}

fn format_env_value(val: &str, quote: Option<char>) -> String {
    let needs_quotes = val.contains(|c: char| c.is_whitespace() || matches!(c, '#' | '"' | '\''));
    match quote {
        Some('\'') if !val.contains('\'') => format!("'{val}'"),
        Some(_) => format!("\"{}\"", val.replace('"', "\\\"")),
        None if needs_quotes => format!("\"{}\"", val.replace('"', "\\\"")),
        None => val.to_string(),
    }
}

pub(crate) fn compute_env_diff(env_entries: &[EnvEntry], example_entries: &[EnvEntry]) -> (Vec<String>, Vec<String>, Vec<String>, usize) {
    let env_map: BTreeMap<&str, &str> = env_entries
        .iter()
        .map(|e| (e.key.as_str(), e.value.as_str()))
        .collect();
    let ex_set: HashSet<&str> = example_entries.iter().map(|e| e.key.as_str()).collect();

    let mut missing = Vec::new();
    let mut empty = Vec::new();
    let mut matched = 0usize;

    for e in example_entries {
        match env_map.get(e.key.as_str()) {
            None => missing.push(e.key.clone()),
            Some(v) if v.trim().is_empty() => empty.push(e.key.clone()),
            Some(_) => matched += 1,
        }
    }

    let mut extra: Vec<String> = env_entries
        .iter()
        .filter(|e| !ex_set.contains(e.key.as_str()))
        .map(|e| e.key.clone())
        .collect();
    extra.sort();

    (missing, extra, empty, matched)
}

pub fn diff_env_files(env_path: &str, example_path: &str) -> Result<EnvDiffResult, String> {
    let env_entries = read_env_file(env_path)?;
    let example_entries = read_env_file(example_path)?;
    let (missing_in_env, extra_in_env, empty_in_env, matched_count) =
        compute_env_diff(&env_entries, &example_entries);
    Ok(EnvDiffResult {
        env_path: env_path.into(),
        example_path: example_path.into(),
        missing_in_env,
        extra_in_env,
        empty_in_env,
        matched_count,
    })
}

pub fn create_env_from_example(example_path: &str) -> Result<String, String> {
    let src = Path::new(example_path);
    if !src.is_file() {
        return Err(format!("File template non trovato: {example_path}"));
    }
    let parent = src.parent().ok_or("Percorso padre non valido")?;
    let dest = parent.join(".env");
    if dest.exists() {
        return Err(format!("Esiste già un file {}", dest.display()));
    }
    let content = std::fs::read_to_string(src).map_err(|e| format!("Errore lettura: {e}"))?;
    std::fs::write(&dest, content).map_err(|e| format!("Errore scrittura .env: {e}"))?;
    Ok(dest.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_diffs_env_files() {
        let env_raw = "# Local config\nPORT=8080\nAPI_KEY=\"secret value\"\nEXTRA_FLAG=1\nEMPTY_VAR=\n";
        let ex_raw = "PORT=3000\nAPI_KEY=\nDATABASE_URL=postgres://\nEMPTY_VAR=default\n";
        let env = parse_env_content(env_raw);
        let ex = parse_env_content(ex_raw);

        assert_eq!(env.len(), 4);
        assert!(env[1].is_secret);
        assert_eq!(env[1].value, "secret value");

        let (missing, extra, empty, matched) = compute_env_diff(&env, &ex);
        assert_eq!(missing, vec!["DATABASE_URL"]);
        assert_eq!(extra, vec!["EXTRA_FLAG"]);
        assert_eq!(empty, vec!["EMPTY_VAR"]);
        assert_eq!(matched, 2);
    }

    #[test]
    fn creates_env_from_example_once() {
        let base = std::env::temp_dir().join(format!("devboard-env-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&base).unwrap();
        let ex = base.join(".env.example");
        std::fs::write(&ex, "PORT=3000\nAPI_KEY=demo\n").unwrap();

        let created = create_env_from_example(&ex.to_string_lossy()).unwrap();
        assert!(Path::new(&created).is_file());
        // Second call must refuse to overwrite existing .env
        assert!(create_env_from_example(&ex.to_string_lossy()).is_err());

        let _ = std::fs::remove_dir_all(&base);
    }

    const TRICKY: &str = "# Server\r\nPORT=3000 # porta locale\r\nexport NAME='it''s'\r\nGREETING=\"ciao \\\"mondo\\\"\"\r\nCOLOR='#fff'\r\nPRIVATE_KEY=\"-----BEGIN KEY-----\r\nabc==\r\n-----END KEY-----\"\r\nURL=https://x.dev/#anchor\r\nEMPTY=\r\n";

    #[test]
    fn saving_without_changes_leaves_the_file_identical() {
        let entries = parse_env_content(TRICKY);
        assert_eq!(merge_env_content(TRICKY, &entries), TRICKY);
    }

    #[test]
    fn reads_quotes_comments_and_multiline_values() {
        let entries = parse_env_content(TRICKY);
        let get = |k: &str| entries.iter().find(|e| e.key == k).unwrap().value.as_str();
        assert_eq!(get("PORT"), "3000");
        assert_eq!(get("GREETING"), "ciao \"mondo\"");
        assert_eq!(get("COLOR"), "#fff");
        assert_eq!(get("PRIVATE_KEY"), "-----BEGIN KEY-----\nabc==\n-----END KEY-----");
        assert_eq!(get("URL"), "https://x.dev/#anchor");
        assert_eq!(get("EMPTY"), "");
        assert_eq!(entries.len(), 7);
    }

    #[test]
    fn edits_only_the_changed_key() {
        let mut entries = parse_env_content(TRICKY);
        entries.iter_mut().find(|e| e.key == "PORT").unwrap().value = "8080".into();
        entries.iter_mut().find(|e| e.key == "GREETING").unwrap().value = "un \"altro\"".into();
        entries.retain(|e| e.key != "COLOR");
        entries.push(EnvEntry { key: "NEW".into(), value: "a b".into(), line_number: 0, is_secret: false });
        let out = merge_env_content(TRICKY, &entries);
        let expected = TRICKY
            .replace("PORT=3000 #", "PORT=8080 #")
            .replace("GREETING=\"ciao \\\"mondo\\\"\"", "GREETING=\"un \\\"altro\\\"\"")
            .replace("COLOR='#fff'\r\n", "")
            + "NEW=\"a b\"\r\n";
        assert_eq!(out, expected);
        // A second round trip must be stable: no backslashes piling up.
        assert_eq!(merge_env_content(&out, &parse_env_content(&out)), out);
    }
}
