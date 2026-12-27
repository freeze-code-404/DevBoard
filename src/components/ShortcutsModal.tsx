import React, { useEffect } from "react";
import { Keyboard, X } from "lucide-react";

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const GROUPS = [
  {
    title: "Shell IDE",
    items: [
      { keys: ["Ctrl", "K"], desc: "Apri Command Palette universale" },
      { keys: ["Ctrl", "`"], desc: "Mostra / Nascondi Console Output" },
      { keys: ["Ctrl", "/"], desc: "Apri questa guida scorciatoie" },
      { keys: ["Ctrl", ","], desc: "Apri Impostazioni & Backup" },
      { keys: ["Esc"], desc: "Chiudi modale o Palette attiva" },
    ],
  },
  {
    title: "Navigazione Moduli",
    items: [
      { keys: ["Ctrl", "1"], desc: "Progetti & Git Inspector" },
      { keys: ["Ctrl", "2"], desc: "Porte & Processi + Telemetria" },
      { keys: ["Ctrl", "3"], desc: "Android Device Lab (USB / ADB)" },
      { keys: ["Ctrl", "4"], desc: "Dev Toolbox (JSON, SQL, JWT, Cron…)" },
      { keys: ["Ctrl", "5"], desc: "Command Book (Snippet parametrici)" },
      { keys: ["Ctrl", "6"], desc: "HTTP & Network Inspector" },
      { keys: ["Ctrl", "7"], desc: ".env Inspector & Diff" },
      { keys: ["Ctrl", "8"], desc: "Scratchpad & Clipboard History" },
      { keys: ["Ctrl", "9"], desc: "Disk Cleaner & Docker" },
      { keys: ["Ctrl", "0"], desc: "Avvio di gruppo & Diario attività" },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="dialog-modal"
        style={{ width: "min(620px, 94vw)", maxHeight: "82vh" }}
        role="dialog"
        aria-modal="true"
        aria-label="Scorciatoie da tastiera"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-header">
          <div className="row" style={{ gap: 8 }}>
            <Keyboard size={15} style={{ color: "var(--accent)" }} />
            <h3>Scorciatoie da tastiera — DevBoard</h3>
          </div>
          <button type="button" className="btn btn-ghost btn-icon sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="dialog-body col" style={{ gap: 16 }}>
          {GROUPS.map((g) => (
            <div key={g.title} className="col" style={{ gap: 8 }}>
              <span className="pane-title">{g.title}</span>
              <div className="shortcuts-grid">
                {g.items.map((item) => (
                  <div key={item.desc} className="shortcut-row">
                    <span>{item.desc}</span>
                    <span className="row" style={{ gap: 4 }}>
                      {item.keys.map((k) => (
                        <span key={k} className="kbd">
                          {k}
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
