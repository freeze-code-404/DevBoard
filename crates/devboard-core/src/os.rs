use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OsInfo {
    pub os: String,
    pub arch: String,
    pub hostname: String,
    pub os_version: String,
    pub home_dir: String,
    pub username: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DirEntryItem {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrowseResult {
    pub current: String,
    pub parent: Option<String>,
    pub entries: Vec<DirEntryItem>,
    pub roots: Vec<String>,
}

/// Builds a std::process::Command that does not flash a console window on Windows.
pub fn command_no_window(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Builds a tokio::process::Command that does not flash a console window on Windows.
pub fn tokio_command_no_window(program: &str) -> tokio::process::Command {
    #[allow(unused_mut)]
    let mut cmd = tokio::process::Command::new(program);
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Builds the platform shell invocation for a free-form command line typed by the user.
///
/// On Windows the line is passed verbatim (`raw_arg`): the default argument escaping turns `"` into
/// `\"`, which `cmd.exe` does not understand, so any command containing quotes would break.
pub fn shell_command(command: &str) -> tokio::process::Command {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = tokio_command_no_window("cmd.exe");
        cmd.raw_arg(format!("/D /S /C \"{command}\""));
        cmd
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut cmd = tokio_command_no_window("sh");
        cmd.args(["-c", command]);
        cmd
    }
}

/// Puts the child in its own process group so that stopping it also stops everything it spawned.
pub fn isolate_process_group(cmd: &mut tokio::process::Command) {
    #[cfg(unix)]
    cmd.process_group(0);
    #[cfg(not(unix))]
    let _ = cmd;
}

/// Decodes process output: UTF-8 when valid, otherwise the Windows console code page (e.g. CP850 on
/// Italian systems), otherwise a lossy conversion. Never fails, so no output line is ever dropped.
pub fn decode_output(bytes: &[u8]) -> String {
    if let Ok(s) = std::str::from_utf8(bytes) {
        return s.to_string();
    }
    #[cfg(target_os = "windows")]
    if let Some(s) = decode_oem(bytes) {
        return s;
    }
    String::from_utf8_lossy(bytes).into_owned()
}

#[cfg(target_os = "windows")]
fn decode_oem(bytes: &[u8]) -> Option<String> {
    #[link(name = "kernel32")]
    extern "system" {
        fn MultiByteToWideChar(
            code_page: u32,
            flags: u32,
            src: *const u8,
            src_len: i32,
            dst: *mut u16,
            dst_len: i32,
        ) -> i32;
    }
    const CP_OEMCP: u32 = 1;
    let len = i32::try_from(bytes.len()).ok()?;
    // SAFETY: both buffers are valid for the lengths passed, and the first call only measures.
    unsafe {
        let needed = MultiByteToWideChar(CP_OEMCP, 0, bytes.as_ptr(), len, std::ptr::null_mut(), 0);
        if needed <= 0 {
            return None;
        }
        let mut wide = vec![0u16; needed as usize];
        let written =
            MultiByteToWideChar(CP_OEMCP, 0, bytes.as_ptr(), len, wide.as_mut_ptr(), needed);
        (written > 0).then(|| String::from_utf16_lossy(&wide[..written as usize]))
    }
}

/// Reads a child pipe line by line until EOF, decoding each line with [`decode_output`].
/// Progress bars that redraw with `\r` are collapsed to their last state.
pub async fn pump_lines<R>(reader: R, mut on_line: impl FnMut(String))
where
    R: tokio::io::AsyncRead + Unpin,
{
    use tokio::io::AsyncBufReadExt;
    let mut reader = tokio::io::BufReader::new(reader);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let text = decode_output(&buf);
                let line = text.trim_end_matches(['\n', '\r']);
                on_line(line.rsplit('\r').next().unwrap_or(line).to_string());
            }
        }
    }
}

pub fn get_os_info() -> OsInfo {
    let os = if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
    .to_string();

    let hostname = sysinfo::System::host_name().unwrap_or_else(|| "localhost".into());
    let os_version = sysinfo::System::long_os_version().unwrap_or_else(|| os.clone());
    let home_dir = directories::BaseDirs::new()
        .map(|b| b.home_dir().to_string_lossy().to_string())
        .unwrap_or_default();
    let username = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "developer".into());

    OsInfo {
        os,
        arch: std::env::consts::ARCH.to_string(),
        hostname,
        os_version,
        home_dir,
        username,
    }
}

