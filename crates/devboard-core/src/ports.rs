use crate::os::command_no_window;
use crate::telemetry::is_protected_process;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use sysinfo::{Pid, System};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PortEntry {
    pub protocol: String,
    pub local_addr: String,
    pub port: u16,
    pub state: String,
    pub pid: Option<u32>,
    pub process_name: String,
    pub cmd: String,
    pub exe: String,
    pub memory_bytes: u64,
    pub cpu_percent: f32,
    pub is_protected: bool,
    pub category: String, // "dev" | "db" | "system" | "other"
}

#[derive(Debug, Clone)]
pub(crate) struct RawPort {
    pub protocol: String,
    pub local_addr: String,
    pub port: u16,
    pub state: String,
    pub pid: Option<u32>,
    pub process_hint: Option<String>,
}

fn classify_port(port: u16, proc_name: &str) -> String {
    let lower = proc_name.to_lowercase();
    const DB_PORTS: &[u16] = &[5432, 3306, 3307, 6379, 27017, 1433, 9200, 9300, 5984, 8086, 5433];
    const DEV_PORTS: &[u16] = &[
        3000, 3001, 3002, 4200, 4321, 5000, 5173, 5174, 5175, 5500, 8000, 8001, 8080, 8081, 8088,
        8443, 8888, 9000, 9090, 47890,
    ];
    if DB_PORTS.contains(&port)
        || lower.contains("postgres")
        || lower.contains("mysql")
        || lower.contains("redis")
        || lower.contains("mongo")
        || lower.contains("sqlite")
    {
        return "db".into();
    }
    if DEV_PORTS.contains(&port)
        || lower.contains("node")
        || lower.contains("vite")
        || lower.contains("next")
        || lower.contains("python")
        || lower.contains("uvicorn")
        || lower.contains("gunicorn")
        || lower.contains("java")
        || lower.contains("dotnet")
        || lower.contains("cargo")
        || lower.contains("devboard")
        || lower.contains("go")
        || lower.contains("ruby")
        || lower.contains("php")
        || lower.contains("bun")
        || lower.contains("deno")
    {
        return "dev".into();
    }
    if port < 1024 || lower.contains("systemd") || lower.contains("svchost") || lower.contains("sshd") {
        return "system".into();
    }
    "other".into()
}

pub fn list_listening_ports() -> Result<Vec<PortEntry>, String> {
    let raw_ports = collect_raw_ports()?;

    let mut sys = System::new_all();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);

    let mut proc_map: HashMap<u32, (String, String, String, u64, f32)> = HashMap::new();
    for (pid, p) in sys.processes() {
        let pid_u32 = pid.as_u32();
        let name = p.name().to_string_lossy().to_string();
        let cmd = p
            .cmd()
            .iter()
            .map(|s| s.to_string_lossy())
            .collect::<Vec<_>>()
            .join(" ");
        let exe = p
            .exe()
            .map(|e| e.to_string_lossy().to_string())
            .unwrap_or_default();
        proc_map.insert(pid_u32, (name, cmd, exe, p.memory(), p.cpu_usage()));
    }

    let mut seen = HashSet::new();
    let mut entries = Vec::new();
    for raw in raw_ports {
        let key = (raw.protocol.clone(), raw.port, raw.pid, raw.local_addr.clone());
        if !seen.insert(key) {
            continue;
        }
        let (process_name, cmd, exe, memory_bytes, cpu_percent) = raw
            .pid
            .and_then(|pid| proc_map.get(&pid).cloned())
            .unwrap_or_else(|| {
                (
                    raw.process_hint.clone().unwrap_or_else(|| "unknown".into()),
                    String::new(),
                    String::new(),
                    0,
                    0.0,
                )
            });

        let protected = raw
            .pid
            .map(|pid| is_protected_process(pid, &process_name))
            .unwrap_or(true);
        let category = classify_port(raw.port, &process_name);

        entries.push(PortEntry {
            protocol: raw.protocol,
            local_addr: raw.local_addr,
            port: raw.port,
            state: raw.state,
            pid: raw.pid,
            process_name,
            cmd,
            exe,
            memory_bytes,
            cpu_percent,
            is_protected: protected,
            category,
        });
    }

    entries.sort_by(|a, b| a.port.cmp(&b.port).then_with(|| a.protocol.cmp(&b.protocol)));
    Ok(entries)
}

