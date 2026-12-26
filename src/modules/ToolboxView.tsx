import React, { useEffect, useMemo, useState } from "react";
import {
  Braces,
  ShieldCheck,
  Binary,
  Hash,
  Fingerprint,
  GitCompare,
  Regex,
  Clock,
  CalendarClock,
  Palette,
  Copy,
  RefreshCw,
} from "lucide-react";
import {
  computeHashes,
  computeLineDiff,
  contrastRatio,
  decodeBase64,
  decodeJwt,
  encodeBase64,
  explainCron,
  generateSecret,
  generateUlid,
  generateUuidV4,
  generateUuidV7,
  hexToRgb,
  htmlEscape,
  htmlUnescape,
  parseFormat,
  rgbToHsl,
  stringifyFormat,
  type ToolboxSubId,
} from "../lib/toolbox";
import { copyText } from "../lib/backend";
import { JsonHighlight } from "../components/JsonHighlight";

interface ToolboxViewProps {
  activeSubTool: ToolboxSubId;
  onSelectSubTool: (id: ToolboxSubId) => void;
  incomingPayload: string | null;
  onConsumePayload: () => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

const SUBTOOLS: { id: ToolboxSubId; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
  { id: "format", label: "JSON / YAML / XML", icon: Braces },
  { id: "jwt", label: "JWT Inspector", icon: ShieldCheck },
  { id: "encode", label: "Base64 / URL / HTML", icon: Binary },
  { id: "hash", label: "Hash & HMAC", icon: Hash },
  { id: "ids", label: "UUID / ULID / Secret", icon: Fingerprint },
  { id: "diff", label: "Text & JSON Diff", icon: GitCompare },
  { id: "regex", label: "Regex Lab", icon: Regex },
  { id: "timestamp", label: "Unix Timestamp", icon: Clock },
  { id: "cron", label: "Cron Explainer", icon: CalendarClock },
  { id: "convert", label: "Basi & Colori", icon: Palette },
];

export const ToolboxView: React.FC<ToolboxViewProps> = ({
  activeSubTool,
  onSelectSubTool,
  incomingPayload,
  onConsumePayload,
  onToast,
}) => {
  // Format/Convert
  const [fmtIn, setFmtIn] = useState('{\n  "service": "devboard",\n  "port": 47890,\n  "platforms": ["windows", "linux", "macos"],\n  "offline": true\n}');
  const [fmtFrom, setFmtFrom] = useState<"json" | "yaml" | "xml">("json");
  const [fmtTo, setFmtTo] = useState<"json" | "yaml" | "xml" | "toml">("yaml");
  const [fmtMinify, setFmtMinify] = useState(false);

  // JWT
  const [jwtIn, setJwtIn] = useState(
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJkZXYtMDAxIiwibmFtZSI6IkRldkJvYXJkIFVzZXIiLCJyb2xlIjoiYmFja2VuZCIsImlhdCI6MTcwMDAwMDAwMCwiZXhwIjoxOTAwMDAwMDAwfQ.signature_placeholder"
  );

  // Encode
  const [encMode, setEncMode] = useState<"b64" | "b64url" | "url" | "html">("b64");
  const [encDir, setEncDir] = useState<"enc" | "dec">("enc");
  const [encIn, setEncIn] = useState("DevBoard: offline & fast!");

  // Hash
  const [hashIn, setHashIn] = useState("devboard-secret-payload");
  const [hmacKey, setHmacKey] = useState("");
  const [hashes, setHashes] = useState<Record<string, string>>({});

  // IDs
  const [idKind, setIdKind] = useState<"uuid4" | "uuid7" | "ulid" | "secret">("uuid7");
  const [idCount, setIdCount] = useState(6);
  const [secretLen, setSecretLen] = useState(32);
  const [secretSet, setSecretSet] = useState("alnum_sym");
  const [idsOut, setIdsOut] = useState<string[]>([]);

  // Diff
  const [diffLeft, setDiffLeft] = useState('{\n  "host": "127.0.0.1",\n  "port": 3000,\n  "debug": true\n}');
  const [diffRight, setDiffRight] = useState('{\n  "debug": false,\n  "host": "0.0.0.0",\n  "port": 8080\n}');
  const [diffSortJson, setDiffSortJson] = useState(true);

  // Regex
  const [rxPattern, setRxPattern] = useState("(\\d{1,3}(?:\\.\\d{1,3}){3}):(\\d+)");
  const [rxFlags, setRxFlags] = useState("g");
  const [rxText, setRxText] = useState("API listening on 127.0.0.1:47890\nDB on 192.168.1.20:5432\nInvalid 999");

  // Timestamp
  const [tsInput, setTsInput] = useState(() => String(Math.floor(Date.now() / 1000)));

  // Cron
  const [cronInput, setCronInput] = useState("*/15 9-18 * * 1-5");

  // Convert
  const [numVal, setNumVal] = useState("255");
  const [numBase, setNumBase] = useState(10);
  const [colorFg, setColorFg] = useState("#e6ebf2");
  const [colorBg, setColorBg] = useState("#151921");

  useEffect(() => {
    if (!incomingPayload) return;
    if (activeSubTool === "format") setFmtIn(incomingPayload);
    else if (activeSubTool === "jwt") setJwtIn(incomingPayload);
    else if (activeSubTool === "timestamp") setTsInput(incomingPayload);
    else if (activeSubTool === "cron") setCronInput(incomingPayload);
    else if (activeSubTool === "convert") setColorFg(incomingPayload);
    else setEncIn(incomingPayload);
    onConsumePayload();
  }, [incomingPayload, activeSubTool]);

  useEffect(() => {
    if (activeSubTool === "hash") {
      computeHashes(hashIn, hmacKey).then(setHashes).catch(() => setHashes({}));
    }
  }, [activeSubTool, hashIn, hmacKey]);

  const regenerateIds = () => {
    const out: string[] = [];
    for (let i = 0; i < Math.min(50, Math.max(1, idCount)); i++) {
      if (idKind === "uuid4") out.push(generateUuidV4());
      else if (idKind === "uuid7") out.push(generateUuidV7());
      else if (idKind === "ulid") out.push(generateUlid());
      else out.push(generateSecret(secretLen, secretSet));
    }
    setIdsOut(out);
  };

  useEffect(() => {
    if (activeSubTool === "ids" && idsOut.length === 0) regenerateIds();
  }, [activeSubTool, idKind]);

  const fmtResult = useMemo(() => {
    try {
      const parsed = parseFormat(fmtIn, fmtFrom);
      return { output: stringifyFormat(parsed, fmtTo, fmtMinify), error: null };
    } catch (e) {
      return { output: "", error: e instanceof Error ? e.message : "Errore parsing" };
    }
  }, [fmtIn, fmtFrom, fmtTo, fmtMinify]);

  const jwtResult = useMemo(() => decodeJwt(jwtIn), [jwtIn]);

  const encResult = useMemo(() => {
    try {
      if (encMode === "b64") return encDir === "enc" ? encodeBase64(encIn, false) : decodeBase64(encIn);
      if (encMode === "b64url") return encDir === "enc" ? encodeBase64(encIn, true) : decodeBase64(encIn);
      if (encMode === "url") return encDir === "enc" ? encodeURIComponent(encIn) : decodeURIComponent(encIn);
      return encDir === "enc" ? htmlEscape(encIn) : htmlUnescape(encIn);
    } catch (e) {
      return `ERROR: ${e instanceof Error ? e.message : "Invalid input"}`;
    }
  }, [encMode, encDir, encIn]);

  const diffParts = useMemo(() => computeLineDiff(diffLeft, diffRight, diffSortJson), [diffLeft, diffRight, diffSortJson]);

  const regexInfo = useMemo(() => {
    try {
      const flags = rxFlags.includes("g") ? rxFlags : rxFlags + "g";
      const re = new RegExp(rxPattern, flags);
      const matches = Array.from(rxText.matchAll(re));
      const segments: { text: string; matched: boolean }[] = [];
      let cursor = 0;
      for (const m of matches) {
        const idx = m.index ?? 0;
        if (idx > cursor) segments.push({ text: rxText.slice(cursor, idx), matched: false });
        if (m[0].length > 0) {
          segments.push({ text: m[0], matched: true });
          cursor = idx + m[0].length;
        }
      }
      if (cursor < rxText.length) segments.push({ text: rxText.slice(cursor), matched: false });
      return { matches, segments, error: null };
    } catch (e) {
      return { matches: [], segments: [], error: e instanceof Error ? e.message : "Regex invalida" };
    }
  }, [rxPattern, rxFlags, rxText]);

  const tsParsed = useMemo(() => {
    const raw = tsInput.trim();
    const num = Number(raw);
    if (!Number.isFinite(num)) {
      const d = new Date(raw);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    return new Date(raw.length >= 13 ? num : num * 1000);
  }, [tsInput]);

  const cronInfo = useMemo(() => explainCron(cronInput), [cronInput]);

  const parsedNum = parseInt(numVal.trim() || "0", numBase);
  const numValid = !Number.isNaN(parsedNum);
  const fgRgb = hexToRgb(colorFg);
  const wcag = contrastRatio(colorFg, colorBg);

  const copy = async (txt: string) => {
    await copyText(txt);
    onToast("success", "Copiato negli appunti.");
  };

  return (
    <div className="split-view narrow-left">
      <aside className="explorer-pane">
        <div className="pane-header">
          <span className="pane-title">Toolbox Offline</span>
          <span className="badge badge-success">Local</span>
        </div>
        <div className="pane-scroll" style={{ padding: 6 }}>
          {SUBTOOLS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              id={`tool-${id}`}
              type="button"
              className={`list-item-compact ${activeSubTool === id ? "active" : ""}`}
              onClick={() => onSelectSubTool(id)}
            >
              <span className="row" style={{ gap: 8 }}>
                <Icon size={14} />
                <span className="truncate">{label}</span>
              </span>
            </button>
          ))}
        </div>
      </aside>

      <main className="detail-pane">
        <div className="detail-header">
          <h1 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
            {SUBTOOLS.find((t) => t.id === activeSubTool)?.label}
          </h1>
          <span className="badge">100% Offline · Zero dati inviati online</span>
        </div>

        <div className="detail-scroll col" style={{ gap: 12 }}>
          {activeSubTool === "format" && (
            <>
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <div className="row">
                  <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Da</span>
                  <select className="select select-sm" value={fmtFrom} onChange={(e) => setFmtFrom(e.target.value as "json" | "yaml" | "xml")}>
                    <option value="json">JSON</option>
                    <option value="yaml">YAML</option>
                    <option value="xml">XML</option>
                  </select>
                  <span style={{ fontSize: 12, color: "var(--text-muted)" }}>A</span>
                  <select className="select select-sm" value={fmtTo} onChange={(e) => setFmtTo(e.target.value as "json" | "yaml" | "xml" | "toml")}>
                    <option value="json">JSON</option>
                    <option value="yaml">YAML</option>
                    <option value="toml">TOML</option>
                    <option value="xml">XML</option>
                  </select>
                  <label className="switch">
                    <input type="checkbox" checked={fmtMinify} onChange={(e) => setFmtMinify(e.target.checked)} />
                    Minify
                  </label>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => copy(fmtResult.output)} disabled={!fmtResult.output}>
                  <Copy size={12} /> Copia output
                </button>
              </div>
              <div className="tool-split" style={{ minHeight: 380 }}>
                <div className="tool-pane">
                  <span className="pane-title">Input ({fmtFrom.toUpperCase()})</span>
                  <textarea className="code-editor" value={fmtIn} onChange={(e) => setFmtIn(e.target.value)} />
                </div>
                <div className="tool-pane">
                  <span className="pane-title">Output ({fmtTo.toUpperCase()})</span>
                  {fmtResult.error ? (
                    <div className="code-output" style={{ color: "var(--danger)" }}>
                      {fmtResult.error}
                    </div>
                  ) : (
                    <pre className="code-output" style={{ margin: 0 }}>
                      {fmtTo === "json" ? (
                        <JsonHighlight value={fmtResult.output} />
                      ) : (
                        fmtResult.output
                      )}
                    </pre>
                  )}
                </div>
              </div>
            </>
          )}

