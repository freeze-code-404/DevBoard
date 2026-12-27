pub mod activity;
pub mod catcher;
pub mod cleaner;
pub mod clipboard;
pub mod devices;
pub mod docker;
pub mod env_inspector;
pub mod launch;
pub mod network;
pub mod os;
pub mod ports;
pub mod projects;
pub mod pull_requests;
pub mod runner;
pub mod storage;
pub mod telemetry;

use catcher::CatcherManager;
use launch::LaunchManager;
use runner::RunnerManager;
use std::sync::Arc;
use storage::{resolve_data_dir, Storage};

#[derive(Clone)]
pub struct AppState {
    pub storage: Arc<Storage>,
    pub runner: RunnerManager,
    pub launches: LaunchManager,
    pub catcher: CatcherManager,
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}

impl AppState {
    pub fn new() -> Self {
        let dir = resolve_data_dir();
        let storage = Arc::new(Storage::new(dir));
        Self {
            catcher: CatcherManager::new(storage.load_catcher_config()),
            launches: LaunchManager::default(),
            runner: RunnerManager::new(),
            storage,
        }
    }
}
