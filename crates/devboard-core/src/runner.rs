use crate::os::{isolate_process_group, pump_lines, shell_command};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::sync::{mpsc, oneshot};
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
    /// Launch group that started this task, if any.
    #[serde(default)]
    pub group_id: Option<String>,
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
    stdin_tx: Option<mpsc::UnboundedSender<String>>,
}

/// Tasks and their display order live behind one lock: with two separate locks, `list_tasks` and
/// `start_command` took them in opposite order and could deadlock.
#[derive(Default)]
struct Inner {
    tasks: HashMap<String, TaskRecord>,
    order: Vec<String>, // newest first
}

const MAX_LINES: usize = 2500;
const MAX_FINISHED_TASKS: usize = 40;
const STOP_GRACE: Duration = Duration::from_millis(1500);

#[derive(Clone, Default)]
pub struct RunnerManager {
    inner: Arc<Mutex<Inner>>,
}

impl RunnerManager {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn insert(&self, summary: TaskSummary) -> oneshot::Receiver<()> {
        let (kill_tx, kill_rx) = oneshot::channel::<()>();
        let mut inner = self.lock();
        let id = summary.id.clone();
        inner.order.insert(0, id.clone());
        inner.tasks.insert(
            id,
            TaskRecord {
                summary,
                lines: Vec::new(),
                next_seq: 0,
                kill_tx: Some(kill_tx),
                stdin_tx: None,
            },
        );

        // Forget the oldest finished tasks so that a long session does not grow without bound.
        let finished: Vec<String> = inner
            .order
            .iter()
            .filter(|id| inner.tasks.get(*id).is_some_and(|r| r.summary.status != "running"))
            .skip(MAX_FINISHED_TASKS)
            .cloned()
            .collect();
        for id in &finished {
            inner.tasks.remove(id);
        }
        inner.order.retain(|id| !finished.contains(id));
        kill_rx
    }

    pub fn create_cancellable_task(
        &self,
        label: &str,
        command: &str,
        cwd: &str,
    ) -> (String, oneshot::Receiver<()>) {
        let summary = new_summary(label.into(), command.into(), cwd.into(), None, None);
        let id = summary.id.clone();
        (id, self.insert(summary))
    }

    pub fn set_task_pid(&self, task_id: &str, pid: Option<u32>) {
        if let Some(rec) = self.lock().tasks.get_mut(task_id) {
            rec.summary.pid = pid;
        }
    }

    pub fn append_line(&self, task_id: &str, stream: &str, text: String) {
        if let Some(rec) = self.lock().tasks.get_mut(task_id) {
            rec.lines.push(LogLine {
                seq: rec.next_seq,
                stream: stream.into(),
                text,
                ts: Utc::now().timestamp_millis(),
            });
            rec.next_seq += 1;
            if rec.lines.len() > MAX_LINES {
                let drain = rec.lines.len() - MAX_LINES;
                rec.lines.drain(0..drain);
            }
            rec.summary.line_count = rec.next_seq;
        }
    }

    pub fn finish_task(&self, task_id: &str, status: &str, exit_code: Option<i32>) {
        if let Some(rec) = self.lock().tasks.get_mut(task_id) {
            rec.summary.status = status.into();
            rec.summary.exit_code = exit_code;
            rec.summary.ended_at = Some(Utc::now().timestamp());
            rec.kill_tx = None;
            rec.stdin_tx = None;
        }
    }

    /// Starts a shell command. Must be called from within a Tokio runtime.
    pub fn start_command(
        &self,
        label: String,
        command: String,
        cwd: String,
    ) -> Result<TaskSummary, String> {
        self.start_command_in_group(label, command, cwd, None)
    }

