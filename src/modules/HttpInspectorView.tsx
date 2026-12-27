import React, { useEffect, useState } from "react";
import {
  Send,
  Save,
  Plus,
  Copy,
  Trash2,
  ShieldCheck,
  Radio,
  Globe,
  Download,
  SlidersHorizontal,
  Braces,
  AlertTriangle,
  Radar,
  CopyPlus,
  Webhook,
} from "lucide-react";
import type {
  DnsLookupResult,
  HttpResponseResult,
  HttpStore,
  KeyValuePair,
  SavedHttpRequest,
  TcpCheckResult,
  TlsCertResult,
} from "../lib/types";
import type { ToolboxSubId } from "../lib/toolbox";
import { backend, copyText, formatBytes } from "../lib/backend";
import { buildCurlCommand, parseCurlCommand } from "../lib/curlParser";
import { JsonHighlight } from "../components/JsonHighlight";
import { CatcherPanel } from "../components/CatcherPanel";

export type HttpMode = "http" | "net" | "catcher";

interface HttpInspectorViewProps {
  incomingUrl: string | null;
  incomingCurl: string | null;
  incomingMode: HttpMode | null;
  onConsumeIncoming: () => void;
  onSendToToolbox?: (subTool: ToolboxSubId, payload: string) => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

const emptyReq = (): SavedHttpRequest => ({
  id: crypto.randomUUID(),
  name: "Nuova richiesta",
  method: "GET",
  url: "{{BASE_URL}}/health",
  headers: [{ key: "Accept", value: "application/json", enabled: true }],
  params: [],
  body: "",
  auth_type: "none",
  auth_token: "",
  auth_user: "",
  auth_pass: "",
  folder: "Local",
  updated_at: Math.floor(Date.now() / 1000),
});

export const HttpInspectorView: React.FC<HttpInspectorViewProps> = ({
  incomingUrl,
  incomingCurl,
  incomingMode,
  onConsumeIncoming,
  onSendToToolbox,
  onToast,
}) => {
  const [mode, setMode] = useState<HttpMode>("http");
  const [store, setStore] = useState<HttpStore>({ saved: [], history: [], env_vars: [] });
  const [req, setReq] = useState<SavedHttpRequest>(emptyReq);
  const [reqTab, setReqTab] = useState<"params" | "headers" | "auth" | "body">("headers");
  const [respTab, setRespTab] = useState<"pretty" | "raw" | "headers">("pretty");
  const [response, setResponse] = useState<HttpResponseResult | null>(null);
  const [sending, setSending] = useState(false);
  const [showCurlModal, setShowCurlModal] = useState(false);
  const [curlInput, setCurlInput] = useState("");
  const [envOpen, setEnvOpen] = useState(false);
  const [envDraft, setEnvDraft] = useState<KeyValuePair[]>([]);

  // Network diagnostics
  const [netHost, setNetHost] = useState("127.0.0.1");
  const [netPort, setNetPort] = useState("3000");
  const [scanPortsStr, setScanPortsStr] = useState("3000, 3001, 4200, 5173, 5432, 6379, 8000, 8080, 27017, 47890");
  const [netBusy, setNetBusy] = useState<string | null>(null);
  const [tcpRes, setTcpRes] = useState<TcpCheckResult | null>(null);
  const [dnsRes, setDnsRes] = useState<DnsLookupResult | null>(null);
  const [tlsRes, setTlsRes] = useState<TlsCertResult | null>(null);
  const [scanRes, setScanRes] = useState<TcpCheckResult[]>([]);

  const loadStore = async () => {
    try {
      const s = await backend.getHttpStore();
      setStore(s);
      setEnvDraft(s.env_vars ?? []);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    loadStore();
  }, []);

  useEffect(() => {
    if (incomingMode) {
      setMode(incomingMode);
      onConsumeIncoming();
    }
  }, [incomingMode]);

  useEffect(() => {
    if (incomingUrl) {
      setMode("http");
      setReq((prev) => ({ ...prev, url: incomingUrl }));
      onConsumeIncoming();
    }
  }, [incomingUrl]);

  useEffect(() => {
    if (incomingCurl) {
      try {
        const parsed = parseCurlCommand(incomingCurl);
        setMode("http");
        setReq((prev) => ({ ...prev, ...parsed }));
        onToast("success", "Comando cURL importato automaticamente.");
      } catch (e) {
        onToast("error", String(e));
      }
      onConsumeIncoming();
    }
  }, [incomingCurl]);

  const handleSend = async () => {
    setSending(true);
    try {
      const res = await backend.sendHttpRequest(req);
      setResponse(res);
      loadStore();
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setSending(false);
    }
  };

  const handleSave = async () => {
    const exists = store.saved.some((s) => s.id === req.id);
    const updated = { ...req, updated_at: Math.floor(Date.now() / 1000) };
    const next = exists
      ? store.saved.map((s) => (s.id === req.id ? updated : s))
      : [updated, ...store.saved];
    const saved = await backend.saveHttpSaved(next);
    setStore(saved);
    onToast("success", "Richiesta salvata.");
  };

  const handleDeleteSaved = async (id: string) => {
    try {
      const next = store.saved.filter((s) => s.id !== id);
      const saved = await backend.saveHttpSaved(next);
      setStore(saved);
      onToast("info", "Richiesta rimossa.");
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleDuplicateSaved = async (item: SavedHttpRequest) => {
    const copyItem: SavedHttpRequest = {
      ...item,
      id: crypto.randomUUID(),
      name: `${item.name} (copia)`,
      updated_at: Math.floor(Date.now() / 1000),
    };
    const saved = await backend.saveHttpSaved([copyItem, ...store.saved]);
    setStore(saved);
    setReq(copyItem);
    onToast("success", "Richiesta duplicata.");
  };

  const handleSaveEnvVars = async () => {
    try {
      const saved = await backend.saveHttpEnvVars(envDraft);
      setStore(saved);
      onToast("success", "Variabili HTTP salvate (usa {{NOME}} in URL, header o body).");
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleClearHistory = async () => {
    try {
      const saved = await backend.clearHttpHistory();
      setStore(saved);
      onToast("info", "Cronologia HTTP svuotata.");
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleFormatBodyJson = () => {
    try {
      const formatted = JSON.stringify(JSON.parse(req.body), null, 2);
      setReq({ ...req, body: formatted });
      onToast("success", "Body JSON formattato.");
    } catch {
      onToast("error", "Il body non è un JSON valido.");
    }
  };

  const handleBatchScan = async () => {
    const ports = scanPortsStr
      .split(/[,\s]+/)
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 65535);
    if (!ports.length) {
      onToast("error", "Inserisci almeno una porta valida separata da virgola.");
      return;
    }
    setNetBusy("scan");
    try {
      const res = await backend.batchPortScan(netHost.trim(), ports);
      setScanRes(res);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setNetBusy(null);
    }
  };

  const prettyBody = () => {
    if (!response) return "";
    try {
      return JSON.stringify(JSON.parse(response.body), null, 2);
    } catch {
      return response.body;
    }
  };

  const updateKv = (list: KeyValuePair[], idx: number, patch: Partial<KeyValuePair>) =>
    list.map((it, i) => (i === idx ? { ...it, ...patch } : it));

  const activeEnvCount = (store.env_vars ?? []).filter((v) => v.enabled && v.key.trim()).length;

  return (
    <div className="full-view">
      <div className="tabs">
        <button type="button" className={`tab-btn ${mode === "http" ? "active" : ""}`} onClick={() => setMode("http")}>
          <Globe size={13} /> Mini HTTP Client (No CORS)
        </button>
        <button type="button" className={`tab-btn ${mode === "net" ? "active" : ""}`} onClick={() => setMode("net")}>
          <Radio size={13} /> Diagnostica Rete (TCP / Scan / DNS / TLS)
        </button>
        <button type="button" className={`tab-btn ${mode === "catcher" ? "active" : ""}`} onClick={() => setMode("catcher")}>
          <Webhook size={13} /> Webhook & Mock
        </button>
      </div>

      {mode === "catcher" ? (
        <CatcherPanel
          onOpenInClient={(captured) => {
            setReq(captured);
            setResponse(null);
            setReqTab(captured.body ? "body" : "headers");
            setMode("http");
          }}
          onToast={onToast}
        />
      ) : mode === "http" ? (
        <div className="split-view narrow-left" style={{ flex: 1, minHeight: 0 }}>
          <aside className="explorer-pane">
            <div className="pane-header">
              <span className="pane-title">Salvati ({store.saved.length})</span>
              <button type="button" className="btn btn-ghost btn-icon sm" onClick={() => setReq(emptyReq())} title="Nuova richiesta">
                <Plus size={13} />
              </button>
            </div>
            <div className="pane-scroll">
              {store.saved.map((s) => (
                <div
                  key={s.id}
                  className={`list-item ${req.id === s.id ? "active" : ""}`}
                  style={{ cursor: "pointer" }}
                  onClick={() => setReq(s)}
                >
                  <div className="list-item-row">
                    <span className={`method-badge method-${s.method}`}>{s.method}</span>
                    <span className="truncate" style={{ flex: 1, fontSize: 12 }}>{s.name}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon sm"
                      title="Duplica"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDuplicateSaved(s);
                      }}
                    >
                      <CopyPlus size={11} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon sm"
                      title="Elimina"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteSaved(s.id);
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                  <div className="mono truncate" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>{s.url}</div>
                </div>
              ))}

              <div className="pane-header" style={{ marginTop: 8 }}>
                <span className="pane-title">Cronologia ({store.history.length})</span>
                {store.history.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon sm"
                    title="Svuota cronologia"
                    onClick={handleClearHistory}
                  >
                    <Trash2 size={11} />
                  </button>
                )}
              </div>
              {store.history.slice(0, 20).map((h) => (
                <button key={h.id} type="button" className="list-item" onClick={() => setReq(h.request)}>
                  <div className="list-item-row">
                    <span className={`method-badge method-${h.method}`}>{h.method}</span>
                    <span className={`badge ${h.status >= 200 && h.status < 400 ? "badge-success" : "badge-danger"} mono`}>
                      {h.status || "ERR"}
                    </span>
                    <span className="mono" style={{ fontSize: 10, color: "var(--text-muted)" }}>{h.duration_ms}ms</span>
                  </div>
                  <div className="mono truncate" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>{h.url}</div>
                </button>
              ))}
            </div>
          </aside>

          <main className="detail-pane">
            <div className="toolbar">
              <select className="select mono" style={{ width: 98, fontWeight: 600 }} value={req.method} onChange={(e) => setReq({ ...req, method: e.target.value })}>
                {["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              <input
                id="http-url-input"
                className="input mono"
                style={{ flex: 1, minWidth: 220 }}
                value={req.url}
                onChange={(e) => setReq({ ...req, url: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && handleSend()}
                placeholder="{{BASE_URL}}/health"
              />
              <button id="http-send-btn" type="button" className="btn btn-primary" onClick={handleSend} disabled={sending}>
                <Send size={13} /> {sending ? "Invio…" : "Invia"}
              </button>
              <button type="button" className="btn" onClick={handleSave} title="Salva richiesta">
                <Save size={13} />
              </button>
              <button
                id="http-env-btn"
                type="button"
                className={`btn ${envOpen ? "btn-primary" : ""}`}
                onClick={() => setEnvOpen((o) => !o)}
                title="Variabili {{VAR}} riutilizzabili"
              >
                <SlidersHorizontal size={13} /> Env ({activeEnvCount})
              </button>
              <button type="button" className="btn" onClick={() => setShowCurlModal(true)} title="Importa da cURL">
                <Download size={13} /> cURL
              </button>
              <button
                type="button"
                className="btn"
                title="Copia come cURL"
                onClick={() => {
                  copyText(buildCurlCommand(req));
                  onToast("success", "Comando cURL copiato negli appunti.");
                }}
              >
                <Copy size={13} />
              </button>
            </div>

            <div className="detail-scroll col" style={{ gap: 14 }}>
              {envOpen && (
                <div className="panel col">
                  <div className="section-label" style={{ marginBottom: 0 }}>
                    <span>Variabili Ambiente HTTP — usa <code>{"{{NOME}}"}</code> in URL, header, auth o body</span>
                    <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveEnvVars}>
                      <Save size={11} /> Salva Variabili
                    </button>
                  </div>
                  <div className="col" style={{ gap: 6 }}>
                    {envDraft.map((kv, idx) => (
                      <div key={idx} className="row">
                        <input
                          type="checkbox"
                          checked={kv.enabled}
                          onChange={(e) => setEnvDraft(updateKv(envDraft, idx, { enabled: e.target.checked }))}
                        />
                        <input
                          className="input input-sm mono"
                          style={{ width: 170 }}
                          placeholder="BASE_URL"
                          value={kv.key}
                          onChange={(e) => setEnvDraft(updateKv(envDraft, idx, { key: e.target.value }))}
                        />
                        <input
                          className="input input-sm mono"
                          style={{ flex: 1 }}
                          placeholder="http://127.0.0.1:3000"
                          value={kv.value}
                          onChange={(e) => setEnvDraft(updateKv(envDraft, idx, { value: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon sm"
                          onClick={() => setEnvDraft(envDraft.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ alignSelf: "flex-start" }}
                      onClick={() => setEnvDraft([...envDraft, { key: "", value: "", enabled: true }])}
                    >
                      <Plus size={12} /> Nuova variabile
                    </button>
                  </div>
                </div>
              )}

              <div className="row">
                <input
                  className="input input-sm"
                  style={{ width: 240 }}
                  value={req.name}
                  onChange={(e) => setReq({ ...req, name: e.target.value })}
                  placeholder="Nome richiesta"
                />
              </div>

              {/* Request editor */}
              <div className="panel-tight">
                <div className="tabs">
                  {(["params", "headers", "auth", "body"] as const).map((t) => (
                    <button key={t} type="button" className={`tab-btn ${reqTab === t ? "active" : ""}`} onClick={() => setReqTab(t)}>
                      {t.toUpperCase()}
                    </button>
                  ))}
                </div>
                <div style={{ padding: 12 }}>
                  {(reqTab === "params" || reqTab === "headers") && (
                    <div className="col" style={{ gap: 6 }}>
                      {(reqTab === "params" ? req.params : req.headers).map((kv, idx) => (
                        <div key={idx} className="row">
                          <input
                            type="checkbox"
                            checked={kv.enabled}
                            onChange={(e) => {
                              const arr = updateKv(reqTab === "params" ? req.params : req.headers, idx, { enabled: e.target.checked });
                              setReq(reqTab === "params" ? { ...req, params: arr } : { ...req, headers: arr });
                            }}
                          />
                          <input
                            className="input input-sm mono"
                            style={{ flex: 1 }}
                            placeholder="Key"
                            value={kv.key}
                            onChange={(e) => {
                              const arr = updateKv(reqTab === "params" ? req.params : req.headers, idx, { key: e.target.value });
                              setReq(reqTab === "params" ? { ...req, params: arr } : { ...req, headers: arr });
                            }}
                          />
                          <input
                            className="input input-sm mono"
                            style={{ flex: 1 }}
                            placeholder="Value"
                            value={kv.value}
                            onChange={(e) => {
                              const arr = updateKv(reqTab === "params" ? req.params : req.headers, idx, { value: e.target.value });
                              setReq(reqTab === "params" ? { ...req, params: arr } : { ...req, headers: arr });
                            }}
                          />
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon sm"
                            onClick={() => {
                              const arr = (reqTab === "params" ? req.params : req.headers).filter((_, i) => i !== idx);
                              setReq(reqTab === "params" ? { ...req, params: arr } : { ...req, headers: arr });
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ alignSelf: "flex-start" }}
                        onClick={() => {
                          const arr = [...(reqTab === "params" ? req.params : req.headers), { key: "", value: "", enabled: true }];
                          setReq(reqTab === "params" ? { ...req, params: arr } : { ...req, headers: arr });
                        }}
                      >
                        <Plus size={12} /> Aggiungi riga
                      </button>
                    </div>
                  )}

                  {reqTab === "auth" && (
                    <div className="col">
                      <select className="select" style={{ width: 180 }} value={req.auth_type} onChange={(e) => setReq({ ...req, auth_type: e.target.value })}>
                        <option value="none">Nessuna auth</option>
                        <option value="bearer">Bearer Token</option>
                        <option value="basic">Basic Auth</option>
                      </select>
                      {req.auth_type === "bearer" && (
                        <input className="input mono" placeholder="Token JWT / Bearer o {{TOKEN}}…" value={req.auth_token} onChange={(e) => setReq({ ...req, auth_token: e.target.value })} />
                      )}
                      {req.auth_type === "basic" && (
                        <div className="grid-2">
                          <input className="input mono" placeholder="Username" value={req.auth_user} onChange={(e) => setReq({ ...req, auth_user: e.target.value })} />
                          <input className="input mono" type="password" placeholder="Password" value={req.auth_pass} onChange={(e) => setReq({ ...req, auth_pass: e.target.value })} />
                        </div>
                      )}
                    </div>
                  )}

                  {reqTab === "body" && (
                    <div className="col" style={{ gap: 6 }}>
                      <div className="row-between">
                        <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                          Content-Type application/json impostato automaticamente se il body è JSON valido.
                        </span>
                        <button type="button" className="btn btn-sm" onClick={handleFormatBodyJson}>
                          <Braces size={11} /> Formatta JSON
                        </button>
                      </div>
                      <textarea
                        className="code-editor"
                        style={{ minHeight: 130 }}
                        placeholder='{"key": "value"}'
                        value={req.body}
                        onChange={(e) => setReq({ ...req, body: e.target.value })}
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Response */}
              {response && (
                <div className="panel-tight">
                  <div className="pane-header" style={{ flexWrap: "wrap", height: "auto", padding: "8px 12px" }}>
                    <div className="row-wrap">
                      <span className={`badge ${response.status >= 200 && response.status < 300 ? "badge-success" : response.status >= 400 || response.error ? "badge-danger" : "badge-info"} mono`}>
                        {response.status ? `${response.status} ${response.status_text}` : "ERROR"}
                      </span>
                      <span className="badge mono">{response.duration_ms} ms</span>
                      <span className="badge mono">{formatBytes(response.size_bytes)}</span>
                    </div>
                    <div className="row">
                      {(["pretty", "raw", "headers"] as const).map((t) => (
                        <button key={t} type="button" className={`chip ${respTab === t ? "active" : ""}`} onClick={() => setRespTab(t)}>
                          {t}
                        </button>
                      ))}
                      {onSendToToolbox && response.body && !response.error && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Esplora JSON Tree o converti in Toolbox"
                          onClick={() => onSendToToolbox("format", prettyBody())}
                        >
                          <Braces size={11} /> Toolbox
                        </button>
                      )}
                      <button type="button" className="btn btn-ghost btn-icon sm" onClick={() => { copyText(response.body); onToast("success", "Body copiato."); }}>
                        <Copy size={12} />
                      </button>
                    </div>
                  </div>
                  <div style={{ padding: 12 }}>
                    {response.error ? (
                      <div style={{ color: "var(--danger)", fontFamily: "var(--font-mono)", fontSize: 12 }}>{response.error}</div>
                    ) : respTab === "headers" ? (
                      <div className="panel-tight">
                        {Object.entries(response.headers).map(([k, v]) => (
                          <div key={k} className="script-row mono" style={{ fontSize: 11.5 }}>
                            <span style={{ color: "var(--syn-key)" }}>{k}</span>
                            <span style={{ color: "var(--text-secondary)", textAlign: "right" }}>{v}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <pre className="code-output" style={{ margin: 0, maxHeight: 340 }}>
                        {respTab === "pretty" ? <JsonHighlight value={prettyBody()} /> : response.body}
                      </pre>
                    )}
                  </div>
                </div>
              )}
            </div>
          </main>
        </div>
      ) : (
        <div className="detail-scroll col" style={{ gap: 14 }}>
          <div className="panel row-wrap">
            <input className="input mono" style={{ flex: 1, minWidth: 220 }} value={netHost} onChange={(e) => setNetHost(e.target.value)} placeholder="es. 127.0.0.1 o example.com" />
            <input className="input mono" style={{ width: 92 }} value={netPort} onChange={(e) => setNetPort(e.target.value)} placeholder="443" />
            <button
              id="tcp-check-btn"
              type="button"
              className="btn btn-primary"
              disabled={netBusy !== null}
              onClick={async () => {
                setNetBusy("tcp");
                try {
                  setTcpRes(await backend.tcpPortCheck(netHost, Number(netPort) || 80));
                } catch (e) {
                  onToast("error", String(e));
                } finally {
                  setNetBusy(null);
                }
              }}
            >
              <Radio size={13} /> {netBusy === "tcp" ? "Test…" : "Test Porta TCP"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={netBusy !== null}
              onClick={async () => {
                setNetBusy("dns");
                try {
                  setDnsRes(await backend.dnsLookup(netHost));
                } catch (e) {
                  onToast("error", String(e));
                } finally {
                  setNetBusy(null);
                }
              }}
            >
              <Globe size={13} /> {netBusy === "dns" ? "DNS…" : "DNS Lookup"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={netBusy !== null}
              onClick={async () => {
                setNetBusy("tls");
                try {
                  setTlsRes(await backend.inspectTlsCert(netHost, Number(netPort) || 443));
                } catch (e) {
                  onToast("error", String(e));
                } finally {
                  setNetBusy(null);
                }
              }}
            >
              <ShieldCheck size={13} /> {netBusy === "tls" ? "TLS…" : "Ispeziona TLS"}
            </button>
          </div>

          <div className="grid-3" style={{ alignItems: "start" }}>
            <div className="panel col">
              <span className="section-label" style={{ marginBottom: 0 }}>TCP Port Check</span>
              {tcpRes ? (
                <>
                  <span className={`badge ${tcpRes.open ? "badge-success" : "badge-danger"}`}>
                    {tcpRes.open ? "APERTA" : "CHIUSA / ERRORE"} · {tcpRes.latency_ms}ms
                  </span>
                  <div style={{ fontSize: 12 }}>{tcpRes.message}</div>
                </>
              ) : (
                <div style={{ color: "var(--text-muted)", fontSize: 12 }}>Verifica raggiungibilità TCP di un servizio locale o remoto.</div>
              )}
            </div>

            <div className="panel col">
              <span className="section-label" style={{ marginBottom: 0 }}>DNS Lookup</span>
              {dnsRes ? (
                dnsRes.error ? (
                  <div style={{ color: "var(--danger)", fontSize: 12 }}>{dnsRes.error}</div>
                ) : (
                  <div className="col" style={{ gap: 4 }}>
                    <span className="badge badge-info">{dnsRes.duration_ms}ms · {dnsRes.addresses.length} record</span>
                    {dnsRes.addresses.map((ip) => (
                      <div key={ip} className="mono" style={{ fontSize: 12 }}>{ip}</div>
                    ))}
                  </div>
                )
              ) : (
                <div style={{ color: "var(--text-muted)", fontSize: 12 }}>Risoluzione IPv4/IPv6 nativa.</div>
              )}
            </div>

            <div className="panel col">
              <span className="section-label" style={{ marginBottom: 0 }}>Certificato SSL/TLS</span>
              {tlsRes ? (
                tlsRes.error ? (
                  <div style={{ color: "var(--danger)", fontSize: 12 }}>{tlsRes.error}</div>
                ) : (
                  <div className="col" style={{ gap: 6, fontSize: 12 }}>
                    <div className="row-wrap">
                      <span className={`badge ${tlsRes.is_expired ? "badge-danger" : tlsRes.days_remaining < 20 ? "badge-warning" : "badge-success"}`}>
                        {tlsRes.is_expired ? "SCADUTO" : `Valido (${tlsRes.days_remaining} giorni)`}
                      </span>
                      {tlsRes.trust_warning && (
                        <span className="badge badge-warning" title={tlsRes.trust_warning}>
                          <AlertTriangle size={10} /> Untrusted / Self-Signed
                        </span>
                      )}
                    </div>
                    <div><strong>Subject:</strong> <span className="mono">{tlsRes.subject}</span></div>
                    <div><strong>Issuer:</strong> <span className="mono">{tlsRes.issuer}</span></div>
                    <div><strong>Scadenza:</strong> <span className="mono">{tlsRes.valid_until.slice(0, 10)}</span></div>
                    {tlsRes.sans.length > 0 && (
                      <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        SAN: <span className="mono">{tlsRes.sans.slice(0, 4).join(", ")}</span>
                      </div>
                    )}
                  </div>
                )
              ) : (
                <div style={{ color: "var(--text-muted)", fontSize: 12 }}>Controlla scadenza, SAN e certificati self-signed/scaduti (porta 443).</div>
              )}
            </div>
          </div>

          {/* Batch Multi-Port Quick Scan */}
          <div className="panel col">
            <div className="section-label" style={{ marginBottom: 0 }}>
              <span>Multi-Port Quick Scan (fino a 24 porte in parallelo su <code className="mono">{netHost}</code>)</span>
              <button
                id="batch-port-scan-btn"
                type="button"
                className="btn btn-primary btn-sm"
                disabled={netBusy !== null}
                onClick={handleBatchScan}
              >
                <Radar size={12} /> {netBusy === "scan" ? "Scansione…" : "Scansiona Porte"}
              </button>
            </div>
            <input
              className="input input-sm mono"
              value={scanPortsStr}
              onChange={(e) => setScanPortsStr(e.target.value)}
              placeholder="3000, 5173, 5432, 6379, 8080, 47890"
            />
            {scanRes.length > 0 && (
              <div className="row-wrap" style={{ gap: 8, paddingTop: 4 }}>
                {scanRes.map((r) => (
                  <span
                    key={r.port}
                    className={`badge mono ${r.open ? "badge-success" : ""}`}
                    title={r.message}
                  >
                    :{r.port} {r.open ? `OPEN (${r.latency_ms}ms)` : "closed"}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {showCurlModal && (
        <div className="modal-backdrop" onClick={() => setShowCurlModal(false)}>
          <div className="dialog-modal" onClick={(e) => e.stopPropagation()}>
            <div className="dialog-header">
              <h3>Importa comando cURL</h3>
            </div>
            <div className="dialog-body">
              <textarea
                className="code-editor"
                style={{ minHeight: 140 }}
                placeholder={`curl -X POST https://api.example.com/items -H "Content-Type: application/json" -d '{"ok":true}'`}
                value={curlInput}
                onChange={(e) => setCurlInput(e.target.value)}
              />
            </div>
            <div className="dialog-footer">
              <button type="button" className="btn" onClick={() => setShowCurlModal(false)}>Annulla</button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  try {
                    const parsed = parseCurlCommand(curlInput);
                    setReq((prev) => ({ ...prev, ...parsed }));
                    setShowCurlModal(false);
                    setCurlInput("");
                    onToast("success", "cURL importato!");
                  } catch (e) {
                    onToast("error", String(e));
                  }
                }}
              >
                Importa
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
