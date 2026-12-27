import React, { useEffect, useState } from "react";
import { Eye, EyeOff, Copy, Save, Plus, Trash2, KeyRound, GitCompare, FilePlus2 } from "lucide-react";
import type { EnvDiffResult, EnvEntry, EnvFileInfo, ProjectInfo } from "../lib/types";
import { backend, copyText } from "../lib/backend";

interface EnvInspectorViewProps {
  projects: ProjectInfo[];
  initialProjectPath: string | null;
  maskByDefault: boolean;
  onConsumeInitialPath: () => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

export const EnvInspectorView: React.FC<EnvInspectorViewProps> = ({
  projects,
  initialProjectPath,
  maskByDefault,
  onConsumeInitialPath,
  onToast,
}) => {
  const [projPath, setProjPath] = useState(projects[0]?.path ?? "");
  const [files, setFiles] = useState<EnvFileInfo[]>([]);
  const [activeFile, setActiveFile] = useState<string>("");
  const [entries, setEntries] = useState<EnvEntry[]>([]);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [hideAll, setHideAll] = useState(maskByDefault);
  const [diff, setDiff] = useState<EnvDiffResult | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (initialProjectPath) {
      setProjPath(initialProjectPath);
      onConsumeInitialPath();
    }
  }, [initialProjectPath]);

  useEffect(() => {
    if (!projPath && projects.length > 0) {
      const preferred = projects.find((p) => p.has_env) ?? projects[0];
      setProjPath(preferred.path);
    }
  }, [projects, projPath]);

  const loadFiles = async (p: string, keepPath?: string) => {
    if (!p) return;
    try {
      const list = await backend.listEnvFiles(p);
      setFiles(list);
      if (list.length > 0) {
        const chosen =
          (keepPath ? list.find((f) => f.path === keepPath) : undefined) ??
          list.find((f) => !f.is_example) ??
          list[0];
        setActiveFile(chosen.path);
      } else {
        setActiveFile("");
        setEntries([]);
        setDiff(null);
      }
    } catch (e) {
      onToast("error", String(e));
    }
  };

  useEffect(() => {
    if (projPath) loadFiles(projPath);
  }, [projPath]);

  // Read file AND reactively recompute diff against sibling .env.example whenever activeFile or files list changes
  useEffect(() => {
    if (!activeFile) {
      setDiff(null);
      return;
    }
    backend
      .readEnvFile(activeFile)
      .then((res) => {
        setEntries(res);
        setDirty(false);
        setRevealed(new Set());
      })
      .catch((e) => onToast("error", String(e)));

    const currentInfo = files.find((f) => f.path === activeFile);
    const exampleFile = files.find((f) => f.is_example);
    if (currentInfo && !currentInfo.is_example && exampleFile && exampleFile.path !== activeFile) {
      backend.diffEnvFiles(activeFile, exampleFile.path).then(setDiff).catch(() => setDiff(null));
    } else {
      setDiff(null);
    }
  }, [activeFile, files]);

  const handleSave = async () => {
    if (!activeFile) return;
    try {
      await backend.writeEnvFile(activeFile, entries);
      setDirty(false);
      onToast("success", "File .env salvato preservando commenti.");
      await loadFiles(projPath, activeFile);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleCreateFromExample = async (examplePath: string) => {
    try {
      const createdPath = await backend.createEnvFromExample(examplePath);
      onToast("success", `Creato ${createdPath.split(/[\\/]/).pop()} dal template!`);
      await loadFiles(projPath, createdPath);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleSyncMissing = () => {
    if (!diff?.missing_in_env.length) return;
    const next = [...entries];
    for (const k of diff.missing_in_env) {
      if (!next.some((e) => e.key === k)) {
        next.push({ key: k, value: "", line_number: next.length + 1, is_secret: true });
      }
    }
    setEntries(next);
    setDirty(true);
    onToast("info", `Aggiunte ${diff.missing_in_env.length} chiavi mancanti. Ricorda di salvare!`);
  };

  const toggleReveal = (k: string) => {
    setRevealed((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const exampleOnly = files.find((f) => f.is_example);
  const hasRealEnv = files.some((f) => !f.is_example);

  return (
    <div className="split-view narrow-left">
      <aside className="explorer-pane">
        <div className="pane-header">
          <span className="pane-title">Progetto & File .env</span>
        </div>
        <div style={{ padding: 10, borderBottom: "1px solid var(--border-subtle)" }} className="col">
          <select className="select select-sm" value={projPath} onChange={(e) => setProjPath(e.target.value)}>
            {projects.length === 0 && <option value="">Nessun progetto</option>}
            {projects.map((p) => (
              <option key={p.path} value={p.path}>{p.name}</option>
            ))}
          </select>
          {exampleOnly && !hasRealEnv && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => handleCreateFromExample(exampleOnly.path)}
            >
              <FilePlus2 size={12} /> Crea .env da {exampleOnly.name}
            </button>
          )}
        </div>
        <div className="pane-scroll" style={{ padding: 6 }}>
          {files.length === 0 ? (
            <div style={{ padding: 12, color: "var(--text-muted)", fontSize: 12 }}>
              Nessun file <code>.env*</code> trovato in questo progetto.
            </div>
          ) : (
            files.map((f) => (
              <button
                key={f.path}
                type="button"
                className={`list-item-compact ${activeFile === f.path ? "active" : ""}`}
                onClick={() => setActiveFile(f.path)}
              >
                <span className="row truncate" style={{ gap: 6 }}>
                  <KeyRound size={12} />
                  <span className="mono truncate" style={{ fontSize: 11.5 }}>{f.rel_path}</span>
                </span>
                <span className="badge">{f.key_count}</span>
              </button>
            ))
          )}
        </div>
      </aside>

      <main className="detail-pane">
        <div className="detail-header" style={{ flexWrap: "wrap" }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
              {activeFile ? activeFile.split(/[\\/]/).pop() : ".env Inspector"}
            </h1>
            <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Screen-Share Safe: i valori sono mascherati di default.
            </div>
          </div>
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={() => setHideAll((h) => !h)}>
              {hideAll ? <Eye size={12} /> : <EyeOff size={12} />}
              {hideAll ? "Mostra tutti" : "Maschera tutti"}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!activeFile}
              onClick={() => {
                setEntries((e) => [...e, { key: "", value: "", line_number: e.length + 1, is_secret: false }]);
                setDirty(true);
              }}
            >
              <Plus size={12} /> Variabile
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={!dirty || !activeFile} onClick={handleSave}>
              <Save size={12} /> Salva
            </button>
          </div>
        </div>

        <div className="detail-scroll col" style={{ gap: 14 }}>
          {diff && (
            <div className="panel col">
              <div className="row-between">
                <span className="row" style={{ gap: 6, fontWeight: 600, fontSize: 12 }}>
                  <GitCompare size={13} style={{ color: "var(--accent)" }} />
                  Confronto con {diff.example_path.split(/[\\/]/).pop()}
                </span>
                {diff.missing_in_env.length > 0 && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={handleSyncMissing}>
                    Aggiungi {diff.missing_in_env.length} mancanti
                  </button>
                )}
              </div>
              <div className="row-wrap">
                <span className="badge badge-success">{diff.matched_count} ok</span>
                {diff.missing_in_env.length > 0 && (
                  <span className="badge badge-danger">Mancanti: {diff.missing_in_env.join(", ")}</span>
                )}
                {diff.empty_in_env.length > 0 && (
                  <span className="badge badge-warning">Vuote: {diff.empty_in_env.join(", ")}</span>
                )}
                {diff.extra_in_env.length > 0 && (
                  <span className="badge badge-info">Extra: {diff.extra_in_env.join(", ")}</span>
                )}
              </div>
            </div>
          )}

          {!activeFile ? (
            <div className="empty-state">
              <KeyRound size={26} />
              <h3>Nessun file .env selezionato</h3>
              <p>Seleziona un progetto con file <code>.env</code> o <code>.env.example</code> per ispezionare e confrontare le variabili in sicurezza.</p>
            </div>
          ) : (
            <div className="panel-tight">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: "32%" }}>Chiave</th>
                    <th>Valore</th>
                    <th style={{ width: 120, textAlign: "right" }}>Azioni</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry, idx) => {
                    const isHidden = hideAll && !revealed.has(entry.key);
                    return (
                      <tr key={idx}>
                        <td>
                          <input
                            className="input input-sm mono"
                            style={{ width: "100%" }}
                            value={entry.key}
                            onChange={(e) => {
                              setEntries((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, key: e.target.value } : it))
                              );
                              setDirty(true);
                            }}
                          />
                        </td>
                        <td>
                          {!isHidden && entry.value.includes("\n") ? (
                            // A one-line input would silently strip the line breaks of a private key.
                            <textarea
                              className="textarea mono"
                              style={{ width: "100%" }}
                              rows={Math.min(8, entry.value.split("\n").length)}
                              value={entry.value}
                              onChange={(e) => {
                                setEntries((prev) =>
                                  prev.map((it, i) => (i === idx ? { ...it, value: e.target.value } : it))
                                );
                                setDirty(true);
                              }}
                            />
                          ) : (
                          <input
                            className="input input-sm mono"
                            style={{ width: "100%" }}
                            readOnly={isHidden && entry.value.includes("\n")}
                            type={isHidden ? "password" : "text"}
                            value={entry.value}
                            onChange={(e) => {
                              setEntries((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, value: e.target.value } : it))
                              );
                              setDirty(true);
                            }}
                          />
                          )}
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <div className="row" style={{ justifyContent: "flex-end", gap: 3 }}>
                            <button type="button" className="btn btn-ghost btn-icon sm" onClick={() => toggleReveal(entry.key)} title="Mostra / Nascondi">
                              {isHidden ? <Eye size={12} /> : <EyeOff size={12} />}
                            </button>
                            <button type="button" className="btn btn-ghost btn-icon sm" onClick={() => { copyText(entry.value); onToast("success", `Copiato ${entry.key}`); }} title="Copia valore">
                              <Copy size={12} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon sm"
                              onClick={() => {
                                setEntries((prev) => prev.filter((_, i) => i !== idx));
                                setDirty(true);
                              }}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