/// Opens a path in the configured IDE (or falls back to common installed editors).
pub fn open_in_ide(path: &str, ide_cmd: &str) -> Result<(), String> {
    let target = Path::new(path);
    if !target.exists() {
        return Err(format!("Path does not exist: {path}"));
    }

    let trimmed = ide_cmd.trim();
    if !trimmed.is_empty() && trimmed != "auto" {
        let mut parts = split_command_simple(trimmed);
        if parts.is_empty() {
            return Err("Invalid IDE command".into());
        }
        let bin = parts.remove(0);
        let mut cmd = command_no_window(&bin);
        for part in parts {
            cmd.arg(part);
        }
        cmd.arg(path);
        return cmd
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to launch IDE '{bin}': {e}"));
    }

    #[cfg(target_os = "windows")]
    {
        let candidates = [
            "code.cmd",
            "cursor.cmd",
            "windsurf.cmd",
            "code",
            "cursor",
            "zed.exe",
            "idea64.exe",
            "rider64.exe",
        ];
        for bin in candidates {
            if command_no_window(bin).arg(path).spawn().is_ok() {
                return Ok(());
            }
        }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let extra = [
                format!(r"{local}\Programs\Microsoft VS Code\bin\code.cmd"),
                format!(r"{local}\Programs\cursor\resources\app\bin\cursor.cmd"),
                format!(r"{local}\Programs\Windsurf\bin\windsurf.cmd"),
            ];
            for full in extra {
                if Path::new(&full).is_file() && command_no_window(&full).arg(path).spawn().is_ok() {
                    return Ok(());
                }
            }
        }
        return Err("Nessun IDE trovato (VS Code, Cursor, JetBrains). Configura il comando nelle Impostazioni.".into());
    }

    #[cfg(not(target_os = "windows"))]
    {
        #[cfg(target_os = "macos")]
        let candidates = ["code", "cursor", "zed"];
        #[cfg(not(target_os = "macos"))]
        let candidates = ["code", "cursor", "zed", "codium", "idea"];

        for bin in candidates {
            if command_no_window(bin).arg(path).spawn().is_ok() {
                return Ok(());
            }
        }

        #[cfg(target_os = "macos")]
        {
            if command_no_window("open").args(["-a", "Visual Studio Code", path]).spawn().is_ok() {
                return Ok(());
            }
        }

        Err("No IDE command found on PATH. Configure your preferred IDE in Settings.".into())
    }
}

/// Opens a terminal window rooted at the given folder.
pub fn open_in_terminal(path: &str, term_cmd: &str) -> Result<(), String> {
    let target = Path::new(path);
    if !target.exists() {
        return Err(format!("Path does not exist: {path}"));
    }

    let trimmed = term_cmd.trim();
    if !trimmed.is_empty() && trimmed != "auto" {
        let substituted = trimmed.replace("{path}", path);
        let mut parts = split_command_simple(&substituted);
        if parts.is_empty() {
            return Err("Invalid terminal command".into());
        }
        let bin = parts.remove(0);
        let mut cmd = command_no_window(&bin);
        for part in parts {
            cmd.arg(part);
        }
        if !trimmed.contains("{path}") {
            cmd.current_dir(path);
        }
        return cmd
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to launch terminal '{bin}': {e}"));
    }

    #[cfg(target_os = "windows")]
    {
        if Command::new("wt.exe").args(["-d", path]).spawn().is_ok() {
            return Ok(());
        }
        if Command::new("cmd.exe")
            .args(["/C", "start", "powershell.exe", "-NoExit", "-Command", &format!("Set-Location -LiteralPath '{}'", path.replace('\'', "''"))])
            .spawn()
            .is_ok()
        {
            return Ok(());
        }
        return Err("Failed to open Windows Terminal or PowerShell".into());
    }

    #[cfg(target_os = "macos")]
    {
        if Command::new("open").args(["-a", "iTerm", path]).spawn().is_ok() {
            return Ok(());
        }
        return Command::new("open")
            .args(["-a", "Terminal", path])
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to open Terminal: {e}"));
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let candidates: &[(&str, &[&str])] = &[
            ("x-terminal-emulator", &["--working-directory"]),
            ("gnome-terminal", &["--working-directory"]),
            ("konsole", &["--workdir"]),
            ("xfce4-terminal", &["--working-directory"]),
            ("alacritty", &["--working-directory"]),
            ("kitty", &["--directory"]),
            ("xterm", &[]),
        ];
        for (bin, args) in candidates {
            let mut cmd = Command::new(bin);
            for a in *args {
                cmd.arg(a);
            }
            if args.is_empty() {
                cmd.current_dir(path);
            } else {
                cmd.arg(path);
            }
            if cmd.spawn().is_ok() {
                return Ok(());
            }
        }
        Err("No supported terminal emulator found. Configure one in Settings.".into())
    }
}

/// Opens a file or folder in the native OS file manager.
pub fn open_in_file_manager(path: &str) -> Result<(), String> {
    let target = Path::new(path);
    if !target.exists() {
        return Err(format!("Path does not exist: {path}"));
    }

    #[cfg(target_os = "windows")]
    {
        return Command::new("explorer.exe")
            .arg(path)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to open Explorer: {e}"));
    }

    #[cfg(target_os = "macos")]
    {
        return Command::new("open")
            .arg(path)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to open Finder: {e}"));
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        return Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to open file manager: {e}"));
    }
}

