import React, { useEffect, useMemo, useState } from "react";
import {
  GitBranch,
  RefreshCw,
  Download,
  Upload,
  Archive,
  Plus,
  Minus,
  Undo2,
  Check,
  Search,
  Copy,
  GitCommitHorizontal,
  ChevronDown,
  ChevronRight,
  Tag,
} from "lucide-react";
import type {
  GitCommitDetail,
  GitGraphCommit,
  GitGraphResponse,
} from "../lib/types";
import { backend, copyText, formatRelativeTime } from "../lib/backend";

interface GitGraphPanelProps {
  projectPath: string;
  onRepoChanged: () => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

const LANE_COLORS = [
  "#3b9eff", // steel cyan
  "#3fb97a", // emerald
  "#e0a546", // amber
  "#e08b55", // copper
  "#4fb3d9", // teal-cyan
  "#e5645e", // coral red
  "#73b888", // sage
  "#8aa2c8", // slate blue
];

interface GraphRowLayout {
  commit: GitGraphCommit;
  lane: number;
  color: string;
  lanesBefore: (string | null)[];
  lanesAfter: (string | null)[];
  connections: { fromLane: number; toLane: number; dir: "up" | "down"; color: string }[];
  isHead: boolean;
}

function computeGraphLanes(commits: GitGraphCommit[]): { rows: GraphRowLayout[]; maxLanes: number } {
  const lanes: (string | null)[] = [];
  const rows: GraphRowLayout[] = [];
  let maxLanes = 1;

  for (const commit of commits) {
    const lanesBefore = [...lanes];
    let lane = lanes.indexOf(commit.full_hash);
    if (lane === -1) {
      const empty = lanes.indexOf(null);
      if (empty !== -1) {
        lane = empty;
        lanes[lane] = commit.full_hash;
      } else {
        lane = lanes.length;
        lanes.push(commit.full_hash);
      }
    }

    const connections: { fromLane: number; toLane: number; dir: "up" | "down"; color: string }[] = [];
    // Track extra incoming lanes pointing to this commit (merge convergence)
    for (let i = 0; i < lanes.length; i++) {
      if (i !== lane && lanes[i] === commit.full_hash) {
        connections.push({
          fromLane: i,
          toLane: lane,
          dir: "up",
          color: LANE_COLORS[i % LANE_COLORS.length],
        });
        lanes[i] = null;
      }
    }

    // Assign parents to lanes
    const p0 = commit.parents[0] ?? null;
    if (p0) {
      lanes[lane] = p0;
    } else {
      lanes[lane] = null;
    }

    for (let pi = 1; pi < commit.parents.length; pi++) {
      const pHash = commit.parents[pi];
      let targetLane = lanes.indexOf(pHash);
      if (targetLane === -1) {
        const empty = lanes.indexOf(null);
        if (empty !== -1) {
          targetLane = empty;
          lanes[targetLane] = pHash;
        } else {
          targetLane = lanes.length;
          lanes.push(pHash);
        }
      }
      connections.push({
        fromLane: lane,
        toLane: targetLane,
        dir: "down",
        color: LANE_COLORS[targetLane % LANE_COLORS.length],
      });
    }

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop();
    }
    maxLanes = Math.max(maxLanes, lanesBefore.length, lanes.length, lane + 1);

    const isHead = commit.refs.some((r) => r.startsWith("HEAD"));
    rows.push({
      commit,
      lane,
      color: LANE_COLORS[lane % LANE_COLORS.length],
      lanesBefore,
      lanesAfter: [...lanes],
      connections,
      isHead,
    });
  }

  return { rows, maxLanes: Math.min(maxLanes, 8) };
}