          {activeSubTool === "jwt" && (
            <div className="col" style={{ gap: 12 }}>
              <div className="tool-pane">
                <span className="pane-title">JWT Token</span>
                <textarea className="code-editor" style={{ minHeight: 90 }} value={jwtIn} onChange={(e) => setJwtIn(e.target.value)} />
              </div>
              {jwtResult.error ? (
                <div className="badge badge-danger" style={{ height: "auto", padding: 8 }}>
                  {jwtResult.error}
                </div>
              ) : (
                <>
                  <div className="row-wrap">
                    <span className={`badge ${jwtResult.expired === true ? "badge-danger" : jwtResult.expired === false ? "badge-success" : "badge-info"}`}>
                      {jwtResult.remainingText ?? "Nessun claim exp"}
                    </span>
                    {jwtResult.issuedAt && <span className="badge mono">iat: {jwtResult.issuedAt}</span>}
                    {jwtResult.expiresAt && <span className="badge mono">exp: {jwtResult.expiresAt}</span>}
                  </div>
                  <div className="grid-2">
                    <div className="tool-pane">
                      <span className="pane-title">Header</span>
                      <pre className="code-output" style={{ margin: 0 }}>
                        <JsonHighlight value={JSON.stringify(jwtResult.header, null, 2)} />
                      </pre>
                    </div>
                    <div className="tool-pane">
                      <span className="pane-title">Payload</span>
                      <pre className="code-output" style={{ margin: 0 }}>
                        <JsonHighlight value={JSON.stringify(jwtResult.payload, null, 2)} />
                      </pre>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {activeSubTool === "encode" && (
            <>
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <div className="chip-row">
                  {(["b64", "b64url", "url", "html"] as const).map((m) => (
                    <button key={m} type="button" className={`chip ${encMode === m ? "active" : ""}`} onClick={() => setEncMode(m)}>
                      {m === "b64" ? "Base64" : m === "b64url" ? "Base64URL" : m === "url" ? "URL" : "HTML"}
                    </button>
                  ))}
                  <button type="button" className={`chip ${encDir === "enc" ? "active" : ""}`} onClick={() => setEncDir("enc")}>
                    Encode
                  </button>
                  <button type="button" className={`chip ${encDir === "dec" ? "active" : ""}`} onClick={() => setEncDir("dec")}>
                    Decode
                  </button>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => copy(encResult)}>
                  <Copy size={12} /> Copia
                </button>
              </div>
              <div className="tool-split" style={{ minHeight: 300 }}>
                <textarea className="code-editor" value={encIn} onChange={(e) => setEncIn(e.target.value)} />
                <pre className="code-output" style={{ margin: 0 }}>{encResult}</pre>
              </div>
            </>
          )}

          {activeSubTool === "hash" && (
            <div className="col" style={{ gap: 12 }}>
              <textarea className="code-editor" style={{ minHeight: 90 }} value={hashIn} onChange={(e) => setHashIn(e.target.value)} placeholder="Testo da hashare…" />
              <div className="row">
                <input className="input mono" style={{ flex: 1 }} value={hmacKey} onChange={(e) => setHmacKey(e.target.value)} placeholder="Chiave HMAC-SHA256 (opzionale)" />
              </div>
              <div className="panel-tight">
                {Object.entries(hashes).map(([algo, val]) => (
                  <div key={algo} className="script-row">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <span className="pane-title">{algo}</span>
                      <div className="mono" style={{ fontSize: 11.5, wordBreak: "break-all" }}>{val}</div>
                    </div>
                    <button type="button" className="btn btn-ghost btn-icon sm" onClick={() => copy(val)}>
                      <Copy size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeSubTool === "ids" && (
            <div className="col" style={{ gap: 12 }}>
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <div className="row-wrap">
                  {(["uuid4", "uuid7", "ulid", "secret"] as const).map((k) => (
                    <button key={k} type="button" className={`chip ${idKind === k ? "active" : ""}`} onClick={() => setIdKind(k)}>
                      {k.toUpperCase()}
                    </button>
                  ))}
                  <input type="number" className="input input-sm mono" style={{ width: 64 }} min={1} max={50} value={idCount} onChange={(e) => setIdCount(Number(e.target.value))} />
                  {idKind === "secret" && (
                    <>
                      <input type="number" className="input input-sm mono" style={{ width: 64 }} min={8} max={128} value={secretLen} onChange={(e) => setSecretLen(Number(e.target.value))} />
                      <select className="select select-sm" value={secretSet} onChange={(e) => setSecretSet(e.target.value)}>
                        <option value="alnum_sym">Alfanum + Simboli</option>
                        <option value="alnum">Alfanumerico</option>
                        <option value="hex">Hex</option>
                      </select>
                    </>
                  )}
                </div>
                <div className="row">
                  <button type="button" className="btn btn-primary btn-sm" onClick={regenerateIds}>
                    <RefreshCw size={12} /> Genera
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => copy(idsOut.join("\n"))}>
                    <Copy size={12} /> Copia tutti
                  </button>
                </div>
              </div>
              <div className="panel-tight">
                {idsOut.map((val, idx) => (
                  <div key={idx} className="script-row">
                    <span className="mono" style={{ fontSize: 12.5 }}>{val}</span>
                    <button type="button" className="btn btn-ghost btn-icon sm" onClick={() => copy(val)}>
                      <Copy size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeSubTool === "diff" && (
            <div className="col" style={{ gap: 12 }}>
              <div className="row-between">
                <label className="switch">
                  <input type="checkbox" checked={diffSortJson} onChange={(e) => setDiffSortJson(e.target.checked)} />
                  Canonicalizza chiavi JSON prima del confronto
                </label>
              </div>
              <div className="grid-2">
                <textarea className="code-editor" style={{ minHeight: 160 }} value={diffLeft} onChange={(e) => setDiffLeft(e.target.value)} />
                <textarea className="code-editor" style={{ minHeight: 160 }} value={diffRight} onChange={(e) => setDiffRight(e.target.value)} />
              </div>
              <div className="diff-box">
                {diffParts.map((part, i) =>
                  part.value
                    .replace(/\n$/, "")
                    .split("\n")
                    .map((line, j) => (
                      <div
                        key={`${i}-${j}`}
                        className={`diff-line ${part.added ? "added" : part.removed ? "removed" : "context"}`}
                      >
                        {part.added ? "+ " : part.removed ? "- " : "  "}
                        {line}
                      </div>
                    ))
                )}
              </div>
            </div>
          )}

          {activeSubTool === "regex" && (
            <div className="col" style={{ gap: 12 }}>
              <div className="row">
                <input className="input mono" style={{ flex: 1 }} value={rxPattern} onChange={(e) => setRxPattern(e.target.value)} placeholder="Pattern regex…" />
                <input className="input mono" style={{ width: 64 }} value={rxFlags} onChange={(e) => setRxFlags(e.target.value)} placeholder="gim" />
                <span className={`badge ${regexInfo.error ? "badge-danger" : "badge-accent"}`}>
                  {regexInfo.error ? "Errore" : `${regexInfo.matches.length} match`}
                </span>
              </div>
              <textarea className="code-editor" style={{ minHeight: 120 }} value={rxText} onChange={(e) => setRxText(e.target.value)} />
              <div className="code-output regex-highlight">
                {regexInfo.error
                  ? regexInfo.error
                  : regexInfo.segments.map((s, i) =>
                      s.matched ? <mark key={i}>{s.text}</mark> : <React.Fragment key={i}>{s.text}</React.Fragment>
                    )}
              </div>
              <div className="chip-row">
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Pattern pronti:</span>
                {[
                  ["Email", "[\\w.-]+@[\\w.-]+\\.\\w+"],
                  ["IPv4:Port", "(\\d{1,3}(?:\\.\\d{1,3}){3}):(\\d+)"],
                  ["UUID", "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"],
                  ["SemVer", "\\d+\\.\\d+\\.\\d+(?:-[\\w.]+)?"],
                ].map(([label, pat]) => (
                  <button key={label} type="button" className="chip" onClick={() => setRxPattern(pat)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeSubTool === "timestamp" && (
            <div className="col" style={{ gap: 12 }}>
              <div className="row">
                <input className="input mono" style={{ flex: 1 }} value={tsInput} onChange={(e) => setTsInput(e.target.value)} placeholder="Epoch sec/ms o data ISO…" />
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setTsInput(String(Math.floor(Date.now() / 1000)))}>
                  Ora (Unix)
                </button>
              </div>
              {tsParsed ? (
                <div className="panel-tight">
                  {[
                    ["Epoch (secondi)", String(Math.floor(tsParsed.getTime() / 1000))],
                    ["Epoch (millisecondi)", String(tsParsed.getTime())],
                    ["ISO 8601 (UTC)", tsParsed.toISOString()],
                    ["Locale", tsParsed.toLocaleString()],
                  ].map(([k, v]) => (
                    <div key={k} className="script-row">
                      <span style={{ color: "var(--text-secondary)", fontSize: 12 }}>{k}</span>
                      <div className="row">
                        <span className="mono">{v}</span>
                        <button type="button" className="btn btn-ghost btn-icon sm" onClick={() => copy(v)}>
                          <Copy size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="badge badge-danger">Formato data/timestamp non valido</div>
              )}
            </div>
          )}

          {activeSubTool === "cron" && (
            <div className="col" style={{ gap: 12 }}>
              <input className="input mono" style={{ fontSize: 15 }} value={cronInput} onChange={(e) => setCronInput(e.target.value)} placeholder="*/15 9-18 * * 1-5" />
              <div className="chip-row">
                {["*/5 * * * *", "0 9 * * 1-5", "0 0 * * *", "30 2 1 * *"].map((ex) => (
                  <button key={ex} type="button" className="chip mono" onClick={() => setCronInput(ex)}>
                    {ex}
                  </button>
                ))}
              </div>
              {cronInfo.error ? (
                <div className="badge badge-danger">{cronInfo.error}</div>
              ) : (
                <>
                  <div className="panel" style={{ fontSize: 14, fontWeight: 500 }}>
                    {cronInfo.description}
                  </div>
                  <div className="panel-tight">
                    <div className="pane-header">
                      <span className="pane-title">Prossime 8 esecuzioni (UTC)</span>
                    </div>
                    {cronInfo.nextRuns.map((r) => (
                      <div key={r} className="script-row mono" style={{ fontSize: 12 }}>
                        {r}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {activeSubTool === "convert" && (
            <div className="grid-2" style={{ alignItems: "start" }}>
              <div className="panel col">
                <span className="section-label" style={{ marginBottom: 0 }}>Basi Numeriche</span>
                <div className="row">
                  <input className="input mono" style={{ flex: 1 }} value={numVal} onChange={(e) => setNumVal(e.target.value)} />
                  <select className="select" value={numBase} onChange={(e) => setNumBase(Number(e.target.value))}>
                    <option value={10}>DEC</option>
                    <option value={16}>HEX</option>
                    <option value={2}>BIN</option>
                    <option value={8}>OCT</option>
                  </select>
                </div>
                {numValid && (
                  <div className="panel-tight">
                    {[
                      ["DEC", parsedNum.toString(10)],
                      ["HEX", "0x" + parsedNum.toString(16).toUpperCase()],
                      ["BIN", "0b" + parsedNum.toString(2)],
                      ["OCT", "0o" + parsedNum.toString(8)],
                    ].map(([label, val]) => (
                      <div key={label} className="script-row">
                        <span className="pane-title">{label}</span>
                        <span className="mono">{val}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="panel col">
                <span className="section-label" style={{ marginBottom: 0 }}>Colori & Contrasto WCAG</span>
                <div className="row">
                  <input type="color" value={fgRgb ? colorFg : "#ffffff"} onChange={(e) => setColorFg(e.target.value)} />
                  <input className="input mono" style={{ flex: 1 }} value={colorFg} onChange={(e) => setColorFg(e.target.value)} />
                  <input type="color" value={hexToRgb(colorBg) ? colorBg : "#000000"} onChange={(e) => setColorBg(e.target.value)} />
                  <input className="input mono" style={{ flex: 1 }} value={colorBg} onChange={(e) => setColorBg(e.target.value)} />
                </div>
                <div
                  style={{
                    padding: 16,
                    borderRadius: "var(--radius-sm)",
                    background: colorBg,
                    color: colorFg,
                    border: "1px solid var(--border-default)",
                    fontWeight: 600,
                    textAlign: "center",
                  }}
                >
                  Anteprima testo leggibilità · DevBoard
                </div>
                <div className="row-wrap">
                  {wcag !== null && (
                    <>
                      <span className={`badge ${wcag >= 4.5 ? "badge-success" : "badge-warning"} mono`}>
                        Ratio {wcag.toFixed(2)}:1
                      </span>
                      <span className={`badge ${wcag >= 4.5 ? "badge-success" : "badge-danger"}`}>
                        AA {wcag >= 4.5 ? "PASS" : "FAIL"}
                      </span>
                      <span className={`badge ${wcag >= 7 ? "badge-success" : "badge-warning"}`}>
                        AAA {wcag >= 7 ? "PASS" : "FAIL"}
                      </span>
                    </>
                  )}
                  {fgRgb && (
                    <span className="badge mono">
                      rgb({fgRgb.join(", ")}) · hsl({rgbToHsl(...fgRgb).join(", ")}%)
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
