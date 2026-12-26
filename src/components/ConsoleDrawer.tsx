import React, { useEffect, useRef, useState } from "react";
import { Square, Trash2, Copy, X, Terminal } from "lucide-react";
import type { LogLine, TaskSummary } from "../lib/types";
import { backend, copyText } from "../lib/backend";

interface ConsoleDrawerProps {
  open: boolean;
  tasks: TaskSummary[];
  activeTaskId: string | null;
  onSelectTask: (id: string) => void;
  onClose: () => void;
  onTasksChanged: () => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

export const ConsoleDrawer: React.FC<ConsoleDrawerProps> = ({
  open,
  tasks,
  activeTaskId,
  onSelectTask,
  onClose,
  onTasksChanged,
  onToast,
}) => {
  const [height, setHeight] = useState(210);
  const [lines, setLines] = useState<LogLine[]>([]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef<{ startY: number; startH: number } | null>(null);

  const activeTask = tasks.find((t) => t.id === activeTaskId) ?? tasks[0] ?? null;

  useEffect(() => {
    if (!open || !activeTask) {
      setLines([]);
      return;
    }
    let alive = true;
    const poll = async () => {
      try {
        const res = await backend.getTaskLogs(activeTask.id, 0);
        if (alive) {
          setLines(res.lines);
          requestAnimationFrame(() => {
            if (bodyRef.current) {
              bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
            }
          });
        }
      } catch {
        /* ignore */
      }
    };
    poll();
    const id = window.setInterval(poll, 700);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [open, activeTask?.id]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const dy = draggingRef.current.startY - e.clientY;
      setHeight(Math.max(140, Math.min(520, draggingRef.current.startH + dy)));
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

  if (!open) return null;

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
    await copyText(lines.map((l) => l.text).join("\n"));
    onToast("success", "Log copiati negli appunti.");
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
          <span className="row" style={{ gap: 5, marginRight: 6, color: "var(--text-muted)", fontSize: 11, fontWeight: 600 }}>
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
          {activeTask?.status === "running" && (
            <button type="button" className="btn btn-danger btn-sm" onClick={handleStop}>
              <Square size={11} />
              Stop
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

      <div className="console-body" ref={bodyRef}>
        {activeTask ? (
          lines.length === 0 ? (
            <div style={{ color: "var(--text-muted)" }}>In attesa di output…</div>
          ) : (
            lines.map((l) => (
              <div key={l.seq} className={`log-line ${l.stream}`}>
                {l.text}
              </div>
            ))
          )
        ) : (
          <div style={{ color: "var(--text-muted)" }}>
            Lancia uno script di progetto, un comando dal Command Book o un deploy Android USB per seguire i log qui.
          </div>
        )}
      </div>
    </section>
  );
};
