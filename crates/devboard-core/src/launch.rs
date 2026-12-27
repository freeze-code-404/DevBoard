//! Launch groups: start several commands in order, waiting for each to be ready.

use crate::runner::RunnerManager;
use crate::storage::{LaunchGroup, LaunchStep};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tokio::net::TcpStream;

const PORT_TIMEOUT: Duration = Duration::from_secs(90);
const POLL: Duration = Duration::from_millis(200);

#[derive(Debug, Clone, Serialize)]
pub struct LaunchRun {
    pub group_id: String,
    pub state: String, // "launching" | "ready" | "failed" | "stopped"
    /// Index of the step being started (or the one that failed).
    pub step: usize,
    pub message: String,
    #[serde(skip)]
    generation: u64,
}

#[derive(Clone, Default)]
pub struct LaunchManager {
    runs: Arc<Mutex<HashMap<String, LaunchRun>>>,
}

impl LaunchManager {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, LaunchRun>> {
        self.runs.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn list(&self) -> Vec<LaunchRun> {
        self.lock().values().cloned().collect()
    }

    /// Starts the group in the background. Must be called from within a Tokio runtime.
    pub fn start(&self, runner: &RunnerManager, group: LaunchGroup) -> Result<(), String> {
        if group.steps.is_empty() {
            return Err("Il gruppo non contiene comandi.".into());
        }
        let busy = runner
            .list_tasks()
            .iter()
            .any(|t| t.status == "running" && t.group_id.as_deref() == Some(&group.id));
        let generation = {
            let mut runs = self.lock();
            let previous = runs.get(&group.id);
            if busy || previous.is_some_and(|r| r.state == "launching") {
                return Err(format!("“{}” è già in esecuzione.", group.name));
            }
            let generation = previous.map_or(1, |r| r.generation + 1);
            runs.insert(
                group.id.clone(),
                LaunchRun {
                    group_id: group.id.clone(),
                    state: "launching".into(),
                    step: 0,
                    message: String::new(),
                    generation,
                },
            );
            generation
        };

        let (mgr, runner) = (self.clone(), runner.clone());
        tokio::spawn(async move {
            for (i, step) in group.steps.iter().enumerate() {
                if !mgr.update(&group.id, generation, "launching", i, &step.label) {
                    return; // stopped meanwhile
                }
                if let Err(message) = mgr.run_step(&runner, &group.id, generation, step).await {
                    mgr.update(&group.id, generation, "failed", i, &format!("{}: {message}", step.label));
                    return;
                }
            }
            mgr.update(&group.id, generation, "ready", group.steps.len() - 1, "");
        });
        Ok(())
    }

    pub fn stop(&self, runner: &RunnerManager, group_id: &str) -> usize {
        // Mark it first, so that a step being launched right now is noticed and stopped too.
        if let Some(run) = self.lock().get_mut(group_id) {
            run.state = "stopped".into();
            run.message.clear();
        }
        runner.stop_group(group_id)
    }

    fn is_current(&self, group_id: &str, generation: u64) -> bool {
        self.lock()
            .get(group_id)
            .is_some_and(|r| r.generation == generation && r.state == "launching")
    }

    fn update(&self, group_id: &str, generation: u64, state: &str, step: usize, msg: &str) -> bool {
        let mut runs = self.lock();
        match runs.get_mut(group_id) {
            Some(r) if r.generation == generation && r.state == "launching" => {
                r.state = state.into();
                r.step = step;
                r.message = msg.into();
                true
            }
            _ => false,
        }
    }

