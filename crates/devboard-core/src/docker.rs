use crate::os::{command_no_window, find_executable};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockerStatus {
    pub cli_available: bool,
    pub daemon_running: bool,
    pub containers: Vec<DockerContainer>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockerContainer {
    pub id: String,
    pub name: String,
    pub image: String,
    pub status: String,
    pub state: String,
    pub ports: String,
    pub created_at: String,
}

pub fn list_containers() -> DockerStatus {
    if find_executable("docker").is_none() {
        return DockerStatus {
            cli_available: false,
            daemon_running: false,
            containers: vec![],
            error: Some("Docker CLI non trovato nel PATH.".into()),
        };
    }

    let out = match command_no_window("docker")
        .args(["ps", "-a", "--format", "{{json .}}"])
        .output()
    {
        Ok(o) => o,
        Err(e) => {
            return DockerStatus {
                cli_available: true,
                daemon_running: false,
                containers: vec![],
                error: Some(format!("Errore esecuzione docker: {e}")),
            };
        }
    };

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return DockerStatus {
            cli_available: true,
            daemon_running: false,
            containers: vec![],
            error: Some(if stderr.is_empty() {
                "Docker daemon non attivo.".into()
            } else {
                stderr
            }),
        };
    }

    let mut containers = Vec::new();
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
            containers.push(DockerContainer {
                id: val["ID"].as_str().unwrap_or("").to_string(),
                name: val["Names"].as_str().unwrap_or("").to_string(),
                image: val["Image"].as_str().unwrap_or("").to_string(),
                status: val["Status"].as_str().unwrap_or("").to_string(),
                state: val["State"].as_str().unwrap_or("").to_string(),
                ports: val["Ports"].as_str().unwrap_or("").to_string(),
                created_at: val["RunningFor"].as_str().unwrap_or("").to_string(),
            });
        }
    }

    DockerStatus {
        cli_available: true,
        daemon_running: true,
        containers,
        error: None,
    }
}

pub fn container_action(id: &str, action: &str) -> Result<String, String> {
    if !matches!(action, "start" | "stop" | "restart") {
        return Err(format!("Azione Docker non valida: {action}"));
    }
    let out = command_no_window("docker")
        .args([action, id])
        .output()
        .map_err(|e| format!("Docker error: {e}"))?;
    if out.status.success() {
        Ok(format!("Container {id}: {action} eseguito."))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn container_logs(id: &str, tail: usize) -> Result<String, String> {
    let t = tail.clamp(20, 500).to_string();
    let out = command_no_window("docker")
        .args(["logs", "--tail", &t, id])
        .output()
        .map_err(|e| format!("Docker logs error: {e}"))?;
    let combined = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    Ok(combined)
}