/// Opens an external URL in the default browser.
pub fn open_external_url(url: &str) -> Result<(), String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("Only http:// and https:// URLs are allowed".into());
    }

    #[cfg(target_os = "windows")]
    {
        return command_no_window("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to open URL: {e}"));
    }

    #[cfg(target_os = "macos")]
    {
        return Command::new("open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to open URL: {e}"));
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        return Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to open URL: {e}"));
    }
}

/// Lists directories and optionally filtered files for the cross-mode Path Picker modal.
pub fn browse_directory(
    path: Option<&str>,
    dirs_only: bool,
    extensions: &[String],
) -> Result<BrowseResult, String> {
    let home = directories::BaseDirs::new()
        .map(|b| b.home_dir().to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."));

    let current = match path {
        Some(p) if !p.trim().is_empty() => PathBuf::from(p),
        _ => home.clone(),
    };

    if !current.exists() || !current.is_dir() {
        return Err(format!("Directory not found: {}", current.display()));
    }

    let parent = current.parent().map(|p| p.to_string_lossy().to_string());
    let mut entries = Vec::new();
    let lower_exts: Vec<String> = extensions.iter().map(|e| e.to_lowercase()).collect();

    let read = std::fs::read_dir(&current)
        .map_err(|e| format!("Failed to read directory {}: {e}", current.display()))?;

    for item in read.flatten() {
        let p = item.path();
        let name = item.file_name().to_string_lossy().to_string();
        if name.starts_with('.') && name != ".env" && !name.starts_with(".env.") {
            continue;
        }
        let meta = match item.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let is_dir = meta.is_dir();
        if !is_dir {
            if dirs_only {
                continue;
            }
            if !lower_exts.is_empty() {
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_lowercase())
                    .unwrap_or_default();
                if !lower_exts.iter().any(|allowed| allowed.trim_start_matches('.') == ext) {
                    continue;
                }
            }
        }
        entries.push(DirEntryItem {
            name,
            path: p.to_string_lossy().to_string(),
            is_dir,
            size_bytes: if is_dir { 0 } else { meta.len() },
        });
    }

    entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });

    let mut roots = vec![home.to_string_lossy().to_string()];
    #[cfg(target_os = "windows")]
    {
        for letter in b'C'..=b'Z' {
            let drive = format!("{}:\\", letter as char);
            if Path::new(&drive).exists() {
                roots.push(drive);
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        roots.push("/".into());
        if Path::new("/opt").exists() {
            roots.push("/opt".into());
        }
    }

    Ok(BrowseResult {
        current: current.to_string_lossy().to_string(),
        parent,
        entries,
        roots,
    })
}

pub fn split_command_simple(input: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;

    for ch in input.chars() {
        match quote {
            Some(q) if ch == q => quote = None,
            Some(_) => cur.push(ch),
            None if ch == '"' || ch == '\'' => quote = Some(ch),
            None if ch.is_whitespace() => {
                if !cur.is_empty() {
                    parts.push(std::mem::take(&mut cur));
                }
            }
            None => cur.push(ch),
        }
    }
    if !cur.is_empty() {
        parts.push(cur);
    }
    parts
}

/// Checks if a binary is discoverable on PATH (or as an explicit absolute path).
pub fn find_executable(name: &str) -> Option<PathBuf> {
    let candidate = Path::new(name);
    if candidate.is_absolute() && candidate.is_file() {
        return Some(candidate.to_path_buf());
    }

    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let full = dir.join(name);
        if full.is_file() {
            return Some(full);
        }
        #[cfg(target_os = "windows")]
        {
            for ext in ["exe", "cmd", "bat"] {
                let with_ext = dir.join(format!("{name}.{ext}"));
                if with_ext.is_file() {
                    return Some(with_ext);
                }
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_quoted_commands() {
        let out = split_command_simple(r#""C:\Program Files\App\app.exe" --flag "hello world""#);
        assert_eq!(out, vec![r"C:\Program Files\App\app.exe", "--flag", "hello world"]);
    }

    #[tokio::test]
    async fn pumps_lines_that_are_not_valid_utf8() {
        // 0x8A is "è" in CP850: a strict UTF-8 reader would stop here and lose what follows.
        let raw: &[u8] = b"prima\r\nil file \x8a pronto\n10%\r50%\r100%\nultima";
        let mut lines = Vec::new();
        pump_lines(raw, |l| lines.push(l)).await;
        assert_eq!(lines.len(), 4);
        assert_eq!(lines[0], "prima");
        assert!(lines[1].starts_with("il file ") && lines[1].ends_with(" pronto"));
        assert_eq!(lines[2], "100%");
        assert_eq!(lines[3], "ultima");
    }
}
