import { useCallback, useEffect, useRef, useState } from "react";
import { Titlebar } from "./components/Titlebar";
import { ActivityBar } from "./components/ActivityBar";
import { StatusBar } from "./components/StatusBar";
import { CommandPalette } from "./components/CommandPalette";
import { ConsoleDrawer } from "./components/ConsoleDrawer";
import { PathPickerModal } from "./components/PathPickerModal";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { ToastContainer } from "./components/ToastContainer";
import { ProjectsView, type ProjectSubTab } from "./modules/ProjectsView";
import { PortsView } from "./modules/PortsView";
import { DeviceLabView } from "./modules/DeviceLabView";
import { ToolboxView } from "./modules/ToolboxView";
import { CommandBookView } from "./modules/CommandBookView";
import { HttpInspectorView, type HttpMode } from "./modules/HttpInspectorView";
import { EnvInspectorView } from "./modules/EnvInspectorView";
import { ScratchpadView } from "./modules/ScratchpadView";
import { CleanerDockerView } from "./modules/CleanerDockerView";
import { LaunchView, type LaunchTab } from "./modules/LaunchView";
import { SettingsView } from "./modules/SettingsView";
import { backend, isTauri } from "./lib/backend";
import {
  detectSmartClipboard,
  type SmartClipboardSuggestion,
  type ToolboxSubId,
} from "./lib/toolbox";
import type {
  AdbStatus,
  AppSettings,
  ClipboardEntry,
  LaunchGroup,
  ModuleId,
  OsInfo,
  PortEntry,
  ProjectInfo,
  ScratchpadTab,
  Snippet,
  TaskSummary,
  TelemetrySnapshot,
  ToastMessage,
} from "./lib/types";

const MODULE_ORDER: ModuleId[] = [
  "projects",
  "ports",
  "devices",
  "toolbox",
  "commands",
  "http",
  "env",
  "scratchpad",
  "cleaner",
  "launch",
];

const DEFAULT_SETTINGS: AppSettings = {
  scan_roots: [],
  manual_projects: [],
  preferred_ide: "auto",
  preferred_terminal: "auto",
  adb_path: "",
  theme: "dark",
  language: "it",
  clipboard_watcher: true,
  clipboard_paused: false,
  mask_env_by_default: true,
};

