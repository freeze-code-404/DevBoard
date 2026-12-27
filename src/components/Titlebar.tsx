import React from "react";
import { Search, Sun, Moon, Sparkles, Keyboard, Minus, Square, X } from "lucide-react";
import type { ModuleId } from "../lib/types";
import type { SmartClipboardSuggestion } from "../lib/toolbox";
import { MODULE_LABELS } from "../lib/i18n";
import { isTauri } from "../lib/backend";

interface TitlebarProps {
  activeModule: ModuleId;
  lang: string;
  theme: string;
  smartClip: SmartClipboardSuggestion | null;
  onOpenPalette: () => void;
  onOpenShortcuts: () => void;
  onToggleTheme: () => void;
  onApplySmartClip: (s: SmartClipboardSuggestion) => void;
}

export const Titlebar: React.FC<TitlebarProps> = ({
  activeModule,
  lang,
  theme,
  smartClip,
  onOpenPalette,
  onOpenShortcuts,
  onToggleTheme,
  onApplySmartClip,
}) => {
  const handleWindowAction = async (action: "min" | "max" | "close") => {
    if (!isTauri()) return;
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    if (action === "min") await win.minimize();
    else if (action === "max") await win.toggleMaximize();
    else await win.close();
  };

  return (
    <header className="ide-titlebar" data-tauri-drag-region>
      <div className="titlebar-left" data-tauri-drag-region>
        <div className="brand-mark" data-tauri-drag-region>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="20" height="20" rx="5" fill="#161d28" stroke="#2f3c52" strokeWidth="1.4" />
            <line x1="5.5" y1="7.5" x2="18.5" y2="7.5" stroke="#2f3c52" strokeWidth="1.2" />
            <circle cx="17.5" cy="5" r="1.2" fill="#3fb97a" />
            <path d="M7.2 11.4L11 14.4L7.2 17.4" stroke="#3b9eff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <line x1="12.8" y1="17.2" x2="17" y2="17.2" stroke="#dce5f2" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <span>DevBoard</span>
        </div>
        <span className="brand-slash">/</span>
        <span className="titlebar-crumb truncate">
          {MODULE_LABELS[lang]?.[activeModule] ?? activeModule}
        </span>
      </div>

      <div className="titlebar-center">
        <button
          id="open-command-palette"
          type="button"
          className="command-trigger"
          onClick={onOpenPalette}
        >
          <span className="command-trigger-left truncate">
            <Search size={13} />
            <span>
              {lang === "en"
                ? "Search projects, tools, ports, commands…"
                : "Cerca progetti, tool, porte, comandi…"}
            </span>
          </span>
          <span className="kbd">Ctrl+K</span>
        </button>
      </div>

      <div className="titlebar-right">
        {smartClip && (
          <button
            type="button"
            className="smart-clip-chip truncate"
            title={smartClip.content.slice(0, 120)}
            onClick={() => onApplySmartClip(smartClip)}
          >
            <Sparkles size={12} />
            <span className="truncate">{smartClip.label}</span>
          </button>
        )}

        <button
          id="open-shortcuts-btn"
          type="button"
          className="btn btn-ghost btn-icon"
          title={lang === "en" ? "Keyboard shortcuts (Ctrl+/)" : "Scorciatoie da tastiera (Ctrl+/)"}
          onClick={onOpenShortcuts}
        >
          <Keyboard size={14} />
        </button>

        <button
          id="toggle-theme-btn"
          type="button"
          className="btn btn-ghost btn-icon"
          title={theme === "dark" ? "Nordic Light" : "Obsidian Dark"}
          onClick={onToggleTheme}
        >
          {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
        </button>

        {isTauri() && (
          <div className="win-controls">
            <button type="button" className="win-btn" onClick={() => handleWindowAction("min")} title="Minimize">
              <Minus size={13} />
            </button>
            <button type="button" className="win-btn" onClick={() => handleWindowAction("max")} title="Maximize">
              <Square size={11} />
            </button>
            <button type="button" className="win-btn close" onClick={() => handleWindowAction("close")} title="Close">
              <X size={13} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
