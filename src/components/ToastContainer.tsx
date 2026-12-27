import React from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import type { ToastMessage } from "../lib/types";

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss?: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss }) => {
  if (!toasts.length) return null;
  return (
    <div className="toast-container" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind === "success" ? (
            <CheckCircle2 size={14} style={{ color: "var(--success)", flexShrink: 0 }} />
          ) : t.kind === "error" ? (
            <AlertCircle size={14} style={{ color: "var(--danger)", flexShrink: 0 }} />
          ) : (
            <Info size={14} style={{ color: "var(--accent)", flexShrink: 0 }} />
          )}
          <span style={{ flex: 1 }}>{t.text}</span>
          {onDismiss && (
            <button
              type="button"
              className="btn btn-ghost btn-icon sm"
              style={{ width: 18, height: 18 }}
              aria-label="Chiudi notifica"
              onClick={() => onDismiss(t.id)}
            >
              <X size={11} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
};
