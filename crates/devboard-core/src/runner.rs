use crate::os::tokio_command_no_window;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::{broadcast, oneshot};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogLine {
    pub seq: usize,
    pub stream: String, // "stdout" | "stderr" | "system"
    pub text: String,
    pub ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskSummary {
    pub id: String,
    pub label: String,
    pub command: String,
    pub cwd: String,
    pub status: String, // "running" | "exited" | "failed" | "stopped"
    pub exit_code: Option<i32>,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub line_count: usize,
    pub pid: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskLogsResponse {
    pub task: TaskSummary,
    pub lines: Vec<LogLine>,
    pub next_seq: usize,
}

struct TaskRecord {
    summary: TaskSummary,
    lines: Vec<LogLine>,
    next_seq: usize,
    kill_tx: Option<oneshot::Sender<()>>,
}

const MAX_LINES: usize = 2500;

#[derive(Clone)]
pub struct RunnerManager {
    tasks: Arc<Mutex<HashMap<String, TaskRecord>>>,
    order: Arc<Mutex<Vec<String>>>,
    events: broadcast::Sender<(String, LogLine)>,
}

impl Default for RunnerManager {
    fn default() -> Self {
        Self::new()
    }
}

impl RunnerManager {
    pub fn new() -> Self {
        let (events, _) = broadcast::channel(512);
        Self {
            tasks: Arc::new(Mutex::new(HashMap::new())),
            order: Arc::new(Mutex::new(Vec::new())),
            events,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<(String, LogLine)> {
        self.events.subscribe()
    }

    pub fn create_synthetic_task(&self, label: &str, command: &str, cwd: &str) -> String {
        let (id, _) = self.create_cancellable_task(label, command, cwd);
        id
    }

    pub fn create_cancellable_task(
        &self,
        label: &str,
        command: &str,
        cwd: &str,
    ) -> (String, oneshot::Receiver<()>) {
        let id = Uuid::new_v4().to_string();
        let (kill_tx, kill_rx) = oneshot::channel::<()>();
        let rec = TaskRecord {
            summary: TaskSummary {
                id: id.clone(),
                label: label.into(),
                command: command.into(),
                cwd: cwd.into(),
                status: "running".into(),
                exit_code: None,
                started_at: Utc::now().timestamp(),
                ended_at: None,
                line_count: 0,
                pid: None,
            },
            lines: Vec::new(),
            next_seq: 0,
            kill_tx: Some(kill_tx),
        };
        self.tasks.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone(), rec);
        self.order.lock().unwrap_or_else(|e| e.into_inner()).insert(0, id.clone());
        (id, kill_rx)
    }

    pub fn set_task_pid(&self, task_id: &str, pid: Option<u32>) {
        if let Some(rec) = self.tasks.lock().unwrap_or_else(|e| e.into_inner()).get_mut(task_id) {
            rec.summary.pid = pid;
        }
    }

    pub fn append_line(&self, task_id: &str, stream: &str, text: String) {
        let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(rec) = tasks.get_mut(task_id) {
            let line = LogLine {
                seq: rec.next_seq,
                stream: stream.into(),
                text,
                ts: Utc::now().timestamp_millis(),
            };
            rec.next_seq += 1;
            rec.lines.push(line.clone());
            if rec.lines.len() > MAX_LINES {
                let drain = rec.lines.len() - MAX_LINES;
                rec.lines.drain(0..drain);
            }
            rec.summary.line_count = rec.next_seq;
            let _ = self.events.send((task_id.to_string(), line));
        }
    }

    pub fn finish_task(&self, task_id: &str, status: &str, exit_code: Option<i32>) {
        let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(rec) = tasks.get_mut(task_id) {
            rec.summary.status = status.into();
            rec.summary.exit_code = exit_code;
            rec.summary.ended_at = Some(Utc::now().timestamp());
            rec.kill_tx = None;
        }
    }

    pub fn start_command(
        &self,
        label: String,
        command: String,
        cwd: String,
    ) -> Result<TaskSummary, String> {
        let id = Uuid::new_v4().to_string();
        let (kill_tx, mut kill_rx) = oneshot::channel::<()>();

        #[cfg(target_os = "windows")]
        let mut cmd = {
            let mut c = tokio_command_no_window("cmd.exe");
            c.args(["/C", &command]);
            c
        };
        #[cfg(not(target_os = "windows"))]
        let mut cmd = {
            let mut c = tokio_command_no_window("sh");
            c.args(["-c", &command]);
            c
        };

        if !cwd.trim().is_empty() && std::path::Path::new(&cwd).is_dir() {
            cmd.current_dir(&cwd);
        }
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

        // On Unix, put the child shell in its own process group so stopping kills child trees cleanly.
        #[cfg(unix)]
        unsafe {
            cmd.pre_exec(|| {
                // Create a new process group with pgid == pid
                extern "C" {
                    fn setpgid(pid: i32, pgid: i32) -> i32;
                }
                setpgid(0, 0);
                Ok(())
            });
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn command '{command}': {e}"))?;
        let pid = child.id();

        let summary = TaskSummary {
            id: id.clone(),
            label,
            command: command.clone(),
            cwd: cwd.clone(),
            status: "running".into(),
            exit_code: None,
            started_at: Utc::now().timestamp(),
            ended_at: None,
            line_count: 0,
            pid,
        };

        {
            let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
            tasks.insert(
                id.clone(),
                TaskRecord {
                    summary: summary.clone(),
                    lines: Vec::new(),
                    next_seq: 0,
                    kill_tx: Some(kill_tx),
                },
            );
            self.order.lock().unwrap_or_else(|e| e.into_inner()).insert(0, id.clone());
        }

        self.append_line(&id, "system", format!("$ {command}"));

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let mgr_out = self.clone();
        let id_out = id.clone();
        let out_handle = tokio::spawn(async move {
            if let Some(out) = stdout {
                let mut reader = BufReader::new(out).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    mgr_out.append_line(&id_out, "stdout", line);
                }
            }
        });

        let mgr_err = self.clone();
        let id_err = id.clone();
        let err_handle = tokio::spawn(async move {
            if let Some(err) = stderr {
                let mut reader = BufReader::new(err).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    mgr_err.append_line(&id_err, "stderr", line);
                }
            }
        });

        let mgr_wait = self.clone();
        let id_wait = id.clone();
        tokio::spawn(async move {
            tokio::select! {
                res = child.wait() => {
                    // Drain remaining stdout/stderr lines before marking task finished
                    let _ = tokio::time::timeout(std::time::Duration::from_millis(800), out_handle).await;
                    let _ = tokio::time::timeout(std::time::Duration::from_millis(800), err_handle).await;
                    match res {
                        Ok(status) => {
                            let code = status.code();
                            if status.success() {
                                mgr_wait.append_line(&id_wait, "system", format!("[done] exit code {}", code.unwrap_or(0)));
                                mgr_wait.finish_task(&id_wait, "exited", code);
                            } else {
                                mgr_wait.append_line(&id_wait, "stderr", format!("[failed] exit code {:?}", code));
                                mgr_wait.finish_task(&id_wait, "failed", code);
                            }
                        }
                        Err(e) => {
                            mgr_wait.append_line(&id_wait, "stderr", format!("[error] {e}"));
                            mgr_wait.finish_task(&id_wait, "failed", None);
                        }
                    }
                }
                _ = &mut kill_rx => {
                    if let Some(cpid) = pid {
                        kill_tree(cpid);
                    }
                    let _ = child.kill().await;
                    mgr_wait.append_line(&id_wait, "system", "[stopped by user]".into());
                    mgr_wait.finish_task(&id_wait, "stopped", None);
                }
            }
        });

        Ok(summary)
    }

    pub fn stop_task(&self, task_id: &str) -> Result<(), String> {
        let tx = {
            let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
            let rec = tasks
                .get_mut(task_id)
                .ok_or_else(|| format!("Task not found: {task_id}"))?;
            rec.kill_tx.take()
        };
        if let Some(sender) = tx {
            let _ = sender.send(());
        }
        Ok(())
    }

    pub fn list_tasks(&self) -> Vec<TaskSummary> {
        let order = self.order.lock().unwrap_or_else(|e| e.into_inner());
        let tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        order
            .iter()
            .filter_map(|id| tasks.get(id).map(|r| r.summary.clone()))
            .collect()
    }

    pub fn get_task_logs(&self, task_id: &str, since_seq: usize) -> Result<TaskLogsResponse, String> {
        let tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        let rec = tasks
            .get(task_id)
            .ok_or_else(|| format!("Task not found: {task_id}"))?;
        let lines: Vec<LogLine> = rec
            .lines
            .iter()
            .filter(|l| l.seq >= since_seq)
            .cloned()
            .collect();
        Ok(TaskLogsResponse {
            task: rec.summary.clone(),
            lines,
            next_seq: rec.next_seq,
        })
    }

    pub fn clear_task(&self, task_id: &str) -> Result<(), String> {
        let mut tasks = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        let should_remove = tasks
            .get(task_id)
            .map(|r| r.summary.status != "running")
            .unwrap_or(false);
        if should_remove {
            tasks.remove(task_id);
            self.order.lock().unwrap_or_else(|e| e.into_inner()).retain(|id| id != task_id);
            Ok(())
        } else if let Some(rec) = tasks.get_mut(task_id) {
            rec.lines.clear();
            Ok(())
        } else {
            Err(format!("Task not found: {task_id}"))
        }
    }
}

pub(crate) fn kill_tree(pid: u32) {
    #[cfg(target_os = "windows")]
    {
        let _ = crate::os::command_no_window("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .output();
    }
    #[cfg(not(target_os = "windows"))]
    {
        // Send TERM to the whole process group (-pid), then fallback to single pid
        let neg = format!("-{pid}");
        let _ = crate::os::command_no_window("kill")
            .args(["-TERM", "--", &neg])
            .output();
        let _ = crate::os::command_no_window("kill")
            .args(["-TERM", &pid.to_string()])
            .output();
    }
}
