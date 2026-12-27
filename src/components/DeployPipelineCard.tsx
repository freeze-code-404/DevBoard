import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Square,
  Copy,
  SkipForward,
  AlertTriangle,
  RotateCcw,
  ScrollText,
} from "lucide-react";
import type { DeployOptions, LogLine, TaskSummary } from "../lib/types";
import { backend, copyText } from "../lib/backend";

interface DeployPipelineCardProps {
  taskId: string;
  onFinished?: (ok: boolean, pkg?: string | null) => void;
  onRetryWithPatch?: (patch: Partial<DeployOptions>) => void;
  onOpenLogcat?: () => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

type StageId = "prepare" | "build" | "preclean" | "install" | "launch";
type StageState = "idle" | "running" | "done" | "skipped" | "error";

const STAGES: { id: StageId; label: string }[] = [
  { id: "prepare", label: "Preparazione" },
  { id: "build", label: "Build" },
  { id: "preclean", label: "Pre-pulizia" },
  { id: "install", label: "Installazione" },
  { id: "launch", label: "Avvio App" },
];

export const DeployPipelineCard: React.FC<DeployPipelineCardProps> = ({
  taskId,
  onFinished,
  onRetryWithPatch,
  onOpenLogcat,
  onToast,
}) => {
  const [task, setTask] = useState<TaskSummary | null>(null);
  const [lines, setLines] = useState<LogLine[]>([]);
  const sinceRef = useRef(0);
  const notifiedRef = useRef(false);
  const logBoxRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    sinceRef.current = 0;
    notifiedRef.current = false;
    setLines([]);
    setTask(null);

    let active = true;
    const poll = async () => {
      try {
        const res = await backend.getTaskLogs(taskId, sinceRef.current);
        if (!active) return;
        setTask(res.task);
        if (res.lines.length > 0) {
          setLines((prev) => [...prev, ...res.lines]);
          sinceRef.current = res.next_seq;
        }
        if (res.task.status !== "running" && !notifiedRef.current) {
          notifiedRef.current = true;
          onFinished?.(res.task.status === "exited");
        }
      } catch {
        /* ignore transient polling error */
      }
    };

    poll();
    const timer = window.setInterval(() => {
      if (notifiedRef.current) {
        window.clearInterval(timer);
        return;
      }
      poll();
    }, 650);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [taskId]);

  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [lines.length]);

  const { stages, visibleLines, diagHint, retryPatch, retryLabel } = useMemo(() => {
    const map: Record<StageId, StageState> = {
      prepare: "idle",
      build: "idle",
      preclean: "idle",
      install: "idle",
      launch: "idle",
    };
    const filtered: LogLine[] = [];
    let diag = "";
    let fullText = "";

    const stepRe = /^\[STEP:([a-z]+):([a-z]+)\]$/;
    for (const l of lines) {
      const t = l.text.trim();
      const m = t.match(stepRe);
      if (m) {
        const st = m[1] as StageId;
        const val = m[2] as StageState;
        if (st in map) map[st] = val;
        continue;
      }
      if (t.includes("[DIAG]")) {
        const idx = t.indexOf("[DIAG]");
        diag = t.slice(idx + 6).trim();
      }
      fullText += `${t}\n`;
      filtered.push(l);
    }

    let patch: Partial<DeployOptions> | null = null;
    let label = "";
    if (fullText.includes("INSTALL_FAILED_UPDATE_INCOMPATIBLE")) {
      patch = { uninstall_first: true };
      label = "Riprova con Disinstalla prima";
    } else if (fullText.includes("INSTALL_FAILED_VERSION_DOWNGRADE")) {
      patch = { allow_downgrade: true };
      label = "Riprova con Downgrade (-d)";
    } else if (fullText.includes("INSTALL_FAILED_TEST_ONLY")) {
      patch = { allow_test_only: true };
      label = "Riprova con testOnly (-t)";
    }

    return { stages: map, visibleLines: filtered, diagHint: diag, retryPatch: patch, retryLabel: label };
  }, [lines]);

  const status = task?.status ?? "running";

  return (
    <div className={`panel col deploy-pipeline-card ${status === "failed" ? "is-failed" : status === "exited" ? "is-done" : ""}`}>
      <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
        <span className="row" style={{ gap: 7, fontWeight: 600, fontSize: 12.5 }}>
          {status === "running" && <Loader2 size={14} className="spin" style={{ color: "var(--accent)" }} />}
          {status === "exited" && <CheckCircle2 size={14} style={{ color: "var(--success)" }} />}
          {(status === "failed" || status === "stopped") && <XCircle size={14} style={{ color: "var(--danger)" }} />}
          <span>{task?.label ?? "Pipeline Deploy"}</span>
          <span className={`badge ${status === "exited" ? "badge-success" : status === "failed" ? "badge-danger" : "badge-accent"}`}>
            {status}
          </span>
        </span>
        <div className="row" style={{ gap: 6 }}>
          {status === "exited" && onOpenLogcat && (
            <button type="button" className="btn btn-sm" onClick={onOpenLogcat}>
              <ScrollText size={11} /> Logcat app
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              copyText(visibleLines.map((l) => l.text).join("\n"));
              onToast("success", "Log deploy copiati.");
            }}
          >
            <Copy size={11} /> Copia log
          </button>
          {status === "running" && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => backend.stopTask(taskId).catch((e) => onToast("error", String(e)))}
            >
              <Square size={10} /> Stop
            </button>
          )}
        </div>
      </div>

      {/* 5-step horizontal pipeline stepper */}
      <div className="deploy-stepper">
        {STAGES.map((st, idx) => {
          const state = stages[st.id];
          return (
            <div key={st.id} className={`deploy-step state-${state}`}>
              <div className="deploy-step-dot">
                {state === "done" && <CheckCircle2 size={13} />}
                {state === "running" && <Loader2 size={13} className="spin" />}
                {state === "error" && <XCircle size={13} />}
                {state === "skipped" && <SkipForward size={11} />}
                {state === "idle" && <span className="mono">{idx + 1}</span>}
              </div>
              <span className="deploy-step-label">{st.label}</span>
            </div>
          );
        })}
      </div>

      {/* Actionable ADB Diagnosis Banner */}
      {diagHint && status !== "running" && (
        <div className="deploy-diag-banner">
          <div className="row" style={{ gap: 8, minWidth: 0, flex: 1 }}>
            <AlertTriangle size={14} style={{ color: "var(--warning)", flexShrink: 0 }} />
            <span style={{ fontSize: 12 }}>{diagHint}</span>
          </div>
          {retryPatch && onRetryWithPatch && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onRetryWithPatch(retryPatch)}
            >
              <RotateCcw size={11} /> {retryLabel}
            </button>
          )}
        </div>
      )}

      {/* Compact Live Inline Log Viewer */}
      <pre ref={logBoxRef} className="deploy-log-box mono">
        {visibleLines.length === 0 ? (
          <span style={{ color: "var(--text-muted)" }}>In attesa di output da ADB / Build tool…</span>
        ) : (
          visibleLines.slice(-140).map((l) => (
            <div key={l.seq} className={l.stream === "stderr" ? "log-err" : l.stream === "system" ? "log-sys" : ""}>
              {l.text}
            </div>
          ))
        )}
      </pre>
    </div>
  );
};
