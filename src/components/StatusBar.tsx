import React from "react";
import {
  Cpu,
  Terminal,
  Smartphone,
  Radar,
  ClipboardCheck,
  ClipboardX,
  GitBranch,
  Languages,
} from "lucide-react";
import type { ModuleId, OsInfo, TelemetrySnapshot } from "../lib/types";
import { formatBytes } from "../lib/backend";

interface StatusBarProps {
  osInfo: OsInfo | null;
  telemetry: TelemetrySnapshot | null;
  portCount: number;
  dirtyProjectsCount: number;
  deviceCount: number;
  adbAvailable: boolean;
  runningTasksCount: number;
  consoleOpen: boolean;
  clipboardPaused: boolean;
  lang: string;
  onNavigate: (m: ModuleId) => void;
  onToggleConsole: () => void;
  onToggleClipboardPause: () => void;
  onToggleLang: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  osInfo,
  telemetry,
  portCount,
  dirtyProjectsCount,
  deviceCount,
  adbAvailable,
  runningTasksCount,
  consoleOpen,
  clipboardPaused,
  lang,
  onNavigate,
  onToggleConsole,
  onToggleClipboardPause,
  onToggleLang,
}) => {
  const osLabel =
    osInfo?.os === "windows"
      ? "WIN"
      : osInfo?.os === "macos"
      ? "MAC"
      : osInfo?.os === "linux"
      ? "LNX"
      : "OS";

  const ramPct =
    telemetry && telemetry.ram_total_bytes > 0
      ? Math.round((telemetry.ram_used_bytes / telemetry.ram_total_bytes) * 100)
      : 0;

  return (
    <footer className="ide-statusbar">
      <div className="status-group">
        <button type="button" className="status-item" onClick={() => onNavigate("settings")}>
          <span className="status-dot online" />
          <span className="mono">{osLabel}</span>
          {osInfo?.hostname && <span style={{ opacity: 0.7 }}>{osInfo.hostname}</span>}
        </button>

        <button type="button" className="status-item" onClick={() => onNavigate("projects")}>
          <GitBranch size={12} />
          <span>{dirtyProjectsCount} dirty</span>
        </button>

        <button type="button" className="status-item" onClick={() => onNavigate("ports")}>
          <Radar size={12} />
          <span>{portCount} ports</span>
        </button>

        <button type="button" className="status-item" onClick={() => onNavigate("devices")}>
          <Smartphone size={12} />
          <span
            className={`status-dot ${
              deviceCount > 0 ? "online" : adbAvailable ? "warn" : "error"
            }`}
          />
          <span>
            {deviceCount > 0
              ? `${deviceCount} USB`
              : adbAvailable
              ? "ADB ready"
              : "No ADB"}
          </span>
        </button>
      </div>

      <div className="status-group">
        {telemetry && (
          <button
            type="button"
            className="status-item"
            onClick={() => onNavigate("ports")}
            title={`RAM ${formatBytes(telemetry.ram_used_bytes)} / ${formatBytes(telemetry.ram_total_bytes)}`}
          >
            <Cpu size={12} />
            <span className="mono">
              CPU {telemetry.cpu_total_percent.toFixed(0)}% · RAM {ramPct}%
            </span>
          </button>
        )}

        <button
          id="toggle-console-btn"
          type="button"
          className="status-item"
          onClick={onToggleConsole}
          title="Output Console (Ctrl+`)"
        >
          <Terminal size={12} />
          <span>
            {runningTasksCount > 0
              ? `${runningTasksCount} running`
              : consoleOpen
              ? "Console"
              : "Output"}
          </span>
        </button>

        <button
          type="button"
          className="status-item"
          onClick={onToggleClipboardPause}
          title={clipboardPaused ? "Clipboard history in pausa (Incognito)" : "Clipboard history attiva"}
        >
          {clipboardPaused ? <ClipboardX size={12} /> : <ClipboardCheck size={12} />}
          <span>{clipboardPaused ? "Clip OFF" : "Clip ON"}</span>
        </button>

        <button type="button" className="status-item" onClick={onToggleLang} title="Lingua / Language">
          <Languages size={12} />
          <span className="mono">{lang.toUpperCase()}</span>
        </button>

        <button
          type="button"
          className="status-item"
          onClick={() => onNavigate("settings")}
          title="Versione di DevBoard"
        >
          <span className="mono">v{__APP_VERSION__}</span>
        </button>
      </div>
    </footer>
  );
};
