import React from "react";
import { CheckCircle2, AlertCircle, Info } from "lucide-react";
import type { ToastMessage } from "../lib/types";

export const ToastContainer: React.FC<{ toasts: ToastMessage[] }> = ({ toasts }) => {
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
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
};
