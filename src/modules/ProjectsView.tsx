import React, { useEffect, useMemo, useState } from "react";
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
  ChevronDown,
  ChevronRight,
  GitCommitHorizontal,
  Download,
  Archive,
  Copy,
  Layers,
  GitPullRequest,
  LayoutGrid,
} from "lucide-react";
import type { GitDetails, ProjectInfo, ProjectMeta, RunPreset } from "../lib/types";
import { backend, copyText, formatRelativeTime } from "../lib/backend";
import { ProjectSchematic } from "../components/ProjectSchematic";
import { GitGraphPanel } from "../components/GitGraphPanel";
import { PullRequestsPanel } from "../components/PullRequestsPanel";

export type ProjectSubTab = "overview" | "schematic" | "git" | "prs";

interface ProjectsViewProps {
  projects: ProjectInfo[];
  manualProjects: string[];
  selectedPath: string | null;
  initialSubTab?: ProjectSubTab | null;
  onConsumeSubTab?: () => void;
  onSelectPath: (path: string) => void;
  onRefresh: () => void;
  onAddRoot: () => void;
  onAddProjectFolder: () => void;
  onRemoveManualProject: (path: string) => void;
  onRunTask: (label: string, command: string, cwd: string) => void;
  onOpenEnv: (projectPath: string) => void;
  onDeployFolder: (projectPath: string) => void;
  onOpenSettings?: () => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  manualProjects,
  selectedPath,
  initialSubTab,
  onConsumeSubTab,
  onSelectPath,
  onRefresh,
  onAddRoot,
  onAddProjectFolder,
  onRemoveManualProject,
  onRunTask,
  onOpenEnv,
  onDeployFolder,
  onOpenSettings,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<ProjectSubTab>("overview");
  const [query, setQuery] = useState("");
  const [filterDirty, setFilterDirty] = useState(false);
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({});
  const [newPresetName, setNewPresetName] = useState("");
  const [newPresetCmd, setNewPresetCmd] = useState("");
  const [newBmLabel, setNewBmLabel] = useState("");
  const [newBmUrl, setNewBmUrl] = useState("");

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
      onConsumeSubTab?.();
    }
  }, [initialSubTab]);

  // Live Git Inspector state
  const [gitOpen, setGitOpen] = useState(false);
  const [gitDetails, setGitDetails] = useState<GitDetails | null>(null);
  const [gitLoading, setGitLoading] = useState(false);
  const [gitBusyAction, setGitBusyAction] = useState<string | null>(null);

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

  const isManualActive = active ? manualProjects.includes(active.path) : false;

  const loadGitDetails = async (path: string) => {
    setGitLoading(true);
    try {
      const details = await backend.getGitDetails(path);
      setGitDetails(details);
    } catch (e) {
      setGitDetails(null);
      onToast("error", String(e));
    } finally {
      setGitLoading(false);
    }
  };

  useEffect(() => {
    setGitDetails(null);
    if (gitOpen && active?.git.is_repo) {
      loadGitDetails(active.path);
    }
  }, [active?.path, gitOpen]);

  const handleGitAction = async (
    action: "fetch" | "pull" | "stash" | "stash_pop" | "checkout",
    arg?: string
  ) => {
    if (!active) return;
    setGitBusyAction(action);
    try {
      const msg = await backend.gitQuickAction(active.path, action, arg);
      onToast("success", msg.split("\n")[0] || `git ${action} completato.`);
      onRefresh();
      await loadGitDetails(active.path);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setGitBusyAction(null);
    }
  };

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

  const currentNoteVal = active ? noteDraft[active.path] ?? active.note : "";
  const noteUnsaved = active ? noteDraft[active.path] !== undefined && noteDraft[active.path] !== active.note : false;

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
                {(active.stacks.includes("Android") ||
                  active.stacks.includes("Flutter") ||
                  active.stacks.includes("Node.js")) && (
                  <button type="button" className="btn btn-sm" onClick={() => onDeployFolder(active.path)}>
                    <Smartphone size={12} /> Deploy USB
                  </button>
                )}
                {isManualActive && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon sm"
                    title="Rimuovi progetto aggiunto manualmente"
                    onClick={() => onRemoveManualProject(active.path)}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            </div>

            <div className="tabs">
              <button
                id="proj-tab-overview"
                type="button"
                className={`tab-btn ${subTab === "overview" ? "active" : ""}`}
                onClick={() => setSubTab("overview")}
              >
                <LayoutGrid size={13} /> Panoramica
              </button>
              <button
                id="proj-tab-schematic"
                type="button"
                className={`tab-btn ${subTab === "schematic" ? "active" : ""}`}
                onClick={() => setSubTab("schematic")}
              >
                <Layers size={13} /> Schemi & Metriche
              </button>
              {active.git.is_repo && (
                <>
                  <button
                    id="proj-tab-git"
                    type="button"
                    className={`tab-btn ${subTab === "git" ? "active" : ""}`}
                    onClick={() => setSubTab("git")}
                  >
                    <GitBranch size={13} /> Git, Commit & Push
                    {active.git.dirty_count + active.git.untracked_count > 0 && (
                      <span className="badge badge-warning" style={{ marginLeft: 2, padding: "0 5px", fontSize: 10 }}>
                        {active.git.dirty_count + active.git.untracked_count}
                      </span>
                    )}
                    {active.git.ahead > 0 && (
                      <span className="badge badge-accent" style={{ marginLeft: 2, padding: "0 5px", fontSize: 10 }}>
                        ↑{active.git.ahead}
                      </span>
                    )}
                  </button>
                  <button
                    id="proj-tab-prs"
                    type="button"
                    className={`tab-btn ${subTab === "prs" ? "active" : ""}`}
                    onClick={() => setSubTab("prs")}
                  >
                    <GitPullRequest size={13} /> Pull Requests
                  </button>
                </>
              )}
            </div>

            <div className="detail-scroll col" style={{ gap: 16 }}>
              {subTab === "schematic" ? (
                <ProjectSchematic
                  projectPath={active.path}
                  projectName={active.name}
                  onToast={onToast}
                />
              ) : subTab === "git" && active.git.is_repo ? (
                <GitGraphPanel
                  projectPath={active.path}
                  onRepoChanged={onRefresh}
                  onToast={onToast}
                />
              ) : subTab === "prs" && active.git.is_repo ? (
                <PullRequestsPanel
                  projectPath={active.path}
                  onRepoChanged={onRefresh}
                  onOpenSettings={() => onOpenSettings?.()}
                  onToast={onToast}
                />
              ) : (
              <>
              {/* Git Status Strip + Expandable Live Git Inspector */}
              {active.git.is_repo && (
                <div className="panel-tight">
                  <div className="git-strip" style={{ border: "none", borderRadius: 0 }}>
                    <button
                      id="toggle-git-inspector"
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: "0 4px", height: 22 }}
                      onClick={() => setGitOpen((o) => !o)}
                      title="Apri/Chiudi Git Inspector"
                    >
                      {gitOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <GitBranch size={13} style={{ color: "var(--accent)" }} />
                      <span className="mono" style={{ fontWeight: 600 }}>
                        {active.git.branch || "detached"}
                      </span>
                    </button>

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

                  {gitOpen && (
                    <div className="git-inspector-body">
                      <div className="row-wrap" style={{ justifyContent: "space-between", paddingBottom: 10, borderBottom: "1px solid var(--border-subtle)" }}>
                        <div className="row-wrap">
                          <select
                            className="select select-sm mono"
                            disabled={gitLoading || !!gitBusyAction || !gitDetails?.branches.length}
                            value={gitDetails?.branch ?? active.git.branch}
                            onChange={(e) => handleGitAction("checkout", e.target.value)}
                            title="Cambia branch locale"
                          >
                            {(gitDetails?.branches ?? [active.git.branch]).map((b) => (
                              <option key={b} value={b}>
                                {b}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={!!gitBusyAction}
                            onClick={() => handleGitAction("fetch")}
                          >
                            <RefreshCw size={11} /> {gitBusyAction === "fetch" ? "Fetch…" : "Fetch"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={!!gitBusyAction}
                            onClick={() => handleGitAction("pull")}
                          >
                            <Download size={11} /> {gitBusyAction === "pull" ? "Pull…" : "Pull (ff)"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={!!gitBusyAction}
                            onClick={() => handleGitAction("stash")}
                          >
                            <Archive size={11} /> Stash
                          </button>
                          {active.git.stash_count > 0 && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={!!gitBusyAction}
                              onClick={() => handleGitAction("stash_pop")}
                            >
                              Stash Pop
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              copyText(active.git.branch);
                              onToast("success", `Branch "${active.git.branch}" copiato.`);
                            }}
                          >
                            <Copy size={11} /> Branch
                          </button>
                        </div>
                        {gitDetails?.remote_url && (
                          <span className="mono truncate" style={{ fontSize: 10.5, color: "var(--text-muted)", maxWidth: 260 }}>
                            {gitDetails.remote_url}
                          </span>
                        )}
                      </div>

                      {gitLoading && !gitDetails ? (
                        <div style={{ padding: "10px 0", fontSize: 12, color: "var(--text-muted)" }}>
                          Lettura dettagli repository…
                        </div>
                      ) : gitDetails ? (
                        <div className="grid-2" style={{ marginTop: 10, alignItems: "start" }}>
                          <div className="col" style={{ gap: 6 }}>
                            <span className="pane-title">
                              File modificati ({gitDetails.changes.length})
                            </span>
                            {gitDetails.changes.length === 0 ? (
                              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                                Working tree pulito — nessuna modifica locale.
                              </div>
                            ) : (
                              <div className="git-list">
                                {gitDetails.changes.map((c, idx) => (
                                  <div key={`${c.path}-${idx}`} className="git-file-row">
                                    <span
                                      className={`badge mono ${
                                        c.status.includes("?")
                                          ? "badge-info"
                                          : c.status.includes("D")
                                          ? "badge-danger"
                                          : "badge-warning"
                                      }`}
                                      style={{ minWidth: 26, justifyContent: "center" }}
                                    >
                                      {c.status}
                                    </span>
                                    <span className="mono truncate" style={{ fontSize: 11.5 }}>
                                      {c.path}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="col" style={{ gap: 6 }}>
                            <span className="pane-title">Ultimi commit</span>
                            <div className="git-list">
                              {gitDetails.recent_commits.map((cm) => (
                                <div key={cm.hash} className="git-commit-row">
                                  <GitCommitHorizontal size={12} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                                  <span className="mono" style={{ color: "var(--accent)", fontSize: 11, flexShrink: 0 }}>
                                    {cm.hash}
                                  </span>
                                  <span className="truncate" style={{ fontSize: 11.5, flex: 1 }} title={cm.message}>
                                    {cm.message}
                                  </span>
                                  <span style={{ fontSize: 10.5, color: "var(--text-muted)", flexShrink: 0 }}>
                                    {formatRelativeTime(cm.timestamp)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              )}

              <div className="grid-2" style={{ alignItems: "stretch" }}>
                {/* Where I Left Off Note */}
                <div className="panel col">
                  <div className="section-label" style={{ marginBottom: 0 }}>
                    <span className="row" style={{ gap: 6 }}>
                      Dove avevo lasciato
                      {noteUnsaved && <span className="badge badge-warning">non salvato</span>}
                    </span>
                    <button
                      id="save-project-note-btn"
                      type="button"
                      className="btn btn-sm"
                      onClick={async () => {
                        await saveMeta(active, { note: currentNoteVal });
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
                    value={currentNoteVal}
                    onChange={(e) =>
                      setNoteDraft((prev) => ({ ...prev, [active.path]: e.target.value }))
                    }
                    onBlur={() => {
                      if (noteUnsaved) {
                        saveMeta(active, { note: currentNoteVal });
                      }
                    }}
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
                        <div
                          key={bm.id}
                          className="row-between"
                          style={{
                            padding: "5px 8px",
                            background: "var(--bg-input)",
                            borderRadius: "var(--radius-xs)",
                            border: "1px solid var(--border-subtle)",
                          }}
                        >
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
                      onKeyDown={(e) => e.key === "Enter" && handleAddBookmark(active)}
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
                    onKeyDown={(e) => e.key === "Enter" && handleAddPreset(active)}
                  />
                  <button type="button" className="btn btn-sm" onClick={() => handleAddPreset(active)}>
                    <Plus size={12} /> Aggiungi
                  </button>
                </div>
              </div>
              </>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
};
