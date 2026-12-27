import React, { useEffect, useRef, useState } from "react";
import {
  RefreshCw,
  Upload,
  FolderOpen,
  FileArchive,
  Package,
  Usb,
  Wifi,
  Camera,
  Terminal,
  Play,
  Square,
  Trash2,
  RotateCcw,
  ExternalLink,
  BatteryCharging,
  Battery,
  ScrollText,
  Send,
  Plus,
  Copy,
  CheckCircle2,
  AlertTriangle,
  Download,
  Home,
  ArrowLeft,
  Layers,
  Power,
  Volume2,
  Volume1,
  FileUp,
  ShieldCheck,
  ShieldAlert,
  ChevronDown,
  ChevronRight,
  Wrench,
} from "lucide-react";
import type {
  AdbStatus,
  DeployCompatibilityCheck,
  DeployHistoryEntry,
  DeployOptions,
  DeployTargetInspection,
  PortEntry,
  ReversePortRule,
  ScreenshotResult,
} from "../lib/types";
import { backend, copyText, formatBytes, formatRelativeTime, isTauri } from "../lib/backend";
import { DeployPipelineCard } from "../components/DeployPipelineCard";

interface DeviceLabViewProps {
  adbStatus: AdbStatus | null;
  activePorts: PortEntry[];
  initialDeployPath: string | null;
  onConsumeInitialPath: () => void;
  onRefreshDevices: () => void;
  onOpenPathPicker: (opts: {
    title: string;
    dirsOnly?: boolean;
    extensions?: string[];
    onSelect: (path: string) => void;
  }) => void;
  onTrackTask: (taskId: string) => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

type LabTab = "deploy" | "reverse" | "logcat" | "packages" | "tools";

export const DeviceLabView: React.FC<DeviceLabViewProps> = ({
  adbStatus,
  activePorts,
  initialDeployPath,
  onConsumeInitialPath,
  onRefreshDevices,
  onOpenPathPicker,
  onTrackTask,
  onToast,
}) => {
  const [selectedSerial, setSelectedSerial] = useState<string>("");
  const [tab, setTab] = useState<LabTab>("deploy");

  // Deploy state
  const [targetPath, setTargetPath] = useState("");
  const [inspection, setInspection] = useState<DeployTargetInspection | null>(null);
  const [options, setOptions] = useState<DeployOptions>({
    reinstall: true,
    allow_downgrade: false,
    grant_permissions: true,
    selected_apk: null,
    package_to_launch: null,
    build_if_needed: true,
    allow_test_only: true,
    clear_data_before: false,
    uninstall_first: false,
    build_mode: "debug",
    custom_build_command: "",
    auto_launch: true,
    launch_activity: "",
    selected_apks: [],
  });
  const [compat, setCompat] = useState<DeployCompatibilityCheck | null>(null);
  const [compatLoading, setCompatLoading] = useState(false);
  const [permsOpen, setPermsOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [openLogcatAfter, setOpenLogcatAfter] = useState(false);
  const [activeDeployTaskId, setActiveDeployTaskId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [deployHistory, setDeployHistory] = useState<DeployHistoryEntry[]>([]);
  const [deploying, setDeploying] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Reverse ports
  const [rules, setRules] = useState<ReversePortRule[]>([]);
  const [devPort, setDevPort] = useState("3000");
  const [hostPort, setHostPort] = useState("3000");
  const [phoneUrl, setPhoneUrl] = useState("http://localhost:3000");

  // Logcat
  const [logLines, setLogLines] = useState<string[]>([]);
  const [logLevel, setLogLevel] = useState("V");
  const [logSearch, setLogSearch] = useState("");
  const [logAuto, setLogAuto] = useState(false);

  // Packages
  const [packages, setPackages] = useState<string[]>([]);
  const [pkgSearch, setPkgSearch] = useState("");
  const [thirdPartyOnly, setThirdPartyOnly] = useState(true);

  // Tools
  const [screenshot, setScreenshot] = useState<ScreenshotResult | null>(null);
  const [textToSend, setTextToSend] = useState("");
  const [wifiAddr, setWifiAddr] = useState("");
  const [pushLocalPath, setPushLocalPath] = useState("");
  const [pushDestDir, setPushDestDir] = useState("/sdcard/Download/");
  const [shellCmd, setShellCmd] = useState("getprop ro.product.model");
  const [shellOut, setShellOut] = useState("");

  const devices = adbStatus?.devices ?? [];
  const activeDevice =
    devices.find((d) => d.serial === selectedSerial) ??
    devices.find((d) => d.state === "device") ??
    devices[0] ??
    null;

  useEffect(() => {
    if (activeDevice && activeDevice.serial !== selectedSerial) {
      setSelectedSerial(activeDevice.serial);
    }
  }, [activeDevice?.serial]);

  const loadHistory = async () => {
    try {
      setDeployHistory(await backend.getDeployHistory());
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  const applyInspection = (res: DeployTargetInspection) => {
    setInspection(res);
    setCompat(null);
    setPermsOpen(false);
    setArchiveOpen(false);
    const defaultSelected =
      res.target_type === "split_apks"
        ? res.apk_items?.map((a) => a.path) ?? res.apks_found
        : res.apks_found.length > 0
        ? [res.apks_found[0]]
        : [];
    setOptions((o) => ({
      ...o,
      selected_apk: res.apks_found[0] ?? null,
      selected_apks: defaultSelected,
      package_to_launch: res.detected_package ?? res.apk_meta?.package_name ?? o.package_to_launch,
      launch_activity: res.apk_meta?.launchable_activity ?? "",
      custom_build_command: "",
      build_mode: "debug",
    }));
  };

  const inspectPath = async (p: string) => {
    setTargetPath(p);
    if (!p.trim()) {
      setInspection(null);
      setCompat(null);
      return;
    }
    try {
      const res = await backend.inspectDeployTarget(p);
      applyInspection(res);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  useEffect(() => {
    if (!inspection?.exists || !activeDevice || activeDevice.state !== "device") {
      setCompat(null);
      return;
    }
    if (inspection.target_type === "web_static" || inspection.target_type === "web_project") {
      setCompat(null);
      return;
    }
    let cancelled = false;
    setCompatLoading(true);
    backend
      .checkDeployCompatibility(activeDevice.serial, inspection.path)
      .then((res) => {
        if (!cancelled) setCompat(res);
      })
      .catch(() => {
        if (!cancelled) setCompat(null);
      })
      .finally(() => {
        if (!cancelled) setCompatLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inspection?.path, inspection?.exists, activeDevice?.serial, activeDevice?.state]);

  // Native Tauri v2 Drag & Drop support (Windows WebView2 / macOS / Linux)
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        unlisten = await getCurrentWebview().onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === "over" || payload.type === "enter") {
            setDragging(true);
          } else if (payload.type === "leave") {
            setDragging(false);
          } else if (payload.type === "drop") {
            setDragging(false);
            const droppedPath = payload.paths?.[0];
            if (droppedPath) {
              setTab("deploy");
              inspectPath(droppedPath);
              onToast("info", `Target trascinato: ${droppedPath.split(/[\\/]/).pop()}`);
            }
          }
        });
      } catch {
        /* ignore if webview API unavailable */
      }
    })();
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    if (initialDeployPath) {
      inspectPath(initialDeployPath);
      setTab("deploy");
      onConsumeInitialPath();
    }
  }, [initialDeployPath]);

  const handleBrowseFile = async () => {
    if (isTauri()) {
      const picked = await backend.pickNativePath({
        title: "Seleziona .apk, .apks, .xapk o .zip",
        extensions: ["apk", "zip", "apks", "xapk"],
      });
      if (picked) inspectPath(picked);
    } else {
      onOpenPathPicker({
        title: "Seleziona un file .apk, .apks, .xapk o .zip",
        dirsOnly: false,
        extensions: ["apk", "zip", "apks", "xapk"],
        onSelect: (p) => inspectPath(p),
      });
    }
  };

  const handleBrowseFolder = async () => {
    if (isTauri()) {
      const picked = await backend.pickNativePath({
        directory: true,
        title: "Seleziona cartella progetto Android / Flutter / Web",
      });
      if (picked) inspectPath(picked);
    } else {
      onOpenPathPicker({
        title: "Seleziona cartella progetto",
        dirsOnly: true,
        onSelect: (p) => inspectPath(p),
      });
    }
  };

  const handleDropFile = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (isTauri()) return; // handled natively by onDragDropEvent
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    try {
      onToast("info", `Caricamento e analisi di ${file.name}…`);
      const res = await backend.uploadAndInspectFile(file);
      setTargetPath(res.path);
      applyInspection(res);
      onToast("success", `Analizzato: ${res.name}`);
    } catch (err) {
      onToast("error", String(err));
    }
  };