fn collect_raw_ports() -> Result<Vec<RawPort>, String> {
    #[cfg(target_os = "windows")]
    {
        let mut all = Vec::new();
        if let Ok(out) = command_no_window("netstat").args(["-ano", "-p", "TCP"]).output() {
            let txt = String::from_utf8_lossy(&out.stdout);
            all.extend(parse_windows_netstat(&txt));
        }
        if let Ok(out) = command_no_window("netstat").args(["-ano", "-p", "UDP"]).output() {
            let txt = String::from_utf8_lossy(&out.stdout);
            all.extend(parse_windows_netstat(&txt));
        }
        return Ok(all);
    }

    #[cfg(target_os = "macos")]
    {
        let out = command_no_window("lsof")
            .args(["-nP", "-iTCP", "-sTCP:LISTEN"])
            .output()
            .map_err(|e| format!("Failed to execute lsof: {e}"))?;
        let txt = String::from_utf8_lossy(&out.stdout);
        return Ok(parse_macos_lsof(&txt));
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        if let Ok(out) = command_no_window("ss").args(["-tulnpH"]).output() {
            let txt = String::from_utf8_lossy(&out.stdout);
            let parsed = parse_linux_ss(&txt);
            if !parsed.is_empty() {
                return Ok(parsed);
            }
        }
        if let Ok(out) = command_no_window("netstat").args(["-tulnp"]).output() {
            let txt = String::from_utf8_lossy(&out.stdout);
            return Ok(parse_linux_netstat(&txt));
        }
        Ok(parse_proc_net_tcp())
    }
}

fn split_addr_port(endpoint: &str) -> Option<(String, u16)> {
    let trimmed = endpoint.trim();
    let idx = trimmed.rfind(':')?;
    let addr = trimmed[..idx].trim_matches(|c| c == '[' || c == ']').to_string();
    let port_str = &trimmed[idx + 1..];
    let port = port_str.parse::<u16>().ok()?;
    Some((addr, port))
}

#[allow(dead_code)]
pub(crate) fn parse_windows_netstat(output: &str) -> Vec<RawPort> {
    let mut rows = Vec::new();
    for line in output.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 4 {
            continue;
        }
        let proto = cols[0].to_uppercase();
        if proto == "TCP" && cols.len() >= 5 {
            if !cols[3].eq_ignore_ascii_case("LISTENING") {
                continue;
            }
            if let Some((addr, port)) = split_addr_port(cols[1]) {
                let pid = cols[4].parse::<u32>().ok();
                rows.push(RawPort {
                    protocol: "TCP".into(),
                    local_addr: addr,
                    port,
                    state: "LISTEN".into(),
                    pid,
                    process_hint: None,
                });
            }
        } else if proto == "UDP" && cols.len() >= 4 {
            if let Some((addr, port)) = split_addr_port(cols[1]) {
                let pid = cols[3].parse::<u32>().ok();
                rows.push(RawPort {
                    protocol: "UDP".into(),
                    local_addr: addr,
                    port,
                    state: "UNCONN".into(),
                    pid,
                    process_hint: None,
                });
            }
        }
    }
    rows
}

pub(crate) fn parse_linux_ss(output: &str) -> Vec<RawPort> {
    let pid_re = Regex::new(r#"\("([^"]+)",pid=(\d+)"#).unwrap();
    let mut rows = Vec::new();
    for line in output.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 5 {
            continue;
        }
        let proto = cols[0].to_uppercase();
        let state = cols[1].to_uppercase();
        if proto.starts_with("TCP") && state != "LISTEN" {
            continue;
        }
        let Some((addr, port)) = split_addr_port(cols[4]) else {
            continue;
        };
        let rest = cols[5..].join(" ");
        let (process_hint, pid) = if let Some(cap) = pid_re.captures(&rest) {
            (Some(cap[1].to_string()), cap[2].parse::<u32>().ok())
        } else {
            (None, None)
        };
        rows.push(RawPort {
            protocol: if proto.starts_with("UDP") { "UDP".into() } else { "TCP".into() },
            local_addr: addr,
            port,
            state,
            pid,
            process_hint,
        });
    }
    rows
}

#[allow(dead_code)]
pub(crate) fn parse_linux_netstat(output: &str) -> Vec<RawPort> {
    let mut rows = Vec::new();
    for line in output.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 6 {
            continue;
        }
        let proto = cols[0].to_uppercase();
        if !proto.starts_with("TCP") && !proto.starts_with("UDP") {
            continue;
        }
        if proto.starts_with("TCP") && !cols.iter().any(|c| *c == "LISTEN") {
            continue;
        }
        let Some((addr, port)) = split_addr_port(cols[3]) else {
            continue;
        };
        let last = cols.last().copied().unwrap_or("-");
        let (pid, hint) = if let Some((p, n)) = last.split_once('/') {
            (p.parse::<u32>().ok(), Some(n.to_string()))
        } else {
            (None, None)
        };
        rows.push(RawPort {
            protocol: if proto.starts_with("UDP") { "UDP".into() } else { "TCP".into() },
            local_addr: addr,
            port,
            state: "LISTEN".into(),
            pid,
            process_hint: hint,
        });
    }
    rows
}

#[allow(dead_code)]
fn parse_proc_net_tcp() -> Vec<RawPort> {
    let mut rows = Vec::new();
    for path in ["/proc/net/tcp", "/proc/net/tcp6"] {
        let Ok(txt) = std::fs::read_to_string(path) else {
            continue;
        };
        for line in txt.lines().skip(1) {
            let cols: Vec<&str> = line.split_whitespace().collect();
            if cols.len() < 4 || cols[3] != "0A" {
                continue;
            }
            if let Some((_, hex_port)) = cols[1].split_once(':') {
                if let Ok(port) = u16::from_str_radix(hex_port, 16) {
                    rows.push(RawPort {
                        protocol: "TCP".into(),
                        local_addr: if path.ends_with('6') { "::".into() } else { "0.0.0.0".into() },
                        port,
                        state: "LISTEN".into(),
                        pid: None,
                        process_hint: None,
                    });
                }
            }
        }
    }
    rows
}

