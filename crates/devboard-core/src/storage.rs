use chrono::Utc;
use directories::ProjectDirs;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// `serde(default)`: a settings file written by another version must never be thrown away just
/// because a field is missing.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    pub scan_roots: Vec<String>,
    pub manual_projects: Vec<String>,
    pub preferred_ide: String,
    pub preferred_terminal: String,
    pub adb_path: String,
    pub theme: String,
    pub language: String,
    pub clipboard_watcher: bool,
    pub clipboard_paused: bool,
    pub mask_env_by_default: bool,
    pub github_token: String,
    /// System-wide hotkey that shows/hides DevBoard (desktop only, empty = disabled).
    pub global_shortcut: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        let mut scan_roots = Vec::new();
        if let Some(base) = directories::BaseDirs::new() {
            let home = base.home_dir();
            for sub in ["Projects", "projects", "dev", "src", "repos", "code", "workspace"] {
                let candidate = home.join(sub);
                if candidate.is_dir() {
                    scan_roots.push(candidate.to_string_lossy().to_string());
                }
            }
        }
        Self {
            scan_roots,
            manual_projects: Vec::new(),
            preferred_ide: "auto".into(),
            preferred_terminal: "auto".into(),
            adb_path: String::new(),
            theme: "dark".into(),
            language: "it".into(),
            clipboard_watcher: true,
            clipboard_paused: false,
            mask_env_by_default: true,
            github_token: String::new(),
            global_shortcut: "Ctrl+Alt+D".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Bookmark {
    pub id: String,
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunPreset {
    pub id: String,
    pub name: String,
    pub command: String,
    pub cwd_override: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ProjectMeta {
    pub pinned: bool,
    pub note: String,
    pub bookmarks: Vec<Bookmark>,
    pub custom_presets: Vec<RunPreset>,
    pub last_opened_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Snippet {
    pub id: String,
    pub title: String,
    pub command: String,
    pub description: String,
    pub category: String,
    pub tags: Vec<String>,
    pub favorite: bool,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScratchpadTab {
    pub id: String,
    pub title: String,
    pub content: String,
    pub mode: String, // "markdown" | "json" | "sql" | "text"
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyValuePair {
    pub key: String,
    pub value: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedHttpRequest {
    pub id: String,
    pub name: String,
    pub method: String,
    pub url: String,
    pub headers: Vec<KeyValuePair>,
    pub params: Vec<KeyValuePair>,
    pub body: String,
    pub auth_type: String, // "none" | "bearer" | "basic"
    pub auth_token: String,
    pub auth_user: String,
    pub auth_pass: String,
    pub folder: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HttpHistoryEntry {
    pub id: String,
    pub method: String,
    pub url: String,
    pub status: u16,
    pub duration_ms: u64,
    pub size_bytes: usize,
    pub timestamp: i64,
    pub request: SavedHttpRequest,
}

fn default_http_env_vars() -> Vec<KeyValuePair> {
    vec![KeyValuePair {
        key: "BASE_URL".into(),
        value: "http://127.0.0.1:3000".into(),
        enabled: true,
    }]
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct HttpStore {
    pub saved: Vec<SavedHttpRequest>,
    pub history: Vec<HttpHistoryEntry>,
    #[serde(default = "default_http_env_vars")]
    pub env_vars: Vec<KeyValuePair>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClipboardEntry {
    pub id: String,
    pub content: String,
    pub kind: String, // "json" | "jwt" | "url" | "curl" | "code" | "text" | "color"
    pub pinned: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeployHistoryEntry {
    pub id: String,
    pub serial: String,
    pub device_model: String,
    pub target_path: String,
    pub target_type: String,
    pub package_name: Option<String>,
    pub status: String, // "success" | "failed"
    pub duration_ms: u64,
    pub message: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LaunchStep {
    pub id: String,
    pub label: String,
    pub command: String,
    pub cwd: String,
    /// What to wait for before starting the next step: "none" | "port" | "exit".
    pub wait: String,
    #[serde(default)]
    pub port: Option<u16>,
}

/// A named set of commands, possibly from different projects, started together in order.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LaunchGroup {
    pub id: String,
    pub name: String,
    pub steps: Vec<LaunchStep>,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MockRule {
    pub id: String,
    pub enabled: bool,
    pub method: String, // "ANY" or an HTTP method
    /// Exact path, or a prefix when it ends with `*`.
    pub path: String,
    pub status: u16,
    pub content_type: String,
    pub body: String,
    pub delay_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct CatcherConfig {
    pub port: u16,
    pub cors: bool,
    pub rules: Vec<MockRule>,
}

impl Default for CatcherConfig {
    fn default() -> Self {
        Self { port: 4545, cors: true, rules: Vec::new() }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DevBoardBackup {
    pub version: u32,
    pub exported_at: i64,
    pub settings: AppSettings,
    pub projects_meta: HashMap<String, ProjectMeta>,
    pub snippets: Vec<Snippet>,
    pub scratchpads: Vec<ScratchpadTab>,
    pub http_store: HttpStore,
    pub deploy_history: Vec<DeployHistoryEntry>,
    /// Absent in backups made before 0.4.0: importing one must not wipe the current values.
    #[serde(default)]
    pub launch_groups: Option<Vec<LaunchGroup>>,
    #[serde(default)]
    pub catcher: Option<CatcherConfig>,
}

pub fn resolve_data_dir() -> PathBuf {
    if let Ok(override_dir) = std::env::var("DEVBOARD_DATA_DIR") {
        let p = PathBuf::from(override_dir);
        let _ = std::fs::create_dir_all(&p);
        return p;
    }
    let dir = ProjectDirs::from("dev", "devboard", "DevBoard")
        .map(|pd| pd.data_dir().to_path_buf())
        .unwrap_or_else(|| PathBuf::from(".devboard-data"));
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
    let raw = std::fs::read_to_string(path).ok()?;
    match serde_json::from_str(&raw) {
        Ok(v) => Some(v),
        Err(_) => {
            // The caller is about to fall back to defaults and overwrite the file: keep a copy so
            // that a damaged file can still be recovered by hand.
            let _ = std::fs::copy(path, path.with_extension("json.corrupt"));
            None
        }
    }
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Failed to create dir: {e}"))?;
    }
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data.json");
    let tmp = path.with_file_name(format!("{file_name}.{}.tmp", Uuid::new_v4().simple()));
    let data = serde_json::to_string_pretty(value).map_err(|e| format!("Serialize error: {e}"))?;
    std::fs::write(&tmp, &data).map_err(|e| format!("Write temp file error: {e}"))?;

    if let Err(first_err) = std::fs::rename(&tmp, path) {
        // On Windows, transient antivirus/indexer locks can block atomic rename; fall back cleanly.
        #[cfg(target_os = "windows")]
        {
            std::thread::sleep(std::time::Duration::from_millis(25));
            if std::fs::rename(&tmp, path).is_err() {
                let write_res = std::fs::write(path, &data);
                let _ = std::fs::remove_file(&tmp);
                write_res.map_err(|e| format!("Write file error after rename failed ({first_err}): {e}"))?;
                return Ok(());
            }
            return Ok(());
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!("Rename file error: {first_err}"));
        }
    }
    Ok(())
}

pub struct Storage {
    pub data_dir: PathBuf,
    write_lock: std::sync::Mutex<()>,
}

impl Storage {
    pub fn new(data_dir: PathBuf) -> Self {
        let _ = std::fs::create_dir_all(&data_dir);
        let _ = std::fs::create_dir_all(data_dir.join("screenshots"));
        Self {
            data_dir,
            write_lock: std::sync::Mutex::new(()),
        }
    }

    fn save_locked<T: Serialize>(&self, filename: &str, value: &T) -> Result<(), String> {
        let _guard = self.write_lock.lock().unwrap_or_else(|e| e.into_inner());
        write_json(&self.data_dir.join(filename), value)
    }

    pub fn screenshots_dir(&self) -> PathBuf {
        let p = self.data_dir.join("screenshots");
        let _ = std::fs::create_dir_all(&p);
        p
    }

    pub fn load_settings(&self) -> AppSettings {
        read_json(&self.data_dir.join("settings.json")).unwrap_or_default()
    }

    pub fn save_settings(&self, s: &AppSettings) -> Result<(), String> {
        self.save_locked("settings.json", s)
    }

    pub fn load_projects_meta(&self) -> HashMap<String, ProjectMeta> {
        read_json(&self.data_dir.join("projects_meta.json")).unwrap_or_default()
    }

    pub fn save_projects_meta(&self, meta: &HashMap<String, ProjectMeta>) -> Result<(), String> {
        self.save_locked("projects_meta.json", meta)
    }

    pub fn load_snippets(&self) -> Vec<Snippet> {
        let path = self.data_dir.join("snippets.json");
        if let Some(items) = read_json::<Vec<Snippet>>(&path) {
            return items;
        }
        let seeded = seed_snippets();
        let _ = self.save_locked("snippets.json", &seeded);
        seeded
    }

    pub fn save_snippets(&self, items: &[Snippet]) -> Result<(), String> {
        self.save_locked("snippets.json", &items)
    }

    pub fn load_scratchpads(&self) -> Vec<ScratchpadTab> {
        let path = self.data_dir.join("scratchpads.json");
        if let Some(tabs) = read_json::<Vec<ScratchpadTab>>(&path) {
            if !tabs.is_empty() {
                return tabs;
            }
        }
        let seeded = seed_scratchpads();
        let _ = self.save_locked("scratchpads.json", &seeded);
        seeded
    }

    pub fn save_scratchpads(&self, tabs: &[ScratchpadTab]) -> Result<(), String> {
        self.save_locked("scratchpads.json", &tabs)
    }

    pub fn load_http_store(&self) -> HttpStore {
        let path = self.data_dir.join("http_store.json");
        if let Some(store) = read_json::<HttpStore>(&path) {
            return store;
        }
        let seeded = seed_http_store();
        let _ = self.save_locked("http_store.json", &seeded);
        seeded
    }

    pub fn save_http_store(&self, store: &HttpStore) -> Result<(), String> {
        self.save_locked("http_store.json", store)
    }

    pub fn load_clipboard(&self) -> Vec<ClipboardEntry> {
        read_json(&self.data_dir.join("clipboard.json")).unwrap_or_default()
    }

    pub fn save_clipboard(&self, items: &[ClipboardEntry]) -> Result<(), String> {
        self.save_locked("clipboard.json", &items)
    }

    pub fn load_deploy_history(&self) -> Vec<DeployHistoryEntry> {
        read_json(&self.data_dir.join("deploy_history.json")).unwrap_or_default()
    }

    pub fn save_deploy_history(&self, items: &[DeployHistoryEntry]) -> Result<(), String> {
        self.save_locked("deploy_history.json", &items)
    }

    pub fn load_launch_groups(&self) -> Vec<LaunchGroup> {
        read_json(&self.data_dir.join("launch_groups.json")).unwrap_or_default()
    }

    pub fn save_launch_groups(&self, items: &[LaunchGroup]) -> Result<(), String> {
        self.save_locked("launch_groups.json", &items)
    }

    pub fn load_catcher_config(&self) -> CatcherConfig {
        read_json(&self.data_dir.join("catcher.json")).unwrap_or_default()
    }

    pub fn save_catcher_config(&self, config: &CatcherConfig) -> Result<(), String> {
        self.save_locked("catcher.json", config)
    }

    pub fn export_backup(&self) -> DevBoardBackup {
        let mut settings = self.load_settings();
        settings.github_token = String::new();
        DevBoardBackup {
            version: 1,
            exported_at: Utc::now().timestamp(),
            settings,
            projects_meta: self.load_projects_meta(),
            snippets: self.load_snippets(),
            scratchpads: self.load_scratchpads(),
            http_store: self.load_http_store(),
            deploy_history: self.load_deploy_history(),
            launch_groups: Some(self.load_launch_groups()),
            catcher: Some(self.load_catcher_config()),
        }
    }

    pub fn import_backup(&self, backup: &DevBoardBackup) -> Result<(), String> {
        let mut settings = backup.settings.clone();
        if settings.github_token.is_empty() {
            settings.github_token = self.load_settings().github_token;
        }
        self.save_settings(&settings)?;
        self.save_projects_meta(&backup.projects_meta)?;
        self.save_snippets(&backup.snippets)?;
        self.save_scratchpads(&backup.scratchpads)?;
        self.save_http_store(&backup.http_store)?;
        self.save_deploy_history(&backup.deploy_history)?;
        if let Some(groups) = &backup.launch_groups {
            self.save_launch_groups(groups)?;
        }
        if let Some(config) = &backup.catcher {
            self.save_catcher_config(config)?;
        }
        Ok(())
    }
}

fn seed_snippets() -> Vec<Snippet> {
    let now = Utc::now().timestamp();
    let raw = [
        ("Git: Undo Last Commit (Keep Changes)", "git reset --soft HEAD~1", "Annulla l'ultimo commit lasciando le modifiche in stage.", "Git", vec!["git", "undo"]),
        ("Git: Clean Merged Branches", "git branch --merged {{base:main}} | grep -v \"\\* {{base:main}}\" | xargs -n 1 git branch -d", "Elimina in sicurezza i branch locali già uniti al branch base.", "Git", vec!["git", "cleanup"]),
        ("Git: Search History by Content", "git log -S \"{{query:TODO}}\" --oneline -n {{limit:20}}", "Trova commit che hanno introdotto o rimosso una stringa.", "Git", vec!["git", "log"]),
        ("Git: Interactive Fixup Rebase", "git rebase -i HEAD~{{count:5}}", "Comprimi o riordina gli ultimi N commit locali.", "Git", vec!["git", "rebase"]),
        ("Docker: Tail Container Logs", "docker logs -f --tail {{lines:100}} {{container:api}}", "Segue in tempo reale gli ultimi N log del container.", "Docker", vec!["docker", "logs"]),
        ("Docker: Shell Inside Container", "docker exec -it {{container:api}} {{shell:/bin/sh}}", "Apre una shell interattiva dentro un container attivo.", "Docker", vec!["docker", "exec"]),
        ("Docker: Prune Unused Resources", "docker system prune -f --volumes", "Libera spazio rimuovendo container fermi, reti e volumi inutilizzati.", "Docker", vec!["docker", "disk"]),
        ("ADB: Install APK (Reinstall + Grant)", "adb -s {{serial}} install -r -d -g \"{{apk_path}}\"", "Installa un APK sovrascrivendo la versione esistente e concedendo i permessi.", "Android", vec!["adb", "apk"]),
        ("ADB: Reverse Localhost Port", "adb -s {{serial}} reverse tcp:{{device_port:3000}} tcp:{{host_port:3000}}", "Espone un server locale del PC al telefono connesso via USB.", "Android", vec!["adb", "network"]),
        ("ADB: Connect Over Wi-Fi", "adb connect {{ip:192.168.1.50}}:{{port:5555}}", "Collega un dispositivo Android tramite ADB wireless.", "Android", vec!["adb", "wifi"]),
        ("ADB: Filter Logcat Errors", "adb -s {{serial}} logcat *:E -v time", "Mostra solo errori e fatal in tempo reale dal dispositivo.", "Android", vec!["adb", "logcat"]),
        ("Postgres: Dump Database", "pg_dump -h {{host:127.0.0.1}} -p {{port:5432}} -U {{user:postgres}} -Fc {{db:app}} -f {{output:backup.dump}}", "Esporta uno snapshot compresso in formato custom.", "Database", vec!["postgres", "backup"]),
        ("SQLite: Inspect Schema", "sqlite3 {{file:data.db}} \".schema\"", "Stampa lo schema SQL completo di tutte le tabelle.", "Database", vec!["sqlite", "schema"]),
        ("Windows: Kill Process on Port", "for /f \"tokens=5\" %a in ('netstat -aon ^| findstr :{{port:3000}}') do taskkill /F /PID %a", "Termina rapidamente il processo che occupa una porta TCP su Windows.", "System", vec!["windows", "port"]),
        ("Linux: Process on Port", "ss -ltnp | grep :{{port:3000}}", "Mostra il PID e il processo in ascolto su una porta su Linux.", "System", vec!["linux", "port"]),
        ("cURL: JSON POST with Timing", "curl -sS -w \"\\nHTTP %{http_code} | %{time_total}s\\n\" -X POST \"{{url:http://127.0.0.1:8080/api}}\" -H \"Content-Type: application/json\" -d '{{body:{\"ok\":true}}}'", "Esegue una POST JSON stampando codice HTTP e tempo totale.", "HTTP", vec!["curl", "api"]),
        ("FFmpeg: Convert & Resize Video", "ffmpeg -i \"{{input:video.mp4}}\" -vf \"scale={{width:1280}}:-2\" -c:v libx264 -crf {{crf:23}} -c:a copy \"{{output:out.mp4}}\"", "Riduce risoluzione e peso di un video mantenendo qualità ottimale.", "Media", vec!["ffmpeg", "video"]),
        ("OpenSSL: Generate 256-bit Secret", "openssl rand -base64 {{bytes:32}}", "Genera un segreto crittografico pronto per JWT o sessioni.", "Security", vec!["secret", "jwt"]),
    ];

    raw.into_iter()
        .map(|(title, command, description, category, tags)| Snippet {
            id: Uuid::new_v4().to_string(),
            title: title.into(),
            command: command.into(),
            description: description.into(),
            category: category.into(),
            tags: tags.into_iter().map(String::from).collect(),
            favorite: category == "Android" || category == "Git",
            updated_at: now,
        })
        .collect()
}

fn seed_scratchpads() -> Vec<ScratchpadTab> {
    let now = Utc::now().timestamp();
    vec![
        ScratchpadTab {
            id: Uuid::new_v4().to_string(),
            title: "Quick Notes".into(),
            mode: "markdown".into(),
            content: "# DevBoard Scratchpad\n\nParcheggia qui **stack trace**, **query temporanee**, **checklist di debug** o note volanti.\nSalvataggio automatico su disco ad ogni modifica.\n\n## Shortcuts utili\n- `Ctrl+K` → Command Palette globale\n- `Ctrl+\\`` → Apri / chiudi console output\n- `Ctrl+1..9` → Cambia modulo istantaneamente\n\n## Prossimi test\n- [ ] Collegare telefono Android via USB e testare installazione APK\n- [ ] Configurare cartella root dei progetti nelle Impostazioni\n- [ ] Importare una chiamata `curl` in HTTP Inspector\n".into(),
            updated_at: now,
        },
        ScratchpadTab {
            id: Uuid::new_v4().to_string(),
            title: "payload.json".into(),
            mode: "json".into(),
            content: "{\n  \"service\": \"devboard-api\",\n  \"env\": \"local\",\n  \"port\": 47890,\n  \"checks\": [\"ports\", \"git\", \"adb\", \"tls\"]\n}".into(),
            updated_at: now,
        },
    ]
}

fn seed_http_store() -> HttpStore {
    let now = Utc::now().timestamp();
    HttpStore {
        saved: vec![SavedHttpRequest {
            id: Uuid::new_v4().to_string(),
            name: "Health check locale".into(),
            method: "GET".into(),
            url: "{{BASE_URL}}/health".into(),
            headers: vec![KeyValuePair {
                key: "Accept".into(),
                value: "application/json".into(),
                enabled: true,
            }],
            params: vec![],
            body: String::new(),
            auth_type: "none".into(),
            auth_token: String::new(),
            auth_user: String::new(),
            auth_pass: String::new(),
            folder: "Local".into(),
            updated_at: now,
        }],
        history: vec![],
        env_vars: vec![KeyValuePair {
            key: "BASE_URL".into(),
            value: "http://127.0.0.1:3000".into(),
            enabled: true,
        }],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_storage_backup() {
        let dir = std::env::temp_dir().join(format!("devboard-test-{}", Uuid::new_v4()));
        let storage = Storage::new(dir.clone());
        let mut settings = storage.load_settings();
        settings.theme = "light".into();
        storage.save_settings(&settings).unwrap();
        assert_eq!(storage.load_settings().theme, "light");

        let snippets = storage.load_snippets();
        assert!(snippets.len() >= 15);

        let backup = storage.export_backup();
        assert_eq!(backup.settings.theme, "light");

        let dir2 = std::env::temp_dir().join(format!("devboard-test2-{}", Uuid::new_v4()));
        let storage2 = Storage::new(dir2.clone());
        storage2.import_backup(&backup).unwrap();
        assert_eq!(storage2.load_settings().theme, "light");
        assert_eq!(storage2.load_snippets().len(), snippets.len());

        let _ = std::fs::remove_dir_all(dir);
        let _ = std::fs::remove_dir_all(dir2);
    }

    #[test]
    fn keeps_settings_from_other_versions_and_rescues_damaged_files() {
        let dir = std::env::temp_dir().join(format!("devboard-test3-{}", Uuid::new_v4()));
        let storage = Storage::new(dir.clone());
        let file = dir.join("settings.json");
        std::fs::write(&file, r#"{"scan_roots":["/x"],"theme":"light","campo_futuro":1}"#).unwrap();
        let s = storage.load_settings();
        assert_eq!((s.scan_roots.len(), s.theme.as_str()), (1, "light"));
        assert_eq!(s.global_shortcut, "Ctrl+Alt+D");

        std::fs::write(&file, "{ rotto").unwrap();
        assert_eq!(storage.load_settings().theme, "dark");
        assert_eq!(std::fs::read_to_string(dir.join("settings.json.corrupt")).unwrap(), "{ rotto");
        let _ = std::fs::remove_dir_all(dir);
    }
}