  const handleDeploy = async (patch?: Partial<DeployOptions>) => {
    if (!activeDevice || activeDevice.state !== "device") {
      onToast("error", "Collega e autorizza un dispositivo Android via USB prima del deploy.");
      return;
    }
    if (!targetPath.trim()) {
      onToast("error", "Seleziona un file .apk, un archivio .zip o una cartella progetto.");
      return;
    }
    const mergedOpts: DeployOptions = patch ? { ...options, ...patch } : options;
    if (patch) setOptions(mergedOpts);
    setDeploying(true);
    try {
      const taskId = await backend.deployTarget(activeDevice.serial, targetPath, mergedOpts);
      setActiveDeployTaskId(taskId);
      onTrackTask(taskId);
      const actionVerb =
        inspection?.target_type === "web_static" || inspection?.target_type === "web_project"
          ? "Preview Web USB avviata"
          : "Deploy avviato";
      onToast("info", `${actionVerb} su ${activeDevice.model}.`);
      setTimeout(loadHistory, 2500);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setDeploying(false);
    }
  };

  // Reverse Ports
  const loadReverse = async () => {
    if (!activeDevice || activeDevice.state !== "device") return;
    try {
      setRules(await backend.listReversePorts(activeDevice.serial));
    } catch (e) {
      onToast("error", String(e));
    }
  };

  // Logcat
  const loadLogcat = async () => {
    if (!activeDevice || activeDevice.state !== "device") return;
    try {
      setLogLines(await backend.getLogcat(activeDevice.serial, logLevel, logSearch, 300));
    } catch (e) {
      onToast("error", String(e));
    }
  };

  // Packages
  const loadPackages = async () => {
    if (!activeDevice || activeDevice.state !== "device") return;
    try {
      setPackages(await backend.listPackages(activeDevice.serial, thirdPartyOnly));
    } catch (e) {
      onToast("error", String(e));
    }
  };

  useEffect(() => {
    if (!activeDevice || activeDevice.state !== "device") return;
    if (tab === "reverse") loadReverse();
    if (tab === "logcat") loadLogcat();
    if (tab === "packages") loadPackages();
  }, [tab, activeDevice?.serial, activeDevice?.state, thirdPartyOnly]);

  useEffect(() => {
    if (!logAuto || tab !== "logcat" || !activeDevice || activeDevice.state !== "device") return;
    const id = window.setInterval(loadLogcat, 2000);
    return () => window.clearInterval(id);
  }, [logAuto, tab, activeDevice?.serial, logLevel, logSearch]);

