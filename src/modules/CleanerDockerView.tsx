import React, { useEffect, useState } from "react";
import { HardDrive, Trash2, RefreshCw, Container, Play, Square, RotateCw, ScrollText } from "lucide-react";
import type { ArtifactEntry, DockerStatus } from "../lib/types";
import { backend, formatBytes } from "../lib/backend";

interface CleanerDockerViewProps {
  scanRoots: string[];
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

export const CleanerDockerView: React.FC<CleanerDockerViewProps> = ({ scanRoots, onToast }) => {
  const [tab, setTab] = useState<"cleaner" | "docker">("cleaner");
  const [artifacts, setArtifacts] = useState<ArtifactEntry[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [scanning, setScanning] = useState(false);

  const [docker, setDocker] = useState<DockerStatus | null>(null);
  const [dockerLogs, setDockerLogs] = useState<{ name: string; text: string } | null>(null);

  const scanDisk = async () => {
    setScanning(true);
    try {
      const list = await backend.scanArtifacts(scanRoots);
      setArtifacts(list);
      setSelected(new Set());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setScanning(false);
    }
  };

  const loadDocker = async () => {
    try {
      setDocker(await backend.listDockerContainers());
    } catch (e) {
      onToast("error", String(e));
    }
  };

  useEffect(() => {
    if (tab === "docker") loadDocker();
  }, [tab]);

  const totalSelectedBytes = artifacts
    .filter((a) => selected.has(a.path))
    .reduce((acc, a) => acc + a.size_bytes, 0);

  const handleTrash = async () => {
    if (selected.size === 0) return;
    try {
      const res = await backend.trashArtifacts(Array.from(selected));
      onToast(
        res.failed.length ? "info" : "success",
        `Spostati nel cestino ${res.removed.length} artefatti (${formatBytes(res.freed_bytes)} liberati).`
      );
      scanDisk();
    } catch (e) {
      onToast("error", String(e));
    }
  };

  return (
    <main className="full-view">
      <div className="tabs">
        <button type="button" className={`tab-btn ${tab === "cleaner" ? "active" : ""}`} onClick={() => setTab("cleaner")}>
          <HardDrive size={13} /> Disk Artifact Cleaner
        </button>
        <button type="button" className={`tab-btn ${tab === "docker" ? "active" : ""}`} onClick={() => setTab("docker")}>
          <Container size={13} /> Docker Monitor
        </button>
      </div>

      {tab === "cleaner" ? (
        <>
          <div className="toolbar">
            <div className="row-wrap">
              <button type="button" className="btn btn-primary btn-sm" onClick={scanDisk} disabled={scanning}>
                <RefreshCw size={12} /> {scanning ? "Scansione…" : "Scansiona cartelle root"}
              </button>
              <span className="badge mono">{artifacts.length} trovati</span>
              {selected.size > 0 && (
                <span className="badge badge-warning mono">
                  Selezionati: {formatBytes(totalSelectedBytes)}
                </span>
              )}
            </div>
            <button type="button" className="btn btn-danger btn-sm" disabled={selected.size === 0} onClick={handleTrash}>
              <Trash2 size={12} /> Sposta nel Cestino ({selected.size})
            </button>
          </div>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 34 }}>
                    <input
                      type="checkbox"
                      aria-label="Seleziona tutti gli artefatti"
                      checked={artifacts.length > 0 && selected.size === artifacts.length}
                      onChange={(e) => {
                        if (e.target.checked) setSelected(new Set(artifacts.map((a) => a.path)));
                        else setSelected(new Set());
                      }}
                    />
                  </th>
                  <th>Progetto</th>
                  <th>Artefatto</th>
                  <th>Percorso</th>
                  <th>Dimensione</th>
                  <th>File</th>
                  <th>Inattività</th>
                </tr>
              </thead>
              <tbody>
                {artifacts.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center", padding: 36, color: "var(--text-muted)" }}>
                      Avvia una scansione per trovare <code>node_modules</code>, <code>target</code>, <code>.venv</code>, <code>dist</code>, <code>build</code>, <code>.gradle</code> rigenerabili.
                    </td>
                  </tr>
                ) : (
                  artifacts.map((a) => (
                    <tr key={a.path}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.has(a.path)}
                          onChange={(e) => {
                            setSelected((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(a.path);
                              else next.delete(a.path);
                              return next;
                            });
                          }}
                        />
                      </td>
                      <td style={{ fontWeight: 500 }}>{a.project_name}</td>
                      <td><span className="badge badge-accent mono">{a.kind}</span></td>
                      <td className="mono truncate" style={{ fontSize: 11, color: "var(--text-muted)", maxWidth: 320 }} title={a.path}>
                        {a.path}
                      </td>
                      <td className="mono tabular" style={{ fontWeight: 600 }}>{formatBytes(a.size_bytes)}</td>
                      <td className="mono tabular" style={{ color: "var(--text-secondary)" }}>{a.file_count}</td>
                      <td className="mono tabular" style={{ color: "var(--text-secondary)" }}>{a.last_modified_days_ago}g fa</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="detail-scroll col" style={{ gap: 12 }}>
          <div className="row-between">
            <div className="row">
              <span className={`badge ${!docker ? "badge-info" : docker.daemon_running ? "badge-success" : "badge-warning"}`}>
                {!docker
                  ? "Controllo Docker…"
                  : docker.daemon_running
                  ? "Docker Daemon attivo"
                  : docker.cli_available
                  ? "Docker CLI presente, daemon fermo"
                  : "Docker non installato"}
              </span>
              {docker?.error && (
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{docker.error}</span>
              )}
            </div>
            <button type="button" className="btn btn-sm" onClick={loadDocker}>
              <RefreshCw size={12} /> Aggiorna
            </button>
          </div>

          <div className="panel-tight">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Container</th>
                  <th>Immagine</th>
                  <th>Stato</th>
                  <th>Porte</th>
                  <th style={{ textAlign: "right" }}>Azioni</th>
                </tr>
              </thead>
              <tbody>
                {!docker?.containers.length ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: "center", padding: 28, color: "var(--text-muted)" }}>
                      Nessun container rilevato.
                    </td>
                  </tr>
                ) : (
                  docker.containers.map((c) => (
                    <tr key={c.id}>
                      <td style={{ fontWeight: 500 }}>{c.name}</td>
                      <td className="mono" style={{ fontSize: 11.5 }}>{c.image}</td>
                      <td>
                        <span className={`badge ${c.state === "running" ? "badge-success" : ""}`}>{c.status}</span>
                      </td>
                      <td className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>{c.ports || "—"}</td>
                      <td style={{ textAlign: "right" }}>
                        <div className="row" style={{ justifyContent: "flex-end", gap: 4 }}>
                          {c.state !== "running" ? (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                backend
                                  .dockerAction(c.id, "start")
                                  .then(() => {
                                    onToast("success", `Avviato ${c.name}`);
                                    loadDocker();
                                  })
                                  .catch((e) => onToast("error", String(e)))
                              }
                            >
                              <Play size={11} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                backend
                                  .dockerAction(c.id, "stop")
                                  .then(() => {
                                    onToast("info", `Fermato ${c.name}`);
                                    loadDocker();
                                  })
                                  .catch((e) => onToast("error", String(e)))
                              }
                            >
                              <Square size={11} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              backend
                                .dockerAction(c.id, "restart")
                                .then(() => {
                                  onToast("success", `Riavviato ${c.name}`);
                                  loadDocker();
                                })
                                .catch((e) => onToast("error", String(e)))
                            }
                          >
                            <RotateCw size={11} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={async () => {
                              try {
                                const logs = await backend.dockerAction(c.id, "logs", 150);
                                setDockerLogs({ name: c.name, text: logs });
                              } catch (e) {
                                onToast("error", String(e));
                              }
                            }}
                          >
                            <ScrollText size={11} /> Logs
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {dockerLogs && (
            <div className="panel col">
              <div className="row-between">
                <span className="pane-title">Logs: {dockerLogs.name}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDockerLogs(null)}>Chiudi</button>
              </div>
              <pre className="code-output" style={{ margin: 0, maxHeight: 280 }}>{dockerLogs.text}</pre>
            </div>
          )}
        </div>
      )}
    </main>
  );
};
