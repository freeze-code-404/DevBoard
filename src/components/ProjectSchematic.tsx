import React, { useEffect, useMemo, useState } from "react";
import {
  RefreshCw,
  Copy,
  Layers,
  GitCommitHorizontal,
  FolderTree,
  Code2,
  Users,
  Box,
  AlertCircle,
} from "lucide-react";
import type { ArchNode, ProjectAnalytics } from "../lib/types";
import { backend, copyText, formatBytes } from "../lib/backend";

interface ProjectSchematicProps {
  projectPath: string;
  projectName: string;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

const LAYER_ORDER = ["entry", "frontend", "desktop", "backend", "core", "data", "infra"];

const LAYER_LABELS: Record<string, string> = {
  entry: "Entry / Client",
  frontend: "Frontend UI",
  desktop: "Desktop Shell",
  backend: "API / Backend",
  core: "Core / Logic",
  data: "Data / Storage",
  infra: "Infra / CI",
};

const LAYER_COLORS: Record<string, string> = {
  entry: "var(--info)",
  frontend: "var(--accent)",
  desktop: "#4fb3d9",
  backend: "var(--success)",
  core: "#e08b55",
  data: "var(--warning)",
  infra: "var(--text-muted)",
};

function sanitizeMermaidId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_]/g, "_");
}