    pub fn start_command_in_group(
        &self,
        label: String,
        command: String,
        cwd: String,
        group_id: Option<String>,
    ) -> Result<TaskSummary, String> {
        let mut cmd = shell_command(&command);
        let dir = cwd.trim();
        if !dir.is_empty() {
            // Running in the wrong folder is worse than not running at all.
            if !std::path::Path::new(dir).is_dir() {
                return Err(format!("Cartella di lavoro non trovata: {dir}"));
            }
            cmd.current_dir(dir);
        }
        // stdin stays open on purpose: watchers such as `esbuild --watch` quit when it is closed.
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        isolate_process_group(&mut cmd);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Impossibile avviare '{command}': {e}"))?;
        let pid = child.id();
        let summary = new_summary(label, command.clone(), cwd, pid, group_id);
        let id = summary.id.clone();
        let mut kill_rx = self.insert(summary.clone());
        self.append_line(&id, "system", format!("$ {command}"));

        if let Some(mut stdin) = child.stdin.take() {
            let (tx, mut rx) = mpsc::unbounded_channel::<String>();
            if let Some(rec) = self.lock().tasks.get_mut(&id) {
                rec.stdin_tx = Some(tx);
            }
            tokio::spawn(async move {
                while let Some(line) = rx.recv().await {
                    if stdin.write_all(line.as_bytes()).await.is_err() || stdin.flush().await.is_err() {
                        break;
                    }
                }
            });
        }

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let (out_mgr, out_id) = (self.clone(), id.clone());
        let out_handle = tokio::spawn(async move {
            if let Some(out) = stdout {
                pump_lines(out, |l| out_mgr.append_line(&out_id, "stdout", l)).await;
            }
        });
        let (err_mgr, err_id) = (self.clone(), id.clone());
        let err_handle = tokio::spawn(async move {
            if let Some(err) = stderr {
                pump_lines(err, |l| err_mgr.append_line(&err_id, "stderr", l)).await;
            }
        });

        let mgr = self.clone();
        tokio::spawn(async move {
            tokio::select! {
                res = child.wait() => {
                    // Drain remaining output before marking the task finished.
                    let _ = tokio::time::timeout(Duration::from_millis(800), out_handle).await;
                    let _ = tokio::time::timeout(Duration::from_millis(800), err_handle).await;
                    match res {
                        Ok(status) if status.success() => {
                            mgr.append_line(&id, "system", "[done] exit code 0".into());
                            mgr.finish_task(&id, "exited", status.code());
                        }
                        Ok(status) => {
                            let code = status.code().map_or("segnale".to_string(), |c| c.to_string());
                            mgr.append_line(&id, "stderr", format!("[failed] exit code {code}"));
                            mgr.finish_task(&id, "failed", status.code());
                        }
                        Err(e) => {
                            mgr.append_line(&id, "stderr", format!("[error] {e}"));
                            mgr.finish_task(&id, "failed", None);
                        }
                    }
                }
                _ = &mut kill_rx => {
                    terminate_child(&mut child).await;
                    mgr.append_line(&id, "system", "[stopped by user]".into());
                    mgr.finish_task(&id, "stopped", None);
                }
            }
        });

        Ok(summary)
    }

    /// Sends a line of text to the standard input of a running task.
    pub fn send_input(&self, task_id: &str, text: &str) -> Result<(), String> {
        let tx = self
            .lock()
            .tasks
            .get(task_id)
            .and_then(|r| r.stdin_tx.clone())
            .ok_or("Il processo non è in esecuzione o non accetta input.")?;
        let eol = if cfg!(windows) { "\r\n" } else { "\n" };
        tx.send(format!("{text}{eol}"))
            .map_err(|_| "Il processo ha chiuso l'input.".to_string())?;
        self.append_line(task_id, "system", format!("> {text}"));
        Ok(())
    }

    pub fn stop_task(&self, task_id: &str) -> Result<(), String> {
        let tx = self
            .lock()
            .tasks
            .get_mut(task_id)
            .ok_or_else(|| format!("Task not found: {task_id}"))?
            .kill_tx
            .take();
        if let Some(sender) = tx {
            let _ = sender.send(());
        }
        Ok(())
    }

    /// Stops every running task of a launch group and returns how many were signalled.
    pub fn stop_group(&self, group_id: &str) -> usize {
        let ids: Vec<String> = self
            .list_tasks()
            .into_iter()
            .filter(|t| t.status == "running" && t.group_id.as_deref() == Some(group_id))
            .map(|t| t.id)
            .collect();
        ids.iter().filter(|id| self.stop_task(id).is_ok()).count()
    }

    /// Synchronously kills every running process tree. Called when the app exits, so that closing
    /// DevBoard never leaves dev servers behind holding their ports.
    pub fn shutdown(&self) {
        let pids: Vec<u32> = self
            .list_tasks()
            .into_iter()
            .filter(|t| t.status == "running")
            .filter_map(|t| t.pid)
            .collect();
        if pids.is_empty() {
            return;
        }
        for pid in &pids {
            kill_tree(*pid, false);
        }
        #[cfg(not(target_os = "windows"))]
        {
            std::thread::sleep(Duration::from_millis(400));
            for pid in &pids {
                kill_tree(*pid, true);
            }
        }
    }

    pub fn get_task(&self, task_id: &str) -> Option<TaskSummary> {
        self.lock().tasks.get(task_id).map(|r| r.summary.clone())
    }

    pub fn list_tasks(&self) -> Vec<TaskSummary> {
        let inner = self.lock();
        inner
            .order
            .iter()
            .filter_map(|id| inner.tasks.get(id).map(|r| r.summary.clone()))
            .collect()
    }

    pub fn get_task_logs(&self, task_id: &str, since_seq: usize) -> Result<TaskLogsResponse, String> {
        let inner = self.lock();
        let rec = inner
            .tasks
            .get(task_id)
            .ok_or_else(|| format!("Task not found: {task_id}"))?;
        Ok(TaskLogsResponse {
            task: rec.summary.clone(),
            lines: rec.lines.iter().filter(|l| l.seq >= since_seq).cloned().collect(),
            next_seq: rec.next_seq,
        })
    }