  const handleRestartAdb = async () => {
    try {
      const msg = await backend.restartAdb();
      onToast("success", msg);
      onRefreshDevices();
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleConnectWifi = async () => {
    if (!wifiAddr.trim()) return;
    try {
      const msg = await backend.deviceAction("connect_wifi", { value: wifiAddr.trim() });
      onToast("success", msg);
      setWifiAddr("");
      onRefreshDevices();
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleScreenshot = async () => {
    if (!activeDevice) return;
    try {
      const res = await backend.takeScreenshot(activeDevice.serial);
      setScreenshot(res);
      onToast("success", `Screenshot salvato (${formatBytes(res.size_bytes)}).`);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleKeyevent = async (keycode: string) => {
    if (!activeDevice) return;
    try {
      const msg = await backend.deviceAction("keyevent", {
        serial: activeDevice.serial,
        value: keycode,
      });
      onToast("info", msg);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handlePickPushFile = async () => {
    if (isTauri()) {
      const picked = await backend.pickNativePath({ title: "Scegli file da inviare al telefono" });
      if (picked) setPushLocalPath(picked);
    } else {
      onOpenPathPicker({
        title: "Scegli file da inviare via adb push",
        dirsOnly: false,
        onSelect: setPushLocalPath,
      });
    }
  };

  const handlePushFile = async () => {
    if (!activeDevice || !pushLocalPath.trim()) return;
    try {
      const msg = await backend.deviceAction("push_file", {
        serial: activeDevice.serial,
        value: pushLocalPath.trim(),
        dest: pushDestDir.trim() || "/sdcard/Download/",
      });
      onToast("success", msg);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleRunShell = async () => {
    if (!activeDevice || !shellCmd.trim()) return;
    try {
      const out = await backend.deviceAction("shell", {
        serial: activeDevice.serial,
        value: shellCmd.trim(),
      });
      setShellOut(out || "(nessun output)");
    } catch (e) {
      setShellOut(`ERROR: ${String(e)}`);
    }
  };

  const filteredPkgs = packages.filter((p) =>
    p.toLowerCase().includes(pkgSearch.trim().toLowerCase())
  );

  const classifyLogLine = (l: string) => {
    const m = l.match(/\s([VDIWEF])\//);
    return m ? m[1] : "D";
  };

  const deployBtnLabel =
    activeDevice?.state !== "device"
      ? "Nessun dispositivo pronto"
      : inspection?.target_type === "web_static"
      ? `Avvia Preview Web USB su ${activeDevice.model}`
      : inspection?.target_type === "web_project"
      ? `Compila & Preview Web USB su ${activeDevice.model}`
      : (options.selected_apks?.length ?? 0) >= 2
      ? `Installa ${options.selected_apks!.length} APK su ${activeDevice.model}`
      : inspection?.target_type === "split_apks"
      ? `Installa Split APKs su ${activeDevice.model}`
      : `Installa su ${activeDevice.model}`;

  return (
    <div className="split-view wide-left">
      {/* Left Connected Devices Pane */}
      <aside className="explorer-pane">
        <div className="pane-header">
          <span className="pane-title">Dispositivi ({devices.length})</span>
          <div className="row" style={{ gap: 2 }}>
            <button type="button" className="btn btn-ghost btn-icon sm" onClick={handleRestartAdb} title="Riavvia ADB server">
              <RotateCcw size={12} />
            </button>
            <button type="button" className="btn btn-ghost btn-icon sm" onClick={onRefreshDevices} title="Aggiorna dispositivi">
              <RefreshCw size={12} />
            </button>
          </div>
        </div>

        {/* ADB Status Banner */}
        <div style={{ padding: "9px 12px", borderBottom: "1px solid var(--border-subtle)", fontSize: 11.5 }}>
          <div className="row-between">
            <span className="row" style={{ gap: 5, fontWeight: 600 }}>
              <span className={`status-dot ${adbStatus?.available ? "online" : "error"}`} />
              {adbStatus?.available ? "ADB Rilevato" : "ADB Assente"}
            </span>
            {adbStatus?.version && (
              <span className="mono" style={{ fontSize: 10, color: "var(--text-muted)" }}>
                {adbStatus.version.replace("Android Debug Bridge version ", "v")}
              </span>
            )}
          </div>
          {adbStatus?.path ? (
            <div className="mono truncate" style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 3 }} title={adbStatus.path}>
              {adbStatus.path}
            </div>
          ) : (
            <div style={{ fontSize: 11, color: "var(--warning)", marginTop: 4 }}>
              Installa Android Platform Tools (<code>winget install Google.PlatformTools</code> su Windows) o imposta il percorso in Impostazioni.
            </div>
          )}
        </div>

        {/* Device List */}
        <div className="pane-scroll">
          {devices.length === 0 ? (
            <div style={{ padding: 14 }} className="col">
              <div style={{ fontWeight: 600, fontSize: 12.5, color: "var(--text-secondary)" }}>
                Nessun telefono collegato
              </div>
              <ol style={{ margin: 0, paddingLeft: 16, fontSize: 11.5, color: "var(--text-muted)", lineHeight: 1.65 }}>
                <li>Attiva <strong>Opzioni sviluppatore</strong> su Android.</li>
                <li>Abilita <strong>Debug USB</strong>.</li>
                <li>Collega il telefono via cavo USB dati e accetta il prompt RSA sul display.</li>
              </ol>
            </div>
          ) : (
            devices.map((dev) => (
              <button
                key={dev.serial}
                type="button"
                className={`device-card ${activeDevice?.serial === dev.serial ? "active" : ""}`}
                onClick={() => setSelectedSerial(dev.serial)}
              >
                <div className="row-between">
                  <span className="row truncate" style={{ gap: 6, fontWeight: 600 }}>
                    {dev.transport === "wifi" ? (
                      <Wifi size={13} style={{ color: "var(--info)" }} />
                    ) : (
                      <Usb size={13} style={{ color: "var(--accent)" }} />
                    )}
                    <span className="truncate">{dev.model}</span>
                  </span>
                  <span
                    className={`badge ${
                      dev.state === "device"
                        ? "badge-success"
                        : dev.state === "unauthorized"
                        ? "badge-warning"
                        : "badge-danger"
                    }`}
                  >
                    {dev.state}
                  </span>
                </div>

                <div className="mono truncate" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                  {dev.serial}
                </div>

                {dev.state === "device" && (
                  <div className="row-between" style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                    <span>
                      Android {dev.android_version || "?"} (API {dev.sdk_level || "?"})
                    </span>
                    {dev.battery_level !== null && (
                      <span className="row tabular" style={{ gap: 3 }}>
                        {dev.battery_charging ? (
                          <BatteryCharging size={12} style={{ color: "var(--success)" }} />
                        ) : (
                          <Battery size={12} />
                        )}
                        {dev.battery_level}%
                      </span>
                    )}
                  </div>
                )}
              </button>
            ))
          )}
        </div>

        {/* Wireless ADB Connect */}
        <div style={{ padding: 10, borderTop: "1px solid var(--border-subtle)" }} className="col">
          <span className="pane-title">Connetti ADB Wi-Fi</span>
          <div className="row">
            <input
              className="input input-sm mono"
              style={{ flex: 1 }}
              placeholder="192.168.1.50:5555"
              value={wifiAddr}
              onChange={(e) => setWifiAddr(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleConnectWifi()}
            />
            <button type="button" className="btn btn-sm" onClick={handleConnectWifi}>
              Connetti
            </button>
          </div>
        </div>
      </aside>

      {/* Right Device Workbench */}
      <main className="detail-pane">
        <div className="detail-header" style={{ flexWrap: "wrap" }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 17, fontWeight: 600, letterSpacing: "-0.02em" }}>
              {activeDevice ? `${activeDevice.manufacturer} ${activeDevice.model}`.trim() : "Android Device Lab"}
            </h1>
            <div className="row-wrap" style={{ marginTop: 3, fontSize: 11.5, color: "var(--text-muted)" }}>
              {activeDevice ? (
                <>
                  <span className="mono">{activeDevice.serial}</span>
                  {activeDevice.abi && <span className="badge">{activeDevice.abi}</span>}
                  {activeDevice.screen_resolution && <span className="badge mono">{activeDevice.screen_resolution}</span>}
                  {activeDevice.ip_address && <span className="badge mono">{activeDevice.ip_address}</span>}
                </>
              ) : (
                <span>Installa APK / Split APKs / ZIP / Progetti via USB, avvia Preview Web USB, leggi Logcat e controlla il telefono.</span>
              )}
            </div>
          </div>
          {activeDevice?.state === "unauthorized" && (
            <span className="badge badge-warning">
              <AlertTriangle size={11} /> Autorizza Debug USB sullo schermo del telefono
            </span>
          )}
        </div>

        <div className="tabs">
          <button type="button" className={`tab-btn ${tab === "deploy" ? "active" : ""}`} onClick={() => setTab("deploy")}>
            <Upload size={13} /> Deploy App (.apk / .zip / Folder)
          </button>
          <button type="button" className={`tab-btn ${tab === "reverse" ? "active" : ""}`} onClick={() => setTab("reverse")}>
            <Usb size={13} /> USB Port Bridge
          </button>
          <button type="button" className={`tab-btn ${tab === "logcat" ? "active" : ""}`} onClick={() => setTab("logcat")}>
            <ScrollText size={13} /> Logcat
          </button>
          <button type="button" className={`tab-btn ${tab === "packages" ? "active" : ""}`} onClick={() => setTab("packages")}>
            <Package size={13} /> Pacchetti
          </button>
          <button type="button" className={`tab-btn ${tab === "tools" ? "active" : ""}`} onClick={() => setTab("tools")}>
            <Camera size={13} /> Tools & Shell
          </button>
        </div>

        <div className="detail-scroll col" style={{ gap: 14 }}>
          {/* TAB 1: DEPLOY */}
          {tab === "deploy" && (
            <>
              <div
                className={`dropzone ${dragging ? "dragging" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDropFile}
              >
                <Upload size={24} style={{ color: "var(--accent)" }} />
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                  Trascina un file <code>.apk</code>, <code>.apks</code>, <code>.zip</code> o una cartella progetto
                </div>
                <div style={{ fontSize: 12, color: "var(--text-muted)", maxWidth: 520 }}>
                  Supporta APK singoli, Split APKs (<code>install-multiple</code>), archivi ZIP con APK, build Gradle/Flutter con log live e Preview 1-click su Android via USB per cartelle Web statiche.
                </div>
                <div className="row-wrap" style={{ justifyContent: "center", marginTop: 4 }}>
                  <button type="button" className="btn btn-primary btn-sm" onClick={handleBrowseFile}>
                    <FileArchive size={13} /> Scegli .apk / .apks / .zip
                  </button>
                  <button type="button" className="btn btn-sm" onClick={handleBrowseFolder}>
                    <FolderOpen size={13} /> Scegli Cartella Progetto
                  </button>
                  {!isTauri() && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload size={13} /> Upload dal browser
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".apk,.zip,.apks,.xapk"
                        style={{ display: "none" }}
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          try {
                            const res = await backend.uploadAndInspectFile(f);
                            setTargetPath(res.path);
                            applyInspection(res);
                            onToast("success", `Analizzato: ${res.name}`);
                          } catch (err) {
                            onToast("error", String(err));
                          }
                        }}
                      />
                    </>
                  )}
                </div>
              </div>

              <div className="row">
                <input
                  id="deploy-path-input"
                  className="input mono"
                  style={{ flex: 1 }}
                  placeholder="Percorso locale .apk, .apks, .zip o cartella progetto…"
                  value={targetPath}
                  onChange={(e) => setTargetPath(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && inspectPath(targetPath)}
                />
                <button type="button" className="btn" onClick={() => inspectPath(targetPath)}>
                  Analizza
                </button>
              </div>

              {inspection && (
                <div className="panel col" style={{ gap: 12 }}>
                  {/* Header summary */}
                  <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
                    <div className="row-wrap" style={{ gap: 7 }}>
                      <span className={`badge ${inspection.exists ? "badge-accent" : "badge-danger"}`}>
                        {inspection.target_type}
                      </span>
                      <strong style={{ fontSize: 14 }}>
                        {inspection.apk_meta?.app_label || inspection.name}
                      </strong>
                      {inspection.apk_meta?.app_label && (
                        <span className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                          ({inspection.name})
                        </span>
                      )}
                      {inspection.size_bytes > 0 && (
                        <span className="badge mono">{formatBytes(inspection.size_bytes)}</span>
                      )}
                      {(inspection.detected_package || inspection.apk_meta?.package_name) && (
                        <span className="badge badge-success mono" title="Package ID rilevato">
                          {inspection.detected_package || inspection.apk_meta?.package_name}
                        </span>
                      )}
                      {inspection.apk_meta?.is_debuggable && (
                        <span className="badge badge-warning">debuggable</span>
                      )}
                    </div>
                    <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                      {inspection.recommended_action}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{inspection.summary}</div>

                  {/* Warnings from deep inspection */}
                  {inspection.warnings && inspection.warnings.length > 0 && (
                    <div className="deploy-preflight warn">
                      {inspection.warnings.map((w, idx) => (
                        <div key={idx} className="row" style={{ gap: 6 }}>
                          <AlertTriangle size={13} style={{ color: "var(--warning)", flexShrink: 0 }} />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Rich APK Metadata Grid */}
                  {inspection.apk_meta && (
                    <div className="deploy-meta-grid">
                      <div className="deploy-meta-cell">
                        <span className="deploy-meta-k">Versione</span>
                        <span className="deploy-meta-v mono truncate">
                          {inspection.apk_meta.version_name ?? "n/d"}
                          {inspection.apk_meta.version_code ? ` (${inspection.apk_meta.version_code})` : ""}
                        </span>
                      </div>
                      <div className="deploy-meta-cell">
                        <span className="deploy-meta-k">SDK Range</span>
                        <span className="deploy-meta-v mono">
                          {inspection.apk_meta.min_sdk ? `API ${inspection.apk_meta.min_sdk}` : "?"}
                          {" → "}
                          {inspection.apk_meta.target_sdk ? `API ${inspection.apk_meta.target_sdk}` : "?"}
                        </span>
                      </div>
                      <div className="deploy-meta-cell">
                        <span className="deploy-meta-k">Struttura / DEX</span>
                        <span className="deploy-meta-v mono">
                          {inspection.apk_meta.dex_count} DEX · {inspection.apk_meta.entry_count} file
                          {inspection.apk_meta.has_resources ? " · res" : ""}
                        </span>
                      </div>
                      <div className="deploy-meta-cell">
                        <span className="deploy-meta-k">Firma APK</span>
                        <span className="deploy-meta-v mono truncate" title={inspection.apk_meta.signing_schemes.join(", ")}>
                          {inspection.apk_meta.signing_schemes.length > 0
                            ? inspection.apk_meta.signing_schemes.join(" + ")
                            : "Non rilevata"}
                        </span>
                      </div>
                      <div className="deploy-meta-cell" style={{ gridColumn: "span 2" }}>
                        <span className="deploy-meta-k">ABI Native</span>
                        <span className="deploy-meta-v row-wrap" style={{ gap: 4 }}>
                          {inspection.apk_meta.native_abis.length > 0 ? (
                            inspection.apk_meta.native_abis.map((abi) => (
                              <span key={abi} className="badge mono">{abi}</span>
                            ))
                          ) : (
                            <span style={{ color: "var(--text-muted)" }}>Architettura neutra / solo DEX</span>
                          )}
                        </span>
                      </div>
                      <div className="deploy-meta-cell" style={{ gridColumn: "span 2" }}>
                        <span className="deploy-meta-k">Launchable Activity</span>
                        <span className="deploy-meta-v mono truncate" title={inspection.apk_meta.launchable_activity ?? ""}>
                          {inspection.apk_meta.launchable_activity ?? "Auto (CATEGORY_LAUNCHER)"}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Project Build Metadata Grid */}
                  {inspection.project_meta && (
                    <div className="deploy-meta-grid">
                      <div className="deploy-meta-cell">
                        <span className="deploy-meta-k">Build System</span>
                        <span className="deploy-meta-v mono">{inspection.project_meta.build_system}</span>
                      </div>
                      <div className="deploy-meta-cell">
                        <span className="deploy-meta-k">Framework</span>
                        <span className="deploy-meta-v">{inspection.project_meta.framework}</span>
                      </div>
                      <div className="deploy-meta-cell">
                        <span className="deploy-meta-k">SDK / Versione</span>
                        <span className="deploy-meta-v mono">
                          {inspection.project_meta.min_sdk ? `min ${inspection.project_meta.min_sdk}` : "—"}
                          {inspection.project_meta.target_sdk ? ` / tgt ${inspection.project_meta.target_sdk}` : ""}
                          {inspection.project_meta.version_name ? ` · v${inspection.project_meta.version_name}` : ""}
                        </span>
                      </div>
                      <div className="deploy-meta-cell">
                        <span className="deploy-meta-k">Toolchain</span>
                        <span className="deploy-meta-v">
                          <span className={`badge ${inspection.project_meta.tool_available ? "badge-success" : "badge-warning"}`}>
                            {inspection.project_meta.tool_available ? "Pronto" : "Non rilevato"}
                          </span>
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Device Compatibility Pre-Flight Check */}
                  {activeDevice?.state === "device" &&
                    inspection.target_type !== "web_static" &&
                    inspection.target_type !== "web_project" && (
                      <div
                        className={`deploy-preflight ${
                          compatLoading
                            ? ""
                            : compat && !compat.compatible
                            ? "error"
                            : compat?.warnings.length
                            ? "warn"
                            : compat
                            ? "ok"
                            : ""
                        }`}
                      >
                        {compatLoading ? (
                          <span style={{ color: "var(--text-muted)" }}>
                            Verifica compatibilità con {activeDevice.model}…
                          </span>
                        ) : compat ? (
                          <>
                            <div className="row-between" style={{ flexWrap: "wrap", gap: 6 }}>
                              <span className="row" style={{ gap: 6, fontWeight: 600 }}>
                                {compat.compatible ? (
                                  <ShieldCheck size={14} style={{ color: "var(--success)" }} />
                                ) : (
                                  <ShieldAlert size={14} style={{ color: "var(--danger)" }} />
                                )}
                                {compat.compatible
                                  ? `Compatibile con ${activeDevice.model}`
                                  : `Incompatibilità rilevata con ${activeDevice.model}`}
                              </span>
                              <span className="mono" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                                API {compat.device_sdk ?? "?"} · {compat.device_abi || "abi?"}
                                {compat.is_already_installed &&
                                  ` · installata v${compat.installed_version_name ?? "?"} (${compat.installed_version_code ?? "?"})`}
                              </span>
                            </div>
                            {compat.issues.map((m, i) => (
                              <div key={`i-${i}`} style={{ color: "var(--danger)", fontSize: 11.5 }}>• {m}</div>
                            ))}
                            {compat.warnings.map((m, i) => (
                              <div key={`w-${i}`} style={{ color: "var(--warning)", fontSize: 11.5 }}>• {m}</div>
                            ))}
                            {compat.notes.map((m, i) => (
                              <div key={`n-${i}`} style={{ color: "var(--text-secondary)", fontSize: 11.5 }}>• {m}</div>
                            ))}
                          </>
                        ) : null}
                      </div>
                    )}

                  {/* Collapsible Permissions */}
                  {((inspection.apk_meta?.permissions.length ?? 0) > 0 ||
                    (inspection.project_meta?.permissions.length ?? 0) > 0) && (
                    <div>
                      <button
                        type="button"
                        className="deploy-collapsible-btn"
                        onClick={() => setPermsOpen((o) => !o)}
                      >
                        {permsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <span>
                          Permessi richiesti (
                          {inspection.apk_meta?.permissions.length ??
                            inspection.project_meta?.permissions.length ??
                            0}
                          )
                        </span>
                        {(inspection.apk_meta?.dangerous_permissions.length ?? 0) > 0 && (
                          <span className="badge badge-warning">
                            {inspection.apk_meta!.dangerous_permissions.length} sensibili
                          </span>
                        )}
                      </button>
                      {permsOpen && (
                        <div className="chip-row" style={{ marginTop: 6 }}>
                          {(
                            inspection.apk_meta?.permissions ??
                            inspection.project_meta?.permissions ??
                            []
                          ).map((perm) => {
                            const isDang =
                              inspection.apk_meta?.dangerous_permissions.includes(perm) ??
                              /CAMERA|RECORD_AUDIO|LOCATION|CONTACTS|STORAGE|MEDIA|SMS|CALL_PHONE|BLUETOOTH_CONNECT|BLUETOOTH_SCAN|POST_NOTIFICATIONS/.test(
                                perm
                              );
                            const short = perm.replace("android.permission.", "");
                            return (
                              <span
                                key={perm}
                                className={`badge mono ${isDang ? "badge-warning" : ""}`}
                                title={perm}
                              >
                                {short}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Multi-APK Selectable Table */}
                  {inspection.apk_items && inspection.apk_items.length > 0 && inspection.target_type !== "apk" && (
                    <div className="col" style={{ gap: 5 }}>
                      <div className="row-between">
                        <span className="pane-title">
                          Pacchetti APK nell'archivio ({inspection.apk_items.length})
                        </span>
                        <span className="mono" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                          {(options.selected_apks ?? []).length} selezionati
                        </span>
                      </div>
                      <div className="panel-tight">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th style={{ width: 32 }} />
                              <th>File APK</th>
                              <th>Tipo</th>
                              <th style={{ textAlign: "right" }}>Dimensione</th>
                            </tr>
                          </thead>
                          <tbody>
                            {inspection.apk_items.map((item) => {
                              const checked = (options.selected_apks ?? []).includes(item.path);
                              return (
                                <tr key={item.path}>
                                  <td>
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) => {
                                        setOptions((o) => {
                                          const cur = new Set(o.selected_apks ?? []);
                                          if (e.target.checked) cur.add(item.path);
                                          else cur.delete(item.path);
                                          const arr = Array.from(cur);
                                          return {
                                            ...o,
                                            selected_apks: arr,
                                            selected_apk: arr[0] ?? null,
                                          };
                                        });
                                      }}
                                    />
                                  </td>
                                  <td className="mono" style={{ fontSize: 11.5 }}>{item.name}</td>
                                  <td>
                                    <span className={`badge ${item.is_base ? "badge-accent" : ""}`}>
                                      {item.is_base ? "base" : "split / extra"}
                                    </span>
                                  </td>
                                  <td className="mono tabular" style={{ textAlign: "right", fontSize: 11 }}>
                                    {formatBytes(item.size_bytes)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Archive Entries Preview */}
                  {inspection.archive_entries_preview && inspection.archive_entries_preview.length > 0 && (
                    <div>
                      <button
                        type="button"
                        className="deploy-collapsible-btn"
                        onClick={() => setArchiveOpen((o) => !o)}
                      >
                        {archiveOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <span>Anteprima contenuto archivio ({inspection.archive_entries_preview.length} voci)</span>
                      </button>
                      {archiveOpen && (
                        <pre className="deploy-log-box mono" style={{ marginTop: 6, maxHeight: 110 }}>
                          {inspection.archive_entries_preview.join("\n")}
                        </pre>
                      )}
                    </div>
                  )}

                  {/* 2-Column Build Configuration + Granular ADB Options */}
                  {inspection.target_type !== "web_static" && (
                    <div className="deploy-config-grid">
                      {/* Left: Build Config (if Gradle / Flutter / Web Project) */}
                      {(inspection.target_type === "gradle_android" ||
                        inspection.target_type === "flutter" ||
                        inspection.target_type === "web_project") ? (
                        <div className="col" style={{ gap: 7 }}>
                          <span className="pane-title row" style={{ gap: 5 }}>
                            <Wrench size={11} /> Configurazione Build
                          </span>
                          <label className="switch">
                            <input
                              type="checkbox"
                              checked={options.build_if_needed}
                              onChange={(e) => setOptions((o) => ({ ...o, build_if_needed: e.target.checked }))}
                            />
                            <span>Compila prima del deploy</span>
                          </label>
                          {inspection.target_type !== "web_project" && (
                            <div className="chip-row">
                              {(["debug", "release"] as const).map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  className={`chip ${options.build_mode === m ? "active" : ""}`}
                                  onClick={() => setOptions((o) => ({ ...o, build_mode: m }))}
                                >
                                  {m === "debug" ? "Debug" : "Release"}
                                </button>
                              ))}
                              {inspection.project_meta?.build_variants.slice(0, 6).map((v) => (
                                <button
                                  key={v}
                                  type="button"
                                  className="chip mono"
                                  onClick={() =>
                                    setOptions((o) => ({
                                      ...o,
                                      build_mode: v.toLowerCase().includes("release")
                                        ? "release"
                                        : v.toLowerCase().includes("debug")
                                        ? "debug"
                                        : o.build_mode,
                                      custom_build_command:
                                        inspection.target_type === "flutter"
                                          ? ["debug", "profile", "release"].includes(v.toLowerCase())
                                            ? `build apk --${v.toLowerCase()}`
                                            : `build apk --flavor ${v} --${o.build_mode ?? "debug"}`
                                          : v.startsWith("assemble") || v.startsWith("bundle")
                                          ? v
                                          : `assemble${v.charAt(0).toUpperCase()}${v.slice(1)}${(o.build_mode ?? "debug") === "release" ? "Release" : "Debug"}`,
                                    }))
                                  }
                                >
                                  {v}
                                </button>
                              ))}
                            </div>
                          )}
                          <input
                            className="input input-sm mono"
                            placeholder={
                              inspection.target_type === "flutter"
                                ? "Args custom (es. build apk --flavor prod --debug)"
                                : inspection.target_type === "web_project"
                                ? "Comando custom (default: run build)"
                                : "Task Gradle custom (es. assembleDevDebug)"
                            }
                            value={options.custom_build_command ?? ""}
                            onChange={(e) =>
                              setOptions((o) => ({ ...o, custom_build_command: e.target.value }))
                            }
                          />
                        </div>
                      ) : (
                        <div className="col" style={{ gap: 7 }}>
                          <span className="pane-title">Pre-pulizia & Avvio</span>
                          <label className="switch">
                            <input
                              type="checkbox"
                              checked={!!options.clear_data_before}
                              onChange={(e) =>
                                setOptions((o) => ({ ...o, clear_data_before: e.target.checked }))
                              }
                            />
                            <span>Pulisci dati app prima (<code>pm clear</code>)</span>
                          </label>
                          <label className="switch">
                            <input
                              type="checkbox"
                              checked={!!options.uninstall_first}
                              onChange={(e) =>
                                setOptions((o) => ({ ...o, uninstall_first: e.target.checked }))
                              }
                            />
                            <span>Disinstalla prima (fix firma diversa)</span>
                          </label>
                          <label className="switch">
                            <input
                              type="checkbox"
                              checked={options.auto_launch !== false}
                              onChange={(e) =>
                                setOptions((o) => ({ ...o, auto_launch: e.target.checked }))
                              }
                            />
                            <span>Avvia automaticamente dopo l'installazione</span>
                          </label>
                          <label className="switch">
                            <input
                              type="checkbox"
                              checked={openLogcatAfter}
                              onChange={(e) => setOpenLogcatAfter(e.target.checked)}
                            />
                            <span>Apri Logcat filtrato al termine</span>
                          </label>
                        </div>
                      )}

                      {/* Right: ADB Install Flags */}
                      <div className="col" style={{ gap: 7 }}>
                        <span className="pane-title">Flag ADB Install</span>
                        <label className="switch">
                          <input
                            type="checkbox"
                            checked={options.reinstall}
                            onChange={(e) => setOptions((o) => ({ ...o, reinstall: e.target.checked }))}
                          />
                          <span>Reinstalla mantenendo dati (<code>-r</code>)</span>
                        </label>
                        <label className="switch">
                          <input
                            type="checkbox"
                            checked={options.grant_permissions}
                            onChange={(e) => setOptions((o) => ({ ...o, grant_permissions: e.target.checked }))}
                          />
                          <span>Concedi tutti i permessi runtime (<code>-g</code>)</span>
                        </label>
                        <label className="switch">
                          <input
                            type="checkbox"
                            checked={options.allow_test_only !== false}
                            onChange={(e) => setOptions((o) => ({ ...o, allow_test_only: e.target.checked }))}
                          />
                          <span>Consenti APK testOnly (<code>-t</code>)</span>
                        </label>
                        <label className="switch">
                          <input
                            type="checkbox"
                            checked={options.allow_downgrade}
                            onChange={(e) => setOptions((o) => ({ ...o, allow_downgrade: e.target.checked }))}
                          />
                          <span>Consenti downgrade versione (<code>-d</code>)</span>
                        </label>
                        {(inspection.target_type === "gradle_android" ||
                          inspection.target_type === "flutter") && (
                          <div className="row-wrap" style={{ gap: 12, paddingTop: 2 }}>
                            <label className="switch">
                              <input
                                type="checkbox"
                                checked={!!options.clear_data_before}
                                onChange={(e) => setOptions((o) => ({ ...o, clear_data_before: e.target.checked }))}
                              />
                              <span><code>pm clear</code></span>
                            </label>
                            <label className="switch">
                              <input
                                type="checkbox"
                                checked={!!options.uninstall_first}
                                onChange={(e) => setOptions((o) => ({ ...o, uninstall_first: e.target.checked }))}
                              />
                              <span>Disinstalla prima</span>
                            </label>
                            <label className="switch">
                              <input
                                type="checkbox"
                                checked={openLogcatAfter}
                                onChange={(e) => setOpenLogcatAfter(e.target.checked)}
                              />
                              <span>Logcat dopo</span>
                            </label>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Launch Target & Action Bar */}
                  <div className="row-wrap" style={{ gap: 8, paddingTop: 4 }}>
                    {inspection.target_type !== "web_static" &&
                    inspection.target_type !== "web_project" ? (
                      <>
                        <input
                          className="input input-sm mono"
                          style={{ flex: 1, minWidth: 200 }}
                          placeholder="Package ID (es. com.example.app)"
                          value={options.package_to_launch ?? ""}
                          onChange={(e) =>
                            setOptions((o) => ({ ...o, package_to_launch: e.target.value || null }))
                          }
                        />
                        <input
                          className="input input-sm mono"
                          style={{ flex: 1, minWidth: 180 }}
                          placeholder="Activity avvio (opz. es. .MainActivity)"
                          value={options.launch_activity ?? ""}
                          onChange={(e) =>
                            setOptions((o) => ({ ...o, launch_activity: e.target.value }))
                          }
                        />
                      </>
                    ) : (
                      <span style={{ flex: 1, fontSize: 11.5, color: "var(--text-muted)" }}>
                        {inspection.target_type === "web_project"
                          ? "Compila il progetto web, avvia il server locale + adb reverse e apre il browser Android."
                          : "Avvierà un server locale effimero + adb reverse e aprirà il browser Android. Premi Stop in Console per chiuderlo."}
                      </span>
                    )}
                    <button
                      id="deploy-install-btn"
                      type="button"
                      className="btn btn-primary"
                      disabled={deploying || !inspection.exists || activeDevice?.state !== "device"}
                      onClick={() => handleDeploy()}
                    >
                      <Play size={13} />
                      {deployBtnLabel}
                    </button>
                  </div>
                </div>
              )}

              {/* Live 5-Step Pipeline Card */}
              {activeDeployTaskId && (
                <DeployPipelineCard
                  taskId={activeDeployTaskId}
                  onFinished={(ok) => {
                    loadHistory();
                    if (ok && openLogcatAfter && (options.package_to_launch || inspection?.detected_package)) {
                      setLogSearch(options.package_to_launch || inspection?.detected_package || "");
                      setTab("logcat");
                    }
                  }}
                  onRetryWithPatch={(patch) => handleDeploy(patch)}
                  onOpenLogcat={() => {
                    setLogSearch(options.package_to_launch || inspection?.detected_package || "");
                    setTab("logcat");
                  }}
                  onToast={onToast}
                />
              )}

              {/* Recent Deploy History */}
              <div className="panel-tight">
                <div className="pane-header">
                  <span className="pane-title">Cronologia Deploy Recenti</span>
                </div>
                {deployHistory.length === 0 ? (
                  <div style={{ padding: 14, color: "var(--text-muted)", fontSize: 12 }}>
                    I tuoi deploy USB appariranno qui per un redeploy in 1 click.
                  </div>
                ) : (
                  deployHistory.slice(0, 8).map((h) => (
                    <div key={h.id} className="script-row">
                      <div style={{ minWidth: 0 }}>
                        <div className="row" style={{ gap: 6 }}>
                          {h.status === "success" ? (
                            <CheckCircle2 size={13} style={{ color: "var(--success)" }} />
                          ) : (
                            <AlertTriangle size={13} style={{ color: "var(--danger)" }} />
                          )}
                          <strong style={{ fontSize: 12 }}>{h.target_path.split(/[\\/]/).pop()}</strong>
                          <span className="badge">{h.target_type}</span>
                          <span className="mono" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                            → {h.device_model} · {h.duration_ms}ms · {formatRelativeTime(h.timestamp)}
                          </span>
                        </div>
                        <div className="truncate" style={{ fontSize: 11, color: "var(--text-muted)" }}>{h.message}</div>
                      </div>
                      <button type="button" className="btn btn-sm" onClick={() => inspectPath(h.target_path)}>
                        Riusa
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {/* TAB 2: USB PORT BRIDGE (ADB REVERSE) */}
          {tab === "reverse" && (
            <div className="col" style={{ gap: 14 }}>
              <div className="panel col">
                <div className="section-label" style={{ marginBottom: 0 }}>
                  <span>Espone server locali del PC al telefono (<code>adb reverse</code>)</span>
                  <button type="button" className="btn btn-sm" onClick={loadReverse}>
                    <RefreshCw size={12} /> Aggiorna
                  </button>
                </div>
                <div className="row-wrap">
                  <label className="row" style={{ fontSize: 12 }}>
                    Porta telefono
                    <input className="input input-sm mono" style={{ width: 82 }} value={devPort} onChange={(e) => setDevPort(e.target.value)} />
                  </label>
                  <span>→</span>
                  <label className="row" style={{ fontSize: 12 }}>
                    Porta PC
                    <input className="input input-sm mono" style={{ width: 82 }} value={hostPort} onChange={(e) => setHostPort(e.target.value)} />
                  </label>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={activeDevice?.state !== "device"}
                    onClick={async () => {
                      if (!activeDevice) return;
                      try {
                        const msg = await backend.addReversePort(activeDevice.serial, Number(devPort), Number(hostPort));
                        onToast("success", msg);
                        loadReverse();
                      } catch (e) {
                        onToast("error", String(e));
                      }
                    }}
                  >
                    <Plus size={12} /> Aggiungi Bridge
                  </button>
                  {rules.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={async () => {
                        if (!activeDevice) return;
                        try {
                          await backend.removeReversePort(activeDevice.serial, undefined, true);
                          loadReverse();
                        } catch (e) {
                          onToast("error", String(e));
                        }
                      }}
                    >
                      Rimuovi tutte
                    </button>
                  )}
                </div>

                {activePorts.filter((p) => p.category === "dev").length > 0 && (
                  <div className="chip-row">
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Porte dev attive sul PC:</span>
                    {activePorts
                      .filter((p) => p.category === "dev")
                      .slice(0, 6)
                      .map((p) => (
                        <button
                          key={`${p.port}-${p.pid}`}
                          type="button"
                          className="chip mono"
                          onClick={() => {
                            setDevPort(String(p.port));
                            setHostPort(String(p.port));
                            setPhoneUrl(`http://localhost:${p.port}`);
                          }}
                        >
                          :{p.port} ({p.process_name})
                        </button>
                      ))}
                  </div>
                )}
              </div>

              <div className="panel-tight">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Protocollo</th>
                      <th>Porta Telefono</th>
                      <th>Porta PC</th>
                      <th style={{ textAlign: "right" }}>Azioni</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rules.length === 0 ? (
                      <tr>
                        <td colSpan={4} style={{ textAlign: "center", padding: 24, color: "var(--text-muted)" }}>
                          Nessun bridge USB attivo.
                        </td>
                      </tr>
                    ) : (
                      rules.map((r) => (
                        <tr key={r.raw}>
                          <td className="mono">{r.protocol}</td>
                          <td className="mono">localhost:{r.device_port}</td>
                          <td className="mono">127.0.0.1:{r.host_port}</td>
                          <td style={{ textAlign: "right" }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() =>
                                activeDevice &&
                                backend
                                  .deviceAction("open_url", {
                                    serial: activeDevice.serial,
                                    value: `http://localhost:${r.device_port}`,
                                  })
                                  .then((m) => onToast("success", m))
                                  .catch((e) => onToast("error", String(e)))
                              }
                            >
                              <ExternalLink size={12} /> Apri sul telefono
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon sm"
                              onClick={() =>
                                activeDevice &&
                                backend
                                  .removeReversePort(activeDevice.serial, r.device_port)
                                  .then(() => loadReverse())
                              }
                            >
                              <Trash2 size={12} />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="panel row">
                <input
                  className="input mono"
                  style={{ flex: 1 }}
                  value={phoneUrl}
                  onChange={(e) => setPhoneUrl(e.target.value)}
                  placeholder="http://localhost:3000"
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={activeDevice?.state !== "device"}
                  onClick={() =>
                    activeDevice &&
                    backend
                      .deviceAction("open_url", { serial: activeDevice.serial, value: phoneUrl })
                      .then((m) => onToast("success", m))
                      .catch((e) => onToast("error", String(e)))
                  }
                >
                  <ExternalLink size={13} /> Apri URL sul dispositivo
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: LOGCAT */}
          {tab === "logcat" && (
            <div className="col" style={{ flex: 1, minHeight: 360 }}>
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <div className="row-wrap">
                  {(["V", "D", "I", "W", "E"] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      className={`chip mono ${logLevel === lvl ? "active" : ""}`}
                      onClick={() => setLogLevel(lvl)}
                    >
                      *:{lvl}
                    </button>
                  ))}
                  <input
                    className="input input-sm"
                    style={{ width: 220 }}
                    placeholder="Filtra testo o tag…"
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                  />
                </div>
                <div className="row">
                  <button
                    type="button"
                    className={`btn btn-sm ${logAuto ? "btn-primary" : ""}`}
                    onClick={() => setLogAuto((a) => !a)}
                  >
                    {logAuto ? <Square size={11} /> : <Play size={11} />}
                    {logAuto ? "Live ON" : "Auto-refresh"}
                  </button>
                  <button type="button" className="btn btn-sm" onClick={loadLogcat}>
                    <RefreshCw size={12} /> Leggi
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      copyText(logLines.join("\n"));
                      onToast("success", "Logcat copiato.");
                    }}
                  >
                    <Copy size={12} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={activeDevice?.state !== "device"}
                    onClick={() =>
                      activeDevice &&
                      backend.clearLogcat(activeDevice.serial).then(() => {
                        setLogLines([]);
                        onToast("info", "Logcat pulito.");
                      })
                    }
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>

              <div className="logcat-view">
                {logLines.length === 0 ? (
                  <div style={{ color: "var(--text-muted)" }}>
                    {activeDevice?.state === "device"
                      ? "Premi Leggi o attiva Live per leggere i log del dispositivo."
                      : "Collega un dispositivo Android autorizzato per leggere il logcat."}
                  </div>
                ) : (
                  logLines.map((l, i) => (
                    <div key={i} className={`logcat-line ${classifyLogLine(l)}`}>
                      {l}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 4: PACKAGES */}
          {tab === "packages" && (
            <div className="col">
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <div className="row">
                  <input
                    className="input input-sm mono"
                    style={{ width: 260 }}
                    placeholder="Cerca com.example…"
                    value={pkgSearch}
                    onChange={(e) => setPkgSearch(e.target.value)}
                  />
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={thirdPartyOnly}
                      onChange={(e) => setThirdPartyOnly(e.target.checked)}
                    />
                    Solo app terze parti
                  </label>
                </div>
                <button type="button" className="btn btn-sm" onClick={loadPackages}>
                  <RefreshCw size={12} /> Aggiorna ({filteredPkgs.length})
                </button>
              </div>

              <div className="panel-tight">
                {filteredPkgs.length === 0 ? (
                  <div style={{ padding: 20, color: "var(--text-muted)", fontSize: 12 }}>
                    Nessun pacchetto caricato.
                  </div>
                ) : (
                  filteredPkgs.map((pkg) => (
                    <div key={pkg} className="script-row">
                      <span className="mono" style={{ fontSize: 12 }}>
                        {pkg}
                      </span>
                      <div className="row" style={{ gap: 4 }}>
                        {(["launch", "stop", "clear", "uninstall"] as const).map((act) => (
                          <button
                            key={act}
                            type="button"
                            className={`btn btn-sm ${act === "uninstall" ? "btn-danger" : ""}`}
                            onClick={() =>
                              activeDevice &&
                              backend
                                .packageAction(activeDevice.serial, pkg, act)
                                .then((m) => {
                                  onToast("success", m);
                                  if (act === "uninstall") loadPackages();
                                })
                                .catch((e) => onToast("error", String(e)))
                            }
                          >
                            {act === "launch" ? "Avvia" : act === "stop" ? "Stop" : act === "clear" ? "Pulisci dati" : "Disinstalla"}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 5: TOOLS & SHELL */}
          {tab === "tools" && (
            <div className="col" style={{ gap: 14 }}>
              <div className="grid-2" style={{ alignItems: "start" }}>
                <div className="panel col">
                  <div className="section-label" style={{ marginBottom: 0 }}>
                    <span>Screenshot Dispositivo</span>
                    <div className="row" style={{ gap: 4 }}>
                      {screenshot && (
                        <a
                          href={screenshot.data_url}
                          download={`android-${activeDevice?.serial ?? "screen"}.png`}
                          className="btn btn-sm"
                        >
                          <Download size={12} /> PNG
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={activeDevice?.state !== "device"}
                        onClick={handleScreenshot}
                      >
                        <Camera size={12} /> Cattura
                      </button>
                    </div>
                  </div>
                  {screenshot ? (
                    <div className="col">
                      <img src={screenshot.data_url} alt="Android screenshot" className="screenshot-preview" />
                      <div className="mono" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                        {screenshot.saved_path}
                      </div>
                    </div>
                  ) : (
                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                      Cattura istantaneamente lo schermo del telefono collegato via USB in PNG.
                    </div>
                  )}
                </div>

                <div className="col">
                  {/* Remote Navigation & Hardware Keys */}
                  <div className="panel col">
                    <span className="section-label" style={{ marginBottom: 0 }}>
                      Tasti Rapidi Dispositivo (Remote Keys)
                    </span>
                    <div className="row-wrap">
                      {[
                        { code: "KEYCODE_BACK", label: "Back", icon: ArrowLeft },
                        { code: "KEYCODE_HOME", label: "Home", icon: Home },
                        { code: "KEYCODE_APP_SWITCH", label: "Recenti", icon: Layers },
                        { code: "KEYCODE_WAKEUP", label: "Sveglia", icon: Power },
                        { code: "KEYCODE_VOLUME_UP", label: "Vol+", icon: Volume2 },
                        { code: "KEYCODE_VOLUME_DOWN", label: "Vol-", icon: Volume1 },
                      ].map(({ code, label, icon: Icon }) => (
                        <button
                          key={code}
                          type="button"
                          className="btn btn-sm"
                          disabled={activeDevice?.state !== "device"}
                          onClick={() => handleKeyevent(code)}
                        >
                          <Icon size={12} /> {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Send Text */}
                  <div className="panel col">
                    <span className="section-label" style={{ marginBottom: 0 }}>
                      Invia Testo al Campo Attivo
                    </span>
                    <div className="row">
                      <input
                        className="input"
                        style={{ flex: 1 }}
                        placeholder="Digita credenziali o URL test sul PC…"
                        value={textToSend}
                        onChange={(e) => setTextToSend(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={activeDevice?.state !== "device"}
                        onClick={() =>
                          activeDevice &&
                          backend
                            .deviceAction("input_text", { serial: activeDevice.serial, value: textToSend })
                            .then((m) => onToast("success", m))
                            .catch((e) => onToast("error", String(e)))
                        }
                      >
                        <Send size={12} /> Invia
                      </button>
                    </div>
                  </div>

                  {/* Push File to Device */}
                  <div className="panel col">
                    <div className="section-label" style={{ marginBottom: 0 }}>
                      <span>Invia File sul Telefono (<code>adb push</code>)</span>
                    </div>
                    <div className="row">
                      <input
                        className="input input-sm mono"
                        style={{ flex: 1 }}
                        placeholder="Percorso file locale…"
                        value={pushLocalPath}
                        onChange={(e) => setPushLocalPath(e.target.value)}
                      />
                      <button type="button" className="btn btn-sm" onClick={handlePickPushFile}>
                        Sfoglia
                      </button>
                    </div>
                    <div className="row">
                      <input
                        className="input input-sm mono"
                        style={{ flex: 1 }}
                        value={pushDestDir}
                        onChange={(e) => setPushDestDir(e.target.value)}
                        placeholder="/sdcard/Download/"
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={activeDevice?.state !== "device" || !pushLocalPath.trim()}
                        onClick={handlePushFile}
                      >
                        <FileUp size={12} /> Push
                      </button>
                    </div>
                  </div>

                  <div className="panel col">
                    <span className="section-label" style={{ marginBottom: 0 }}>
                      Wi-Fi Debugging & Riavvio
                    </span>
                    <div className="row-wrap">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={activeDevice?.state !== "device"}
                        onClick={() =>
                          activeDevice &&
                          backend
                            .deviceAction("enable_wifi", { serial: activeDevice.serial, port: 5555 })
                            .then((m) => onToast("success", m))
                            .catch((e) => onToast("error", String(e)))
                        }
                      >
                        <Wifi size={12} /> Abilita tcpip:5555
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={activeDevice?.state !== "device"}
                        onClick={() =>
                          activeDevice &&
                          backend
                            .deviceAction("reboot", { serial: activeDevice.serial, value: "" })
                            .then((m) => onToast("info", m))
                        }
                      >
                        Reboot
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={activeDevice?.state !== "device"}
                        onClick={() =>
                          activeDevice &&
                          backend
                            .deviceAction("reboot", { serial: activeDevice.serial, value: "bootloader" })
                            .then((m) => onToast("info", m))
                        }
                      >
                        Bootloader
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="panel col">
                <span className="section-label" style={{ marginBottom: 0 }}>
                  <span>ADB Shell Console</span>
                </span>
                <div className="row">
                  <span className="mono" style={{ color: "var(--accent)", fontSize: 12 }}>
                    adb shell
                  </span>
                  <input
                    className="input mono"
                    style={{ flex: 1 }}
                    value={shellCmd}
                    onChange={(e) => setShellCmd(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleRunShell()}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={activeDevice?.state !== "device"}
                    onClick={handleRunShell}
                  >
                    <Terminal size={12} /> Esegui
                  </button>
                </div>
                <div className="code-output" style={{ minHeight: 120, maxHeight: 260 }}>
                  {shellOut || "Output shell…"}
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