function buildMermaidDiagram(data: ProjectAnalytics): string {
  const lines = ["flowchart LR"];
  for (const n of data.architecture_nodes) {
    const safeId = sanitizeMermaidId(n.id);
    const label = n.label.replace(/"/g, "'");
    const sub = n.subtitle ? `<br/>${n.subtitle.replace(/"/g, "'")}` : "";
    lines.push(`  ${safeId}["${label}${sub}"]`);
  }
  for (const e of data.architecture_edges) {
    const f = sanitizeMermaidId(e.from);
    const t = sanitizeMermaidId(e.to);
    const lbl = e.label ? `|"${e.label.replace(/"/g, "'")}"|` : "";
    lines.push(`  ${f} -->${lbl} ${t}`);
  }
  return lines.join("\n");
}

export const ProjectSchematic: React.FC<ProjectSchematicProps> = ({
  projectPath,
  projectName,
  onToast,
}) => {
  const [data, setData] = useState<ProjectAnalytics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<ArchNode | null>(null);
  const [hoveredWeek, setHoveredWeek] = useState<number | null>(null);

  const loadAnalytics = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await backend.getProjectAnalytics(projectPath);
      setData(res);
      setSelectedNode(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics();
  }, [projectPath]);

  const layout = useMemo(() => {
    if (!data || data.architecture_nodes.length === 0) {
      return { width: 720, height: 180, positions: new Map<string, { x: number; y: number }>(), columns: [] as { layer: string; nodes: ArchNode[]; x: number }[] };
    }
    const grouped = new Map<string, ArchNode[]>();
    for (const n of data.architecture_nodes) {
      const key = LAYER_ORDER.includes(n.layer) ? n.layer : "core";
      const list = grouped.get(key) ?? [];
      list.push(n);
      grouped.set(key, list);
    }
    const orderedLayers = LAYER_ORDER.filter((l) => grouped.has(l));
    const nodeW = 166;
    const nodeH = 66;
    const colGap = 92;
    const rowGap = 24;
    const padX = 28;
    const padY = 44;
    const padBottom = 46;

    let maxRows = 1;
    for (const l of orderedLayers) {
      maxRows = Math.max(maxRows, grouped.get(l)!.length);
    }

    const totalW = Math.max(680, padX * 2 + orderedLayers.length * nodeW + Math.max(0, orderedLayers.length - 1) * colGap);
    const totalH = Math.max(220, padY + padBottom + maxRows * nodeH + Math.max(0, maxRows - 1) * rowGap);

    const positions = new Map<string, { x: number; y: number }>();
    const columns: { layer: string; nodes: ArchNode[]; x: number }[] = [];

    orderedLayers.forEach((layer, colIdx) => {
      const nodes = grouped.get(layer)!;
      const x = padX + colIdx * (nodeW + colGap);
      const colContentH = nodes.length * nodeH + Math.max(0, nodes.length - 1) * rowGap;
      const startY = padY + (totalH - padY - padBottom - colContentH) / 2;
      nodes.forEach((node, rowIdx) => {
        positions.set(node.id, { x, y: startY + rowIdx * (nodeH + rowGap) });
      });
      columns.push({ layer, nodes, x });
    });

    return { width: totalW, height: totalH, positions, columns, nodeW, nodeH };
  }, [data]);

  const activeFocusId = hoveredNodeId ?? selectedNode?.id ?? null;

  const totalDeps = useMemo(() => {
    if (!data) return 0;
    return data.manifest_deps.reduce((acc, d) => acc + d.direct + d.dev, 0);
  }, [data]);

  const maxFolderLines = useMemo(() => {
    if (!data || data.top_folders.length === 0) return 1;
    return Math.max(1, ...data.top_folders.map((f) => f.lines));
  }, [data]);

  const maxWeekCommits = useMemo(() => {
    if (!data || data.activity_weeks.length === 0) return 1;
    return Math.max(1, ...data.activity_weeks.map((w) => w.commits));
  }, [data]);

  const maxDayCommits = useMemo(() => {
    if (!data || data.activity_days.length === 0) return 1;
    return Math.max(1, ...data.activity_days.map((d) => d.count));
  }, [data]);

  const heatLevel = (count: number) => {
    if (count <= 0) return 0;
    const ratio = count / maxDayCommits;
    if (ratio <= 0.25) return 1;
    if (ratio <= 0.5) return 2;
    if (ratio <= 0.75) return 3;
    return 4;
  };

  if (loading && !data) {
    return (
      <div className="panel" style={{ padding: 28, textAlign: "center", color: "var(--text-muted)" }}>
        Analisi architettura, linguaggi e cronologia Git di <strong>{projectName}</strong>…
      </div>
    );
  }

  if (error) {
    return (
      <div className="panel row-between">
        <span className="row" style={{ gap: 8, color: "var(--danger)" }}>
          <AlertCircle size={15} /> {error}
        </span>
        <button type="button" className="btn btn-sm" onClick={loadAnalytics}>
          <RefreshCw size={12} /> Riprova
        </button>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="col" style={{ gap: 16 }}>
      {/* Top KPI Strip */}
      <div className="schematic-kpi-strip">
        <div className="schematic-kpi">
          <span className="kpi-label">File Sorgente</span>
          <span className="kpi-value tabular">{data.total_files.toLocaleString("it-IT")}</span>
        </div>
        <div className="schematic-kpi">
          <span className="kpi-label">Righe di Codice</span>
          <span className="kpi-value tabular">{data.total_lines.toLocaleString("it-IT")}</span>
        </div>
        <div className="schematic-kpi">
          <span className="kpi-label">Peso Sorgenti</span>
          <span className="kpi-value tabular">{formatBytes(data.total_bytes)}</span>
        </div>
        <div className="schematic-kpi">
          <span className="kpi-label">Commit Totali</span>
          <span className="kpi-value tabular">{data.total_commits.toLocaleString("it-IT")}</span>
        </div>
        <div className="schematic-kpi">
          <span className="kpi-label">Dipendenze</span>
          <span className="kpi-value tabular">{totalDeps.toLocaleString("it-IT")}</span>
        </div>
      </div>

      {/* Interactive SVG Architecture Schematic */}
      <div className="panel-tight">
        <div className="pane-header">
          <span className="row" style={{ gap: 6 }}>
            <Layers size={13} style={{ color: "var(--accent)" }} />
            <span className="pane-title">Schema Architetturale Progetto ({data.architecture_nodes.length} nodi)</span>
          </span>
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={data.architecture_nodes.length === 0}
              onClick={() => {
                copyText(buildMermaidDiagram(data));
                onToast("success", "Diagramma Mermaid copiato negli appunti.");
              }}
            >
              <Copy size={11} /> Copia Mermaid
            </button>
            <button type="button" className="btn btn-sm" disabled={loading} onClick={loadAnalytics}>
              <RefreshCw size={11} /> Aggiorna
            </button>
          </div>
        </div>

        {data.architecture_nodes.length === 0 ? (
          <div style={{ padding: 18, fontSize: 12, color: "var(--text-muted)" }}>
            Nessun modulo architetturale rilevato automaticamente in questa cartella.
          </div>
        ) : (
          <div className="schematic-canvas-wrap">
            <svg
              className="schematic-svg"
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              style={{ width: "100%", minWidth: Math.min(layout.width, 620), height: "auto" }}
            >
              <defs>
                <marker
                  id="devboard-arch-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--border-strong)" />
                </marker>
                <marker
                  id="devboard-arch-arrow-active"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--accent)" />
                </marker>
              </defs>

              {/* Layer headers */}
              {layout.columns.map((col) => (
                <text
                  key={col.layer}
                  x={col.x + (layout.nodeW ?? 166) / 2}
                  y={22}
                  textAnchor="middle"
                  className="schematic-layer-label"
                >
                  {LAYER_LABELS[col.layer] ?? col.layer.toUpperCase()}
                </text>
              ))}

              {/* Curved edges */}
              {data.architecture_edges.map((edge, idx) => {
                const pFrom = layout.positions.get(edge.from);
                const pTo = layout.positions.get(edge.to);
                if (!pFrom || !pTo) return null;
                const nodeW = layout.nodeW ?? 166;
                const nodeH = layout.nodeH ?? 66;
                const colStep = nodeW + 92;
                const colSpan = Math.round(Math.abs(pTo.x - pFrom.x) / colStep);
                const isSkip = colSpan > 1 && Math.abs(pFrom.y - pTo.y) < nodeH;

                let d: string;
                let midX: number;
                let midY: number;

                if (isSkip) {
                  const startX = pFrom.x + nodeW * 0.65;
                  const startY = pFrom.y + nodeH;
                  const endX = pTo.x + nodeW * 0.35;
                  const endY = pTo.y + nodeH;
                  const dipY = Math.max(startY, endY) + 26 + (idx % 2) * 14;
                  d = `M ${startX} ${startY} C ${startX} ${dipY}, ${endX} ${dipY}, ${endX} ${endY}`;
                  midX = (startX + endX) / 2;
                  midY = dipY - 6;
                } else {
                  const startX = pFrom.x <= pTo.x ? pFrom.x + nodeW : pFrom.x;
                  const startY = pFrom.y + nodeH / 2;
                  const endX = pFrom.x <= pTo.x ? pTo.x : pTo.x + nodeW;
                  const endY = pTo.y + nodeH / 2;
                  const dx = Math.max(36, Math.abs(endX - startX) * 0.45);
                  const cp1X = pFrom.x <= pTo.x ? startX + dx : startX - dx;
                  const cp2X = pFrom.x <= pTo.x ? endX - dx : endX + dx;
                  d = `M ${startX} ${startY} C ${cp1X} ${startY}, ${cp2X} ${endY}, ${endX} ${endY}`;
                  midX = (startX + endX) / 2;
                  midY = (startY + endY) / 2 - 9;
                }

                const isConnected =
                  activeFocusId !== null && (edge.from === activeFocusId || edge.to === activeFocusId);
                const isDimmed = activeFocusId !== null && !isConnected;
                const pillW = Math.max(28, edge.label.length * 5.8 + 12);

                return (
                  <g key={`${edge.from}-${edge.to}-${idx}`} opacity={isDimmed ? 0.2 : 1}>
                    <path
                      d={d}
                      fill="none"
                      stroke={isConnected ? "var(--accent)" : "var(--border-strong)"}
                      strokeWidth={isConnected ? 2 : 1.4}
                      strokeDasharray={isSkip ? "4 3" : undefined}
                      markerEnd={
                        isConnected ? "url(#devboard-arch-arrow-active)" : "url(#devboard-arch-arrow)"
                      }
                    />
                    {edge.label && (
                      <g transform={`translate(${midX}, ${midY})`}>
                        <rect
                          x={-pillW / 2}
                          y={-9}
                          width={pillW}
                          height={14}
                          rx={4}
                          fill="var(--bg-canvas)"
                          stroke="var(--border-subtle)"
                          strokeWidth={0.8}
                        />
                        <text x={0} y={1} textAnchor="middle" className="schematic-edge-label">
                          {edge.label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Nodes */}
              {data.architecture_nodes.map((node) => {
                const pos = layout.positions.get(node.id);
                if (!pos) return null;
                const nodeW = layout.nodeW ?? 166;
                const nodeH = layout.nodeH ?? 66;
                const accentColor = LAYER_COLORS[node.layer] ?? "var(--accent)";
                const isSelected = selectedNode?.id === node.id;
                const isHovered = hoveredNodeId === node.id;
                const isRelated =
                  activeFocusId === null ||
                  activeFocusId === node.id ||
                  data.architecture_edges.some(
                    (e) =>
                      (e.from === activeFocusId && e.to === node.id) ||
                      (e.to === activeFocusId && e.from === node.id)
                  );

                return (
                  <g
                    key={node.id}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    opacity={isRelated ? 1 : 0.3}
                    style={{ cursor: "pointer" }}
                    onMouseEnter={() => setHoveredNodeId(node.id)}
                    onMouseLeave={() => setHoveredNodeId(null)}
                    onClick={() => setSelectedNode((prev) => (prev?.id === node.id ? null : node))}
                  >
                    <rect
                      width={nodeW}
                      height={nodeH}
                      rx={6}
                      fill="var(--bg-surface)"
                      stroke={isSelected || isHovered ? "var(--accent)" : "var(--border-default)"}
                      strokeWidth={isSelected ? 2 : 1}
                    />
                    <rect width={4} height={nodeH} rx={2} fill={accentColor} />
                    <text x={14} y={24} className="schematic-node-title">
                      {node.label.length > 20 ? `${node.label.slice(0, 19)}…` : node.label}
                    </text>
                    <text x={14} y={40} className="schematic-node-sub">
                      {node.subtitle.length > 24 ? `${node.subtitle.slice(0, 23)}…` : node.subtitle}
                    </text>
                    {node.metric && (
                      <text x={14} y={56} className="schematic-node-metric">
                        {node.metric.length > 24 ? `${node.metric.slice(0, 23)}…` : node.metric}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        )}

        {/* Selected Node Inspector Strip */}
        {selectedNode && (
          <div className="schematic-detail-bar">
            <div className="row-wrap" style={{ gap: 8 }}>
              <Box size={13} style={{ color: "var(--accent)" }} />
              <strong>{selectedNode.label}</strong>
              <span className="badge">{LAYER_LABELS[selectedNode.layer] ?? selectedNode.layer}</span>
              <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                {selectedNode.subtitle}
              </span>
              {selectedNode.metric && (
                <span className="badge mono">{selectedNode.metric}</span>
              )}
              {selectedNode.path && (
                <span className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  {selectedNode.path}
                </span>
              )}
            </div>
            {selectedNode.path && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  copyText(selectedNode.path);
                  onToast("success", `Path copiato: ${selectedNode.path}`);
                }}
              >
                <Copy size={11} /> Copia path
              </button>
            )}
          </div>
        )}
      </div>

      {/* Languages & Top Folders Charts */}
      <div className="grid-2" style={{ alignItems: "stretch" }}>
        {/* Language Composition */}
        <div className="panel col" style={{ gap: 10 }}>
          <div className="section-label" style={{ marginBottom: 0 }}>
            <span className="row" style={{ gap: 6 }}>
              <Code2 size={13} style={{ color: "var(--accent)" }} />
              Composizione Linguaggi
            </span>
            <span className="mono" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
              {data.languages.length} rilevati
            </span>
          </div>

          {data.languages.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--text-muted)" }}>Nessun file sorgente rilevato.</div>
          ) : (
            <>
              <div className="lang-stacked-bar" aria-label="Distribuzione linguaggi">
                {data.languages.map((l) => (
                  <div
                    key={l.name}
                    className="lang-seg"
                    style={{ width: `${Math.max(1.2, l.percent)}%`, background: l.color }}
                    title={`${l.name}: ${l.percent}% (${l.lines.toLocaleString("it-IT")} LOC)`}
                  />
                ))}
              </div>
              <div className="col" style={{ gap: 5 }}>
                {data.languages.map((l) => (
                  <div key={l.name} className="lang-legend-row">
                    <span className="row truncate" style={{ gap: 7, minWidth: 0 }}>
                      <span className="lang-dot" style={{ background: l.color }} />
                      <span style={{ fontWeight: 500 }}>{l.name}</span>
                      <span className="mono" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                        {l.files} file
                      </span>
                    </span>
                    <span className="row tabular mono" style={{ gap: 10, fontSize: 11 }}>
                      <span style={{ color: "var(--text-secondary)" }}>{l.lines.toLocaleString("it-IT")} LOC</span>
                      <span style={{ minWidth: 42, textAlign: "right", fontWeight: 600 }}>
                        {l.percent.toFixed(1)}%
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Top Folders Bar Chart */}
        <div className="panel col" style={{ gap: 10 }}>
          <div className="section-label" style={{ marginBottom: 0 }}>
            <span className="row" style={{ gap: 6 }}>
              <FolderTree size={13} style={{ color: "var(--accent)" }} />
              Struttura Cartelle (per LOC)
            </span>
            {data.manifest_deps.length > 0 && (
              <span className="row" style={{ gap: 4 }}>
                {data.manifest_deps.map((d) => (
                  <span key={d.ecosystem} className="badge mono" title={`${d.direct} dirette · ${d.dev} dev`}>
                    {d.ecosystem}: {d.direct}+{d.dev}
                  </span>
                ))}
              </span>
            )}
          </div>

          <div className="col" style={{ gap: 7 }}>
            {data.top_folders.map((f) => {
              const pct = Math.max(2, (f.lines / maxFolderLines) * 100);
              return (
                <div
                  key={f.path}
                  className="folder-bar-row"
                  title={`${f.name}/ — ${f.files} file, ${f.lines} LOC, ${formatBytes(f.bytes)}${f.children.length ? ` · sotto: ${f.children.slice(0, 6).join(", ")}` : ""}`}
                >
                  <div className="row-between" style={{ fontSize: 11.5 }}>
                    <span className="row truncate" style={{ gap: 6 }}>
                      <span className="mono" style={{ fontWeight: 600 }}>{f.name}/</span>
                      <span className="badge">{f.kind}</span>
                    </span>
                    <span className="mono tabular" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                      {f.lines.toLocaleString("it-IT")} LOC · {f.files} file
                    </span>
                  </div>
                  <div className="meter-track">
                    <div className="meter-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Git Activity Charts + Heatmap + Contributors */}
      <div className="grid-2" style={{ alignItems: "stretch" }}>
        {/* 12-week bar chart */}
        <div className="panel col" style={{ gap: 10 }}>
          <div className="section-label" style={{ marginBottom: 0 }}>
            <span className="row" style={{ gap: 6 }}>
              <GitCommitHorizontal size={13} style={{ color: "var(--accent)" }} />
              Commit Ultime 12 Settimane
            </span>
            {hoveredWeek !== null && data.activity_weeks[hoveredWeek] && (
              <span className="badge badge-accent mono">
                Sett. {data.activity_weeks[hoveredWeek].week_label}: {data.activity_weeks[hoveredWeek].commits} commit
              </span>
            )}
          </div>
          <svg viewBox="0 0 420 120" className="activity-chart-svg">
            {data.activity_weeks.map((w, idx) => {
              const bw = 24;
              const gap = 10;
              const x = 8 + idx * (bw + gap);
              const h = Math.max(w.commits > 0 ? 8 : 2, (w.commits / maxWeekCommits) * 82);
              const y = 96 - h;
              const active = hoveredWeek === idx;
              return (
                <g
                  key={w.week_label}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => setHoveredWeek(idx)}
                  onMouseLeave={() => setHoveredWeek(null)}
                >
                  <rect
                    x={x}
                    y={10}
                    width={bw}
                    height={86}
                    fill="transparent"
                  />
                  <rect
                    x={x}
                    y={y}
                    width={bw}
                    height={h}
                    rx={3}
                    fill={
                      w.commits === 0
                        ? "var(--border-subtle)"
                        : active
                        ? "var(--accent-hover)"
                        : "var(--accent)"
                    }
                  />
                  <text x={x + bw / 2} y={112} textAnchor="middle" className="chart-axis-label">
                    {idx % 2 === 0 ? w.week_label : ""}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* 56-day Heatmap & Contributors */}
        <div className="panel col" style={{ gap: 12 }}>
          <div className="section-label" style={{ marginBottom: 0 }}>
            <span className="row" style={{ gap: 6 }}>
              <Users size={13} style={{ color: "var(--accent)" }} />
              Heatmap 56 Giorni & Contributors
            </span>
            <span className="row" style={{ gap: 4, fontSize: 10, color: "var(--text-muted)" }}>
              <span>-</span>
              {[0, 1, 2, 3, 4].map((lvl) => (
                <span key={lvl} className={`heat-cell heat-l${lvl}`} style={{ width: 9, height: 9 }} />
              ))}
              <span>+</span>
            </span>
          </div>

          <div className="heatmap-grid" aria-label="Commit ultimi 56 giorni">
            {data.activity_days.map((d) => (
              <div
                key={d.date}
                className={`heat-cell heat-l${heatLevel(d.count)}`}
                title={`${d.date}: ${d.count} commit`}
              />
            ))}
          </div>

          {data.contributors.length > 0 && (
            <div className="col" style={{ gap: 5, marginTop: 2 }}>
              {data.contributors.slice(0, 5).map((c) => (
                <div key={c.name} className="row-between" style={{ fontSize: 11.5 }}>
                  <span className="truncate" style={{ maxWidth: "50%" }}>{c.name}</span>
                  <div className="row" style={{ gap: 8, width: "48%" }}>
                    <div className="meter-track" style={{ flex: 1 }}>
                      <div className="meter-fill" style={{ width: `${Math.max(4, c.percent)}%`, background: "var(--success)" }} />
                    </div>
                    <span className="mono tabular" style={{ fontSize: 10.5, color: "var(--text-muted)", minWidth: 50, textAlign: "right" }}>
                      {c.commits} ({c.percent}%)
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
