import React, { useEffect, useMemo, useRef, useState } from "react";
import { Square, Trash2, Copy, X, Terminal, RotateCw, Search, ChevronRight } from "lucide-react";
import type { LogLine, TaskSummary } from "../lib/types";
import { backend, copyText } from "../lib/backend";

interface ConsoleDrawerProps {
  open: boolean;
  tasks: TaskSummary[];
  activeTaskId: string | null;
  onSelectTask: (id: string) => void;
  onClose: () => void;
  onTasksChanged: () => void;
  onRerunTask?: (label: string, command: string, cwd: string) => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

interface AnsiSpan {
  text: string;
  cls: string;
}

const ANSI_FG: Record<number, string> = {
  30: "ansi-dim",
  31: "ansi-red",
  32: "ansi-green",
  33: "ansi-yellow",
  34: "ansi-blue",
  35: "ansi-magenta",
  36: "ansi-cyan",
  37: "",
  90: "ansi-dim",
  91: "ansi-red",
  92: "ansi-green",
  93: "ansi-yellow",
  94: "ansi-blue",
  95: "ansi-magenta",
  96: "ansi-cyan",
};

function parseAnsiLine(raw: string): AnsiSpan[] {
  // Strip non-SGR CSI / OSC sequences cleanly first
  const clean = raw
    .replace(/\x1b\][^\x07]*\x07/g, "")
    .replace(/\x1b\[[0-9;?]*[A-LN-Za-ln-z]/g, "");
  const parts = clean.split(/(\x1b\[[0-9;]*m)/);
  const spans: AnsiSpan[] = [];
  let colorCls = "";
  let bold = false;

  for (const part of parts) {
    if (!part) continue;
    const match = /^\x1b\[([0-9;]*)m$/.exec(part);
    if (match) {
      const codes = (match[1] || "0").split(";").map((n) => parseInt(n || "0", 10));
      for (const c of codes) {
        if (c === 0) {
          colorCls = "";
          bold = false;
        } else if (c === 1) {
          bold = true;
        } else if (c === 22) {
          bold = false;
        } else if (c === 39) {
          colorCls = "";
        } else if (c in ANSI_FG) {
          colorCls = ANSI_FG[c];
        }
      }
    } else {
      const cls = [colorCls, bold ? "ansi-bold" : ""].filter(Boolean).join(" ");
      spans.push({ text: part, cls });
    }
  }
  return spans.length ? spans : [{ text: "", cls: "" }];
}

function stripAnsi(raw: string): string {
  return raw.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\x1b\][^\x07]*\x07/g, "");
}

export const ConsoleDrawer: React.FC<ConsoleDrawerProps> = ({
  open,
  tasks,
  activeTaskId,
  onSelectTask,
  onClose,
  onTasksChanged,
  onRerunTask,
  onToast,
}) => {
  const [height, setHeight] = useState(220);
  const [lines, setLines] = useState<LogLine[]>([]);
  const [filter, setFilter] = useState("");
  const [input, setInput] = useState("");
  const bodyRef = useRef<HTMLDivElement>(null);
  const stickBottomRef = useRef(true);
  const nextSeqRef = useRef(0);
  const draggingRef = useRef<{ startY: number; startH: number } | null>(null);

  const activeTask = tasks.find((t) => t.id === activeTaskId) ?? tasks[0] ?? null;

  useEffect(() => {
    if (!open || !activeTask) {
      setLines([]);
      nextSeqRef.current = 0;
      return;
    }

    let alive = true;
    let timerId: number | null = null;
    let lastStatus = activeTask.status;
    nextSeqRef.current = 0;
    stickBottomRef.current = true;
    setLines([]);

    const poll = async () => {
      try {
        const res = await backend.getTaskLogs(activeTask.id, nextSeqRef.current);
        if (!alive) return;

        if (res.lines.length > 0) {
          nextSeqRef.current = res.next_seq;
          setLines((prev) => {
            const merged = prev.length === 0 ? res.lines : [...prev, ...res.lines];
            return merged.length > 1500 ? merged.slice(-1500) : merged;
          });
          if (stickBottomRef.current) {
            requestAnimationFrame(() => {
              if (bodyRef.current) {
                bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
              }
            });
          }
        }

        if (res.task.status !== lastStatus) {
          lastStatus = res.task.status;
          onTasksChanged();
        }

        if (res.task.status === "running") {
          timerId = window.setTimeout(poll, 650);
        }
      } catch {
        /* ignore */
      }
    };

    poll();

    return () => {
      alive = false;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [open, activeTask?.id]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const dy = draggingRef.current.startY - e.clientY;
      setHeight(Math.max(140, Math.min(540, draggingRef.current.startH + dy)));
    };
    const onUp = () => {
      draggingRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const visibleLines = useMemo(() => {
    // Progress markers meant for the Device Lab stepper, not for people.
    const readable = lines.filter((l) => !(l.stream === "system" && l.text.startsWith("[STEP:")));
    const q = filter.trim().toLowerCase();
    if (!q) return readable;
    return readable.filter((l) => stripAnsi(l.text).toLowerCase().includes(q));
  }, [lines, filter]);

  if (!open) return null;

  const handleScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickBottomRef.current = distanceFromBottom < 28;
  };

  const handleStop = async () => {
    if (!activeTask) return;
    try {
      await backend.stopTask(activeTask.id);
      onTasksChanged();
      onToast("info", "Segnale di stop inviato al processo.");
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleClear = async () => {
    if (!activeTask) return;
    try {
      await backend.clearTask(activeTask.id);
      setLines([]);
      onTasksChanged();
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleCopy = async () => {
    await copyText(visibleLines.map((l) => stripAnsi(l.text)).join("\n"));
    onToast("success", "Log copiati negli appunti.");
  };

  // Deploys are driven by the Device Lab: their "command" is a description, not a shell line.
  const isShellTask = !!activeTask && !activeTask.label.startsWith("Deploy →");
  const canRerun = isShellTask && !!onRerunTask && activeTask.status !== "running";

  const handleSendInput = async () => {
    if (!activeTask) return;
    try {
      await backend.sendTaskInput(activeTask.id, input);
      setInput("");
    } catch (e) {
      onToast("error", String(e));
    }
  };

  return (
    <section className="console-drawer" style={{ height }} aria-label="Output Console">
      <div
        className="console-resizer"
        onMouseDown={(e) => {
          draggingRef.current = { startY: e.clientY, startH: height };
        }}
      />
      <div className="console-header">
        <div className="console-tabs">
          <span
            className="row"
            style={{ gap: 5, marginRight: 6, color: "var(--text-muted)", fontSize: 11, fontWeight: 600 }}
          >
            <Terminal size={12} />
            OUTPUT
          </span>
          {tasks.length === 0 ? (
            <span style={{ color: "var(--text-muted)", fontSize: 11 }}>Nessun task eseguito</span>
          ) : (
            tasks.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`console-tab ${activeTask?.id === t.id ? "active" : ""}`}
                onClick={() => onSelectTask(t.id)}
              >
                <span
                  className={`status-dot ${
                    t.status === "running"
                      ? "online"
                      : t.status === "failed"
                      ? "error"
                      : ""
                  }`}
                />
                <span>{t.label}</span>
              </button>
            ))
          )}
        </div>

        <div className="row" style={{ gap: 4 }}>
          {activeTask && (
            <div className="console-filter-wrap">
              <Search size={11} style={{ color: "var(--text-muted)" }} />
              <input
                className="console-filter-input"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filtra log…"
                aria-label="Filtra righe console"
              />
              {filter && (
                <span className="mono" style={{ fontSize: 10, color: "var(--text-muted)" }}>
                  {visibleLines.length}/{lines.length}
                </span>
              )}
            </div>
          )}
          {activeTask?.status === "running" && (
            <button type="button" className="btn btn-danger btn-sm" onClick={handleStop}>
              <Square size={11} />
              Stop
            </button>
          )}
          {canRerun && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title="Rilancia questo comando"
              onClick={() => onRerunTask(activeTask.label, activeTask.command, activeTask.cwd)}
            >
              <RotateCw size={11} />
              Rilancia
            </button>
          )}
          {activeTask && (
            <>
              <button type="button" className="btn btn-ghost btn-icon sm" onClick={handleCopy} title="Copia log">
                <Copy size={12} />
              </button>
              <button type="button" className="btn btn-ghost btn-icon sm" onClick={handleClear} title="Pulisci / Chiudi task">
                <Trash2 size={12} />
              </button>
            </>
          )}
          <button type="button" className="btn btn-ghost btn-icon sm" onClick={onClose} title="Nascondi console (Ctrl+`)">
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="console-body" ref={bodyRef} onScroll={handleScroll}>
        {activeTask ? (
          visibleLines.length === 0 ? (
            <div style={{ color: "var(--text-muted)" }}>
              {lines.length === 0 ? "In attesa di output…" : `Nessuna riga contiene “${filter}”`}
            </div>
          ) : (
            visibleLines.map((l) => (
              <div key={l.seq} className={`log-line ${l.stream}`}>
                {parseAnsiLine(l.text).map((seg, idx) =>
                  seg.cls ? (
                    <span key={idx} className={seg.cls}>
                      {seg.text}
                    </span>
                  ) : (
                    <React.Fragment key={idx}>{seg.text}</React.Fragment>
                  )
                )}
              </div>
            ))
          )
        ) : (
          <div style={{ color: "var(--text-muted)" }}>
            Lancia uno script di progetto, un comando dal Command Book o un deploy Android USB per seguire i log qui.
          </div>
        )}
      </div>

      {isShellTask && activeTask.status === "running" && (
        <form
          className="console-input-row"
          onSubmit={(e) => {
            e.preventDefault();
            handleSendInput();
          }}
        >
          <ChevronRight size={12} />
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Rispondi al processo e premi Invio (es. y)"
            aria-label="Invia input al processo"
          />
        </form>
      )}
    </section>
  );
};
