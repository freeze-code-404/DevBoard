import React, { useMemo, useState } from "react";
import {
  Search,
  FolderPlus,
  RefreshCw,
  GitBranch,
  Pin,
  Play,
  Terminal,
  Code2,
  FolderOpen,
  KeyRound,
  Plus,
  Trash2,
  ExternalLink,
  Link as LinkIcon,
  Save,
  Smartphone,
} from "lucide-react";
import type { ProjectInfo, ProjectMeta, RunPreset } from "../lib/types";
import { backend, formatRelativeTime } from "../lib/backend";

interface ProjectsViewProps {
  projects: ProjectInfo[];
  selectedPath: string | null;
  onSelectPath: (path: string) => void;
  onRefresh: () => void;
  onAddRoot: () => void;
  onAddProjectFolder: () => void;
  onRunTask: (label: string, command: string, cwd: string) => void;
  onOpenEnv: (projectPath: string) => void;
  onDeployFolder: (projectPath: string) => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  selectedPath,
  onSelectPath,
  onRefresh,
  onAddRoot,
  onAddProjectFolder,
  onRunTask,
  onOpenEnv,
  onDeployFolder,
  onToast,
}) => {
  const [query, setQuery] = useState("");
  const [filterDirty, setFilterDirty] = useState(false);
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({});
  const [newPresetName, setNewPresetName] = useState("");
  const [newPresetCmd, setNewPresetCmd] = useState("");
  const [newBmLabel, setNewBmLabel] = useState("");
  const [newBmUrl, setNewBmUrl] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (filterDirty && p.git.dirty_count + p.git.untracked_count === 0) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.path.toLowerCase().includes(q) ||
        p.stacks.some((s) => s.toLowerCase().includes(q)) ||
        p.git.branch.toLowerCase().includes(q)
      );
    });
  }, [projects, query, filterDirty]);

  const active =
    projects.find((p) => p.path === selectedPath) ?? filtered[0] ?? projects[0] ?? null;

  const saveMeta = async (p: ProjectInfo, patch: Partial<ProjectMeta>) => {
    const meta: ProjectMeta = {
      pinned: patch.pinned ?? p.pinned,
      note: patch.note ?? (noteDraft[p.path] ?? p.note),
      bookmarks: patch.bookmarks ?? p.bookmarks,
      custom_presets: patch.custom_presets ?? p.custom_presets,
      last_opened_at: patch.last_opened_at ?? Math.floor(Date.now() / 1000),
    };
    try {
      await backend.saveProjectMeta(p.path, meta);
      onRefresh();
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleOpenIde = async (p: ProjectInfo) => {
    try {
      await backend.openInIde(p.path);
      await saveMeta(p, { last_opened_at: Math.floor(Date.now() / 1000) });
      onToast("success", `Aperto ${p.name} nell'IDE.`);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleOpenTerm = async (p: ProjectInfo) => {
    try {
      await backend.openInTerminal(p.path);
      onToast("success", `Terminale aperto su ${p.name}.`);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleOpenExplorer = async (p: ProjectInfo) => {
    try {
      await backend.openInExplorer(p.path);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleAddPreset = async (p: ProjectInfo) => {
    if (!newPresetName.trim() || !newPresetCmd.trim()) return;
    const preset: RunPreset = {
      id: crypto.randomUUID(),
      name: newPresetName.trim(),
      command: newPresetCmd.trim(),
    };
    await saveMeta(p, { custom_presets: [...p.custom_presets, preset] });
    setNewPresetName("");
    setNewPresetCmd("");
    onToast("success", "Preset di avvio salvato.");
  };

  const handleAddBookmark = async (p: ProjectInfo) => {
    if (!newBmLabel.trim() || !newBmUrl.trim()) return;
    const bm = {
      id: crypto.randomUUID(),
      label: newBmLabel.trim(),
      url: newBmUrl.trim(),
    };
    await saveMeta(p, { bookmarks: [...p.bookmarks, bm] });
    setNewBmLabel("");
    setNewBmUrl("");
    onToast("success", "Bookmark salvato.");
  };

  return (
    <div className="split-view wide-left">
      {/* Left Project Explorer */}
      <aside className="explorer-pane">
        <div className="pane-header">
          <span className="pane-title">Workspace ({filtered.length})</span>
          <div className="row" style={{ gap: 2 }}>
            <button type="button" className="btn btn-ghost btn-icon sm" onClick={onAddProjectFolder} title="Aggiungi singolo progetto">
              <Plus size={13} />
            </button>
            <button type="button" className="btn btn-ghost btn-icon sm" onClick={onAddRoot} title="Aggiungi cartella root da scansionare">
              <FolderPlus size={13} />
            </button>
            <button type="button" className="btn btn-ghost btn-icon sm" onClick={onRefresh} title="Aggiorna scansione">
              <RefreshCw size={12} />
            </button>
          </div>
        </div>

        <div style={{ padding: "8px 10px", borderBottom: "1px solid var(--border-subtle)" }} className="col">
          <div className="search-box">
            <Search size={13} />
            <input
              id="projects-search"
              className="input input-sm"
              placeholder="Filtra per nome, stack o branch…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="chip-row">
            <button type="button" className={`chip ${!filterDirty ? "active" : ""}`} onClick={() => setFilterDirty(false)}>
              Tutti
            </button>
            <button type="button" className={`chip ${filterDirty ? "active" : ""}`} onClick={() => setFilterDirty(true)}>
              Solo dirty
            </button>
          </div>
        </div>

        <div className="pane-scroll">
          {filtered.length === 0 ? (
            <div style={{ padding: 18, color: "var(--text-muted)", fontSize: 12 }}>
              Nessun progetto trovato. Aggiungi una cartella root o un progetto singolo.
            </div>
          ) : (
            filtered.map((p) => {
              const dirty = p.git.dirty_count + p.git.untracked_count;
              return (
                <button
                  key={p.path}
                  type="button"
                  className={`list-item ${active?.path === p.path ? "active" : ""}`}
                  onClick={() => onSelectPath(p.path)}
                >
                  <div className="list-item-row">
                    <span className="row truncate" style={{ gap: 6, minWidth: 0, fontWeight: 600 }}>
                      {p.pinned && <Pin size={11} style={{ color: "var(--accent)", flexShrink: 0 }} />}
                      <span className="truncate">{p.name}</span>
                    </span>
                    {dirty > 0 && (
                      <span className="badge badge-warning tabular" title="File non committati">
                        {dirty}
                      </span>
                    )}
                  </div>
                  <div className="list-item-row" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                    <span className="row truncate" style={{ gap: 4 }}>
                      {p.git.is_repo && (
                        <>
                          <GitBranch size={10} />
                          <span className="mono truncate">{p.git.branch || "HEAD"}</span>
                        </>
                      )}
                    </span>
                    <span className="truncate">{p.stacks.slice(0, 2).join(" · ")}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Project Workbench */}
      <main className="detail-pane">
        {!active ? (
          <div className="empty-state">
            <FolderPlus size={28} />
            <h3>Configura la tua Workspace</h3>
            <p>
              Aggiungi una cartella contenente i tuoi progetti per vedere stato Git, note rapide e comandi di avvio in un click.
            </p>
            <div className="row">
              <button type="button" className="btn btn-primary" onClick={onAddRoot}>
                <FolderPlus size={14} /> Aggiungi cartella root
              </button>
              <button type="button" className="btn" onClick={onAddProjectFolder}>
                <Plus size={14} /> Aggiungi progetto
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="detail-header" style={{ flexWrap: "wrap" }}>
              <div style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 8 }}>
                  <h1 style={{ margin: 0, fontSize: 17, fontWeight: 600, letterSpacing: "-0.02em" }}>
                    {active.name}
                  </h1>
                  {active.stacks.map((s) => (
                    <span key={s} className="badge badge-accent">
                      {s}
                    </span>
                  ))}
                </div>
                <div className="mono truncate" style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                  {active.path}
                </div>
              </div>

              <div className="row-wrap">
                <button
                  type="button"
                  className={`btn btn-sm ${active.pinned ? "btn-primary" : ""}`}
                  onClick={() => saveMeta(active, { pinned: !active.pinned })}
                  title="Fissa in alto"
                >
                  <Pin size={12} /> {active.pinned ? "Fissato" : "Fissa"}
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => handleOpenIde(active)}>
                  <Code2 size={12} /> Apri IDE
                </button>
                <button type="button" className="btn btn-sm" onClick={() => handleOpenTerm(active)}>
                  <Terminal size={12} /> Terminale
                </button>
                <button type="button" className="btn btn-sm" onClick={() => handleOpenExplorer(active)}>
                  <FolderOpen size={12} /> Cartella
                </button>
                {active.has_env && (
                  <button type="button" className="btn btn-sm" onClick={() => onOpenEnv(active.path)}>
                    <KeyRound size={12} /> .env
                  </button>
                )}
                {(active.stacks.includes("Android") || active.stacks.includes("Flutter")) && (
                  <button type="button" className="btn btn-sm" onClick={() => onDeployFolder(active.path)}>
                    <Smartphone size={12} /> Deploy USB
                  </button>
                )}
              </div>
            </div>

            <div className="detail-scroll col" style={{ gap: 16 }}>
              {/* Git Status Strip */}
              {active.git.is_repo && (
                <div className="git-strip">
                  <span className="row" style={{ gap: 5, fontWeight: 600 }}>
                    <GitBranch size={13} style={{ color: "var(--accent)" }} />
                    <span className="mono">{active.git.branch || "detached"}</span>
                  </span>
                  {active.git.dirty_count + active.git.untracked_count === 0 ? (
                    <span className="badge badge-success">Clean</span>
                  ) : (
                    <>
                      {active.git.dirty_count > 0 && (
                        <span className="badge badge-warning">{active.git.dirty_count} modificati</span>
                      )}
                      {active.git.untracked_count > 0 && (
                        <span className="badge badge-info">{active.git.untracked_count} untracked</span>
                      )}
                    </>
                  )}
                  {active.git.ahead > 0 && <span className="badge badge-accent">↑ {active.git.ahead}</span>}
                  {active.git.behind > 0 && <span className="badge badge-warning">↓ {active.git.behind}</span>}
                  {active.git.stash_count > 0 && <span className="badge">{active.git.stash_count} stash</span>}
                  {active.git.last_commit_hash && (
                    <span className="truncate" style={{ color: "var(--text-secondary)", marginLeft: "auto", fontSize: 11.5 }}>
                      <span className="mono" style={{ color: "var(--text-muted)" }}>{active.git.last_commit_hash}</span>{" "}
                      {active.git.last_commit_msg}{" "}
                      <span style={{ color: "var(--text-muted)" }}>
                        · {formatRelativeTime(active.git.last_commit_time)}
                      </span>
                    </span>
                  )}
                </div>
              )}

              <div className="grid-2" style={{ alignItems: "stretch" }}>
                {/* Where I Left Off Note */}
                <div className="panel col">
                  <div className="section-label" style={{ marginBottom: 0 }}>
                    <span>Dove avevo lasciato</span>
                    <button
                      id="save-project-note-btn"
                      type="button"
                      className="btn btn-sm"
                      onClick={async () => {
                        await saveMeta(active, { note: noteDraft[active.path] ?? active.note });
                        onToast("success", "Nota progetto salvata.");
                      }}
                    >
                      <Save size={11} /> Salva
                    </button>
                  </div>
                  <textarea
                    id="project-note-input"
                    className="textarea"
                    style={{ minHeight: 110, flex: 1 }}
                    placeholder="Annota qui il prossimo step, il bug su cui eri fermo o il branch di riferimento…"
                    value={noteDraft[active.path] ?? active.note}
                    onChange={(e) =>
                      setNoteDraft((prev) => ({ ...prev, [active.path]: e.target.value }))
                    }
                  />
                </div>

                {/* Bookmarks */}
                <div className="panel col" style={{ justifyContent: "space-between" }}>
                  <div className="col" style={{ gap: 8 }}>
                    <div className="section-label" style={{ marginBottom: 0 }}>
                      <span>Link & Bookmark Rapidi</span>
                    </div>
                  <div className="col" style={{ gap: 5 }}>
                    {active.bookmarks.length === 0 && (
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        Salva URL di staging, docs API, pannelli admin o repository.
                      </div>
                    )}
                    {active.bookmarks.map((bm) => (
                      <div key={bm.id} className="row-between" style={{ padding: "5px 8px", background: "var(--bg-input)", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)" }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm truncate"
                          style={{ padding: 0, height: "auto" }}
                          onClick={() => backend.openExternalUrl(bm.url).catch((e) => onToast("error", String(e)))}
                        >
                          <LinkIcon size={11} />
                          <span>{bm.label}</span>
                          <ExternalLink size={10} style={{ opacity: 0.6 }} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon sm"
                          onClick={() =>
                            saveMeta(active, {
                              bookmarks: active.bookmarks.filter((x) => x.id !== bm.id),
                            })
                          }
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                  </div>
                  <div className="row" style={{ marginTop: 4 }}>
                    <input
                      className="input input-sm"
                      style={{ width: 120 }}
                      placeholder="Etichetta"
                      value={newBmLabel}
                      onChange={(e) => setNewBmLabel(e.target.value)}
                    />
                    <input
                      className="input input-sm mono"
                      style={{ flex: 1 }}
                      placeholder="https://…"
                      value={newBmUrl}
                      onChange={(e) => setNewBmUrl(e.target.value)}
                    />
                    <button type="button" className="btn btn-sm" onClick={() => handleAddBookmark(active)}>
                      <Plus size={12} />
                    </button>
                  </div>
                </div>
              </div>

              {/* Run Presets & Auto-Discovered Scripts */}
              <div className="panel-tight">
                <div className="pane-header">
                  <span className="pane-title">Run Presets & Script Rilevati</span>
                </div>
                {active.custom_presets.map((pr) => (
                  <div key={pr.id} className="script-row">
                    <div style={{ minWidth: 0 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <strong style={{ fontSize: 12 }}>{pr.name}</strong>
                        <span className="badge badge-accent">Custom</span>
                      </div>
                      <div className="mono truncate" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        {pr.command}
                      </div>
                    </div>
                    <div className="row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => onRunTask(`${active.name}: ${pr.name}`, pr.command, active.path)}
                      >
                        <Play size={11} /> Run
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon sm"
                        onClick={() =>
                          saveMeta(active, {
                            custom_presets: active.custom_presets.filter((x) => x.id !== pr.id),
                          })
                        }
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}

                {active.scripts.map((sc) => (
                  <div key={`${sc.source}-${sc.name}`} className="script-row">
                    <div style={{ minWidth: 0 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <span style={{ fontWeight: 500 }}>{sc.name}</span>
                        <span className="badge">{sc.source}</span>
                      </div>
                      <div className="mono truncate" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        {sc.command}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onRunTask(`${active.name}: ${sc.name}`, sc.command, active.path)}
                    >
                      <Play size={11} /> Run
                    </button>
                  </div>
                ))}

                <div className="script-row" style={{ background: "var(--bg-sidebar)" }}>
                  <input
                    className="input input-sm"
                    style={{ width: 140 }}
                    placeholder="Nome preset"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                  />
                  <input
                    className="input input-sm mono"
                    style={{ flex: 1 }}
                    placeholder="es. docker compose up -d"
                    value={newPresetCmd}
                    onChange={(e) => setNewPresetCmd(e.target.value)}
                  />
                  <button type="button" className="btn btn-sm" onClick={() => handleAddPreset(active)}>
                    <Plus size={12} /> Aggiungi
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
};