    async fn run_step(
        &self,
        runner: &RunnerManager,
        group_id: &str,
        generation: u64,
        step: &LaunchStep,
    ) -> Result<(), String> {
        let port = match step.wait.as_str() {
            "port" => Some(step.port.ok_or("manca la porta da attendere")?),
            _ => None,
        };
        if let Some(p) = port {
            // Otherwise the wait below would succeed at once, thanks to somebody else's server.
            if port_open(p).await {
                let owner = tokio::task::spawn_blocking(move || port_owner(p)).await.ok().flatten();
                let owner = owner.unwrap_or("un altro processo".into());
                return Err(format!("la porta {p} è già occupata da {owner}"));
            }
        }

        let task = runner.start_command_in_group(
            step.label.clone(),
            step.command.clone(),
            step.cwd.clone(),
            Some(group_id.to_string()),
        )?;
        if !self.is_current(group_id, generation) {
            let _ = runner.stop_task(&task.id);
            return Err("avvio annullato".into());
        }
        if step.wait != "port" && step.wait != "exit" {
            return Ok(());
        }

        let started = Instant::now();
        loop {
            if !self.is_current(group_id, generation) {
                return Err("avvio annullato".into());
            }
            let now = runner.get_task(&task.id).ok_or("processo non trovato")?;
            match (now.status.as_str(), port) {
                ("running", Some(p)) if port_open(p).await => return Ok(()),
                ("running", Some(p)) if started.elapsed() > PORT_TIMEOUT => {
                    return Err(format!("la porta {p} non si è aperta entro 90 secondi"));
                }
                ("running", _) => {}
                // e.g. `docker compose up -d`: the command ends, the service stays up.
                ("exited", Some(p)) => {
                    if port_open(p).await {
                        return Ok(());
                    }
                    if started.elapsed() > PORT_TIMEOUT {
                        return Err(format!("terminato senza aprire la porta {p}"));
                    }
                }
                ("exited", None) => return Ok(()),
                _ => {
                    let code = now.exit_code.map_or("—".to_string(), |c| c.to_string());
                    return Err(format!("terminato con errore (exit code {code})"));
                }
            }
            tokio::time::sleep(POLL).await;
        }
    }
}

fn port_owner(port: u16) -> Option<String> {
    let entry = crate::ports::list_listening_ports().ok()?.into_iter().find(|e| {
        e.port == port && e.protocol == "TCP" && e.pid.is_some()
    })?;
    Some(format!("{} (PID {})", entry.process_name, entry.pid?))
}

/// Dev servers may listen on IPv4 only or, like Vite on `localhost`, on IPv6 only.
async fn port_open(port: u16) -> bool {
    for host in ["127.0.0.1", "::1"] {
        let attempt = TcpStream::connect((host, port));
        if matches!(tokio::time::timeout(Duration::from_millis(400), attempt).await, Ok(Ok(_))) {
            return true;
        }
    }
    false
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn step(label: &str, command: &str, wait: &str, port: Option<u16>) -> LaunchStep {
        LaunchStep {
            id: label.into(),
            label: label.into(),
            command: command.into(),
            cwd: String::new(),
            wait: wait.into(),
            port,
        }
    }

    fn group(steps: Vec<LaunchStep>) -> LaunchGroup {
        LaunchGroup { id: "g".into(), name: "Demo".into(), steps, updated_at: 0 }
    }

    async fn settle(mgr: &LaunchManager) -> LaunchRun {
        for _ in 0..150 {
            let run = mgr.list().remove(0);
            if run.state != "launching" {
                return run;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("launch never settled");
    }

    #[tokio::test]
    async fn runs_steps_in_order_and_stops_at_the_first_failure() {
        let (mgr, runner) = (LaunchManager::default(), RunnerManager::new());
        let g = group(vec![
            step("a", "sleep 0.3", "exit", None),
            step("b", "exit 3", "exit", None),
            step("c", "echo mai", "none", None),
        ]);
        mgr.start(&runner, g.clone()).unwrap();
        assert!(mgr.start(&runner, g).is_err(), "un doppio avvio va rifiutato");
        let run = settle(&mgr).await;
        assert_eq!((run.state.as_str(), run.step), ("failed", 1));
        assert!(run.message.contains("exit code 3"), "{}", run.message);
        assert_eq!(runner.list_tasks().len(), 2);
    }

    #[tokio::test]
    async fn refuses_a_port_that_is_already_taken() {
        let busy = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = busy.local_addr().unwrap().port();
        let (mgr, runner) = (LaunchManager::default(), RunnerManager::new());
        mgr.start(&runner, group(vec![step("api", "sleep 5", "port", Some(port))])).unwrap();
        let run = settle(&mgr).await;
        assert_eq!(run.state, "failed");
        assert!(run.message.contains("già occupata"));
        assert!(runner.list_tasks().is_empty());
    }

    #[tokio::test]
    async fn stop_cancels_the_steps_still_to_come() {
        let (mgr, runner) = (LaunchManager::default(), RunnerManager::new());
        let g = group(vec![step("a", "sleep 30", "exit", None), step("b", "echo b", "none", None)]);
        mgr.start(&runner, g).unwrap();
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(mgr.stop(&runner, "g"), 1);
        tokio::time::sleep(Duration::from_millis(600)).await;
        assert_eq!(settle(&mgr).await.state, "stopped");
        assert_eq!(runner.list_tasks().len(), 1);
    }
}
