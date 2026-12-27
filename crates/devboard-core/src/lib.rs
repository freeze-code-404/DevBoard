pub mod cleaner;
pub mod clipboard;
pub mod devices;
pub mod docker;
pub mod env_inspector;
pub mod network;
pub mod os;
pub mod ports;
pub mod projects;
pub mod pull_requests;
pub mod runner;
pub mod storage;
pub mod telemetry;

use runner::RunnerManager;
use std::sync::Arc;
use storage::{resolve_data_dir, Storage};

#[derive(Clone)]
pub struct AppState {
    pub storage: Arc<Storage>,
    pub runner: RunnerManager,
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}

impl AppState {
    pub fn new() -> Self {
        let dir = resolve_data_dir();
        Self {
            storage: Arc::new(Storage::new(dir)),
            runner: RunnerManager::new(),
        }
    }
}
