import React, { useEffect, useState } from "react";
import { Folder, File, ArrowUp, X } from "lucide-react";
import type { BrowseResult } from "../lib/types";
import { backend, formatBytes } from "../lib/backend";

interface PathPickerModalProps {
  open: boolean;
  title: string;
  dirsOnly?: boolean;
  extensions?: string[];
  initialPath?: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}

export const PathPickerModal: React.FC<PathPickerModalProps> = ({
  open,
  title,
  dirsOnly = false,
  extensions = [],
  initialPath,
  onSelect,
  onClose,
}) => {
  const [data, setData] = useState<BrowseResult | null>(null);
  const [manual, setManual] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = async (target?: string) => {
    setError(null);
    try {
      const res = await backend.browseDirectory(target, dirsOnly, extensions);
      setData(res);
      setManual(res.current);
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => {
    if (open) load(initialPath);
  }, [open, initialPath]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="dialog-modal" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-header">
          <h3>{title}</h3>
          <button type="button" className="btn btn-ghost btn-icon sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="dialog-body col" style={{ gap: 10 }}>
          <div className="row">
            <button
              type="button"
              className="btn btn-icon"
              disabled={!data?.parent}
              onClick={() => data?.parent && load(data.parent)}
              title="Cartella superiore"
            >
              <ArrowUp size={13} />
            </button>
            <input
              className="input mono"
              style={{ flex: 1 }}
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && load(manual)}
            />
            <button type="button" className="btn" onClick={() => load(manual)}>
              Vai
            </button>
          </div>

          {data && (
            <div className="chip-row">
              {data.roots.map((r) => (
                <button key={r} type="button" className="chip mono" onClick={() => load(r)}>
                  {r}
                </button>
              ))}
            </div>
          )}

          {error && (
            <div className="badge badge-danger" style={{ height: "auto", padding: "6px 8px" }}>
              {error}
            </div>
          )}

          <div
            className="panel-tight"
            style={{ maxHeight: 300, overflowY: "auto", background: "var(--bg-input)" }}
          >
            {data?.entries.length === 0 && (
              <div style={{ padding: 16, color: "var(--text-muted)", fontSize: 12 }}>
                Cartella vuota.
              </div>
            )}
            {data?.entries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                className="list-item-compact"
                style={{ borderBottom: "1px solid var(--border-subtle)", borderRadius: 0 }}
                onClick={() => {
                  if (entry.is_dir) load(entry.path);
                  else {
                    onSelect(entry.path);
                    onClose();
                  }
                }}
              >
                <span className="row truncate" style={{ gap: 7, minWidth: 0 }}>
                  {entry.is_dir ? (
                    <Folder size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />
                  ) : (
                    <File size={13} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                  )}
                  <span className="truncate mono" style={{ fontSize: 11.5 }}>
                    {entry.name}
                  </span>
                </span>
                {!entry.is_dir && (
                  <span className="mono tabular" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                    {formatBytes(entry.size_bytes)}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="dialog-footer">
          <button type="button" className="btn" onClick={onClose}>
            Annulla
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!data?.current}
            onClick={() => {
              if (data?.current) {
                onSelect(data.current);
                onClose();
              }
            }}
          >
            {dirsOnly ? "Seleziona questa cartella" : "Usa percorso corrente"}
          </button>
        </div>
      </div>
    </div>
  );
};
