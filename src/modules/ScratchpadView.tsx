import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Plus,
  Trash2,
  Pin,
  Copy,
  Eye,
  Edit3,
  ClipboardCheck,
  ClipboardX,
  RefreshCw,
  ArrowUpRight,
} from "lucide-react";
import type { ClipboardEntry, ScratchpadTab } from "../lib/types";
import { detectSmartClipboard, type ToolboxSubId } from "../lib/toolbox";
import { backend, copyText, formatRelativeTime } from "../lib/backend";

interface ScratchpadViewProps {
  tabs: ScratchpadTab[];
  clipboardHistory: ClipboardEntry[];
  clipboardPaused: boolean;
  onSaveTabs: (tabs: ScratchpadTab[]) => Promise<void>;
  onRefreshClipboard: () => void;
  onToggleClipboardPause: () => void;
  onClipboardUpdate: (items: ClipboardEntry[]) => void;
  onSendToToolbox?: (subTool: ToolboxSubId, payload: string) => void;
  onSendToHttp?: (curl: string) => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

function renderSimpleMarkdown(md: string): string {
  const esc = md.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc
    .replace(/^### (.+)$/gm, "<h3>$1</h3>")
    .replace(/^## (.+)$/gm, "<h2>$1</h2>")
    .replace(/^# (.+)$/gm, "<h1>$1</h1>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/^- \[ \] (.+)$/gm, "<div>☐ $1</div>")
    .replace(/^- \[x\] (.+)$/gm, "<div>☑ $1</div>")
    .replace(/^- (.+)$/gm, "<div>• $1</div>")
    .replace(/\n/g, "<br/>");
}

export const ScratchpadView: React.FC<ScratchpadViewProps> = ({
  tabs,
  clipboardHistory,
  clipboardPaused,
  onSaveTabs,
  onRefreshClipboard,
  onToggleClipboardPause,
  onClipboardUpdate,
  onSendToToolbox,
  onSendToHttp,
  onToast,
}) => {
  const [localTabs, setLocalTabs] = useState<ScratchpadTab[]>(tabs);
  const [activeId, setActiveId] = useState(tabs[0]?.id ?? "");
  const [preview, setPreview] = useState(false);
  const [clipFilter, setClipFilter] = useState("all");
  const saveTimer = useRef<number | null>(null);
  const pendingSave = useRef<(() => void) | null>(null);

  useEffect(() => {
    setLocalTabs(tabs);
  }, [tabs]);

  useEffect(() => {
    // Leaving the module right after typing must not lose the last words: write them now.
    const flush = () => pendingSave.current?.();
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      flush();
    };
  }, []);

  const active = localTabs.find((t) => t.id === activeId) ?? localTabs[0] ?? null;

  useEffect(() => {
    if (!activeId && localTabs[0]) setActiveId(localTabs[0].id);
  }, [localTabs.length]);

  const scheduleSave = (nextTabs: ScratchpadTab[]) => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    pendingSave.current = () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      pendingSave.current = null;
      onSaveTabs(nextTabs);
    };
    saveTimer.current = window.setTimeout(() => pendingSave.current?.(), 350);
  };

  const updateActive = (patch: Partial<ScratchpadTab>) => {
    if (!active) return;
    const next = localTabs.map((t) =>
      t.id === active.id ? { ...t, ...patch, updated_at: Math.floor(Date.now() / 1000) } : t
    );
    setLocalTabs(next);
    scheduleSave(next);
  };

  const addTab = () => {
    const newTab: ScratchpadTab = {
      id: crypto.randomUUID(),
      title: `note-${localTabs.length + 1}.md`,
      content: "",
      mode: "markdown",
      updated_at: Math.floor(Date.now() / 1000),
    };
    const next = [...localTabs, newTab];
    setLocalTabs(next);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    pendingSave.current = null;
    onSaveTabs(next);
    setActiveId(newTab.id);
  };

  const closeTab = (id: string) => {
    if (localTabs.length <= 1) return;
    const next = localTabs.filter((t) => t.id !== id);
    setLocalTabs(next);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    pendingSave.current = null;
    onSaveTabs(next);
    if (activeId === id) setActiveId(next[0].id);
  };

  const handleRouteClip = (entry: ClipboardEntry) => {
    const smart = detectSmartClipboard(entry.content);
    if (smart?.kind === "curl" && onSendToHttp) {
      onSendToHttp(entry.content);
      return;
    }
    if (onSendToToolbox) {
      if (smart?.subTool) {
        onSendToToolbox(smart.subTool, entry.content);
      } else if (entry.kind === "jwt") {
        onSendToToolbox("jwt", entry.content);
      } else if (entry.kind === "json") {
        onSendToToolbox("format", entry.content);
      } else {
        onSendToToolbox("encode", entry.content);
      }
    }
  };

  const filteredClip = useMemo(() => {
    if (clipFilter === "all") return clipboardHistory;
    if (clipFilter === "pinned") return clipboardHistory.filter((c) => c.pinned);
    return clipboardHistory.filter((c) => c.kind === clipFilter);
  }, [clipboardHistory, clipFilter]);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 330px", width: "100%", height: "100%", minWidth: 0, minHeight: 0 }}>
      {/* Multi-tab Scratchpad */}
      <main className="detail-pane" style={{ borderRight: "1px solid var(--border-subtle)" }}>
        <div className="tabs" style={{ justifyContent: "space-between", paddingRight: 10 }}>
          <div className="row" style={{ gap: 2, overflowX: "auto" }}>
            {localTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`tab-btn ${active?.id === t.id ? "active" : ""}`}
                onClick={() => setActiveId(t.id)}
              >
                <span className="mono" style={{ fontSize: 11.5 }}>{t.title}</span>
                {localTabs.length > 1 && (
                  <span
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(t.id);
                    }}
                    style={{ opacity: 0.5, marginLeft: 4 }}
                  >
                    ×
                  </span>
                )}
              </button>
            ))}
            <button type="button" className="btn btn-ghost btn-icon sm" onClick={addTab} title="Nuova scheda">
              <Plus size={13} />
            </button>
          </div>
          {active && (
            <div className="row" style={{ gap: 4 }}>
              <select
                className="select select-sm"
                value={active.mode}
                onChange={(e) => updateActive({ mode: e.target.value })}
              >
                <option value="markdown">Markdown</option>
                <option value="json">JSON</option>
                <option value="sql">SQL</option>
                <option value="text">Text</option>
              </select>
              {active.mode === "markdown" && (
                <button type="button" className="btn btn-sm" onClick={() => setPreview((p) => !p)}>
                  {preview ? <Edit3 size={12} /> : <Eye size={12} />}
                  {preview ? "Editor" : "Preview"}
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-icon sm"
                onClick={() => {
                  copyText(active.content);
                  onToast("success", "Nota copiata.");
                }}
              >
                <Copy size={12} />
              </button>
            </div>
          )}
        </div>

        {active && (
          <div style={{ flex: 1, padding: 14, minHeight: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            <input
              className="input input-sm mono"
              style={{ width: 220 }}
              value={active.title}
              onChange={(e) => updateActive({ title: e.target.value })}
            />
            {preview && active.mode === "markdown" ? (
              <div
                className="md-preview"
                style={{ flex: 1 }}
                dangerouslySetInnerHTML={{ __html: renderSimpleMarkdown(active.content) }}
              />
            ) : (
              <textarea
                id="scratchpad-editor"
                className="code-editor"
                style={{ flex: 1 }}
                value={active.content}
                onChange={(e) => updateActive({ content: e.target.value })}
                placeholder="Scrivi o incolla note, stack trace, query SQL…"
              />
            )}
          </div>
        )}
      </main>

      {/* Clipboard History Sidebar */}
      <aside className="explorer-pane" style={{ borderRight: "none" }}>
        <div className="pane-header">
          <span className="pane-title">Appunti ({filteredClip.length})</span>
          <div className="row" style={{ gap: 2 }}>
            <button
              type="button"
              className="btn btn-ghost btn-icon sm"
              title={clipboardPaused ? "Riprendi cattura" : "Pausa Incognito"}
              onClick={onToggleClipboardPause}
            >
              {clipboardPaused ? <ClipboardX size={13} style={{ color: "var(--warning)" }} /> : <ClipboardCheck size={13} style={{ color: "var(--success)" }} />}
            </button>
            <button type="button" className="btn btn-ghost btn-icon sm" onClick={onRefreshClipboard} title="Leggi appunti ora">
              <RefreshCw size={12} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon sm"
              title="Svuota non fissati"
              onClick={async () => {
                const items = await backend.clipboardAction("clear");
                onClipboardUpdate(items);
              }}
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>

        <div style={{ padding: "8px 10px", borderBottom: "1px solid var(--border-subtle)" }}>
          <div className="chip-row">
            {["all", "pinned", "json", "jwt", "url", "code"].map((k) => (
              <button key={k} type="button" className={`chip ${clipFilter === k ? "active" : ""}`} onClick={() => setClipFilter(k)}>
                {k}
              </button>
            ))}
          </div>
        </div>

        <div className="pane-scroll">
          {filteredClip.length === 0 ? (
            <div style={{ padding: 14, color: "var(--text-muted)", fontSize: 12 }}>
              Nessun elemento salvato negli appunti locali.
            </div>
          ) : (
            filteredClip.map((entry) => (
              <div key={entry.id} className="list-item" style={{ cursor: "default" }}>
                <div className="list-item-row">
                  <span className="badge">{entry.kind}</span>
                  <div className="row" style={{ gap: 2 }}>
                    <span style={{ fontSize: 10, color: "var(--text-muted)" }}>{formatRelativeTime(entry.created_at)}</span>
                    {(onSendToToolbox || onSendToHttp) && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon sm"
                        title="Apri in Toolbox / HTTP"
                        onClick={() => handleRouteClip(entry)}
                      >
                        <ArrowUpRight size={11} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon sm"
                      onClick={async () => {
                        onClipboardUpdate(await backend.clipboardAction("pin", { id: entry.id }));
                      }}
                    >
                      <Pin size={11} style={{ color: entry.pinned ? "var(--accent)" : undefined }} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon sm"
                      onClick={() => {
                        copyText(entry.content);
                        onToast("success", "Ricopiato!");
                      }}
                    >
                      <Copy size={11} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon sm"
                      onClick={async () => {
                        onClipboardUpdate(await backend.clipboardAction("delete", { id: entry.id }));
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
                <div className="mono" style={{ fontSize: 11, color: "var(--text-secondary)", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                  {entry.content}
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
};
