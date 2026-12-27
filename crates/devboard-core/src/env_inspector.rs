use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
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

pub(crate) fn parse_env_content(raw: &str) -> Vec<EnvEntry> {
    let mut entries = Vec::new();
    for (idx, line) in raw.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let cleaned = trimmed.strip_prefix("export ").unwrap_or(trimmed);
        let Some((k, v)) = cleaned.split_once('=') else {
            continue;
        };
        let key = k.trim().to_string();
        if key.is_empty() {
            continue;
        }
        let mut value = v.trim().to_string();
        if (value.starts_with('"') && value.ends_with('"') && value.len() >= 2)
            || (value.starts_with('\'') && value.ends_with('\'') && value.len() >= 2)
        {
            value = value[1..value.len() - 1].to_string();
        }
        entries.push(EnvEntry {
            is_secret: looks_secret_key(&key),
            key,
            value,
            line_number: idx + 1,
        });
    }
    entries
}

pub fn read_env_file(file_path: &str) -> Result<Vec<EnvEntry>, String> {
    let raw = std::fs::read_to_string(file_path)
        .map_err(|e| format!("Impossibile leggere {file_path}: {e}"))?;
    Ok(parse_env_content(&raw))
}

pub fn write_env_file(file_path: &str, entries: &[EnvEntry]) -> Result<(), String> {
    let existing = std::fs::read_to_string(file_path).unwrap_or_default();
    let mut desired: BTreeMap<String, String> = BTreeMap::new();
    for e in entries {
        if !e.key.trim().is_empty() {
            desired.insert(e.key.trim().to_string(), e.value.clone());
        }
    }

    let mut written_keys: HashSet<String> = HashSet::new();
    let mut output_lines: Vec<String> = Vec::new();

    for line in existing.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            output_lines.push(line.to_string());
            continue;
        }
        let prefix_export = if trimmed.starts_with("export ") { "export " } else { "" };
        let cleaned = trimmed.strip_prefix("export ").unwrap_or(trimmed);
        if let Some((k, _)) = cleaned.split_once('=') {
            let key = k.trim();
            if let Some(new_val) = desired.get(key) {
                let formatted = format_env_value(new_val);
                output_lines.push(format!("{prefix_export}{key}={formatted}"));
                written_keys.insert(key.to_string());
            }
            // Deleted keys are omitted
        } else {
            output_lines.push(line.to_string());
        }
    }

    for e in entries {
        let key = e.key.trim();
        if !key.is_empty() && !written_keys.contains(key) {
            output_lines.push(format!("{key}={}", format_env_value(&e.value)));
            written_keys.insert(key.to_string());
        }
    }

    let final_content = format!("{}\n", output_lines.join("\n"));
    std::fs::write(file_path, final_content)
        .map_err(|e| format!("Impossibile salvare {file_path}: {e}"))
}

fn format_env_value(val: &str) -> String {
    if val.contains(' ') || val.contains('#') || val.contains('"') || val.contains('\'') {
        format!("\"{}\"", val.replace('"', "\\\""))
    } else {
        val.to_string()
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
}