#[allow(dead_code)]
pub(crate) fn parse_macos_lsof(output: &str) -> Vec<RawPort> {
    let mut rows = Vec::new();
    for line in output.lines().skip(1) {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 9 {
            continue;
        }
        let command = cols[0].to_string();
        let pid = cols[1].parse::<u32>().ok();
        let name = cols[8];
        if let Some((addr, port)) = split_addr_port(name) {
            rows.push(RawPort {
                protocol: "TCP".into(),
                local_addr: addr,
                port,
                state: "LISTEN".into(),
                pid,
                process_hint: Some(command),
            });
        }
    }
    rows
}

pub fn kill_process_safe(pid: u32, force: bool) -> Result<String, String> {
    let mut sys = System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[Pid::from_u32(pid)]), true);

    let proc_name = sys
        .process(Pid::from_u32(pid))
        .map(|p| p.name().to_string_lossy().to_string())
        .unwrap_or_default();

    if is_protected_process(pid, &proc_name) {
        return Err(format!(
            "Refusing to terminate protected system process '{proc_name}' (PID {pid})"
        ));
    }

    if pid == std::process::id() {
        return Err("Refusing to terminate DevBoard itself".into());
    }

    #[cfg(target_os = "windows")]
    {
        let mut args = vec!["/PID".to_string(), pid.to_string(), "/T".to_string()];
        if force {
            args.push("/F".to_string());
        }
        let out = command_no_window("taskkill")
            .args(&args)
            .output()
            .map_err(|e| format!("Failed to invoke taskkill: {e}"))?;
        if out.status.success() {
            return Ok(format!("Terminated process {proc_name} (PID {pid})"));
        }
        let stderr = String::from_utf8_lossy(&out.stderr);
        let stdout = String::from_utf8_lossy(&out.stdout);
        return Err(format!("taskkill failed: {stderr}{stdout}").trim().to_string());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let signal = if force { "-KILL" } else { "-TERM" };
        let out = command_no_window("kill")
            .args([signal, &pid.to_string()])
            .output()
            .map_err(|e| format!("Failed to invoke kill: {e}"))?;
        if out.status.success() {
            return Ok(format!("Sent {signal} to {proc_name} (PID {pid})"));
        }
        let stderr = String::from_utf8_lossy(&out.stderr);
        Err(format!("kill failed: {stderr}").trim().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_windows_netstat_output() {
        let sample = r#"
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       12480
  TCP    127.0.0.1:5432         0.0.0.0:0              LISTENING       4100
  TCP    192.168.1.5:50234      140.82.121.4:443       ESTABLISHED     9876
  TCP    [::]:8080              [::]:0                 LISTENING       5512
  UDP    0.0.0.0:5353           *:*                                    2212
"#;
        let parsed = parse_windows_netstat(sample);
        assert_eq!(parsed.len(), 4);
        assert_eq!(parsed[0].port, 3000);
        assert_eq!(parsed[0].pid, Some(12480));
        assert_eq!(parsed[2].port, 8080);
        assert_eq!(parsed[2].local_addr, "::");
        assert_eq!(parsed[3].protocol, "UDP");
        assert_eq!(parsed[3].port, 5353);
    }

    #[test]
    fn parses_linux_ss_output() {
        let sample = r#"
tcp LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=4421,fd=24))
tcp LISTEN 0 128 *:47890 *:* users:(("devboard-server",pid=9012,fd=9))
udp UNCONN 0 0 0.0.0.0:68 0.0.0.0:*
tcp ESTAB 0 0 127.0.0.1:47890 127.0.0.1:55210 users:(("devboard-server",pid=9012,fd=12))
"#;
        let parsed = parse_linux_ss(sample);
        assert_eq!(parsed.len(), 3);
        assert_eq!(parsed[0].port, 5173);
        assert_eq!(parsed[0].pid, Some(4421));
        assert_eq!(parsed[0].process_hint.as_deref(), Some("node"));
        assert_eq!(parsed[1].port, 47890);
        assert_eq!(parsed[2].protocol, "UDP");
    }

    #[test]
    fn parses_macos_lsof_output() {
        let sample = r#"COMMAND   PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME
node    12345  dev   22u  IPv6  0xabc      0t0  TCP *:3000 (LISTEN)
postgres 4321  dev    7u  IPv4  0xdef      0t0  TCP 127.0.0.1:5432 (LISTEN)
"#;
        let parsed = parse_macos_lsof(sample);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].port, 3000);
        assert_eq!(parsed[0].process_hint.as_deref(), Some("node"));
        assert_eq!(parsed[1].pid, Some(4321));
    }
}
