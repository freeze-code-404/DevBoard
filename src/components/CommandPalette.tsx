import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  FolderGit2,
  Radar,
  Smartphone,
  Wrench,
  TerminalSquare,
  Globe,
  KeyRound,
  StickyNote,
  HardDrive,
  Settings,
  Sun,
  Moon,
  ArrowRight,
  Keyboard,
  Layers,
  GitBranch,
  GitPullRequest,
  Rocket,
  CalendarCheck,
  Webhook,
} from "lucide-react";
import type { LaunchGroup, ModuleId, ProjectInfo, Snippet } from "../lib/types";
import type { ToolboxSubId } from "../lib/toolbox";
import type { ProjectSubTab } from "../modules/ProjectsView";
import { MODULE_LABELS } from "../lib/i18n";

interface PaletteItem {
  id: string;
  label: string;
  group: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  lang: string;
  theme: string;
  projects: ProjectInfo[];
  snippets: Snippet[];
  onClose: () => void;
  onNavigate: (m: ModuleId) => void;
  onOpenProject: (path: string) => void;
  onOpenProjectSubTab?: (tab: ProjectSubTab) => void;
  onOpenToolboxTool: (tool: ToolboxSubId) => void;
  onOpenSnippet: (id: string) => void;
  onToggleTheme: () => void;
  onToggleConsole: () => void;
  onOpenShortcuts: () => void;
  launchGroups: LaunchGroup[];
  onStartLaunchGroup: (id: string) => void;
  onOpenActivity: () => void;
  onOpenCatcher: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  lang,
  theme,
  projects,
  snippets,
  onClose,
  onNavigate,
  onOpenProject,
  onOpenProjectSubTab,
  onOpenToolboxTool,
  onOpenSnippet,
  onToggleTheme,
  onToggleConsole,
  onOpenShortcuts,
  launchGroups,
  onStartLaunchGroup,
  onOpenActivity,
  onOpenCatcher,
}) => {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelected(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const labels = MODULE_LABELS[lang] ?? MODULE_LABELS.it;
    const modItems: PaletteItem[] = [
      { id: "m-projects", label: labels.projects, group: "Modulo", hint: "Ctrl+1", icon: <FolderGit2 size={14} />, run: () => onNavigate("projects") },
      { id: "m-ports", label: labels.ports, group: "Modulo", hint: "Ctrl+2", icon: <Radar size={14} />, run: () => onNavigate("ports") },
      { id: "m-devices", label: labels.devices, group: "Modulo", hint: "Ctrl+3", icon: <Smartphone size={14} />, run: () => onNavigate("devices") },
      { id: "m-toolbox", label: labels.toolbox, group: "Modulo", hint: "Ctrl+4", icon: <Wrench size={14} />, run: () => onNavigate("toolbox") },
      { id: "m-commands", label: labels.commands, group: "Modulo", hint: "Ctrl+5", icon: <TerminalSquare size={14} />, run: () => onNavigate("commands") },
      { id: "m-http", label: labels.http, group: "Modulo", hint: "Ctrl+6", icon: <Globe size={14} />, run: () => onNavigate("http") },
      { id: "m-env", label: labels.env, group: "Modulo", hint: "Ctrl+7", icon: <KeyRound size={14} />, run: () => onNavigate("env") },
      { id: "m-scratchpad", label: labels.scratchpad, group: "Modulo", hint: "Ctrl+8", icon: <StickyNote size={14} />, run: () => onNavigate("scratchpad") },
      { id: "m-cleaner", label: labels.cleaner, group: "Modulo", hint: "Ctrl+9", icon: <HardDrive size={14} />, run: () => onNavigate("cleaner") },
      { id: "m-launch", label: labels.launch, group: "Modulo", hint: "Ctrl+0", icon: <Rocket size={14} />, run: () => onNavigate("launch") },
      { id: "m-settings", label: labels.settings, group: "Modulo", hint: "Ctrl+,", icon: <Settings size={14} />, run: () => onNavigate("settings") },
    ];

    const subTabActions: PaletteItem[] = onOpenProjectSubTab
      ? [
          {
            id: "ps-schematic",
            label: "Progetto: Schemi Architettura & Metriche",
            group: "Vista",
            icon: <Layers size={14} />,
            run: () => onOpenProjectSubTab("schematic"),
          },
          {
            id: "ps-git",
            label: "Progetto: Git Graph, Commit & Push",
            group: "Vista",
            icon: <GitBranch size={14} />,
            run: () => onOpenProjectSubTab("git"),
          },
          {
            id: "ps-prs",
            label: "Progetto: Centro Pull Requests",
            group: "Vista",
            icon: <GitPullRequest size={14} />,
            run: () => onOpenProjectSubTab("prs"),
          },
        ]
      : [];

    const toolList: [ToolboxSubId, string][] = [
      ["format", "JSON / YAML / TOML / XML Formatter & Tree"],
      ["sql", "SQL Formatter & Minifier"],
      ["jwt", "JWT Inspector & HS256 Signer"],
      ["encode", "Base64 / URL / HTML Encoder"],
      ["hash", "Hash SHA-256 / SHA-512 / MD5 / HMAC"],
      ["ids", "UUID v4 / v7 / ULID / NanoID / Secret Generator"],
      ["diff", "Text & JSON Diff"],
      ["regex", "Regex Tester, Capture Groups & Replace"],
      ["timestamp", "Unix Timestamp Converter"],
      ["cron", "Cron Expression Explainer (Local / UTC)"],
      ["convert", "Base Numeriche, Byte, chmod & Colori WCAG"],
    ];
    const tools: PaletteItem[] = toolList.map(([id, label]) => ({
      id: `t-${id}`,
      label,
      group: "Toolbox",
      icon: <Wrench size={14} />,
      run: () => onOpenToolboxTool(id),
    }));

    const projItems: PaletteItem[] = projects.map((p) => ({
      id: `p-${p.path}`,
      label: p.name,
      group: "Progetto",
      hint: p.git.is_repo ? p.git.branch : p.stacks[0],
      icon: <FolderGit2 size={14} />,
      run: () => onOpenProject(p.path),
    }));

    const snipItems: PaletteItem[] = snippets.slice(0, 20).map((s) => ({
      id: `s-${s.id}`,
      label: s.title,
      group: "Comando",
      hint: s.category,
      icon: <TerminalSquare size={14} />,
      run: () => onOpenSnippet(s.id),
    }));

    const actions: PaletteItem[] = [
      ...launchGroups.map((g) => ({
        id: `lg-${g.id}`,
        label: `Avvia gruppo: ${g.name}`,
        group: "Azione",
        icon: <Rocket size={14} />,
        run: () => onStartLaunchGroup(g.id),
      })),
      {
        id: "act-activity",
        label: "Diario attività: cosa ho fatto?",
        group: "Azione",
        icon: <CalendarCheck size={14} />,
        run: onOpenActivity,
      },
      {
        id: "act-catcher",
        label: "Webhook catcher & Mock server",
        group: "Azione",
        icon: <Webhook size={14} />,
        run: onOpenCatcher,
      },
      {
        id: "act-theme",
        label: theme === "dark" ? "Passa a tema Nordic Light" : "Passa a tema Obsidian Dark",
        group: "Azione",
        icon: theme === "dark" ? <Sun size={14} /> : <Moon size={14} />,
        run: onToggleTheme,
      },
      {
        id: "act-console",
        label: "Apri / Chiudi Console Output",
        group: "Azione",
        hint: "Ctrl+`",
        icon: <TerminalSquare size={14} />,
        run: onToggleConsole,
      },
      {
        id: "act-shortcuts",
        label: "Mostra scorciatoie da tastiera",
        group: "Azione",
        hint: "Ctrl+/",
        icon: <Keyboard size={14} />,
        run: onOpenShortcuts,
      },
    ];

    return [...modItems, ...subTabActions, ...actions, ...projItems, ...tools, ...snipItems];
  }, [lang, theme, projects, snippets, launchGroups, onStartLaunchGroup, onOpenActivity, onOpenCatcher, onNavigate, onOpenProject, onOpenProjectSubTab, onOpenToolboxTool, onOpenSnippet, onToggleTheme, onToggleConsole, onOpenShortcuts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 18);
    return items
      .filter(
        (i) =>
          i.label.toLowerCase().includes(q) ||
          i.group.toLowerCase().includes(q) ||
          (i.hint?.toLowerCase().includes(q) ?? false)
      )
      .slice(0, 24);
  }, [items, query]);

  useEffect(() => {
    setSelected(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelected((s) => (s + 1) % Math.max(1, filtered.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((s) => (s - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length));
    } else if (e.key === "Enter" && filtered[selected]) {
      e.preventDefault();
      filtered[selected].run();
      onClose();
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="palette-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="palette-input-wrap">
          <Search size={16} style={{ color: "var(--text-muted)" }} />
          <input
            ref={inputRef}
            id="command-palette-input"
            className="palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              lang === "en"
                ? "Type a module, project, tool, or command…"
                : "Scrivi un modulo, progetto, tool o comando…"
            }
          />
          <span className="kbd">Esc</span>
        </div>

        <div className="palette-list">
          {filtered.length === 0 ? (
            <div style={{ padding: "22px 14px", textAlign: "center", color: "var(--text-muted)" }}>
              Nessun risultato per “{query}”
            </div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={`palette-item ${idx === selected ? "selected" : ""}`}
                onMouseEnter={() => setSelected(idx)}
                onClick={() => {
                  item.run();
                  onClose();
                }}
              >
                <span className="palette-item-left truncate">
                  <span style={{ color: "var(--text-muted)", display: "grid" }}>{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                  <span className="badge">{item.group}</span>
                </span>
                <span className="row" style={{ gap: 6, flexShrink: 0 }}>
                  {item.hint && <span className="kbd">{item.hint}</span>}
                  {idx === selected && <ArrowRight size={12} style={{ color: "var(--accent)" }} />}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