export const DiffViewer: React.FC<{
  diff: string;
  title?: string;
  truncated?: boolean;
  onCopy?: () => void;
}> = ({ diff, title, truncated, onCopy }) => {
  if (!diff.trim()) {
    return (
      <div className="diff-empty">
        Nessuna differenza da mostrare. Seleziona un file o un commit per ispezionare il diff.
      </div>
    );
  }
  const lines = diff.split("\n");
  return (
    <div className="diff-container">
      {title && (
        <div className="diff-header">
          <span className="mono truncate" style={{ fontSize: 11 }}>{title}</span>
          <div className="row" style={{ gap: 6 }}>
            {truncated && <span className="badge badge-warning">Troncato 64 KB</span>}
            {onCopy && (
              <button type="button" className="btn btn-ghost btn-sm" style={{ height: 20, padding: "0 6px" }} onClick={onCopy}>
                <Copy size={11} /> Copia
              </button>
            )}
          </div>
        </div>
      )}
      <pre className="diff-pre">
        {lines.map((line, i) => {
          let cls = "diff-line";
          if (line.startsWith("diff --git") || line.startsWith("index ")) cls += " diff-meta";
          else if (line.startsWith("+++") || line.startsWith("---")) cls += " diff-file";
          else if (line.startsWith("@@")) cls += " diff-hunk";
          else if (line.startsWith("+")) cls += " diff-add";
          else if (line.startsWith("-")) cls += " diff-del";
          return (
            <div key={i} className={cls}>
              <span className="diff-ln">{i + 1}</span>
              <span className="diff-code">{line || " "}</span>
            </div>
          );
        })}
      </pre>
    </div>
  );
};

const CONV_TYPES = ["feat", "fix", "refactor", "docs", "chore", "test"];

