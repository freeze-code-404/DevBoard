import React, { useMemo, useState } from "react";
import {
  Search,
  RefreshCw,
  Skull,
  Shield,
  Globe,
  Smartphone,
  Cpu,
  HardDrive,
  Activity,
  MemoryStick,
} from "lucide-react";
import type { PortEntry, TelemetrySnapshot } from "../lib/types";
import { backend, formatBytes } from "../lib/backend";

interface PortsViewProps {
  ports: PortEntry[];
  telemetry: TelemetrySnapshot | null;
  deviceSerial: string | null;
  onRefresh: () => void;
  onTestHttp: (url: string) => void;
  onForwardUsb: (port: number) => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

export const PortsView: React.FC<PortsViewProps> = ({
  ports,
  telemetry,
  deviceSerial,
  onRefresh,
  onTestHttp,
  onForwardUsb,
  onToast,
}) => {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<"all" | "dev" | "db" | "TCP" | "UDP">("all");
  const [confirmKill, setConfirmKill] = useState<PortEntry | null>(null);
  const [showTopProcs, setShowTopProcs] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ports.filter((p) => {
      if (category === "dev" && p.category !== "dev") return false;
      if (category === "db" && p.category !== "db") return false;
      if (category === "TCP" && p.protocol !== "TCP") return false;
      if (category === "UDP" && p.protocol !== "UDP") return false;
      if (!q) return true;
      return (
        String(p.port).includes(q) ||
        p.process_name.toLowerCase().includes(q) ||
        p.cmd.toLowerCase().includes(q) ||
        String(p.pid ?? "").includes(q)
      );
    });
  }, [ports, query, category]);

  const ramPct =
    telemetry && telemetry.ram_total_bytes > 0
      ? (telemetry.ram_used_bytes / telemetry.ram_total_bytes) * 100
      : 0;
  const diskPct =
    telemetry && telemetry.disk_total_bytes > 0
      ? (telemetry.disk_used_bytes / telemetry.disk_total_bytes) * 100
      : 0;
  const cpuPct = telemetry?.cpu_total_percent ?? 0;

  const meterClass = (pct: number) => (pct >= 85 ? "danger" : pct >= 65 ? "warn" : "ok");

  const handleKill = async (entry: PortEntry, force: boolean) => {
    if (!entry.pid) return;
    try {
      const msg = await backend.killProcess(entry.pid, force);
      onToast("success", msg);
      setConfirmKill(null);
      setTimeout(onRefresh, 350);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  return (
    <div className="full-view">
      {/* Live System Telemetry Strip */}
      <div className="telemetry-strip">
        <div className="metric-cell">
          <div className="metric-label">
            <span>CPU</span>
            <Cpu size={12} />
          </div>
          <div className="metric-value">
            {telemetry ? `${cpuPct.toFixed(1)}%` : "—"}
          </div>
          <div className="meter-track">
            <div className={`meter-fill ${meterClass(cpuPct)}`} style={{ width: `${Math.min(100, cpuPct)}%` }} />
          </div>
          <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
            {telemetry ? `${telemetry.cpu_count} core logici` : "Caricamento…"}
          </span>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>RAM</span>
            <MemoryStick size={12} />
          </div>
          <div className="metric-value">
            {telemetry ? `${ramPct.toFixed(0)}%` : "—"}
          </div>
          <div className="meter-track">
            <div className={`meter-fill ${meterClass(ramPct)}`} style={{ width: `${Math.min(100, ramPct)}%` }} />
          </div>
          <span className="mono" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
            {telemetry ? `${formatBytes(telemetry.ram_used_bytes)} / ${formatBytes(telemetry.ram_total_bytes)}` : "—"}
          </span>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>Disco</span>
            <HardDrive size={12} />
          </div>
          <div className="metric-value">
            {telemetry ? `${diskPct.toFixed(0)}%` : "—"}
          </div>
          <div className="meter-track">
            <div className={`meter-fill ${meterClass(diskPct)}`} style={{ width: `${Math.min(100, diskPct)}%` }} />
          </div>
          <span className="mono" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
            {telemetry ? `${formatBytes(telemetry.disk_used_bytes)} / ${formatBytes(telemetry.disk_total_bytes)}` : "—"}
          </span>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>Porte in Ascolto</span>
            <Activity size={12} />
          </div>
          <div className="metric-value">{ports.length}</div>
          <div className="row" style={{ gap: 6, marginTop: 2 }}>
            <span className="badge badge-accent">{ports.filter((p) => p.category === "dev").length} dev</span>
            <span className="badge badge-info">{ports.filter((p) => p.category === "db").length} db</span>
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="toolbar">
        <div className="row-wrap" style={{ gap: 8 }}>
          <div className="search-box" style={{ width: 260 }}>
            <Search size={13} />
            <input
              id="ports-search"
              className="input input-sm"
              placeholder="Cerca porta (3000), processo o PID…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="chip-row">
            {(["all", "dev", "db", "TCP", "UDP"] as const).map((c) => (
              <button
                key={c}
                type="button"
                className={`chip ${category === c ? "active" : ""}`}
                onClick={() => setCategory(c)}
              >
                {c === "all" ? "Tutte" : c === "dev" ? "Dev" : c === "db" ? "Database" : c}
              </button>
            ))}
          </div>
        </div>

        <div className="row">
          <button
            type="button"
            className={`btn btn-sm ${showTopProcs ? "btn-primary" : ""}`}
            onClick={() => setShowTopProcs((s) => !s)}
          >
            Top Processi RAM
          </button>
          <button type="button" className="btn btn-sm" onClick={onRefresh}>
            <RefreshCw size={12} /> Aggiorna
          </button>
        </div>
      </div>

      {/* Ports Table or Top Processes */}
      <div className="data-table-wrap">
        {!showTopProcs ? (
          <table className="data-table">
            <thead>
              <tr>
                <th>Porta</th>
                <th>Proto</th>
                <th>Indirizzo</th>
                <th>Processo</th>
                <th>PID</th>
                <th>RAM</th>
                <th>Categoria</th>
                <th style={{ textAlign: "right" }}>Azioni</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center", padding: 36, color: "var(--text-muted)" }}>
                    Nessuna porta trovata con i filtri attuali.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => (
                  <tr key={`${p.protocol}-${p.local_addr}-${p.port}-${p.pid ?? "x"}`}>
                    <td className="mono tabular" style={{ fontWeight: 600, color: "var(--accent)" }}>
                      :{p.port}
                    </td>
                    <td>
                      <span className="badge mono">{p.protocol}</span>
                    </td>
                    <td className="mono" style={{ color: "var(--text-secondary)", fontSize: 11.5 }}>
                      {p.local_addr}
                    </td>
                    <td>
                      <div style={{ fontWeight: 500 }}>{p.process_name}</div>
                      {p.cmd && (
                        <div className="mono truncate" style={{ fontSize: 10.5, color: "var(--text-muted)", maxWidth: 320 }} title={p.cmd}>
                          {p.cmd}
                        </div>
                      )}
                    </td>
                    <td className="mono tabular" style={{ color: "var(--text-secondary)" }}>
                      {p.pid ?? "—"}
                    </td>
                    <td className="mono tabular" style={{ color: "var(--text-secondary)" }}>
                      {p.memory_bytes > 0 ? formatBytes(p.memory_bytes) : "—"}
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          p.category === "dev"
                            ? "badge-accent"
                            : p.category === "db"
                            ? "badge-info"
                            : p.category === "system"
                            ? "badge-warning"
                            : ""
                        }`}
                      >
                        {p.category}
                      </span>
                    </td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <div className="row" style={{ justifyContent: "flex-end", gap: 4 }}>
                        {p.protocol === "TCP" && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon sm"
                            title={`Testa http://127.0.0.1:${p.port} in HTTP Inspector`}
                            onClick={() => onTestHttp(`http://127.0.0.1:${p.port}`)}
                          >
                            <Globe size={13} />
                          </button>
                        )}
                        {p.protocol === "TCP" && deviceSerial && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon sm"
                            title={`Espone porta ${p.port} via USB su Android (adb reverse)`}
                            onClick={() => onForwardUsb(p.port)}
                          >
                            <Smartphone size={13} />
                          </button>
                        )}
                        {p.is_protected || !p.pid ? (
                          <span className="btn btn-ghost btn-icon sm" title="Processo di sistema protetto" style={{ opacity: 0.4 }}>
                            <Shield size={13} />
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setConfirmKill(p)}
                          >
                            <Skull size={12} /> Kill
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Processo</th>
                <th>PID</th>
                <th>RAM</th>
                <th>CPU</th>
                <th>Stato</th>
                <th style={{ textAlign: "right" }}>Azioni</th>
              </tr>
            </thead>
            <tbody>
              {(telemetry?.top_processes ?? []).map((proc) => (
                <tr key={proc.pid}>
                  <td>
                    <div style={{ fontWeight: 500 }}>{proc.name}</div>
                    <div className="mono truncate" style={{ fontSize: 10.5, color: "var(--text-muted)", maxWidth: 420 }}>
                      {proc.cmd || proc.exe}
                    </div>
                  </td>
                  <td className="mono tabular">{proc.pid}</td>
                  <td className="mono tabular">{formatBytes(proc.memory_bytes)}</td>
                  <td className="mono tabular">{proc.cpu_percent.toFixed(1)}%</td>
                  <td>
                    {proc.is_protected ? (
                      <span className="badge badge-warning">Protetto</span>
                    ) : (
                      <span className="badge">Utente</span>
                    )}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {!proc.is_protected && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() =>
                          setConfirmKill({
                            protocol: "PROC",
                            local_addr: "",
                            port: 0,
                            state: "RUNNING",
                            pid: proc.pid,
                            process_name: proc.name,
                            cmd: proc.cmd || proc.exe,
                            exe: proc.exe,
                            memory_bytes: proc.memory_bytes,
                            cpu_percent: proc.cpu_percent,
                            is_protected: proc.is_protected,
                            category: "other",
                          })
                        }
                      >
                        <Skull size={12} /> Termina
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {confirmKill && (
        <div className="modal-backdrop" onClick={() => setConfirmKill(null)}>
          <div className="dialog-modal" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="dialog-header">
              <h3>
                {confirmKill.port > 0
                  ? `Terminare processo su porta :${confirmKill.port}?`
                  : `Terminare processo ${confirmKill.process_name}?`}
              </h3>
            </div>
            <div className="dialog-body col">
              <div style={{ fontSize: 12.5 }}>
                Stai per terminare <strong>{confirmKill.process_name}</strong> (PID{" "}
                <span className="mono">{confirmKill.pid}</span>).
              </div>
              {confirmKill.cmd && (
                <div className="code-output" style={{ minHeight: "auto", maxHeight: 90 }}>
                  {confirmKill.cmd}
                </div>
              )}
            </div>
            <div className="dialog-footer">
              <button type="button" className="btn" onClick={() => setConfirmKill(null)}>
                Annulla
              </button>
              <button type="button" className="btn" onClick={() => handleKill(confirmKill, false)}>
                Termina (SIGTERM)
              </button>
              <button type="button" className="btn btn-danger" onClick={() => handleKill(confirmKill, true)}>
                Forza Kill
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
