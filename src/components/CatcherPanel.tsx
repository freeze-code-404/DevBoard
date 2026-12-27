import React, { useCallback, useEffect, useRef, useState } from "react";
import { Play, Square, Copy, Trash2, Plus, Webhook, CornerUpRight, ListChecks } from "lucide-react";
import type { CapturedRequest, CatcherConfig, CatcherStatus, MockRule, SavedHttpRequest } from "../lib/types";
import { backend, copyText, formatBytes } from "../lib/backend";
import { JsonHighlight } from "./JsonHighlight";

interface CatcherPanelProps {
  /** Loads a captured request into the HTTP client, ready to be sent to the real service. */
  onOpenInClient: (req: SavedHttpRequest) => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

const METHODS = ["ANY", "GET", "POST", "PUT", "PATCH", "DELETE"];

/** Headers that describe the original connection and would be wrong when sent again. */
const HOP_HEADERS = new Set(["host", "content-length", "connection", "transfer-encoding", "accept-encoding"]);

function prettyBody(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function toClientRequest(r: CapturedRequest): SavedHttpRequest {
  return {
    id: crypto.randomUUID(),
    name: `Webhook ${r.path}`,
    method: r.method,
    url: `{{BASE_URL}}${r.path}${r.query ? `?${r.query}` : ""}`,
    headers: r.headers
      .filter(([k]) => !HOP_HEADERS.has(k.toLowerCase()))
      .map(([key, value]) => ({ key, value, enabled: true })),
    params: [],
    body: r.body,
    auth_type: "none",
    auth_token: "",
    auth_user: "",
    auth_pass: "",
    folder: "Webhook",
    updated_at: Math.floor(Date.now() / 1000),
  };
}

export const CatcherPanel: React.FC<CatcherPanelProps> = ({ onOpenInClient, onToast }) => {
  const [status, setStatus] = useState<CatcherStatus | null>(null);
  const [draft, setDraft] = useState<CatcherConfig | null>(null);
  const [portText, setPortText] = useState("");
  const [rulesOpen, setRulesOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const saveTimer = useRef<number | null>(null);
  const pending = useRef<CatcherConfig | null>(null);

  const refresh = useCallback(async () => {
    try {
      const s = await backend.getCatcherStatus();
      setStatus(s);
      return s;
    } catch {
      return null;
    }
  }, []);

  const flush = useCallback(async () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    const config = pending.current;
    if (!config) return;
    pending.current = null;
    await backend.saveCatcherConfig(config);
  }, []);

  useEffect(() => {
    refresh().then((s) => {
      if (!s) return;
      setDraft(s.config);
      setPortText(String(s.config.port));
    });
    return () => {
      flush().catch(() => {});
    };
  }, [refresh, flush]);

  const running = status?.running ?? false;
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => !document.hidden && refresh(), 1000);
    return () => window.clearInterval(id);
  }, [running, refresh]);

  const fail = (e: unknown) => onToast("error", e instanceof Error ? e.message : String(e));

  const change = (next: CatcherConfig) => {
    setDraft(next);
    pending.current = next;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => flush().catch(fail), 400);
  };

  const act = async (action: "start" | "stop" | "clear") => {
    try {
      await flush();
      setStatus(await backend.catcherAction(action));
      if (action === "clear") setSelectedId(null);
    } catch (e) {
      fail(e);
    }
  };

  if (!draft || !status) return <div className="detail-scroll" />;

  const url = `http://127.0.0.1:${status.port}`;
  const portValid = /^\d+$/.test(portText) && Number(portText) >= 1 && Number(portText) <= 65535;
  const selected = status.requests.find((r) => r.id === selectedId) ?? status.requests[0] ?? null;
  const patchRule = (id: string, patch: Partial<MockRule>) =>
    change({ ...draft, rules: draft.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) });

  return (
    <>
      <div className="toolbar" style={{ flexWrap: "wrap" }}>
        <label className="row" style={{ gap: 6, fontSize: 12 }}>
          Porta
          <input
            id="catcher-port"
            className="input input-sm mono"
            style={{ width: 76 }}
            value={portText}
            disabled={running}
            inputMode="numeric"
            onChange={(e) => {
              setPortText(e.target.value);
              const n = Number(e.target.value);
              if (Number.isInteger(n) && n >= 1 && n <= 65535) change({ ...draft, port: n });
            }}
          />
        </label>
        {running ? (
          <>
            <button id="catcher-toggle" type="button" className="btn btn-danger" onClick={() => act("stop")}>
              <Square size={12} /> Ferma
            </button>
            <button
              type="button"
              className="btn mono"
              title="Copia indirizzo"
              onClick={() => copyText(url).then(() => onToast("success", "Indirizzo copiato."))}
            >
              <Copy size={12} /> {url}
            </button>
          </>
        ) : (
          <button
            id="catcher-toggle"
            type="button"
            className="btn btn-primary"
            disabled={!portValid}
            onClick={() => act("start")}
          >
            <Play size={12} /> Mettiti in ascolto
          </button>
        )}
        <label className="switch">
          <input type="checkbox" checked={draft.cors} onChange={(e) => change({ ...draft, cors: e.target.checked })} />
          CORS aperto
        </label>
        <span style={{ flex: 1 }} />
        <button
          id="catcher-rules"
          type="button"
          className={`btn ${rulesOpen ? "btn-primary" : ""}`}
          onClick={() => setRulesOpen((o) => !o)}
        >
          <ListChecks size={13} /> Risposte mock ({draft.rules.filter((r) => r.enabled).length})
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          title="Svuota richieste ricevute"
          disabled={status.requests.length === 0}
          onClick={() => act("clear")}
        >
          <Trash2 size={13} />
        </button>
      </div>

      {rulesOpen && (
        <div className="catcher-rules">
          <div className="row-between">
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              Vince la prima regola che corrisponde. Usa <code>*</code> in fondo al percorso per un prefisso, es.{" "}
              <code>/api/*</code>. Senza regole la risposta è <code>200 {"{\"ok\":true}"}</code>.
            </span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                change({
                  ...draft,
                  rules: [
                    ...draft.rules,
                    {
                      id: crypto.randomUUID(),
                      enabled: true,
                      method: "ANY",
                      path: "/",
                      status: 200,
                      content_type: "application/json",
                      body: '{"ok": true}',
                      delay_ms: 0,
                    },
                  ],
                })
              }
            >
              <Plus size={12} /> Nuova regola
            </button>
          </div>
          {draft.rules.map((r) => (
            <div key={r.id} className="catcher-rule">
              <input
                type="checkbox"
                checked={r.enabled}
                title="Attiva"
                onChange={(e) => patchRule(r.id, { enabled: e.target.checked })}
              />
              <select className="select select-sm mono" value={r.method} onChange={(e) => patchRule(r.id, { method: e.target.value })} aria-label="Metodo">
                {METHODS.map((m) => (
                  <option key={m} value={m}>{m === "ANY" ? "Tutti" : m}</option>
                ))}
              </select>
              <input className="input input-sm mono" value={r.path} placeholder="/percorso" aria-label="Percorso" onChange={(e) => patchRule(r.id, { path: e.target.value })} />
              <input
                className="input input-sm mono"
                value={r.status}
                title="Stato HTTP"
                aria-label="Stato HTTP"
                onChange={(e) => patchRule(r.id, { status: Math.min(999, Number(e.target.value.replace(/\D/g, "")) || 0) })}
              />
              <label className="row" style={{ gap: 4, fontSize: 11.5, color: "var(--text-muted)" }}>
                <input
                  className="input input-sm mono"
                  value={r.delay_ms}
                  title="Ritardo simulato"
                  aria-label="Ritardo in millisecondi"
                  onChange={(e) => patchRule(r.id, { delay_ms: Math.min(60000, Number(e.target.value.replace(/\D/g, "")) || 0) })}
                />
                ms
              </label>
              <textarea className="textarea mono" rows={2} value={r.body} placeholder="Corpo della risposta" aria-label="Corpo della risposta" onChange={(e) => patchRule(r.id, { body: e.target.value })} />
              <button type="button" className="btn btn-ghost btn-icon sm" title="Elimina regola" onClick={() => change({ ...draft, rules: draft.rules.filter((x) => x.id !== r.id) })}>
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      {!selected ? (
        <div className="empty-state" style={{ flex: 1, height: "auto" }}>
          <Webhook size={26} />
          <h3>{running ? "In attesa della prima richiesta" : "Guarda cosa ti arriva davvero"}</h3>
          <p>
            {running ? (
              <>
                Configura <code>{url}</code> come destinazione del webhook o come backend finto del tuo frontend:
                ogni richiesta comparirà qui.
              </>
            ) : (
              "Un endpoint locale che registra metodo, header e body di ogni richiesta e risponde come decidi tu. Utile per provare webhook o sviluppare un frontend prima che il backend esista."
            )}
          </p>
        </div>
      ) : (
        <div className="split-view" style={{ flex: 1, minHeight: 0 }}>
          <aside className="explorer-pane">
            <div className="pane-header">
              <span className="pane-title">Ricevute ({status.requests.length})</span>
              {running && <span className="status-dot online" title="In ascolto" />}
            </div>
            <div className="pane-scroll">
              {status.requests.map((r) => (
                <button key={r.id} type="button" className={`list-item ${selected.id === r.id ? "active" : ""}`} onClick={() => setSelectedId(r.id)}>
                  <span className="list-item-row">
                    <span className={`method-badge method-${r.method}`}>{r.method}</span>
                    <span className="mono truncate" style={{ flex: 1, fontSize: 12 }}>{r.path}</span>
                    <span className="mono" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>{r.status}</span>
                  </span>
                  <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                    {new Date(r.timestamp_ms).toLocaleTimeString("it-IT")} · {formatBytes(r.body_size)}
                    {r.matched_rule && ` · regola ${r.matched_rule}`}
                  </span>
                </button>
              ))}
            </div>
          </aside>
          <main className="detail-pane">
            <div className="detail-header">
              <div className="row" style={{ minWidth: 0 }}>
                <span className={`method-badge method-${selected.method}`}>{selected.method}</span>
                <span className="mono truncate" style={{ fontSize: 13 }}>
                  {selected.path}
                  {selected.query && <span style={{ color: "var(--text-muted)" }}>?{selected.query}</span>}
                </span>
              </div>
              <div className="row">
                <button type="button" className="btn btn-sm" onClick={() => copyText(selected.body).then(() => onToast("success", "Body copiato."))} disabled={!selected.body}>
                  <Copy size={12} /> Body
                </button>
                <button
                  id="catcher-replay"
                  type="button"
                  className="btn btn-sm"
                  title="Apri nel client HTTP per inviarla al tuo servizio"
                  onClick={() => onOpenInClient(toClientRequest(selected))}
                >
                  <CornerUpRight size={12} /> Rispedisci…
                </button>
              </div>
            </div>
            <div className="detail-scroll col" style={{ gap: 14 }}>
              <div>
                <div className="section-label">Body</div>
                {selected.body_binary ? (
                  <div style={{ color: "var(--text-muted)" }}>Contenuto binario ({formatBytes(selected.body_size)}).</div>
                ) : selected.body ? (
                  <>
                    <pre className="code-output" style={{ margin: 0, maxHeight: 360 }}>
                      <JsonHighlight value={prettyBody(selected.body)} />
                    </pre>
                    {selected.body_truncated && (
                      <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 6 }}>
                        Mostrati i primi 256 KB di {formatBytes(selected.body_size)}.
                      </div>
                    )}
                  </>
                ) : (
                  <div style={{ color: "var(--text-muted)" }}>Nessun body.</div>
                )}
              </div>
              <div>
                <div className="section-label">Header ({selected.headers.length})</div>
                <div className="panel-tight">
                  {selected.headers.map(([k, v], i) => (
                    <div key={i} className="script-row mono" style={{ fontSize: 11.5 }}>
                      <span style={{ color: "var(--syn-key)" }}>{k}</span>
                      <span style={{ color: "var(--text-secondary)", textAlign: "right", overflowWrap: "anywhere" }}>{v}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </main>
        </div>
      )}
    </>
  );
};