export const GitGraphPanel: React.FC<GitGraphPanelProps> = ({
  projectPath,
  onRepoChanged,
  onToast,
}) => {
  const [graph, setGraph] = useState<GitGraphResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // Branch creation inline
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");

  // Push options
  const [pushMenuOpen, setPushMenuOpen] = useState(false);
  const [forceConfirm, setForceConfirm] = useState(false);

  // Working tree / diff state
  const [selectedFile, setSelectedFile] = useState<{ path: string; staged: boolean } | null>(null);
  const [workingDiff, setWorkingDiff] = useState("");
  const [discardTarget, setDiscardTarget] = useState<string | null>(null);
  const [commitMsg, setCommitMsg] = useState("");
  const [untrackedOpen, setUntrackedOpen] = useState(true);

  // Graph & commit inspector
  const [search, setSearch] = useState("");
  const [selectedCommitHash, setSelectedCommitHash] = useState<string | null>(null);
  const [commitDetail, setCommitDetail] = useState<GitCommitDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadGraph = async () => {
    setLoading(true);
    try {
      const res = await backend.getGitGraph(projectPath, 75);
      setGraph(res);
      if (res.commits.length > 0 && !selectedCommitHash) {
        loadCommit(res.commits[0].full_hash);
      }
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoading(false);
    }
  };

  const loadCommit = async (hash: string) => {
    setSelectedCommitHash(hash);
    setDetailLoading(true);
    try {
      setCommitDetail(await backend.getCommitDetail(projectPath, hash));
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setDetailLoading(false);
    }
  };

  const loadWorkingDiff = async (path: string, staged: boolean) => {
    setSelectedFile({ path, staged });
    try {
      setWorkingDiff(await backend.getWorkingDiff(projectPath, path, staged));
    } catch (e) {
      setWorkingDiff("");
      onToast("error", String(e));
    }
  };

  useEffect(() => {
    setSelectedCommitHash(null);
    setCommitDetail(null);
    setSelectedFile(null);
    setWorkingDiff("");
    setDiscardTarget(null);
    loadGraph();
  }, [projectPath]);

  const localBranches = useMemo(
    () => (graph?.branches ?? []).filter((b) => !b.is_remote),
    [graph]
  );

  const filteredCommits = useMemo(() => {
    const list = graph?.commits ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.message.toLowerCase().includes(q) ||
        c.author.toLowerCase().includes(q) ||
        c.hash.toLowerCase().includes(q) ||
        c.refs.some((r) => r.toLowerCase().includes(q))
    );
  }, [graph, search]);

  const { rows: graphRows, maxLanes } = useMemo(
    () => computeGraphLanes(filteredCommits),
    [filteredCommits]
  );

  const runQuickAction = async (
    action: "fetch" | "pull" | "stash" | "stash_pop" | "checkout",
    arg?: string
  ) => {
    setBusy(action);
    try {
      const msg = await backend.gitQuickAction(projectPath, action, arg);
      onToast("success", msg.split("\n")[0] || `git ${action} completato.`);
      onRepoChanged();
      await loadGraph();
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const runStage = async (
    action: "stage_all" | "unstage_all" | "stage_file" | "unstage_file" | "discard_file",
    filePath?: string
  ) => {
    setBusy(`stage-${action}`);
    try {
      const msg = await backend.gitStageAction(projectPath, action, filePath);
      onToast("success", msg);
      setDiscardTarget(null);
      if (action === "discard_file" && selectedFile?.path === filePath) {
        setSelectedFile(null);
        setWorkingDiff("");
      }
      onRepoChanged();
      await loadGraph();
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleCommit = async (andPush = false) => {
    const msg = commitMsg.trim();
    if (!msg) {
      onToast("error", "Inserisci un messaggio di commit.");
      return;
    }
    const needStageAll = (graph?.staged.length ?? 0) === 0;
    setBusy(andPush ? "commit-push" : "commit");
    try {
      await backend.gitCommit(projectPath, msg, needStageAll);
      setCommitMsg("");
      if (andPush) {
        const hasUpstream = !!graph?.upstream;
        const pMsg = await backend.gitPush(projectPath, !hasUpstream, false);
        onToast("success", `Commit & Push completato: ${pMsg.split("\n")[0]}`);
      } else {
        onToast("success", "Commit creato correttamente.");
      }
      setSelectedFile(null);
      setWorkingDiff("");
      onRepoChanged();
      await loadGraph();
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const handlePush = async (setUpstream: boolean, forceWithLease = false) => {
    setPushMenuOpen(false);
    setForceConfirm(false);
    setBusy("push");
    try {
      const msg = await backend.gitPush(projectPath, setUpstream, forceWithLease);
      onToast("success", msg.split("\n")[0] || "Push completato.");
      onRepoChanged();
      await loadGraph();
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleCreateBranch = async () => {
    if (!newBranchName.trim()) return;
    setBusy("branch");
    try {
      const msg = await backend.gitCreateBranch(projectPath, newBranchName.trim(), true);
      onToast("success", msg);
      setNewBranchName("");
      setNewBranchOpen(false);
      onRepoChanged();
      await loadGraph();
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const totalDirty =
    (graph?.staged.length ?? 0) + (graph?.unstaged.length ?? 0) + (graph?.untracked.length ?? 0);
  const laneW = 14;
  const rowH = 34;
  const svgW = Math.max(44, maxLanes * laneW + 14);

  return (
    <div className="col" style={{ gap: 14 }}>
      {/* Top Git Toolbar */}
      <div className="panel-tight" style={{ padding: "8px 12px" }}>
        <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
          <div className="row-wrap" style={{ gap: 6 }}>
            <GitBranch size={14} style={{ color: "var(--accent)" }} />
            <select
              id="git-branch-select"
              className="select select-sm mono"
              disabled={!localBranches.length || !!busy}
              value={graph?.branch ?? ""}
              onChange={(e) => runQuickAction("checkout", e.target.value)}
            >
              {localBranches.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setNewBranchOpen((v) => !v)}
            >
              <Plus size={11} /> Nuovo Branch
            </button>

            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => runQuickAction("fetch")}>
              <RefreshCw size={11} /> Fetch
            </button>
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => runQuickAction("pull")}>
              <Download size={11} /> Pull (ff)
              {(graph?.behind ?? 0) > 0 && <span className="badge badge-warning">↓ {graph?.behind}</span>}
            </button>

            <div style={{ position: "relative" }} className="row">
              <button
                id="git-push-btn"
                type="button"
                className="btn btn-primary btn-sm"
                style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
                disabled={!!busy}
                onClick={() => handlePush(!graph?.upstream, false)}
              >
                <Upload size={11} /> {busy === "push" ? "Push…" : "Push"}
                {(graph?.ahead ?? 0) > 0 && <span className="mono">↑{graph?.ahead}</span>}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ borderTopLeftRadius: 0, borderBottomLeftRadius: 0, padding: "0 5px", borderLeft: "1px solid rgba(255,255,255,0.2)" }}
                onClick={() => {
                  setPushMenuOpen((o) => !o);
                  setForceConfirm(false);
                }}
                title="Opzioni Push"
              >
                <ChevronDown size={11} />
              </button>
              {pushMenuOpen && (
                <div className="dropdown-popover">
                  <button type="button" className="dropdown-item" onClick={() => handlePush(false, false)}>
                    Push normale
                  </button>
                  <button type="button" className="dropdown-item" onClick={() => handlePush(true, false)}>
                    Push + Set upstream (-u origin)
                  </button>
                  {!forceConfirm ? (
                    <button
                      type="button"
                      className="dropdown-item danger"
                      onClick={() => setForceConfirm(true)}
                    >
                      Force push (--force-with-lease)
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="dropdown-item danger"
                      style={{ fontWeight: 600 }}
                      onClick={() => handlePush(false, true)}
                    >
                      Conferma force-with-lease
                    </button>
                  )}
                </div>
              )}
            </div>

            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => runQuickAction("stash")}>
              <Archive size={11} /> Stash
            </button>
            {(graph?.stashes.length ?? 0) > 0 && (
              <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => runQuickAction("stash_pop")}>
                Pop ({graph?.stashes.length})
              </button>
            )}
          </div>

          <div className="row" style={{ gap: 6 }}>
            {graph?.upstream && (
              <span className="badge mono" style={{ fontSize: 10.5 }} title="Upstream tracking branch">
                ⇄ {graph.upstream}
              </span>
            )}
            <button type="button" className="btn btn-ghost btn-sm" disabled={loading} onClick={loadGraph}>
              <RefreshCw size={12} /> Aggiorna
            </button>
          </div>
        </div>

        {newBranchOpen && (
          <div className="row" style={{ gap: 8, marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--border-subtle)" }}>
            <input
              className="input input-sm mono"
              style={{ width: 260 }}
              placeholder="es. feat/nuova-funzione"
              value={newBranchName}
              onChange={(e) => setNewBranchName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleCreateBranch()}
              autoFocus
            />
            <button type="button" className="btn btn-primary btn-sm" onClick={handleCreateBranch}>
              Crea & Checkout
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNewBranchOpen(false)}>
              Annulla
            </button>
          </div>
        )}
      </div>

      {/* Upper Split: Working Tree & Commit Composer + Live Diff */}
      <div className="git-workbench-upper">
        {/* Working Tree & Composer */}
        <div className="panel-tight col" style={{ gap: 0, overflow: "hidden" }}>
          <div className="pane-header">
            <span className="pane-title">Working Tree ({totalDirty} modifiche)</span>
            <div className="row" style={{ gap: 4 }}>
              {(graph?.unstaged.length ?? 0) + (graph?.untracked.length ?? 0) > 0 && (
                <button type="button" className="btn btn-ghost btn-sm" style={{ height: 22 }} onClick={() => runStage("stage_all")}>
                  <Plus size={11} /> Stage tutti
                </button>
              )}
              {(graph?.staged.length ?? 0) > 0 && (
                <button type="button" className="btn btn-ghost btn-sm" style={{ height: 22 }} onClick={() => runStage("unstage_all")}>
                  <Minus size={11} /> Unstage tutti
                </button>
              )}
            </div>
          </div>

          <div className="git-working-scroll">
            {totalDirty === 0 ? (
              <div style={{ padding: 14, fontSize: 12, color: "var(--text-muted)" }}>
                <Check size={13} style={{ color: "var(--success)", verticalAlign: "-2px", marginRight: 5 }} />
                Working tree pulito — nessuna modifica locale da committare.
              </div>
            ) : (
              <>
                {/* Staged */}
                {(graph?.staged.length ?? 0) > 0 && (
                  <div className="git-group">
                    <div className="git-group-title">Staged Changes ({graph!.staged.length})</div>
                    {graph!.staged.map((f) => (
                      <div
                        key={`st-${f.path}`}
                        className={`git-wt-row ${selectedFile?.path === f.path && selectedFile.staged ? "active" : ""}`}
                        onClick={() => loadWorkingDiff(f.path, true)}
                      >
                        <span className="badge badge-success mono" style={{ minWidth: 22, justifyContent: "center" }}>
                          {f.status}
                        </span>
                        <span className="mono truncate" style={{ flex: 1, fontSize: 11.5 }} title={f.orig_path ? `${f.orig_path} → ${f.path}` : f.path}>{f.path}</span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon sm"
                          title="Unstage file"
                          onClick={(e) => {
                            e.stopPropagation();
                            runStage("unstage_file", f.path);
                          }}
                        >
                          <Minus size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Unstaged */}
                {(graph?.unstaged.length ?? 0) > 0 && (
                  <div className="git-group">
                    <div className="git-group-title">Modifiche ({graph!.unstaged.length})</div>
                    {graph!.unstaged.map((f) => (
                      <div
                        key={`un-${f.path}`}
                        className={`git-wt-row ${selectedFile?.path === f.path && !selectedFile.staged ? "active" : ""}`}
                        onClick={() => loadWorkingDiff(f.path, false)}
                      >
                        <span className="badge badge-warning mono" style={{ minWidth: 22, justifyContent: "center" }}>
                          {f.status}
                        </span>
                        <span className="mono truncate" style={{ flex: 1, fontSize: 11.5 }}>{f.path}</span>
                        {discardTarget === f.path ? (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            style={{ height: 20, padding: "0 6px", fontSize: 10 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              runStage("discard_file", f.path);
                            }}
                          >
                            Conferma
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon sm"
                            title="Scarta modifiche (Discard)"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDiscardTarget(f.path);
                            }}
                          >
                            <Undo2 size={11} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon sm"
                          title="Stage file"
                          onClick={(e) => {
                            e.stopPropagation();
                            runStage("stage_file", f.path);
                          }}
                        >
                          <Plus size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Untracked */}
                {(graph?.untracked.length ?? 0) > 0 && (
                  <div className="git-group">
                    <button
                      type="button"
                      className="git-group-title clickable"
                      onClick={() => setUntrackedOpen((o) => !o)}
                    >
                      {untrackedOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                      Untracked ({graph!.untracked.length})
                    </button>
                    {untrackedOpen &&
                      graph!.untracked.map((f) => (
                        <div
                          key={`ut-${f.path}`}
                          className={`git-wt-row ${selectedFile?.path === f.path ? "active" : ""}`}
                          onClick={() => loadWorkingDiff(f.path, false)}
                        >
                          <span className="badge badge-info mono" style={{ minWidth: 22, justifyContent: "center" }}>
                            ?
                          </span>
                          <span className="mono truncate" style={{ flex: 1, fontSize: 11.5 }}>{f.path}</span>
                          {discardTarget === f.path ? (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              style={{ height: 20, padding: "0 6px", fontSize: 10 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                runStage("discard_file", f.path);
                              }}
                            >
                              Elimina
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon sm"
                              title="Elimina file untracked"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDiscardTarget(f.path);
                              }}
                            >
                              <Undo2 size={11} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon sm"
                            title="Stage file"
                            onClick={(e) => {
                              e.stopPropagation();
                              runStage("stage_file", f.path);
                            }}
                          >
                            <Plus size={11} />
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Commit Composer */}
          <div className="git-composer">
            <div className="chip-row">
              {CONV_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  className="chip mono"
                  onClick={() =>
                    setCommitMsg((prev) =>
                      prev.startsWith(`${t}:`) ? prev : `${t}: ${prev.replace(/^[a-z]+:\s*/, "")}`
                    )
                  }
                >
                  {t}
                </button>
              ))}
            </div>
            <textarea
              id="git-commit-input"
              className="textarea"
              style={{ minHeight: 54, fontSize: 12 }}
              placeholder="Messaggio commit (es. feat: aggiunta vista grafici Git)…"
              value={commitMsg}
              onChange={(e) => setCommitMsg(e.target.value)}
            />
            <div className="row-between">
              <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                {(graph?.staged.length ?? 0) > 0
                  ? `${graph!.staged.length} file in stage`
                  : "Nessun file in stage → farà stage all"}
              </span>
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!!busy || totalDirty === 0 || !commitMsg.trim()}
                  onClick={() => handleCommit(false)}
                >
                  <GitCommitHorizontal size={12} /> Commit
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!!busy || totalDirty === 0 || !commitMsg.trim()}
                  onClick={() => handleCommit(true)}
                >
                  <Upload size={11} /> Commit & Push
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Working Diff Preview */}
        <div className="panel-tight col" style={{ gap: 0, overflow: "hidden" }}>
          <div className="pane-header">
            <span className="pane-title">
              Diff Anteprima{" "}
              {selectedFile && <span className="mono" style={{ textTransform: "none", letterSpacing: 0 }}>— {selectedFile.path}</span>}
            </span>
            {selectedFile && (
              <span className="badge">{selectedFile.staged ? "Staged" : "Working Tree"}</span>
            )}
          </div>
          <div style={{ flex: 1, minHeight: 220, overflow: "auto" }}>
            <DiffViewer
              diff={workingDiff}
              onCopy={
                workingDiff
                  ? () => {
                      copyText(workingDiff);
                      onToast("success", "Diff copiato negli appunti.");
                    }
                  : undefined
              }
            />
          </div>
        </div>
      </div>

      {/* Lower Split: Multi-lane SVG Commit DAG + Commit Detail Inspector */}
      <div className="git-workbench-lower">
        {/* DAG Graph List */}
        <div className="panel-tight col" style={{ gap: 0, overflow: "hidden" }}>
          <div className="pane-header">
            <span className="pane-title">Grafo Commit ({filteredCommits.length})</span>
            <div className="search-box" style={{ width: 200 }}>
              <Search size={12} />
              <input
                className="input input-sm"
                placeholder="Cerca hash, msg, autore…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ height: 22 }}
              />
            </div>
          </div>

          <div className="git-graph-scroll">
            {loading && graphRows.length === 0 ? (
              <div style={{ padding: 18, fontSize: 12, color: "var(--text-muted)" }}>
                Caricamento grafo commit…
              </div>
            ) : graphRows.length === 0 ? (
              <div style={{ padding: 18, fontSize: 12, color: "var(--text-muted)" }}>
                Nessun commit trovato.
              </div>
            ) : (
              graphRows.map((row) => {
                const selected = selectedCommitHash === row.commit.full_hash;
                const cx = (lane: number) => 9 + lane * laneW;
                return (
                  <button
                    key={row.commit.full_hash}
                    type="button"
                    className={`dag-row ${selected ? "active" : ""}`}
                    style={{ height: rowH }}
                    onClick={() => loadCommit(row.commit.full_hash)}
                  >
                    <svg width={svgW} height={rowH} className="dag-svg" aria-hidden="true">
                      {/* Upper vertical lines */}
                      {row.lanesBefore.map((h, i) =>
                        h && !(i !== row.lane && h === row.commit.full_hash) ? (
                          <line
                            key={`u-${i}`}
                            x1={cx(i)}
                            y1={0}
                            x2={cx(i)}
                            y2={rowH / 2}
                            stroke={LANE_COLORS[i % LANE_COLORS.length]}
                            strokeWidth={1.7}
                          />
                        ) : null
                      )}
                      {/* Lower vertical lines */}
                      {row.lanesAfter.map((h, i) => {
                        const isNewMergeBranch =
                          row.connections.some((c) => c.dir === "down" && c.toLane === i) &&
                          row.lanesBefore[i] !== row.lanesAfter[i];
                        return h && !isNewMergeBranch ? (
                          <line
                            key={`d-${i}`}
                            x1={cx(i)}
                            y1={rowH / 2}
                            x2={cx(i)}
                            y2={rowH}
                            stroke={LANE_COLORS[i % LANE_COLORS.length]}
                            strokeWidth={1.7}
                          />
                        ) : null;
                      })}
                      {/* Branch / Merge curves */}
                      {row.connections.map((conn, ci) => {
                        const x1 = cx(conn.fromLane);
                        const x2 = cx(conn.toLane);
                        const d =
                          conn.dir === "up"
                            ? `M ${x1} 0 C ${x1} ${rowH * 0.28}, ${x2} ${rowH * 0.22}, ${x2} ${rowH / 2}`
                            : `M ${x1} ${rowH / 2} C ${x1} ${rowH * 0.78}, ${x2} ${rowH * 0.72}, ${x2} ${rowH}`;
                        return (
                          <path
                            key={`c-${ci}`}
                            d={d}
                            fill="none"
                            stroke={conn.color}
                            strokeWidth={1.6}
                          />
                        );
                      })}
                      {/* Commit dot */}
                      {row.isHead && (
                        <circle
                          cx={cx(row.lane)}
                          cy={rowH / 2}
                          r={6.2}
                          fill="var(--bg-surface)"
                          stroke={row.color}
                          strokeWidth={1.8}
                        />
                      )}
                      <circle cx={cx(row.lane)} cy={rowH / 2} r={row.isHead ? 3.2 : 3.8} fill={row.color} />
                    </svg>

                    <div className="dag-content">
                      <div className="row" style={{ gap: 5, minWidth: 0, flex: 1 }}>
                        <span className="mono" style={{ fontSize: 10.5, color: "var(--accent)", flexShrink: 0 }}>
                          {row.commit.hash}
                        </span>
                        {row.commit.refs.slice(0, 2).map((ref) => {
                          const isTag = ref.startsWith("tag:");
                          const isHeadRef = ref.startsWith("HEAD");
                          return (
                            <span
                              key={ref}
                              className={`badge mono ${
                                isHeadRef ? "badge-accent" : isTag ? "badge-warning" : "badge-info"
                              }`}
                              style={{ fontSize: 9.5, padding: "1px 5px", flexShrink: 0 }}
                            >
                              {isTag && <Tag size={8} style={{ marginRight: 2 }} />}
                              {ref.replace("HEAD -> ", "HEAD→").replace("tag: ", "")}
                            </span>
                          );
                        })}
                        {row.commit.is_unpushed && (
                          <span className="badge badge-warning" style={{ fontSize: 9.5, padding: "1px 4px", flexShrink: 0 }}>
                            ↑ locale
                          </span>
                        )}
                        <span className="truncate" style={{ fontSize: 11.5, fontWeight: selected ? 600 : 400 }}>
                          {row.commit.message}
                        </span>
                      </div>
                      <span className="dag-meta">
                        <span className="truncate" style={{ maxWidth: 85 }}>{row.commit.author}</span>
                        <span className="mono">{formatRelativeTime(row.commit.timestamp)}</span>
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Commit Detail Inspector */}
        <div className="panel-tight col" style={{ gap: 0, overflow: "hidden" }}>
          <div className="pane-header">
            <span className="pane-title">Dettaglio Commit</span>
            {commitDetail && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ height: 22 }}
                onClick={() => {
                  copyText(commitDetail.full_hash);
                  onToast("success", `Hash ${commitDetail.hash} copiato.`);
                }}
              >
                <Copy size={11} /> <span className="mono">{commitDetail.hash}</span>
              </button>
            )}
          </div>

          <div className="git-detail-scroll col" style={{ gap: 10 }}>
            {detailLoading ? (
              <div style={{ padding: 14, fontSize: 12, color: "var(--text-muted)" }}>
                Caricamento diff commit…
              </div>
            ) : !commitDetail ? (
              <div style={{ padding: 14, fontSize: 12, color: "var(--text-muted)" }}>
                Seleziona un commit dal grafo a sinistra per vedere file toccati e diff completo.
              </div>
            ) : (
              <>
                <div className="col" style={{ gap: 4, padding: "10px 12px 0" }}>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{commitDetail.subject}</div>
                  {commitDetail.body && (
                    <div style={{ fontSize: 11.5, color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
                      {commitDetail.body}
                    </div>
                  )}
                  <div className="row-wrap" style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                    <span>{commitDetail.author}</span>
                    {commitDetail.email && <span className="mono">&lt;{commitDetail.email}&gt;</span>}
                    <span>· {formatRelativeTime(commitDetail.timestamp)}</span>
                    {commitDetail.parents.length > 0 && (
                      <span className="mono">
                        · parents: {commitDetail.parents.map((p) => p.slice(0, 7)).join(", ")}
                      </span>
                    )}
                  </div>
                </div>

                {commitDetail.files.length > 0 && (
                  <div style={{ padding: "0 12px" }}>
                    <div className="section-label" style={{ marginBottom: 4 }}>
                      <span>File modificati ({commitDetail.files.length})</span>
                    </div>
                    <div className="col" style={{ gap: 3 }}>
                      {commitDetail.files.map((f) => (
                        <div key={f.path} className="git-file-row">
                          <span className="badge mono" style={{ minWidth: 22, justifyContent: "center" }}>
                            {f.status}
                          </span>
                          <span className="mono truncate" style={{ flex: 1, fontSize: 11 }}>{f.path}</span>
                          <span className="mono tabular" style={{ fontSize: 10.5, color: "var(--success)" }}>
                            +{f.additions}
                          </span>
                          <span className="mono tabular" style={{ fontSize: 10.5, color: "var(--danger)" }}>
                            -{f.deletions}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div style={{ flex: 1 }}>
                  <DiffViewer
                    diff={commitDetail.diff_preview}
                    title={`Diff ${commitDetail.hash}`}
                    truncated={commitDetail.diff_truncated}
                    onCopy={() => {
                      copyText(commitDetail.diff_preview);
                      onToast("success", "Diff commit copiato.");
                    }}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {graph && graph.tags.length > 0 && (
        <div className="row-wrap" style={{ fontSize: 11, color: "var(--text-muted)" }}>
          <span className="row" style={{ gap: 4 }}>
            <Tag size={11} /> Tag recenti:
          </span>
          {graph.tags.slice(0, 8).map((t) => (
            <span key={t} className="badge mono">{t}</span>
          ))}
        </div>
      )}
    </div>
  );
};