export default function App() {
  const [activeModule, setActiveModule] = useState<ModuleId>("projects");
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [osInfo, setOsInfo] = useState<OsInfo | null>(null);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [selectedProjectPath, setSelectedProjectPath] = useState<string | null>(null);
  const [ports, setPorts] = useState<PortEntry[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [adbStatus, setAdbStatus] = useState<AdbStatus | null>(null);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [selectedSnippetId, setSelectedSnippetId] = useState<string | null>(null);
  const [scratchpads, setScratchpads] = useState<ScratchpadTab[]>([]);
  const [clipboardHistory, setClipboardHistory] = useState<ClipboardEntry[]>([]);
  const [smartClip, setSmartClip] = useState<SmartClipboardSuggestion | null>(null);
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [launchGroups, setLaunchGroups] = useState<LaunchGroup[]>([]);
  const [launchTab, setLaunchTab] = useState<LaunchTab>("groups");
  /** Number of processes that would be stopped by closing the window; null = nothing to confirm. */
  const [closePrompt, setClosePrompt] = useState<number | null>(null);
  /** Until the real settings arrive, the ones in memory are defaults and must never be saved. */
  const settingsLoaded = useRef(false);

  // Cross-module navigation handoffs
  const [toolboxSubTool, setToolboxSubTool] = useState<ToolboxSubId>("format");
  const [toolboxPayload, setToolboxPayload] = useState<string | null>(null);
  const [httpIncomingUrl, setHttpIncomingUrl] = useState<string | null>(null);
  const [httpIncomingCurl, setHttpIncomingCurl] = useState<string | null>(null);
  const [httpIncomingMode, setHttpIncomingMode] = useState<HttpMode | null>(null);
  const [envIncomingProject, setEnvIncomingProject] = useState<string | null>(null);
  const [deviceIncomingPath, setDeviceIncomingPath] = useState<string | null>(null);
  const [projectSubTab, setProjectSubTab] = useState<ProjectSubTab | null>(null);

  // Path picker modal state (for browser mode)
  const [pathPicker, setPathPicker] = useState<{
    open: boolean;
    title: string;
    dirsOnly?: boolean;
    extensions?: string[];
    onSelect: (path: string) => void;
  }>({ open: false, title: "", onSelect: () => {} });

  const toast = useCallback((kind: "success" | "error" | "info", text: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", settings.theme === "light" ? "light" : "dark");
    document.documentElement.lang = settings.language === "en" ? "en" : "it";
  }, [settings.theme, settings.language]);

  const refreshProjects = useCallback(async () => {
    try {
      setProjects(await backend.listProjects());
    } catch {
      /* ignore */
    }
  }, []);

  const refreshPorts = useCallback(async () => {
    try {
      const [p, t] = await Promise.all([backend.listPorts(), backend.getTelemetry()]);
      setPorts(p);
      setTelemetry(t);
    } catch {
      /* ignore */
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    try {
      setAdbStatus(await backend.listDevices());
    } catch {
      /* ignore */
    }
  }, []);

  const refreshTasks = useCallback(async () => {
    try {
      setTasks(await backend.listTasks());
    } catch {
      /* ignore */
    }
  }, []);

  const refreshClipboard = useCallback(async () => {
    try {
      const res = await backend.getClipboardState();
      setClipboardHistory(res.history);
      setSmartClip(res.current ? detectSmartClipboard(res.current) : null);
    } catch {
      /* ignore */
    }
  }, []);

  // Initial bootstrap
  useEffect(() => {
    // Loaded independently: a slow or failing part must not leave the others empty.
    const load = <T,>(what: string, request: Promise<T>, apply: (value: T) => void) =>
      request.then(apply).catch((e) => toast("error", `${what}: ${String(e)}`));

    load("Impostazioni non caricate", backend.getSettings(), (s) => {
      setSettings(s);
      settingsLoaded.current = true;
    });
    load("Informazioni di sistema", backend.getOsInfo(), setOsInfo);
    load("Progetti non caricati", backend.listProjects(), setProjects);
    load("Comandi non caricati", backend.getSnippets(), setSnippets);
    load("Note non caricate", backend.getScratchpads(), setScratchpads);
    load("Gruppi di avvio non caricati", backend.getLaunchGroups(), setLaunchGroups);
    refreshPorts();
    refreshDevices();
    refreshClipboard();
    refreshTasks();
  }, []);

  // Closing the app stops the processes it started: ask first when there are any.
  useEffect(() => {
    if (!isTauri()) return;
    let dispose: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const unlisten = await getCurrentWindow().onCloseRequested(async (event) => {
        const running = await backend
          .listTasks()
          .then((list) => list.filter((t) => t.status === "running").length)
          .catch(() => 0);
        if (running > 0) {
          event.preventDefault();
          setClosePrompt(running);
        }
      });
      if (cancelled) unlisten();
      else dispose = unlisten;
    })();
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, []);

  // Launch groups are edited in place; the write to disk follows shortly after.
  const pendingGroups = useRef<LaunchGroup[] | null>(null);
  const groupsTimer = useRef<number | null>(null);

  const flushLaunchGroups = useCallback(async () => {
    if (groupsTimer.current) window.clearTimeout(groupsTimer.current);
    const next = pendingGroups.current;
    if (!next) return;
    pendingGroups.current = null;
    await backend.saveLaunchGroups(next);
  }, []);

  const changeLaunchGroups = useCallback(
    (next: LaunchGroup[]) => {
      setLaunchGroups(next);
      pendingGroups.current = next;
      if (groupsTimer.current) window.clearTimeout(groupsTimer.current);
      groupsTimer.current = window.setTimeout(
        () => flushLaunchGroups().catch((e) => toast("error", String(e))),
        400
      );
    },
    [flushLaunchGroups, toast]
  );

  // Visibility-aware background polling + live focus refresh (Smart Clipboard!)
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.hidden) return;
      refreshPorts();
      refreshTasks();
    }, 6000);
    const devId = window.setInterval(() => {
      if (document.hidden) return;
      refreshDevices();
    }, 8000);
    // Coming back from the IDE is exactly when branches and changed files are out of date.
    let lastScan = Date.now();
    const onFocus = () => {
      refreshClipboard();
      refreshPorts();
      refreshTasks();
      if (Date.now() - lastScan > 10_000) {
        lastScan = Date.now();
        refreshProjects();
      }
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(id);
      window.clearInterval(devId);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshPorts, refreshTasks, refreshDevices, refreshClipboard, refreshProjects]);

  // Global IDE keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShortcutsOpen(false);
        setPaletteOpen((p) => !p);
      } else if ((e.ctrlKey || e.metaKey) && e.key === "`") {
        e.preventDefault();
        setConsoleOpen((o) => !o);
      } else if ((e.ctrlKey || e.metaKey) && (e.key === "/" || e.key === "?")) {
        e.preventDefault();
        setPaletteOpen(false);
        setShortcutsOpen((s) => !s);
      } else if ((e.ctrlKey || e.metaKey) && e.key === ",") {
        e.preventDefault();
        setActiveModule("settings");
      } else if ((e.ctrlKey || e.metaKey) && /^[0-9]$/.test(e.key)) {
        const idx = (Number(e.key) + 9) % 10; // 1…9, then 0 for the tenth
        if (MODULE_ORDER[idx]) {
          e.preventDefault();
          setActiveModule(MODULE_ORDER[idx]);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const saveSettings = async (next: AppSettings) => {
    if (!settingsLoaded.current) {
      toast("error", "Impostazioni non ancora caricate: riprova tra un attimo.");
      return;
    }
    try {
      const saved = await backend.saveSettings(next);
      setSettings(saved);
      refreshProjects();
    } catch (e) {
      toast("error", String(e));
    }
  };

  const handleToggleTheme = () => {
    saveSettings({ ...settings, theme: settings.theme === "dark" ? "light" : "dark" });
  };

  const handleToggleLang = () => {
    saveSettings({ ...settings, language: settings.language === "it" ? "en" : "it" });
  };

  const handleToggleClipboardPause = () => {
    const nextPaused = !settings.clipboard_paused;
    saveSettings({ ...settings, clipboard_paused: nextPaused });
    toast("info", nextPaused ? "Clipboard history in pausa (Incognito)." : "Clipboard history riattivata.");
  };

  const addRootFolder = async () => {
    const apply = async (dir: string) => {
      if (!settings.scan_roots.includes(dir)) {
        await saveSettings({ ...settings, scan_roots: [...settings.scan_roots, dir] });
        toast("success", `Aggiunta root: ${dir}`);
      }
    };
    if (isTauri()) {
      const picked = await backend.pickNativePath({ directory: true, title: "Scegli cartella root progetti" });
      if (picked) apply(picked);
    } else {
      setPathPicker({
        open: true,
        title: "Seleziona cartella root progetti",
        dirsOnly: true,
        onSelect: apply,
      });
    }
  };

  const addSingleProject = async () => {
    const apply = async (dir: string) => {
      if (!settings.manual_projects.includes(dir)) {
        await saveSettings({ ...settings, manual_projects: [...settings.manual_projects, dir] });
        setSelectedProjectPath(dir);
        toast("success", `Aggiunto progetto: ${dir}`);
      }
    };
    if (isTauri()) {
      const picked = await backend.pickNativePath({ directory: true, title: "Scegli cartella progetto" });
      if (picked) apply(picked);
    } else {
      setPathPicker({
        open: true,
        title: "Seleziona cartella progetto",
        dirsOnly: true,
        onSelect: apply,
      });
    }
  };

  const removeManualProject = async (path: string) => {
    if (!settings.manual_projects.includes(path)) return;
    await saveSettings({
      ...settings,
      manual_projects: settings.manual_projects.filter((p) => p !== path),
    });
    if (selectedProjectPath === path) setSelectedProjectPath(null);
    toast("info", "Progetto manuale rimosso dalla lista.");
  };

  const handleRunTask = async (label: string, command: string, cwd: string) => {
    try {
      const summary = await backend.startTask(label, command, cwd);
      setActiveTaskId(summary.id);
      setConsoleOpen(true);
      refreshTasks();
      toast("info", `Avviato: ${label}`);
    } catch (e) {
      toast("error", String(e));
    }
  };

  const startLaunchGroup = async (id: string) => {
    setLaunchTab("groups");
    setActiveModule("launch");
    try {
      await flushLaunchGroups();
      await backend.startLaunchGroup(id);
      refreshTasks();
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    }
  };

  const handleForwardUsb = async (port: number) => {
    const dev = adbStatus?.devices.find((d) => d.state === "device");
    if (!dev) {
      toast("error", "Nessun dispositivo Android autorizzato collegato.");
      return;
    }
    try {
      const msg = await backend.addReversePort(dev.serial, port, port);
      toast("success", msg);
      setActiveModule("devices");
    } catch (e) {
      toast("error", String(e));
    }
  };

  const handleApplySmartClip = (s: SmartClipboardSuggestion) => {
    setActiveModule(s.targetModule);
    if (s.subTool) {
      setToolboxSubTool(s.subTool);
      setToolboxPayload(s.content);
    } else if (s.kind === "curl") {
      setHttpIncomingCurl(s.content);
    }
  };

  const sendToToolbox = (subTool: ToolboxSubId, payload: string) => {
    setToolboxSubTool(subTool);
    setToolboxPayload(payload);
    setActiveModule("toolbox");
  };

  const authorizedDevices = adbStatus?.devices.filter((d) => d.state === "device") ?? [];
  const runningTasksCount = tasks.filter((t) => t.status === "running").length;
  const dirtyProjectsCount = projects.filter((p) => p.git.dirty_count + p.git.untracked_count > 0).length;

  return (
    <div className="ide-shell">
      <Titlebar
        activeModule={activeModule}
        lang={settings.language}
        theme={settings.theme}
        smartClip={smartClip}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onToggleTheme={handleToggleTheme}
        onApplySmartClip={handleApplySmartClip}
      />

      <div className="ide-body">
        <ActivityBar
          active={activeModule}
          lang={settings.language}
          deviceCount={authorizedDevices.length}
          runningTaskCount={runningTasksCount}
          onSelect={setActiveModule}
        />

        <div className="ide-main-column">
          <div className="ide-workbench">
            {activeModule === "projects" && (
              <ProjectsView
                projects={projects}
                manualProjects={settings.manual_projects}
                selectedPath={selectedProjectPath}
                initialSubTab={projectSubTab}
                onConsumeSubTab={() => setProjectSubTab(null)}
                onSelectPath={setSelectedProjectPath}
                onRefresh={refreshProjects}
                onAddRoot={addRootFolder}
                onAddProjectFolder={addSingleProject}
                onRemoveManualProject={removeManualProject}
                onRunTask={handleRunTask}
                onOpenEnv={(p) => {
                  setEnvIncomingProject(p);
                  setActiveModule("env");
                }}
                onDeployFolder={(p) => {
                  setDeviceIncomingPath(p);
                  setActiveModule("devices");
                }}
                onOpenSettings={() => setActiveModule("settings")}
                onToast={toast}
              />
            )}

            {activeModule === "ports" && (
              <PortsView
                ports={ports}
                telemetry={telemetry}
                deviceSerial={authorizedDevices[0]?.serial ?? null}
                onRefresh={refreshPorts}
                onTestHttp={(url) => {
                  setHttpIncomingUrl(url);
                  setActiveModule("http");
                }}
                onForwardUsb={handleForwardUsb}
                onToast={toast}
              />
            )}

            {activeModule === "devices" && (
              <DeviceLabView
                adbStatus={adbStatus}
                activePorts={ports}
                initialDeployPath={deviceIncomingPath}
                onConsumeInitialPath={() => setDeviceIncomingPath(null)}
                onRefreshDevices={refreshDevices}
                onOpenPathPicker={(opts) => setPathPicker({ ...opts, open: true })}
                onTrackTask={(tid) => {
                  setActiveTaskId(tid);
                  setConsoleOpen(true);
                  refreshTasks();
                }}
                onToast={toast}
              />
            )}

            {activeModule === "toolbox" && (
              <ToolboxView
                activeSubTool={toolboxSubTool}
                onSelectSubTool={setToolboxSubTool}
                incomingPayload={toolboxPayload}
                onConsumePayload={() => setToolboxPayload(null)}
                onToast={toast}
              />
            )}

            {activeModule === "commands" && (
              <CommandBookView
                snippets={snippets}
                projects={projects}
                connectedDeviceSerial={authorizedDevices[0]?.serial ?? null}
                selectedSnippetId={selectedSnippetId}
                onSelectSnippetId={setSelectedSnippetId}
                onSaveSnippets={async (next) => {
                  const saved = await backend.saveSnippets(next);
                  setSnippets(saved);
                }}
                onRunTask={handleRunTask}
                onToast={toast}
              />
            )}

            {activeModule === "http" && (
              <HttpInspectorView
                incomingUrl={httpIncomingUrl}
                incomingCurl={httpIncomingCurl}
                incomingMode={httpIncomingMode}
                onConsumeIncoming={() => {
                  setHttpIncomingMode(null);
                  setHttpIncomingUrl(null);
                  setHttpIncomingCurl(null);
                }}
                onSendToToolbox={sendToToolbox}
                onToast={toast}
              />
            )}

            {activeModule === "env" && (
              <EnvInspectorView
                projects={projects}
                initialProjectPath={envIncomingProject}
                maskByDefault={settings.mask_env_by_default}
                onConsumeInitialPath={() => setEnvIncomingProject(null)}
                onToast={toast}
              />
            )}

            {activeModule === "scratchpad" && (
              <ScratchpadView
                tabs={scratchpads}
                clipboardHistory={clipboardHistory}
                clipboardPaused={settings.clipboard_paused}
                onSaveTabs={async (next) => {
                  setScratchpads(next);
                  await backend.saveScratchpads(next);
                }}
                onRefreshClipboard={refreshClipboard}
                onToggleClipboardPause={handleToggleClipboardPause}
                onClipboardUpdate={setClipboardHistory}
                onSendToToolbox={sendToToolbox}
                onSendToHttp={(curl) => {
                  setHttpIncomingCurl(curl);
                  setActiveModule("http");
                }}
                onToast={toast}
              />
            )}

            {activeModule === "cleaner" && (
              <CleanerDockerView scanRoots={settings.scan_roots} onToast={toast} />
            )}

            {activeModule === "launch" && (
              <LaunchView
                tab={launchTab}
                groups={launchGroups}
                projects={projects}
                tasks={tasks}
                onTabChange={setLaunchTab}
                onChangeGroups={changeLaunchGroups}
                onFlushGroups={flushLaunchGroups}
                onTasksChanged={refreshTasks}
                onShowTask={(id) => {
                  setActiveTaskId(id);
                  setConsoleOpen(true);
                }}
                onOpenProject={(path) => {
                  setSelectedProjectPath(path);
                  setActiveModule("projects");
                }}
                onToast={toast}
              />
            )}

            {activeModule === "settings" && (
              <SettingsView
                settings={settings}
                osInfo={osInfo}
                adbStatus={adbStatus}
                onSave={saveSettings}
                onAddRoot={addRootFolder}
                onAddManualProject={addSingleProject}
                onRefreshDevices={refreshDevices}
                onToast={toast}
              />
            )}
          </div>

          <ConsoleDrawer
            open={consoleOpen}
            tasks={tasks}
            activeTaskId={activeTaskId}
            onSelectTask={setActiveTaskId}
            onClose={() => setConsoleOpen(false)}
            onTasksChanged={refreshTasks}
            onRerunTask={handleRunTask}
            onToast={toast}
          />
        </div>
      </div>

      <StatusBar
        osInfo={osInfo}
        telemetry={telemetry}
        portCount={ports.length}
        dirtyProjectsCount={dirtyProjectsCount}
        deviceCount={authorizedDevices.length}
        adbAvailable={adbStatus?.available ?? false}
        runningTasksCount={runningTasksCount}
        consoleOpen={consoleOpen}
        clipboardPaused={settings.clipboard_paused}
        lang={settings.language}
        onNavigate={setActiveModule}
        onToggleConsole={() => setConsoleOpen((o) => !o)}
        onToggleClipboardPause={handleToggleClipboardPause}
        onToggleLang={handleToggleLang}
      />

      <CommandPalette
        open={paletteOpen}
        lang={settings.language}
        theme={settings.theme}
        projects={projects}
        snippets={snippets}
        onClose={() => setPaletteOpen(false)}
        onNavigate={setActiveModule}
        onOpenProject={(path) => {
          setSelectedProjectPath(path);
          setActiveModule("projects");
        }}
        onOpenProjectSubTab={(tab) => {
          setProjectSubTab(tab);
          setActiveModule("projects");
        }}
        onOpenToolboxTool={(tool) => {
          setToolboxSubTool(tool);
          setActiveModule("toolbox");
        }}
        onOpenSnippet={(id) => {
          setSelectedSnippetId(id);
          setActiveModule("commands");
        }}
        onToggleTheme={handleToggleTheme}
        onToggleConsole={() => setConsoleOpen((o) => !o)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        launchGroups={launchGroups}
        onStartLaunchGroup={startLaunchGroup}
        onOpenActivity={() => {
          setLaunchTab("activity");
          setActiveModule("launch");
        }}
        onOpenCatcher={() => {
          setHttpIncomingMode("catcher");
          setActiveModule("http");
        }}
      />

      {closePrompt !== null && (
        <div className="modal-backdrop" onClick={() => setClosePrompt(null)}>
          <div className="dialog-modal" role="alertdialog" aria-label="Chiudere DevBoard?" onClick={(e) => e.stopPropagation()}>
            <div className="dialog-header">
              <h3>Chiudere DevBoard?</h3>
            </div>
            <div className="dialog-body">
              {closePrompt === 1
                ? "C'è un processo avviato da DevBoard ancora in esecuzione: verrà fermato."
                : `Ci sono ${closePrompt} processi avviati da DevBoard ancora in esecuzione: verranno fermati.`}
            </div>
            <div className="dialog-footer">
              <button type="button" className="btn" onClick={() => setClosePrompt(null)}>Annulla</button>
              <button
                id="confirm-close"
                type="button"
                className="btn btn-danger"
                onClick={async () => {
                  const { getCurrentWindow } = await import("@tauri-apps/api/window");
                  await getCurrentWindow().destroy();
                }}
              >
                Ferma e chiudi
              </button>
            </div>
          </div>
        </div>
      )}

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <PathPickerModal
        open={pathPicker.open}
        title={pathPicker.title}
        dirsOnly={pathPicker.dirsOnly}
        extensions={pathPicker.extensions}
        onSelect={pathPicker.onSelect}
        onClose={() => setPathPicker((p) => ({ ...p, open: false }))}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
