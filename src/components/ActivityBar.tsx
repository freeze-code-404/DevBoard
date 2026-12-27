import React from "react";
import {
  FolderGit2,
  Radar,
  Smartphone,
  Wrench,
  TerminalSquare,
  Globe,
  KeyRound,
  StickyNote,
  HardDrive,
  Rocket,
  Settings,
} from "lucide-react";
import type { ModuleId } from "../lib/types";
import { MODULE_LABELS } from "../lib/i18n";

interface ActivityBarProps {
  active: ModuleId;
  lang: string;
  deviceCount: number;
  runningTaskCount: number;
  onSelect: (id: ModuleId) => void;
}

const MAIN_ITEMS: { id: ModuleId; icon: React.ComponentType<{ size?: number }>; shortcut: string }[] = [
  { id: "projects", icon: FolderGit2, shortcut: "Ctrl+1" },
  { id: "ports", icon: Radar, shortcut: "Ctrl+2" },
  { id: "devices", icon: Smartphone, shortcut: "Ctrl+3" },
  { id: "toolbox", icon: Wrench, shortcut: "Ctrl+4" },
  { id: "commands", icon: TerminalSquare, shortcut: "Ctrl+5" },
  { id: "http", icon: Globe, shortcut: "Ctrl+6" },
  { id: "env", icon: KeyRound, shortcut: "Ctrl+7" },
  { id: "scratchpad", icon: StickyNote, shortcut: "Ctrl+8" },
  { id: "cleaner", icon: HardDrive, shortcut: "Ctrl+9" },
  { id: "launch", icon: Rocket, shortcut: "Ctrl+0" },
];

export const ActivityBar: React.FC<ActivityBarProps> = ({
  active,
  lang,
  deviceCount,
  runningTaskCount,
  onSelect,
}) => {
  const labels = MODULE_LABELS[lang] ?? MODULE_LABELS.it;

  return (
    <nav className="ide-activitybar" aria-label="Primary modules">
      <div className="activity-group">
        {MAIN_ITEMS.map(({ id, icon: Icon, shortcut }) => {
          const isActive = active === id;
          return (
            <button
              key={id}
              id={`nav-${id}`}
              type="button"
              className={`activity-btn ${isActive ? "active" : ""}`}
              title={`${labels[id]} (${shortcut})`}
              aria-label={labels[id]}
              aria-current={isActive ? "page" : undefined}
              onClick={() => onSelect(id)}
            >
              <Icon size={18} />
              {id === "devices" && deviceCount > 0 && (
                <span className="activity-badge success">{deviceCount}</span>
              )}
              {id === "projects" && runningTaskCount > 0 && (
                <span className="activity-badge">{runningTaskCount}</span>
              )}
            </button>
          );
        })}
      </div>

      <div className="activity-group">
        <button
          id="nav-settings"
          type="button"
          className={`activity-btn ${active === "settings" ? "active" : ""}`}
          title={`${labels.settings} (Ctrl+,)`}
          aria-label={labels.settings}
          onClick={() => onSelect("settings")}
        >
          <Settings size={18} />
        </button>
      </div>
    </nav>
  );
};
