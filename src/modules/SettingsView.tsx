import React, { useEffect, useState } from "react";
import { FolderPlus, Trash2, Download, Upload, Save, RefreshCw, Plus } from "lucide-react";
import type { AdbStatus, AppSettings, OsInfo } from "../lib/types";
import { backend, isTauri } from "../lib/backend";

interface SettingsViewProps {
  settings: AppSettings;
  osInfo: OsInfo | null;
  adbStatus: AdbStatus | null;
  onSave: (next: AppSettings) => Promise<void>;
  onAddRoot: () => void;
  onAddManualProject?: () => void;
  onRefreshDevices: () => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  osInfo,
  adbStatus,
  onSave,
  onAddRoot,
  onAddManualProject,
  onRefreshDevices,
  onToast,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const handleSave = async () => {
    await onSave({
      ...draft,
      scan_roots: settings.scan_roots,
      manual_projects: settings.manual_projects,
    });
    onRefreshDevices();
    try {
      await backend.setGlobalShortcut(draft.global_shortcut ?? "");
      onToast("success", "Impostazioni salvate.");
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleExport = async () => {
    const data = await backend.exportBackup();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "devboard-backup.json";
    a.click();
    URL.revokeObjectURL(url);
    onToast("success", "Backup DevBoard esportato.");
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      await backend.importBackup(parsed);
      onToast("success", "Backup importato, ricarico l'interfaccia…");
      window.setTimeout(() => window.location.reload(), 900);
    } catch (err) {
      onToast("error", String(err));
    }
  };

  return (
    <div className="full-view">
      <div className="detail-header">
        <div>
          <h1 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Impostazioni & Sistema</h1>
          <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
            DevBoard {__APP_VERSION__} · {osInfo ? `${osInfo.os_version} · ${osInfo.arch} · ${osInfo.hostname}` : "Configurazione locale"}
          </div>
        </div>
        <button type="button" className="btn btn-primary" onClick={handleSave}>
          <Save size={13} /> Salva modifiche
        </button>
      </div>

      <div className="detail-scroll col" style={{ gap: 16, maxWidth: 820 }}>
        {/* Scan Roots */}
        <div className="panel col">
          <div className="section-label" style={{ marginBottom: 0 }}>
            <span>Cartelle Root Progetti</span>
            <button type="button" className="btn btn-sm" onClick={onAddRoot}>
              <FolderPlus size={12} /> Aggiungi cartella
            </button>
          </div>
          <div className="col" style={{ gap: 6 }}>
            {settings.scan_roots.length === 0 && (
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>Nessuna cartella root configurata.</div>
            )}
            {settings.scan_roots.map((r) => (
              <div key={r} className="row-between" style={{ padding: "6px 9px", background: "var(--bg-input)", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)" }}>
                <span className="mono truncate" style={{ fontSize: 12 }}>{r}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon sm"
                  onClick={() => onSave({ ...settings, scan_roots: settings.scan_roots.filter((x) => x !== r) })}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Manual Projects */}
        <div className="panel col">
          <div className="section-label" style={{ marginBottom: 0 }}>
            <span>Progetti Aggiunti Manualmente</span>
            {onAddManualProject && (
              <button type="button" className="btn btn-sm" onClick={onAddManualProject}>
                <Plus size={12} /> Aggiungi progetto
              </button>
            )}
          </div>
          <div className="col" style={{ gap: 6 }}>
            {settings.manual_projects.length === 0 && (
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                Nessun singolo progetto aggiunto manualmente.
              </div>
            )}
            {settings.manual_projects.map((p) => (
              <div key={p} className="row-between" style={{ padding: "6px 9px", background: "var(--bg-input)", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)" }}>
                <span className="mono truncate" style={{ fontSize: 12 }}>{p}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon sm"
                  onClick={() => onSave({ ...settings, manual_projects: settings.manual_projects.filter((x) => x !== p) })}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* IDE / Terminal / ADB */}
        <div className="panel col">
          <span className="section-label" style={{ marginBottom: 0 }}>Integrazioni OS (Windows / Linux / macOS)</span>
          <div className="grid-2">
            <label className="col" style={{ gap: 4, fontSize: 12 }}>
              IDE Preferito
              <input
                className="input mono"
                value={draft.preferred_ide}
                onChange={(e) => setDraft({ ...draft, preferred_ide: e.target.value })}
                placeholder="auto (code, cursor, windsurf, zed, idea64.exe…)"
              />
            </label>
            <label className="col" style={{ gap: 4, fontSize: 12 }}>
              Terminale Preferito
              <input
                className="input mono"
                value={draft.preferred_terminal}
                onChange={(e) => setDraft({ ...draft, preferred_terminal: e.target.value })}
                placeholder="auto (wt -d, powershell, alacritty…)"
              />
            </label>
          </div>
          <label className="col" style={{ gap: 4, fontSize: 12 }}>
            <span className="row-between">
              <span>Percorso ADB personalizzato (opzionale)</span>
              <span className="badge">{adbStatus?.available ? `Rilevato: ${adbStatus.path}` : "Non trovato"}</span>
            </span>
            <div className="row">
              <input
                className="input mono"
                style={{ flex: 1 }}
                value={draft.adb_path}
                onChange={(e) => setDraft({ ...draft, adb_path: e.target.value })}
                placeholder="es. C:\Users\Nome\AppData\Local\Android\Sdk\platform-tools\adb.exe"
              />
              <button type="button" className="btn btn-sm" onClick={onRefreshDevices}>
                <RefreshCw size={12} /> Rileva
              </button>
            </div>
          </label>
          <label className="col" style={{ gap: 4, fontSize: 12 }}>
            <span className="row-between">
              <span>GitHub Token (opzionale — fallback REST API per Pull Requests)</span>
              <span className="badge">{draft.github_token ? "Configurato" : "Non impostato"}</span>
            </span>
            <input
              id="settings-github-token"
              type="password"
              className="input mono"
              value={draft.github_token ?? ""}
              onChange={(e) => setDraft({ ...draft, github_token: e.target.value })}
              placeholder="ghp_… (non richiesto se usi `gh auth login`, mai incluso nei backup JSON)"
            />
          </label>
        </div>

        {isTauri() && (
          <div className="panel col">
            <span className="section-label" style={{ marginBottom: 0 }}>Scorciatoia globale</span>
            <label className="col" style={{ gap: 4, fontSize: 12 }}>
              Mostra o nasconde DevBoard da qualunque programma. Lascia vuoto per disattivarla.
              <input
                id="settings-global-shortcut"
                className="input mono"
                style={{ maxWidth: 260 }}
                value={draft.global_shortcut ?? ""}
                onChange={(e) => setDraft({ ...draft, global_shortcut: e.target.value })}
                placeholder="es. Ctrl+Alt+D"
              />
            </label>
          </div>
        )}

        {/* Preferences */}
        <div className="panel col">
          <span className="section-label" style={{ marginBottom: 0 }}>Aspetto & Privacy</span>
          <div className="grid-2">
            <label className="col" style={{ gap: 4, fontSize: 12 }}>
              Tema IDE
              <select className="select" value={draft.theme} onChange={(e) => setDraft({ ...draft, theme: e.target.value })}>
                <option value="dark">Obsidian Dark</option>
                <option value="light">Nordic Light</option>
              </select>
            </label>
            <label className="col" style={{ gap: 4, fontSize: 12 }}>
              Lingua Interfaccia
              <select className="select" value={draft.language} onChange={(e) => setDraft({ ...draft, language: e.target.value })}>
                <option value="it">Italiano</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>
          <div className="row-wrap" style={{ gap: 18, paddingTop: 4 }}>
            <label className="switch">
              <input
                type="checkbox"
                checked={draft.clipboard_watcher}
                onChange={(e) => setDraft({ ...draft, clipboard_watcher: e.target.checked })}
              />
              Monitora Appunti & Smart Detection
            </label>
            <label className="switch">
              <input
                type="checkbox"
                checked={draft.mask_env_by_default}
                onChange={(e) => setDraft({ ...draft, mask_env_by_default: e.target.checked })}
              />
              Maschera valori .env di default
            </label>
          </div>
        </div>

        {/* Backup */}
        <div className="panel row-between">
          <div>
            <div style={{ fontWeight: 600 }}>Backup Locale JSON</div>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              Impostazioni, note, comandi, gruppi di avvio, scratchpad e richieste HTTP. Attenzione: include in chiaro le variabili e le credenziali salvate nel client HTTP.
            </div>
          </div>
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={handleExport}>
              <Download size={12} /> Esporta
            </button>
            <label className="btn btn-sm" style={{ cursor: "pointer" }}>
              <Upload size={12} /> Importa
              <input type="file" accept=".json" style={{ display: "none" }} onChange={handleImport} />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};
