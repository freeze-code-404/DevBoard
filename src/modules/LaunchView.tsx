import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Play,
  Square,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Rocket,
  CalendarCheck,
  Copy,
  RefreshCw,
  ScrollText,
  AlertTriangle,
} from "lucide-react";
import type {
  ActivityProject,
  ActivityReport,
  LaunchGroup,
  LaunchRun,
  LaunchStep,
  ProjectInfo,
  TaskSummary,
} from "../lib/types";
import { backend, copyText } from "../lib/backend";

export type LaunchTab = "groups" | "activity";

interface LaunchViewProps {
  tab: LaunchTab;
  groups: LaunchGroup[];
  projects: ProjectInfo[];
  tasks: TaskSummary[];
  onTabChange: (tab: LaunchTab) => void;
  onChangeGroups: (next: LaunchGroup[]) => void;
  /** Writes pending edits to disk, so that the backend starts what is on screen. */
  onFlushGroups: () => Promise<void>;
  onTasksChanged: () => void;
  onShowTask: (taskId: string) => void;
  onOpenProject: (path: string) => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

export const LaunchView: React.FC<LaunchViewProps> = (props) => (
  <div className="full-view">
    <div className="tabs">
      <button
        type="button"
        className={`tab-btn ${props.tab === "groups" ? "active" : ""}`}
        onClick={() => props.onTabChange("groups")}
      >
        <Rocket size={13} /> Gruppi di avvio
      </button>
      <button
        type="button"
        className={`tab-btn ${props.tab === "activity" ? "active" : ""}`}
        onClick={() => props.onTabChange("activity")}
      >
        <CalendarCheck size={13} /> Diario attività
      </button>
    </div>
    {props.tab === "groups" ? <GroupsTab {...props} /> : <ActivityTab {...props} />}
  </div>
);

/* ---------------------------------------------------------------- Groups */

type StepState = "idle" | "waiting" | "starting" | "running" | "done" | "failed" | "stopped";

const STEP_LABEL: Record<StepState, string> = {
  idle: "Non avviato",
  waiting: "In attesa",
  starting: "In avvio",
  running: "Attivo",
  done: "Completato",
  failed: "Errore",
  stopped: "Fermato",
};

const STEP_BADGE: Record<StepState, string> = {
  idle: "",
  waiting: "",
  starting: "badge-info",
  running: "badge-success",
  done: "badge-success",
  failed: "badge-danger",
  stopped: "",
};

const newStep = (patch: Partial<LaunchStep> = {}): LaunchStep => ({
  id: crypto.randomUUID(),
  label: "",
  command: "",
  cwd: "",
  wait: "none",
  port: null,
  ...patch,
});

const GroupsTab: React.FC<LaunchViewProps> = ({
  groups,
  projects,
  tasks,
  onChangeGroups,
  onFlushGroups,
  onTasksChanged,
  onShowTask,
  onToast,
}) => {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [runs, setRuns] = useState<LaunchRun[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const active = groups.find((g) => g.id === activeId) ?? groups[0] ?? null;
  const runOf = (id: string) => runs.find((r) => r.group_id === id);
  const runningIn = (id: string) => tasks.filter((t) => t.group_id === id && t.status === "running").length;
  const anyLaunching = runs.some((r) => r.state === "launching");

  const refreshRuns = useCallback(async () => {
    try {
      setRuns(await backend.listLaunchRuns());
      onTasksChanged();
    } catch {
      /* the next poll will retry */
    }
  }, [onTasksChanged]);

  useEffect(() => {
    refreshRuns();
    const id = window.setInterval(refreshRuns, anyLaunching ? 700 : 3000);
    return () => window.clearInterval(id);
  }, [refreshRuns, anyLaunching]);

  useEffect(() => setConfirmDelete(false), [active?.id]);

  const patchGroup = (patch: Partial<LaunchGroup>) => {
    if (!active) return;
    onChangeGroups(
      groups.map((g) =>
        g.id === active.id ? { ...g, ...patch, updated_at: Math.floor(Date.now() / 1000) } : g
      )
    );
  };

  const patchStep = (id: string, patch: Partial<LaunchStep>) =>
    active && patchGroup({ steps: active.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) });

  const moveStep = (idx: number, delta: number) => {
    if (!active) return;
    const steps = [...active.steps];
    const [s] = steps.splice(idx, 1);
    steps.splice(idx + delta, 0, s);
    patchGroup({ steps });
  };

  const addGroup = () => {
    const g: LaunchGroup = {
      id: crypto.randomUUID(),
      name: `Gruppo ${groups.length + 1}`,
      steps: [],
      updated_at: Math.floor(Date.now() / 1000),
    };
    onChangeGroups([...groups, g]);
    setActiveId(g.id);
  };

  const addFromProject = (value: string) => {
    if (!active || !value) return;
    const [path, name, command] = JSON.parse(value) as [string, string, string];
    const project = projects.find((p) => p.path === path);
    patchGroup({
      steps: [...active.steps, newStep({ label: `${project?.name ?? "progetto"} · ${name}`, command, cwd: path })],
    });
  };

  const start = async () => {
    if (!active) return;
    try {
      await onFlushGroups();
      await backend.startLaunchGroup(active.id);
      await refreshRuns();
    } catch (e) {
      onToast("error", e instanceof Error ? e.message : String(e));
    }
  };

  const stop = async () => {
    if (!active) return;
    try {
      await backend.stopLaunchGroup(active.id);
      await refreshRuns();
      onToast("info", `“${active.name}” fermato.`);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const run = active ? runOf(active.id) : undefined;
  const isUp = !!active && (runningIn(active.id) > 0 || run?.state === "launching");
  const incomplete = active?.steps.find((s) => !s.command.trim() || (s.wait === "port" && !s.port));

  /** `tasks` is newest first, so the first match is the current run of that step. */
  const taskOf = (s: LaunchStep) =>
    tasks.find((t) => t.group_id === active?.id && t.command === s.command && t.label === s.label);

  const stepState = (s: LaunchStep, idx: number): StepState => {
    if (run?.state === "launching") {
      if (idx > run.step) return "waiting";
      if (idx === run.step && s.wait !== "none") return "starting";
    }
    if (run?.state === "failed" && idx === run.step) return "failed";
    if (run?.state === "failed" && idx > run.step) return "idle";
    const task = run ? taskOf(s) : undefined;
    if (!task) return "idle";
    if (task.status === "exited") return "done";
    return task.status as StepState;
  };

  return (
    <div className="split-view" style={{ flex: 1, minHeight: 0 }}>
      <aside className="explorer-pane">
        <div className="pane-header">
          <span className="pane-title">Gruppi ({groups.length})</span>
          <button type="button" className="btn btn-ghost btn-icon sm" onClick={addGroup} title="Nuovo gruppo">
            <Plus size={13} />
          </button>
        </div>
        <div className="pane-scroll">
          {groups.map((g) => {
            const r = runOf(g.id);
            const up = runningIn(g.id);
            return (
              <button
                key={g.id}
                type="button"
                className={`list-item ${active?.id === g.id ? "active" : ""}`}
                onClick={() => setActiveId(g.id)}
              >
                <span className="list-item-row">
                  <span className="truncate" style={{ fontWeight: 600 }}>{g.name || "Senza nome"}</span>
                  {up > 0 ? (
                    <span className="badge badge-success">{up === 1 ? "1 attivo" : `${up} attivi`}</span>
                  ) : (
                    r?.state === "failed" && <span className="badge badge-danger">Errore</span>
                  )}
                </span>
                <span className="truncate" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                  {g.steps.length === 0 ? "Nessun comando" : g.steps.map((s) => s.label || s.command).join(" → ")}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      <main className="detail-pane">
        {!active ? (
          <div className="empty-state">
            <Rocket size={26} />
            <h3>Avvia tutto l'ambiente con un clic</h3>
            <p>
              Un gruppo lancia in ordine più comandi, anche di progetti diversi: prima il database, poi l'API
              quando la porta 5432 risponde, infine il frontend.
            </p>
            <button type="button" className="btn btn-primary" onClick={addGroup}>
              <Plus size={13} /> Crea il primo gruppo
            </button>
          </div>
        ) : (
          <>
            <div className="detail-header">
              <input
                id="launch-group-name"
                className="input"
                style={{ fontSize: 15, fontWeight: 600, maxWidth: 340 }}
                value={active.name}
                onChange={(e) => patchGroup({ name: e.target.value })}
                aria-label="Nome del gruppo"
              />
              <div className="row">
                {confirmDelete ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => {
                      onChangeGroups(groups.filter((g) => g.id !== active.id));
                      setActiveId(null);
                    }}
                  >
                    Elimina davvero
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    title={isUp ? "Ferma il gruppo prima di eliminarlo" : "Elimina gruppo"}
                    disabled={isUp}
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
                {isUp ? (
                  <button id="launch-stop" type="button" className="btn btn-danger" onClick={stop}>
                    <Square size={12} /> Ferma tutto
                  </button>
                ) : (
                  <button
                    id="launch-start"
                    type="button"
                    className="btn btn-primary"
                    onClick={start}
                    disabled={active.steps.length === 0 || !!incomplete}
                    title={incomplete ? "Completa comando e porta di ogni passo" : undefined}
                  >
                    <Play size={12} /> Avvia gruppo
                  </button>
                )}
              </div>
            </div>

            <div className="detail-scroll col" style={{ gap: 10 }}>
              {run?.state === "failed" && (
                <div className="launch-error" role="alert">
                  <AlertTriangle size={14} />
                  <span>
                    <strong>Avvio interrotto.</strong> {run.message}. I passi successivi non sono partiti.
                  </span>
                </div>
              )}

              {active.steps.map((s, idx) => {
                const state = stepState(s, idx);
                const task = run ? taskOf(s) : undefined;
                return (
                  <div key={s.id} className="launch-step">
                    <span className={`launch-step-num ${state}`}>{idx + 1}</span>
                    <div className="col" style={{ gap: 8, minWidth: 0 }}>
                      <div className="row">
                        <input
                          className="input input-sm"
                          style={{ flex: 1, fontWeight: 600 }}
                          placeholder="Nome del passo"
                          value={s.label}
                          onChange={(e) => patchStep(s.id, { label: e.target.value })}
                        />
                        {state !== "idle" && <span className={`badge ${STEP_BADGE[state]}`}>{STEP_LABEL[state]}</span>}
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon sm"
                          title="Mostra log"
                          disabled={!task}
                          onClick={() => task && onShowTask(task.id)}
                        >
                          <ScrollText size={12} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon sm"
                          title="Sposta su"
                          disabled={idx === 0}
                          onClick={() => moveStep(idx, -1)}
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon sm"
                          title="Sposta giù"
                          disabled={idx === active.steps.length - 1}
                          onClick={() => moveStep(idx, 1)}
                        >
                          <ArrowDown size={12} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon sm"
                          title="Rimuovi passo"
                          onClick={() => patchGroup({ steps: active.steps.filter((x) => x.id !== s.id) })}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div className="row">
                        <select
                          className="select select-sm"
                          style={{ width: 180 }}
                          value={s.cwd}
                          onChange={(e) => patchStep(s.id, { cwd: e.target.value })}
                          aria-label="Cartella di lavoro"
                        >
                          <option value="">Nessuna cartella</option>
                          {s.cwd && !projects.some((p) => p.path === s.cwd) && <option value={s.cwd}>{s.cwd}</option>}
                          {projects.map((p) => (
                            <option key={p.path} value={p.path}>{p.name}</option>
                          ))}
                        </select>
                        <input
                          className="input input-sm mono"
                          style={{ flex: 1 }}
                          placeholder="es. docker compose up -d"
                          value={s.command}
                          onChange={(e) => patchStep(s.id, { command: e.target.value })}
                          aria-label="Comando"
                        />
                      </div>
                      <label className="row launch-wait">
                        <span>Poi prosegui</span>
                        <select
                          className="select select-sm"
                          style={{ width: 210 }}
                          value={s.wait}
                          onChange={(e) => patchStep(s.id, { wait: e.target.value as LaunchStep["wait"] })}
                        >
                          <option value="none">subito</option>
                          <option value="port">quando risponde la porta</option>
                          <option value="exit">quando il comando è finito</option>
                        </select>
                        {s.wait === "port" && (
                          <input
                            className="input input-sm mono"
                            style={{ width: 84 }}
                            inputMode="numeric"
                            placeholder="3000"
                            value={s.port ?? ""}
                            onChange={(e) => {
                              const n = parseInt(e.target.value.replace(/\D/g, ""), 10);
                              patchStep(s.id, { port: n >= 1 && n <= 65535 ? n : null });
                            }}
                            aria-label="Porta da attendere"
                          />
                        )}
                      </label>
                    </div>
                  </div>
                );
              })}

              <div className="row-wrap">
                <select
                  id="launch-add-script"
                  className="select select-sm"
                  style={{ width: 260 }}
                  value=""
                  onChange={(e) => addFromProject(e.target.value)}
                  aria-label="Aggiungi uno script di un progetto"
                >
                  <option value="">+ Aggiungi script di un progetto…</option>
                  {projects.map((p) => (
                    <optgroup key={p.path} label={p.name}>
                      {[...p.custom_presets, ...p.scripts].map((c, i) => (
                        <option key={i} value={JSON.stringify([p.path, c.name, c.command])}>{c.name}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <button type="button" className="btn btn-sm" onClick={() => patchGroup({ steps: [...active.steps, newStep()] })}>
                  <Plus size={12} /> Comando libero
                </button>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
};

/* -------------------------------------------------------------- Activity */

const PERIODS: { days: number; label: string }[] = [
  { days: 0, label: "Oggi" },
  { days: 1, label: "Da ieri" },
  { days: 7, label: "7 giorni" },
  { days: 30, label: "30 giorni" },
];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function pendingWork(p: ActivityProject): string[] {
  return [
    p.changed_files > 0 && plural(p.changed_files, "file da committare", "file da committare"),
    p.ahead > 0 && plural(p.ahead, "commit da pushare", "commit da pushare"),
    p.stash_count > 0 && plural(p.stash_count, "stash", "stash"),
  ].filter((x): x is string => !!x);
}

function toMarkdown(report: ActivityReport, periodLabel: string): string {
  const out = [`## Attività — ${periodLabel.toLowerCase()}`];
  for (const p of report.projects.filter((x) => x.commits.length > 0)) {
    out.push("", `**${p.name}**`, ...p.commits.map((c) => `- ${c.message} (\`${c.hash}\`)`));
  }
  const pending = report.projects.filter((p) => pendingWork(p).length > 0);
  if (pending.length > 0) {
    out.push("", "**In sospeso**", ...pending.map((p) => `- ${p.name}: ${pendingWork(p).join(", ")}`));
  }
  return out.join("\n");
}

const ActivityTab: React.FC<LaunchViewProps> = ({ onOpenProject, onToast }) => {
  const [days, setDays] = useState(1);
  const [onlyMine, setOnlyMine] = useState(true);
  const [report, setReport] = useState<ActivityReport | null>(null);
  const [reloads, setReloads] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    backend
      .getActivity(days, onlyMine)
      .then((r) => alive && setReport(r))
      .catch((e) => alive && onToast("error", String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [days, onlyMine, reloads]);

  const totals = useMemo(() => {
    const list = report?.projects ?? [];
    return {
      commits: list.reduce((n, p) => n + p.commits.length, 0),
      active: list.filter((p) => p.commits.length > 0).length,
      pending: list.filter((p) => pendingWork(p).length > 0).length,
    };
  }, [report]);

  const periodLabel = PERIODS.find((p) => p.days === days)?.label ?? "";

  const when = (ts: number) => {
    const d = new Date(ts * 1000);
    const time = d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
    return days === 0 ? time : `${d.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit" })} ${time}`;
  };

  return (
    <>
      <div className="toolbar" style={{ flexWrap: "wrap" }}>
        {PERIODS.map((p) => (
          <button
            key={p.days}
            type="button"
            className={`chip ${days === p.days ? "active" : ""}`}
            onClick={() => setDays(p.days)}
          >
            {p.label}
          </button>
        ))}
        <label className="switch" style={{ marginLeft: 8 }}>
          <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
          Solo i miei commit
        </label>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn btn-ghost btn-icon" title="Aggiorna" onClick={() => setReloads((n) => n + 1)}>
          <RefreshCw size={13} className={loading ? "spin" : ""} />
        </button>
        <button
          id="activity-copy"
          type="button"
          className="btn btn-primary"
          disabled={!report || report.projects.length === 0}
          onClick={async () => {
            if (!report) return;
            await copyText(toMarkdown(report, periodLabel));
            onToast("success", "Riepilogo copiato in Markdown.");
          }}
        >
          <Copy size={13} /> Copia riepilogo
        </button>
      </div>

      <div className="detail-scroll col" style={{ gap: 12 }}>
        {report && report.projects.length === 0 ? (
          <div className="empty-state">
            <CalendarCheck size={26} />
            <h3>Niente da segnalare</h3>
            <p>
              Nessun commit nel periodo e nessuna modifica in sospeso.
              {onlyMine && " I tuoi commit sono riconosciuti dall'e-mail configurata in Git (user.email)."}
            </p>
          </div>
        ) : (
          report && (
            <>
              <div style={{ color: "var(--text-secondary)" }}>
                {plural(totals.commits, "commit", "commit")} in {plural(totals.active, "progetto", "progetti")}
                {totals.pending > 0 && ` · ${plural(totals.pending, "progetto", "progetti")} con lavoro in sospeso`}
              </div>
              {report.projects.map((p) => (
                <section key={p.path} className="panel-tight">
                  <div className="activity-project">
                    <button type="button" className="activity-project-name" onClick={() => onOpenProject(p.path)}>
                      {p.name}
                    </button>
                    <span className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{p.branch}</span>
                    <span style={{ flex: 1 }} />
                    {pendingWork(p).map((w) => (
                      <span key={w} className="badge badge-warning">{w}</span>
                    ))}
                  </div>
                  {p.note && <div className="activity-note">{p.note}</div>}
                  {p.commits.map((c) => (
                    <div key={c.hash} className="activity-commit">
                      <span className="mono" style={{ color: "var(--text-muted)" }}>{when(c.timestamp)}</span>
                      <span className="truncate" title={c.message}>{c.message}</span>
                      <span className="mono" style={{ color: "var(--text-muted)" }}>
                        {onlyMine ? c.hash : `${c.author} · ${c.hash}`}
                      </span>
                    </div>
                  ))}
                </section>
              ))}
            </>
          )
        )}
      </div>
    </>
  );
};