    pub fn clear_task(&self, task_id: &str) -> Result<(), String> {
        let mut inner = self.lock();
        let rec = inner
            .tasks
            .get_mut(task_id)
            .ok_or_else(|| format!("Task not found: {task_id}"))?;
        if rec.summary.status == "running" {
            rec.lines.clear();
        } else {
            inner.tasks.remove(task_id);
            inner.order.retain(|id| id != task_id);
        }
        Ok(())
    }
}

fn new_summary(
    label: String,
    command: String,
    cwd: String,
    pid: Option<u32>,
    group_id: Option<String>,
) -> TaskSummary {
    TaskSummary {
        id: Uuid::new_v4().to_string(),
        label,
        command,
        cwd,
        status: "running".into(),
        exit_code: None,
        started_at: Utc::now().timestamp(),
        ended_at: None,
        line_count: 0,
        pid,
        group_id,
    }
}

/// Asks the whole process tree to stop, then forces it after a short grace period.
pub(crate) async fn terminate_child(child: &mut tokio::process::Child) {
    if let Some(pid) = child.id() {
        kill_tree(pid, false);
        let _ = tokio::time::timeout(STOP_GRACE, child.wait()).await;
        kill_tree(pid, true);
    }
    let _ = child.kill().await;
}

fn kill_tree(pid: u32, force: bool) {
    #[cfg(target_os = "windows")]
    {
        // Console programs ignore a plain `taskkill`, so the tree is always killed with /F.
        if !force {
            let _ = crate::os::command_no_window("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .output();
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        // Every child is the leader of its own group (see `isolate_process_group`).
        let signal = if force { "-KILL" } else { "-TERM" };
        let _ = crate::os::command_no_window("kill")
            .args([signal, "--", &format!("-{pid}")])
            .output();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn wait_finished(mgr: &RunnerManager, id: &str) -> TaskSummary {
        for _ in 0..100 {
            let t = mgr.get_task(id).unwrap();
            if t.status != "running" {
                return t;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("task did not finish");
    }

    #[tokio::test]
    async fn runs_a_command_with_quotes() {
        let mgr = RunnerManager::new();
        let t = mgr
            .start_command("echo".into(), "echo \"ciao mondo\" && echo fine".into(), String::new())
            .unwrap();
        assert_eq!(wait_finished(&mgr, &t.id).await.status, "exited");
        let logs = mgr.get_task_logs(&t.id, 0).unwrap();
        let out: Vec<&str> =
            logs.lines.iter().filter(|l| l.stream == "stdout").map(|l| l.text.trim()).collect();
        assert_eq!(out.len(), 2);
        assert!(out[0].contains("ciao mondo") && !out[0].contains('\\'));
        assert_eq!(out[1], "fine");
    }

    #[tokio::test]
    async fn stops_a_running_command_and_rejects_missing_cwd() {
        let mgr = RunnerManager::new();
        let cmd = if cfg!(windows) { "ping -n 30 127.0.0.1" } else { "sleep 30 & sleep 30" };
        let t = mgr
            .start_command_in_group("long".into(), cmd.into(), String::new(), Some("g1".into()))
            .unwrap();
        assert_eq!(mgr.stop_group("other"), 0);
        assert_eq!(mgr.stop_group("g1"), 1);
        assert_eq!(wait_finished(&mgr, &t.id).await.status, "stopped");

        assert!(mgr
            .start_command("x".into(), "echo x".into(), "/percorso/che/non/esiste".into())
            .is_err());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn sends_input_to_a_waiting_process() {
        let mgr = RunnerManager::new();
        let t = mgr
            .start_command("ask".into(), "read nome; echo \"ciao $nome\"".into(), String::new())
            .unwrap();
        mgr.send_input(&t.id, "Ada").unwrap();
        assert_eq!(wait_finished(&mgr, &t.id).await.status, "exited");
        let logs = mgr.get_task_logs(&t.id, 0).unwrap();
        assert!(logs.lines.iter().any(|l| l.stream == "stdout" && l.text == "ciao Ada"));
        assert!(mgr.send_input(&t.id, "x").is_err());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn shutdown_kills_grandchildren() {
        let mgr = RunnerManager::new();
        let t = mgr
            .start_command("tree".into(), "sleep 41.5 & echo $!; wait".into(), String::new())
            .unwrap();
        let mut grandchild = String::new();
        for _ in 0..60 {
            if let Some(l) =
                mgr.get_task_logs(&t.id, 0).unwrap().lines.iter().find(|l| l.stream == "stdout")
            {
                grandchild = l.text.trim().to_string();
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(!grandchild.is_empty());
        mgr.shutdown();
        tokio::time::sleep(Duration::from_millis(100)).await;
        let alive = std::fs::read_to_string(format!("/proc/{grandchild}/stat"))
            .map(|s| !s.contains(") Z "))
            .unwrap_or(false);
        assert!(!alive, "il processo nipote {grandchild} è ancora vivo");
    }
}
