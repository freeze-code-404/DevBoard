import React, { useEffect, useMemo, useState } from "react";
import {
  GitPullRequest,
  RefreshCw,
  Plus,
  ExternalLink,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  GitMerge,
  GitBranch,
  MessageSquare,
  FileDiff,
  GitCommitHorizontal,
  Download,
  Send,
  X,
} from "lucide-react";
import type {
  PrCenterStatus,
  PullRequestDetail,
  PullRequestSummary,
} from "../lib/types";
import { backend, formatRelativeTime } from "../lib/backend";
import { DiffViewer } from "./GitGraphPanel";

interface PullRequestsPanelProps {
  projectPath: string;
  onRepoChanged: () => void;
  onOpenSettings: () => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

export const PullRequestsPanel: React.FC<PullRequestsPanelProps> = ({
  projectPath,
  onRepoChanged,
  onOpenSettings,
  onToast,
}) => {
  const [status, setStatus] = useState<PrCenterStatus | null>(null);
  const [stateFilter, setStateFilter] = useState<"open" | "closed" | "all">("open");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);

  const [selectedNum, setSelectedNum] = useState<number | null>(null);
  const [detail, setDetail] = useState<PullRequestDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState<"overview" | "files" | "commits">("overview");

  const [commentText, setCommentText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  // Merge confirm modal
  const [mergeConfirm, setMergeConfirm] = useState<"merge_squash" | "merge_commit" | "merge_rebase" | null>(null);

  // Create PR modal
  const [createOpen, setCreateOpen] = useState(false);
  const [prTitle, setPrTitle] = useState("");
  const [prBody, setPrBody] = useState("");
  const [prBase, setPrBase] = useState("main");
  const [prHead, setPrHead] = useState("");
  const [prDraft, setPrDraft] = useState(false);
  const [prPushFirst, setPrPushFirst] = useState(true);

  const loadList = async (st = stateFilter) => {
    setLoading(true);
    try {
      const res = await backend.listPullRequests(projectPath, st);
      setStatus(res);
      setPrBase(res.default_branch || "main");
      setPrHead(res.current_branch || "");
      if (res.pull_requests.length > 0 && !selectedNum) {
        loadDetail(res.pull_requests[0].number);
      } else if (res.pull_requests.length === 0) {
        setSelectedNum(null);
        setDetail(null);
      }
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async (num: number) => {
    setSelectedNum(num);
    setDetailLoading(true);
    try {
      setDetail(await backend.getPullRequestDetail(projectPath, num));
    } catch (e) {
      setDetail(null);
      onToast("error", String(e));
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    setSelectedNum(null);
    setDetail(null);
    loadList(stateFilter);
  }, [projectPath, stateFilter]);

  const filteredPrs = useMemo(() => {
    const list = status?.pull_requests ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (pr) =>
        pr.title.toLowerCase().includes(q) ||
        String(pr.number).includes(q) ||
        pr.author.toLowerCase().includes(q) ||
        pr.head_branch.toLowerCase().includes(q)
    );
  }, [status, search]);

  const activeSummary: PullRequestSummary | null =
    detail?.summary ?? status?.pull_requests.find((p) => p.number === selectedNum) ?? null;

  const handleAction = async (
    action:
      | "checkout"
      | "merge_squash"
      | "merge_commit"
      | "merge_rebase"
      | "close"
      | "reopen"
      | "ready"
      | "comment"
      | "approve",
    body?: string
  ) => {
    if (!activeSummary) return;
    setBusy(action);
    try {
      const msg = await backend.prAction(projectPath, activeSummary.number, action, body);
      onToast("success", msg.split("\n")[0] || `Azione '${action}' completata.`);
      setMergeConfirm(null);
      if (action === "comment") setCommentText("");
      if (action === "checkout") onRepoChanged();
      await loadList(stateFilter);
      await loadDetail(activeSummary.number);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleCreatePr = async () => {
    if (!prTitle.trim()) {
      onToast("error", "Inserisci un titolo per la Pull Request.");
      return;
    }
    setBusy("create");
    try {
      const created = await backend.createPullRequest(projectPath, {
        title: prTitle.trim(),
        body: prBody,
        base: prBase.trim(),
        head: prHead.trim(),
        draft: prDraft,
        push_first: prPushFirst,
      });
      onToast("success", `Pull Request #${created.number || ""} creata.`);
      setCreateOpen(false);
      setPrTitle("");
      setPrBody("");
      onRepoChanged();
      await loadList("open");
      if (created.number) await loadDetail(created.number);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const compareUrl =
    status?.repo_slug && status.current_branch && status.default_branch
      ? `https://github.com/${status.repo_slug}/compare/${encodeURIComponent(status.default_branch)}...${encodeURIComponent(status.current_branch)}`
      : null;

  const renderCheckIcon = (summary: string) => {
    if (summary === "pass") return <CheckCircle2 size={12} style={{ color: "var(--success)" }} />;
    if (summary === "fail") return <XCircle size={12} style={{ color: "var(--danger)" }} />;
    if (summary === "pending") return <Clock size={12} style={{ color: "var(--warning)" }} />;
    return null;
  };

  return (
    <div className="col" style={{ gap: 12 }}>
      {/* Provider & Filter Toolbar */}
      <div className="panel-tight" style={{ padding: "8px 12px" }}>
        <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
          <div className="row-wrap" style={{ gap: 6 }}>
            <GitPullRequest size={14} style={{ color: "var(--accent)" }} />
            <span
              className={`badge ${
                status?.provider === "gh"
                  ? "badge-success"
                  : status?.provider === "api"
                  ? "badge-info"
                  : "badge-warning"
              }`}
            >
              {status?.provider === "gh"
                ? "GitHub CLI (gh)"
                : status?.provider === "api"
                ? "GitHub REST API"
                : "Modalità Offline / Link"}
            </span>
            {status?.repo_slug && <span className="badge mono">{status.repo_slug}</span>}

            <div className="chip-row" style={{ marginLeft: 4 }}>
              {(
                [
                  ["open", "Aperte"],
                  ["closed", "Chiuse"],
                  ["all", "Tutte"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`chip ${stateFilter === key ? "active" : ""}`}
                  onClick={() => setStateFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="row-wrap" style={{ gap: 6 }}>
            <div className="search-box" style={{ width: 180 }}>
              <Search size={12} />
              <input
                className="input input-sm"
                placeholder="Cerca PR # o titolo…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ height: 24 }}
              />
            </div>
            {compareUrl && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => backend.openExternalUrl(compareUrl).catch((e) => onToast("error", String(e)))}
                title="Apri confronto branch su GitHub"
              >
                <ExternalLink size={11} /> Compare
              </button>
            )}
            <button
              id="pr-create-open-btn"
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!status?.repo_slug || status.provider === "none"}
              onClick={() => setCreateOpen(true)}
            >
              <Plus size={12} /> Nuova PR
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={loading} onClick={() => loadList(stateFilter)}>
              <RefreshCw size={12} />
            </button>
          </div>
        </div>
      </div>

      {/* Offline / Error Banner */}
      {status?.error && (
        <div className="panel row-between" style={{ padding: "10px 14px", borderColor: "var(--warning)" }}>
          <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{status.error}</span>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
              Imposta GitHub Token
            </button>
            {compareUrl && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => backend.openExternalUrl(compareUrl)}
              >
                <ExternalLink size={11} /> Apri su GitHub
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Split: PR List + PR Detail */}
      <div className="pr-split">
        <div className="panel-tight col" style={{ gap: 0, overflow: "hidden" }}>
          <div className="pane-header">
            <span className="pane-title">Pull Requests ({filteredPrs.length})</span>
          </div>
          <div className="pr-list-scroll">
            {loading && !status ? (
              <div style={{ padding: 16, fontSize: 12, color: "var(--text-muted)" }}>
                Caricamento Pull Request da GitHub…
              </div>
            ) : filteredPrs.length === 0 ? (
              <div style={{ padding: 18, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.55 }}>
                Nessuna Pull Request {stateFilter === "open" ? "aperta" : ""} trovata.
                {status?.provider !== "none" && status?.repo_slug && (
                  <div style={{ marginTop: 10 }}>
                    <button type="button" className="btn btn-sm" onClick={() => setCreateOpen(true)}>
                      <Plus size={11} /> Crea la prima PR
                    </button>
                  </div>
                )}
              </div>
            ) : (
              filteredPrs.map((pr) => (
                <button
                  key={pr.number}
                  type="button"
                  className={`pr-row ${selectedNum === pr.number ? "active" : ""}`}
                  onClick={() => loadDetail(pr.number)}
                >
                  <div className="row-between" style={{ width: "100%", gap: 6 }}>
                    <span className="row" style={{ gap: 5 }}>
                      <span className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        #{pr.number}
                      </span>
                      <span
                        className={`badge ${
                          pr.state === "MERGED"
                            ? "badge-success"
                            : pr.state === "CLOSED"
                            ? "badge-danger"
                            : pr.is_draft
                            ? ""
                            : "badge-accent"
                        }`}
                        style={{ fontSize: 9.5 }}
                      >
                        {pr.is_draft ? "DRAFT" : pr.state}
                      </span>
                      {renderCheckIcon(pr.checks_summary)}
                    </span>
                    <span className="mono" style={{ fontSize: 10, color: "var(--text-muted)" }}>
                      {pr.updated_at ? pr.updated_at.slice(0, 10) : ""}
                    </span>
                  </div>
                  <div className="truncate" style={{ fontWeight: 600, fontSize: 12.5, width: "100%", textAlign: "left" }}>
                    {pr.title}
                  </div>
                  <div className="row-between" style={{ width: "100%", fontSize: 10.5, color: "var(--text-muted)" }}>
                    <span className="mono truncate">
                      {pr.head_branch} → {pr.base_branch}
                    </span>
                    <span className="row mono" style={{ gap: 5 }}>
                      <span style={{ color: "var(--success)" }}>+{pr.additions}</span>
                      <span style={{ color: "var(--danger)" }}>-{pr.deletions}</span>
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* PR Detail Workbench */}
        <div className="panel-tight col" style={{ gap: 0, overflow: "hidden" }}>
          {!activeSummary ? (
            <div className="empty-state" style={{ padding: 30 }}>
              <GitPullRequest size={26} />
              <h3>Seleziona una Pull Request</h3>
              <p>
                Visualizza check CI, commenti, file modificati, diff completo ed esegui checkout, approve o merge direttamente da DevBoard.
              </p>
            </div>
          ) : (
            <>
              <div className="pr-detail-header">
                <div className="col" style={{ gap: 4, minWidth: 0 }}>
                  <div className="row-wrap" style={{ gap: 6 }}>
                    <span className="mono" style={{ color: "var(--text-muted)", fontSize: 13 }}>
                      #{activeSummary.number}
                    </span>
                    <strong style={{ fontSize: 14.5 }}>{activeSummary.title}</strong>
                    <span
                      className={`badge ${
                        activeSummary.state === "MERGED"
                          ? "badge-success"
                          : activeSummary.state === "CLOSED"
                          ? "badge-danger"
                          : activeSummary.is_draft
                          ? ""
                          : "badge-accent"
                      }`}
                    >
                      {activeSummary.is_draft ? "DRAFT" : activeSummary.state}
                    </span>
                  </div>
                  <div className="row-wrap" style={{ fontSize: 11, color: "var(--text-muted)", gap: 8 }}>
                    <span>@{activeSummary.author}</span>
                    <span className="row mono" style={{ gap: 4 }}>
                      <GitBranch size={10} /> {activeSummary.head_branch} → {activeSummary.base_branch}
                    </span>
                    <span className="mono">
                      <span style={{ color: "var(--success)" }}>+{activeSummary.additions}</span>{" "}
                      <span style={{ color: "var(--danger)" }}>-{activeSummary.deletions}</span>{" "}
                      ({activeSummary.changed_files} file)
                    </span>
                    {activeSummary.review_decision && (
                      <span className="badge">{activeSummary.review_decision}</span>
                    )}
                  </div>
                </div>

                {/* Action Bar */}
                <div className="row-wrap" style={{ gap: 5, marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!!busy}
                    onClick={() => handleAction("checkout")}
                  >
                    <Download size={11} /> Checkout locale
                  </button>
                  {activeSummary.state === "OPEN" && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={!!busy}
                        onClick={() => handleAction("approve")}
                      >
                        <CheckCircle2 size={11} /> Approva
                      </button>
                      {activeSummary.is_draft && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={!!busy}
                          onClick={() => handleAction("ready")}
                        >
                          Pronta per review
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={!!busy || activeSummary.is_draft}
                        onClick={() => setMergeConfirm("merge_squash")}
                      >
                        <GitMerge size={11} /> Merge
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={!!busy}
                        onClick={() => handleAction("close")}
                      >
                        Chiudi PR
                      </button>
                    </>
                  )}
                  {activeSummary.state === "CLOSED" && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!!busy}
                      onClick={() => handleAction("reopen")}
                    >
                      Riapri PR
                    </button>
                  )}
                  {activeSummary.url && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => backend.openExternalUrl(activeSummary.url)}
                    >
                      <ExternalLink size={11} /> GitHub
                    </button>
                  )}
                </div>

                {/* CI Checks Strip */}
                {detail && detail.checks.length > 0 && (
                  <div className="chip-row" style={{ marginTop: 8 }}>
                    {detail.checks.map((c, idx) => {
                      const ok = c.conclusion === "SUCCESS";
                      const fail = ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED"].includes(c.conclusion);
                      return (
                        <span
                          key={`${c.name}-${idx}`}
                          className={`badge ${ok ? "badge-success" : fail ? "badge-danger" : "badge-warning"}`}
                          title={`${c.name}: ${c.conclusion || c.status}`}
                        >
                          {ok ? <CheckCircle2 size={10} /> : fail ? <XCircle size={10} /> : <Clock size={10} />}
                          {c.name}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Detail Sub-tabs */}
              <div className="tabs" style={{ paddingLeft: 10 }}>
                <button
                  type="button"
                  className={`tab-btn ${detailTab === "overview" ? "active" : ""}`}
                  onClick={() => setDetailTab("overview")}
                >
                  <MessageSquare size={12} /> Descrizione & Commenti ({detail?.comments.length ?? 0})
                </button>
                <button
                  type="button"
                  className={`tab-btn ${detailTab === "files" ? "active" : ""}`}
                  onClick={() => setDetailTab("files")}
                >
                  <FileDiff size={12} /> File & Diff ({detail?.files.length ?? 0})
                </button>
                <button
                  type="button"
                  className={`tab-btn ${detailTab === "commits" ? "active" : ""}`}
                  onClick={() => setDetailTab("commits")}
                >
                  <GitCommitHorizontal size={12} /> Commit ({detail?.commits.length ?? 0})
                </button>
              </div>

              <div className="pr-detail-scroll col" style={{ gap: 10 }}>
                {detailLoading && !detail ? (
                  <div style={{ padding: 14, fontSize: 12, color: "var(--text-muted)" }}>
                    Caricamento dettagli PR…
                  </div>
                ) : detailTab === "overview" ? (
                  <div className="col" style={{ gap: 10, padding: 12 }}>
                    <div className="panel" style={{ padding: 10, whiteSpace: "pre-wrap", fontSize: 12, lineHeight: 1.55 }}>
                      {detail?.body?.trim() || "Nessuna descrizione fornita."}
                    </div>

                    {detail?.comments.map((cm) => (
                      <div key={cm.id} className="pr-comment-card">
                        <div className="row-between" style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>
                          <strong style={{ color: "var(--text-primary)" }}>@{cm.author}</strong>
                          <span className="mono">{cm.created_at ? cm.created_at.slice(0, 16).replace("T", " ") : ""}</span>
                        </div>
                        <div style={{ fontSize: 12, whiteSpace: "pre-wrap", lineHeight: 1.5 }}>{cm.body}</div>
                      </div>
                    ))}

                    <div className="col" style={{ gap: 6, marginTop: 4 }}>
                      <textarea
                        className="textarea"
                        style={{ minHeight: 60 }}
                        placeholder="Scrivi un commento sulla Pull Request…"
                        value={commentText}
                        onChange={(e) => setCommentText(e.target.value)}
                      />
                      <div className="row" style={{ justifyContent: "flex-end" }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={!!busy || !commentText.trim()}
                          onClick={() => handleAction("comment", commentText.trim())}
                        >
                          <Send size={11} /> Invia Commento
                        </button>
                      </div>
                    </div>
                  </div>
                ) : detailTab === "files" ? (
                  <div className="col" style={{ gap: 8, padding: 12 }}>
                    <div className="col" style={{ gap: 3 }}>
                      {(detail?.files ?? []).map((f) => (
                        <div key={f.path} className="git-file-row">
                          <span className="mono truncate" style={{ flex: 1, fontSize: 11.5 }}>{f.path}</span>
                          <span className="mono" style={{ fontSize: 10.5, color: "var(--success)" }}>+{f.additions}</span>
                          <span className="mono" style={{ fontSize: 10.5, color: "var(--danger)" }}>-{f.deletions}</span>
                        </div>
                      ))}
                    </div>
                    <DiffViewer
                      diff={detail?.diff_preview ?? ""}
                      title={`Diff PR #${activeSummary.number}`}
                      truncated={detail?.diff_truncated}
                    />
                  </div>
                ) : (
                  <div className="col" style={{ gap: 4, padding: 12 }}>
                    {(detail?.commits ?? []).map((cm) => (
                      <div key={cm.hash} className="git-commit-row">
                        <GitCommitHorizontal size={12} style={{ color: "var(--accent)", flexShrink: 0 }} />
                        <span className="mono" style={{ fontSize: 11, color: "var(--accent)" }}>{cm.hash}</span>
                        <span className="truncate" style={{ flex: 1, fontSize: 12 }}>{cm.message}</span>
                        <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                          {cm.author} · {cm.timestamp ? formatRelativeTime(cm.timestamp) : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Merge Confirm Modal */}
      {mergeConfirm && activeSummary && (
        <div className="modal-backdrop" onClick={() => setMergeConfirm(null)}>
          <div className="modal-card" style={{ width: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="pane-header">
              <span className="pane-title">Conferma Merge PR #{activeSummary.number}</span>
              <button type="button" className="btn btn-ghost btn-icon sm" onClick={() => setMergeConfirm(null)}>
                <X size={13} />
              </button>
            </div>
            <div className="col" style={{ padding: 16, gap: 12 }}>
              <div style={{ fontSize: 12.5 }}>
                Scegli la strategia di merge per <strong>{activeSummary.title}</strong> ({activeSummary.head_branch} → {activeSummary.base_branch}).
              </div>
              <div className="col" style={{ gap: 6 }}>
                {(
                  [
                    ["merge_squash", "Squash & Merge (consigliato)"],
                    ["merge_commit", "Create Merge Commit"],
                    ["merge_rebase", "Rebase & Merge"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="switch" style={{ padding: "6px 8px", background: "var(--bg-input)", borderRadius: "var(--radius-xs)" }}>
                    <input
                      type="radio"
                      name="merge-strategy"
                      checked={mergeConfirm === key}
                      onChange={() => setMergeConfirm(key)}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
                <button type="button" className="btn btn-sm" onClick={() => setMergeConfirm(null)}>
                  Annulla
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!!busy}
                  onClick={() => handleAction(mergeConfirm)}
                >
                  <GitMerge size={12} /> Conferma Merge
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create PR Modal */}
      {createOpen && (
        <div className="modal-backdrop" onClick={() => setCreateOpen(false)}>
          <div className="modal-card" style={{ width: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="pane-header">
              <span className="pane-title">Nuova Pull Request</span>
              <button type="button" className="btn btn-ghost btn-icon sm" onClick={() => setCreateOpen(false)}>
                <X size={13} />
              </button>
            </div>
            <div className="col" style={{ padding: 16, gap: 10 }}>
              <div className="grid-2">
                <label className="col" style={{ gap: 4, fontSize: 12 }}>
                  Head branch (sorgente)
                  <select className="select mono" value={prHead} onChange={(e) => setPrHead(e.target.value)}>
                    {(status?.local_branches ?? [prHead]).map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </label>
                <label className="col" style={{ gap: 4, fontSize: 12 }}>
                  Base branch (destinazione)
                  <input className="input mono" value={prBase} onChange={(e) => setPrBase(e.target.value)} />
                </label>
              </div>
              <label className="col" style={{ gap: 4, fontSize: 12 }}>
                Titolo PR
                <input
                  id="create-pr-title"
                  className="input"
                  placeholder="feat: descrizione concisa della modifica"
                  value={prTitle}
                  onChange={(e) => setPrTitle(e.target.value)}
                />
              </label>
              <label className="col" style={{ gap: 4, fontSize: 12 }}>
                Descrizione
                <textarea
                  className="textarea"
                  style={{ minHeight: 96 }}
                  placeholder="Riepilogo delle modifiche, test effettuati, note..."
                  value={prBody}
                  onChange={(e) => setPrBody(e.target.value)}
                />
              </label>
              <div className="row-wrap" style={{ gap: 16 }}>
                <label className="switch">
                  <input type="checkbox" checked={prPushFirst} onChange={(e) => setPrPushFirst(e.target.checked)} />
                  Esegui push prima di creare (-u)
                </label>
                <label className="switch">
                  <input type="checkbox" checked={prDraft} onChange={(e) => setPrDraft(e.target.checked)} />
                  Crea come Draft
                </label>
              </div>
              <div className="row" style={{ justifyContent: "flex-end", gap: 8, marginTop: 6 }}>
                <button type="button" className="btn btn-sm" onClick={() => setCreateOpen(false)}>
                  Annulla
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!!busy || !prTitle.trim()}
                  onClick={handleCreatePr}
                >
                  <Plus size={12} /> {busy === "create" ? "Creazione…" : "Crea Pull Request"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
