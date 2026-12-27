import yaml from "js-yaml";
import * as Diff from "diff";
import type { ModuleId } from "./types";

export type ToolboxSubId =
  | "format"
  | "sql"
  | "jwt"
  | "encode"
  | "hash"
  | "ids"
  | "diff"
  | "regex"
  | "timestamp"
  | "cron"
  | "convert";

export interface SmartClipboardSuggestion {
  kind: string;
  label: string;
  targetModule: ModuleId;
  subTool?: ToolboxSubId;
  content: string;
}

export function detectSmartClipboard(raw: string): SmartClipboardSuggestion | null {
  const t = raw.trim();
  if (!t || t.length < 3 || t.length > 50_000) return null;

  if (/^curl\s+/i.test(t)) {
    return {
      kind: "curl",
      label: "Importa cURL in HTTP",
      targetModule: "http",
      content: t,
    };
  }
  if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(t)) {
    return {
      kind: "jwt",
      label: "Decodifica JWT",
      targetModule: "toolbox",
      subTool: "jwt",
      content: t,
    };
  }
  if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
    try {
      JSON.parse(t);
      return {
        kind: "json",
        label: "Formatta JSON",
        targetModule: "toolbox",
        subTool: "format",
        content: t,
      };
    } catch {
      /* ignore */
    }
  }
  if (/^(SELECT|WITH|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE)\b/i.test(t)) {
    return {
      kind: "sql",
      label: "Formatta SQL",
      targetModule: "toolbox",
      subTool: "sql",
      content: t,
    };
  }
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(t)) {
    return {
      kind: "color",
      label: `Colore ${t}`,
      targetModule: "toolbox",
      subTool: "convert",
      content: t,
    };
  }
  if (/^\d{10}$/.test(t) || /^\d{13}$/.test(t)) {
    return {
      kind: "timestamp",
      label: "Converti Timestamp",
      targetModule: "toolbox",
      subTool: "timestamp",
      content: t,
    };
  }
  if (/^(\S+\s+){4}\S+$/.test(t) && /[\d*/,-]/.test(t)) {
    return {
      kind: "cron",
      label: "Spiega Cron",
      targetModule: "toolbox",
      subTool: "cron",
      content: t,
    };
  }
  return null;
}

// --- JSON / YAML / XML / TOML Formatter & Converter ---
export function parseFormat(input: string, format: "json" | "yaml" | "xml" | "toml"): unknown {
  if (format === "json") return JSON.parse(input);
  if (format === "yaml") return yaml.load(input);
  if (format === "toml") return tomlToObject(input);
  return xmlToObject(input);
}

export function stringifyFormat(
  data: unknown,
  format: "json" | "yaml" | "xml" | "toml",
  minify = false
): string {
  if (format === "json") return JSON.stringify(data, null, minify ? 0 : 2);
  if (format === "yaml") return yaml.dump(data, { lineWidth: 100, noRefs: true });
  if (format === "toml") return objectToToml(data);
  return objectToXml(data, "root", minify ? 0 : 2);
}

function stripTomlComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inDouble) {
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "#" && !inSingle && !inDouble) return line.slice(0, i);
  }
  return line;
}

function splitTopLevel(str: string, sep: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && inDouble) {
      cur += ch;
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === "[" || ch === "{") depth++;
      else if (ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
      else if (ch === sep && depth === 0) {
        parts.push(cur);
        cur = "";
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim().length > 0 || parts.length > 0) parts.push(cur);
  return parts;
}

function parseTomlValue(raw: string): unknown {
  const v = raw.trim();
  if (v === "true") return true;
  if (v === "false") return false;
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    if (v.startsWith("'")) return v.slice(1, -1);
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1);
    }
  }
  if (v.startsWith("[") && v.endsWith("]")) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .map(parseTomlValue);
  }
  if (v.startsWith("{") && v.endsWith("}")) {
    const inner = v.slice(1, -1).trim();
    const obj: Record<string, unknown> = {};
    if (!inner) return obj;
    for (const pair of splitTopLevel(inner, ",")) {
      const eq = pair.indexOf("=");
      if (eq === -1) continue;
      const k = pair.slice(0, eq).trim().replace(/^["']|["']$/g, "");
      obj[k] = parseTomlValue(pair.slice(eq + 1));
    }
    return obj;
  }
  const numClean = v.replace(/_/g, "");
  if (/^[+-]?\d+$/.test(numClean)) return parseInt(numClean, 10);
  if (/^[+-]?\d+\.\d+([eE][+-]?\d+)?$/.test(numClean)) return parseFloat(numClean);
  return v;
}

function setNested(root: Record<string, unknown>, path: string[], value: unknown) {
  let cursor = root;
  for (let i = 0; i < path.length - 1; i++) {
    const key = path[i];
    if (typeof cursor[key] !== "object" || cursor[key] === null || Array.isArray(cursor[key])) {
      cursor[key] = {};
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[path[path.length - 1]] = value;
}

function tomlToObject(input: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  let currentPath: string[] = [];

  for (const rawLine of input.split(/\r?\n/)) {
    const line = stripTomlComment(rawLine).trim();
    if (!line) continue;

    if (line.startsWith("[[") && line.endsWith("]]")) {
      const path = line
        .slice(2, -2)
        .split(".")
        .map((s) => s.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
      if (!path.length) throw new Error(`Sezione TOML non valida: ${line}`);
      let cursor: Record<string, unknown> = root;
      for (let i = 0; i < path.length - 1; i++) {
        if (typeof cursor[path[i]] !== "object" || cursor[path[i]] === null) cursor[path[i]] = {};
        cursor = cursor[path[i]] as Record<string, unknown>;
      }
      const last = path[path.length - 1];
      if (!Array.isArray(cursor[last])) cursor[last] = [];
      const arr = cursor[last] as Record<string, unknown>[];
      const item: Record<string, unknown> = {};
      arr.push(item);
      currentPath = [...path, `__idx_${arr.length - 1}`];
      continue;
    }

    if (line.startsWith("[") && line.endsWith("]")) {
      const path = line
        .slice(1, -1)
        .split(".")
        .map((s) => s.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
      if (!path.length) throw new Error(`Tabella TOML non valida: ${line}`);
      let cursor = root;
      for (const seg of path) {
        if (typeof cursor[seg] !== "object" || cursor[seg] === null || Array.isArray(cursor[seg])) {
          cursor[seg] = {};
        }
        cursor = cursor[seg] as Record<string, unknown>;
      }
      currentPath = path;
      continue;
    }

    const eq = line.indexOf("=");
    if (eq === -1) throw new Error(`Riga TOML non valida: ${line}`);
    const keyPart = line.slice(0, eq).trim();
    const valPart = line.slice(eq + 1).trim();
    const keyPath = keyPart
      .split(".")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
    const parsedVal = parseTomlValue(valPart);

    // Resolve target object (including array-of-tables pointers)
    let target: Record<string, unknown> = root;
    for (let i = 0; i < currentPath.length; i++) {
      const seg = currentPath[i];
      if (seg.startsWith("__idx_") && Array.isArray(target)) {
        target = target[parseInt(seg.slice(6), 10)] as Record<string, unknown>;
      } else {
        const next = target[seg];
        if (Array.isArray(next) && currentPath[i + 1]?.startsWith("__idx_")) {
          const idx = parseInt(currentPath[i + 1].slice(6), 10);
          target = next[idx] as Record<string, unknown>;
          i++;
        } else {
          target = next as Record<string, unknown>;
        }
      }
    }
    setNested(target, keyPath, parsedVal);
  }
  return root;
}

function xmlToObject(xmlStr: string): unknown {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlStr, "application/xml");
  const err = doc.querySelector("parsererror");
  if (err) throw new Error(err.textContent || "XML non valido");
  const nodeToVal = (el: Element): unknown => {
    const obj: Record<string, unknown> = {};
    for (const attr of Array.from(el.attributes)) {
      obj[`@${attr.name}`] = attr.value;
    }
    const children = Array.from(el.children);
    if (children.length === 0) {
      const txt = el.textContent?.trim() ?? "";
      return Object.keys(obj).length ? { ...obj, "#text": txt } : txt;
    }
    for (const ch of children) {
      const val = nodeToVal(ch);
      if (ch.tagName in obj) {
        const cur = obj[ch.tagName];
        obj[ch.tagName] = Array.isArray(cur) ? [...cur, val] : [cur, val];
      } else {
        obj[ch.tagName] = val;
      }
    }
    return obj;
  };
  return { [doc.documentElement.tagName]: nodeToVal(doc.documentElement) };
}

function objectToXml(data: unknown, tag = "root", indent = 2, depth = 0): string {
  const pad = indent ? " ".repeat(depth * indent) : "";
  const nl = indent ? "\n" : "";
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  if (data === null || data === undefined) return `${pad}<${tag} />`;
  if (typeof data !== "object") return `${pad}<${tag}>${esc(String(data))}</${tag}>`;
  if (Array.isArray(data)) {
    return data.map((item) => objectToXml(item, tag, indent, depth)).join(nl);
  }
  const entries = Object.entries(data as Record<string, unknown>);
  if (!entries.length) return `${pad}<${tag} />`;
  const inner = entries
    .map(([k, v]) => objectToXml(v, k.replace(/[^A-Za-z0-9_-]/g, "_") || "item", indent, depth + 1))
    .join(nl);
  return `${pad}<${tag}>${nl}${inner}${nl}${pad}</${tag}>`;
}

function objectToToml(data: unknown, prefix = ""): string {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return `# Converti un oggetto JSON/YAML per generare TOML\nvalue = ${JSON.stringify(data)}`;
  }
  const scalars: string[] = [];
  const sections: string[] = [];
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    const safeKey = /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k);
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const name = prefix ? `${prefix}.${safeKey}` : safeKey;
      sections.push(`[${name}]\n${objectToToml(v, name)}`);
    } else if (Array.isArray(v)) {
      scalars.push(`${safeKey} = ${JSON.stringify(v)}`);
    } else {
      scalars.push(`${safeKey} = ${JSON.stringify(v ?? "")}`);
    }
  }
  const blocks: string[] = [];
  if (scalars.length) blocks.push(scalars.join("\n"));
  if (sections.length) blocks.push(sections.join("\n\n"));
  return blocks.join("\n\n");
}

// --- Offline SQL Formatter ---
const SQL_MAJOR_CLAUSES = [
  "LEFT OUTER JOIN",
  "RIGHT OUTER JOIN",
  "FULL OUTER JOIN",
  "INNER JOIN",
  "LEFT JOIN",
  "RIGHT JOIN",
  "CROSS JOIN",
  "GROUP BY",
  "ORDER BY",
  "UNION ALL",
  "INSERT INTO",
  "DELETE FROM",
  "CREATE TABLE",
  "ALTER TABLE",
  "DROP TABLE",
  "RETURNING",
  "SELECT",
  "FROM",
  "WHERE",
  "HAVING",
  "LIMIT",
  "OFFSET",
  "VALUES",
  "UPDATE",
  "SET",
  "JOIN",
  "UNION",
  "WITH",
];

const SQL_INDENT_CLAUSES = ["AND", "OR", "ON"];

const SQL_KEYWORDS = new Set([
  "SELECT", "FROM", "WHERE", "AND", "OR", "NOT", "IN", "IS", "NULL", "AS", "ON",
  "JOIN", "INNER", "LEFT", "RIGHT", "FULL", "OUTER", "CROSS", "GROUP", "BY",
  "ORDER", "ASC", "DESC", "HAVING", "LIMIT", "OFFSET", "UNION", "ALL", "DISTINCT",
  "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "TABLE", "ALTER",
  "DROP", "INDEX", "PRIMARY", "KEY", "FOREIGN", "REFERENCES", "DEFAULT", "UNIQUE",
  "CHECK", "CASE", "WHEN", "THEN", "ELSE", "END", "EXISTS", "BETWEEN", "LIKE",
  "ILIKE", "RETURNING", "WITH", "COALESCE", "COUNT", "SUM", "AVG", "MIN", "MAX",
]);

export function formatSql(raw: string, uppercaseKeywords = true): string {
  const input = raw.trim();
  if (!input) return "";

  // Tokenize keeping strings & comments intact
  const tokens: { type: "str" | "comment" | "word" | "punct" | "ws"; val: string }[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      const q = ch;
      let j = i + 1;
      while (j < input.length) {
        if (input[j] === q && input[j + 1] === q) {
          j += 2;
        } else if (input[j] === "\\" && q !== "'") {
          j += 2;
        } else if (input[j] === q) {
          j++;
          break;
        } else {
          j++;
        }
      }
      tokens.push({ type: "str", val: input.slice(i, j) });
      i = j;
    } else if (ch === "-" && input[i + 1] === "-") {
      const nl = input.indexOf("\n", i);
      const end = nl === -1 ? input.length : nl;
      tokens.push({ type: "comment", val: input.slice(i, end) });
      i = end;
    } else if (ch === "/" && input[i + 1] === "*") {
      const close = input.indexOf("*/", i + 2);
      const end = close === -1 ? input.length : close + 2;
      tokens.push({ type: "comment", val: input.slice(i, end) });
      i = end;
    } else if (/\s/.test(ch)) {
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j])) j++;
      tokens.push({ type: "ws", val: " " });
      i = j;
    } else if (/[A-Za-z0-9_$.]/.test(ch)) {
      let j = i + 1;
      while (j < input.length && /[A-Za-z0-9_$.]/.test(input[j])) j++;
      const word = input.slice(i, j);
      const upper = word.toUpperCase();
      tokens.push({
        type: "word",
        val: uppercaseKeywords && SQL_KEYWORDS.has(upper) ? upper : word,
      });
      i = j;
    } else {
      tokens.push({ type: "punct", val: ch });
      i++;
    }
  }

  // Collapse stream into normalized string (preserving string literals/comments)
  const nonWs = tokens.filter((t) => t.type !== "ws");
  const out: string[] = [];
  let parenDepth = 0;

  for (let idx = 0; idx < nonWs.length; idx++) {
    const tok = nonWs[idx];
    if (tok.type === "comment") {
      out.push(`\n${"  ".repeat(parenDepth)}${tok.val}\n`);
      continue;
    }

    // Check multi-word major clauses at top level
    if (tok.type === "word") {
      const next1 = nonWs[idx + 1]?.type === "word" ? nonWs[idx + 1].val.toUpperCase() : "";
      const next2 = nonWs[idx + 2]?.type === "word" ? nonWs[idx + 2].val.toUpperCase() : "";
      const three = `${tok.val.toUpperCase()} ${next1} ${next2}`;
      const two = `${tok.val.toUpperCase()} ${next1}`;
      const one = tok.val.toUpperCase();

      const matched3 = SQL_MAJOR_CLAUSES.find((c) => c === three);
      const matched2 = !matched3 ? SQL_MAJOR_CLAUSES.find((c) => c === two) : undefined;
      const matched1 = !matched3 && !matched2 ? SQL_MAJOR_CLAUSES.find((c) => c === one) : undefined;

      if (matched3 || matched2 || matched1) {
        const phrase = matched3 || matched2 || matched1!;
        const skip = matched3 ? 2 : matched2 ? 1 : 0;
        const pad = "  ".repeat(parenDepth);
        if (out.length > 0) out.push(`\n${pad}`);
        out.push(uppercaseKeywords ? phrase : phrase.toLowerCase());
        idx += skip;
        continue;
      }

      if (SQL_INDENT_CLAUSES.includes(one)) {
        out.push(`\n${"  ".repeat(parenDepth + 1)}${uppercaseKeywords ? one : tok.val}`);
        continue;
      }
    }

    if (tok.val === "(") {
      parenDepth++;
      const prev = out[out.length - 1] ?? "";
      const needSpace = prev && !prev.endsWith(" ") && !prev.endsWith("\n") && !/[A-Za-z0-9_]$/.test(prev);
      out.push(`${needSpace ? " " : ""}(`);
      continue;
    }
    if (tok.val === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      out.push(")");
      continue;
    }
    if (tok.val === ",") {
      out.push(parenDepth === 0 ? `,\n${"  ".repeat(parenDepth + 1)}` : ", ");
      continue;
    }
    if (tok.val === ";") {
      out.push(";\n\n");
      continue;
    }

    const prev = out[out.length - 1] ?? "";
    const noSpaceAfter = prev === "" || prev.endsWith("\n") || prev.endsWith(" ") || prev.endsWith("(");
    out.push(`${noSpaceAfter ? "" : " "}${tok.val}`);
  }

  return out
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function minifySql(raw: string): string {
  return raw
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// --- JWT Inspector & HS256 Signer ---
export interface JwtResult {
  valid: boolean;
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signature: string;
  expired: boolean | null;
  expiresAt: string | null;
  issuedAt: string | null;
  remainingText: string | null;
  error?: string;
}

function base64UrlDecode(segment: string): string {
  const norm = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = norm.padEnd(Math.ceil(norm.length / 4) * 4, "=");
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeJwt(token: string): JwtResult {
  try {
    const parts = token.trim().split(".");
    if (parts.length < 2) throw new Error("Un JWT richiede almeno Header.Payload");
    const header = JSON.parse(base64UrlDecode(parts[0])) as Record<string, unknown>;
    const payload = JSON.parse(base64UrlDecode(parts[1])) as Record<string, unknown>;
    const exp = typeof payload.exp === "number" ? payload.exp : null;
    const iat = typeof payload.iat === "number" ? payload.iat : null;
    const now = Math.floor(Date.now() / 1000);
    let expired: boolean | null = null;
    let remainingText: string | null = null;
    if (exp !== null) {
      expired = exp < now;
      const diff = Math.abs(exp - now);
      const days = Math.floor(diff / 86400);
      const hrs = Math.floor((diff % 86400) / 3600);
      const mins = Math.floor((diff % 3600) / 60);
      const span = days > 0 ? `${days}g ${hrs}h ${mins}m` : `${hrs}h ${mins}m`;
      remainingText = expired ? `Scaduto da ${span}` : `Valido per altri ${span}`;
    }
    return {
      valid: true,
      header,
      payload,
      signature: parts[2] || "",
      expired,
      expiresAt: exp ? new Date(exp * 1000).toISOString() : null,
      issuedAt: iat ? new Date(iat * 1000).toISOString() : null,
      remainingText,
    };
  } catch (e) {
    return {
      valid: false,
      header: {},
      payload: {},
      signature: "",
      expired: null,
      expiresAt: null,
      issuedAt: null,
      remainingText: null,
      error: e instanceof Error ? e.message : "JWT non valido",
    };
  }
}

export async function signJwtHs256(
  headerObj: Record<string, unknown>,
  payloadObj: Record<string, unknown>,
  secret: string
): Promise<string> {
  const enc = new TextEncoder();
  const h = bytesToBase64Url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT", ...headerObj })));
  const p = bytesToBase64Url(enc.encode(JSON.stringify(payloadObj)));
  const signingInput = `${h}.${p}`;
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(signingInput));
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;
}

// --- Encoding ---
export function encodeBase64(text: string, urlSafe = false): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const res = btoa(bin);
  return urlSafe ? res.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : res;
}

export function decodeBase64(input: string): string {
  const norm = input.trim().replace(/-/g, "+").replace(/_/g, "/");
  const padded = norm.padEnd(Math.ceil(norm.length / 4) * 4, "=");
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function htmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function htmlUnescape(text: string): string {
  const el = document.createElement("textarea");
  el.innerHTML = text;
  return el.value;
}

// --- Hashes & HMAC ---
function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function computeHashes(text: string, hmacKey = ""): Promise<Record<string, string>> {
  const enc = new TextEncoder();
  const data = enc.encode(text);
  const sha1 = toHex(await crypto.subtle.digest("SHA-1", data));
  const sha256 = toHex(await crypto.subtle.digest("SHA-256", data));
  const sha512 = toHex(await crypto.subtle.digest("SHA-512", data));
  const out: Record<string, string> = {
    MD5: md5(text),
    "SHA-1": sha1,
    "SHA-256": sha256,
    "SHA-512": sha512,
  };
  if (hmacKey) {
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(hmacKey),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    out["HMAC-SHA256"] = toHex(await crypto.subtle.sign("HMAC", key, data));
  }
  return out;
}

// Compact pure TS MD5 (RFC 1321)
export function md5(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const n = bytes.length;
  const wordsLen = (((n + 8) >>> 6) + 1) << 4;
  const words = new Uint32Array(wordsLen);
  for (let i = 0; i < n; i++) words[i >>> 2] |= bytes[i] << ((i % 4) << 3);
  words[n >>> 2] |= 0x80 << ((n % 4) << 3);
  words[wordsLen - 2] = (n * 8) >>> 0;
  words[wordsLen - 1] = Math.floor((n * 8) / 0x100000000);

  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const k = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const add = (x: number, y: number) => (x + y) >>> 0;
  const rol = (x: number, c: number) => ((x << c) | (x >>> (32 - c))) >>> 0;

  for (let i = 0; i < wordsLen; i += 16) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let j = 0; j < 64; j++) {
      let f = 0, g = 0;
      if (j < 16) { f = (b & c) | (~b & d); g = j; }
      else if (j < 32) { f = (d & b) | (~d & c); g = (5 * j + 1) % 16; }
      else if (j < 48) { f = b ^ c ^ d; g = (3 * j + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * j) % 16; }
      f = add(add(f, a), add(k[j], words[i + g]));
      a = d; d = c; c = b;
      b = add(b, rol(f, s[j]));
    }
    a0 = add(a0, a); b0 = add(b0, b); c0 = add(c0, c); d0 = add(d0, d);
  }
  return [a0, b0, c0, d0]
    .map((w) => [0, 8, 16, 24].map((sh) => ((w >>> sh) & 0xff).toString(16).padStart(2, "0")).join(""))
    .join("");
}

// --- ID & Secret Generators ---
export function generateUuidV4(): string {
  return crypto.randomUUID();
}

export function generateUuidV7(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const now = BigInt(Date.now());
  for (let i = 0; i < 6; i++) {
    bytes[5 - i] = Number((now >> BigInt(i * 8)) & 0xffn);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const ULID_ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function generateUlid(): string {
  let t = Date.now();
  let timePart = "";
  for (let i = 0; i < 10; i++) {
    timePart = ULID_ALPHA[t % 32] + timePart;
    t = Math.floor(t / 32);
  }
  const rnd = new Uint8Array(16);
  crypto.getRandomValues(rnd);
  const randPart = Array.from(rnd, (b) => ULID_ALPHA[b % 32]).join("");
  return timePart + randPart;
}

const NANOID_ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
export function generateNanoId(length = 21): string {
  const rnd = new Uint8Array(length);
  crypto.getRandomValues(rnd);
  return Array.from(rnd, (b) => NANOID_ALPHA[b & 63]).join("");
}

export function generateSecret(length = 32, charset = "alnum_sym"): string {
  const sets: Record<string, string> = {
    hex: "0123456789abcdef",
    alnum: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
    alnum_sym: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()-_=+",
  };
  const chars = sets[charset] || sets.alnum_sym;
  const arr = new Uint32Array(length);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => chars[n % chars.length]).join("");
}

// --- Diff ---
export function computeLineDiff(left: string, right: string, sortJson = false) {
  let a = left;
  let b = right;
  if (sortJson) {
    try { a = JSON.stringify(sortKeys(JSON.parse(left)), null, 2); } catch { /* keep raw */ }
    try { b = JSON.stringify(sortKeys(JSON.parse(right)), null, 2); } catch { /* keep raw */ }
  }
  return Diff.diffLines(a, b);
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])])
    );
  }
  return v;
}

// --- Cron Explainer & Next Runs (Local & UTC accurate, Sunday 0 & 7) ---
function expandCronField(field: string, min: number, max: number, mapSevenToZero = false): number[] {
  const vals = new Set<number>();
  for (const part of field.split(",")) {
    const [rangePart, stepStr] = part.split("/");
    const step = stepStr ? parseInt(stepStr, 10) : 1;
    if (!Number.isInteger(step) || step <= 0) return [];
    let start = min;
    let end = max;
    if (rangePart !== "*") {
      if (rangePart.includes("-")) {
        const [a, b] = rangePart.split("-");
        start = parseInt(a, 10);
        end = parseInt(b, 10);
      } else {
        start = parseInt(rangePart, 10);
        end = stepStr ? max : start;
      }
    }
    const maxBound = mapSevenToZero ? 7 : max;
    if (Number.isNaN(start) || Number.isNaN(end) || start < min || end > maxBound || start > end) {
      return [];
    }
    for (let i = start; i <= end; i += step) {
      vals.add(mapSevenToZero && i === 7 ? 0 : i);
    }
  }
  return Array.from(vals).sort((a, b) => a - b);
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function explainCron(
  expr: string,
  tzMode: "local" | "utc" = "local"
): { description: string; nextRuns: string[]; error?: string } {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) {
    return { description: "", nextRuns: [], error: "Inserisci esattamente 5 campi (min ora giorno mese weekday)." };
  }
  const [mF, hF, dF, moF, wF] = parts;
  const mins = expandCronField(mF, 0, 59);
  const hours = expandCronField(hF, 0, 23);
  const doms = expandCronField(dF, 1, 31);
  const months = expandCronField(moF, 1, 12);
  const dows = expandCronField(wF, 0, 6, true);

  if (!mins.length || !hours.length || !doms.length || !months.length || !dows.length) {
    return { description: "", nextRuns: [], error: "Uno o più campi cron contengono valori non validi." };
  }

  const descParts: string[] = [];
  if (mF === "*" && hF === "*") descParts.push("Ogni minuto");
  else if (mF.startsWith("*/") && hF === "*") descParts.push(`Ogni ${mF.slice(2)} minuti`);
  else if (mF.startsWith("*/") && hF.includes("-")) {
    const [a, b] = hF.split("-");
    descParts.push(`Ogni ${mF.slice(2)} minuti dalle ${pad2(Number(a))} alle ${pad2(Number(b))}`);
  } else if (mF.startsWith("*/")) descParts.push(`Ogni ${mF.slice(2)} minuti (ore: ${hF})`);
  else if (hF === "*") descParts.push(`Al minuto ${mF} di ogni ora`);
  else if (hF.startsWith("*/")) descParts.push(`Ogni ${hF.slice(2)} ore al minuto ${pad2(Number(mF) || 0)}`);
  else if (/^\d+$/.test(hF) && /^\d+$/.test(mF)) descParts.push(`Alle ${pad2(Number(hF))}:${pad2(Number(mF))}`);
  else descParts.push(`Ore ${hF}, minuto ${mF}`);

  if (dF !== "*") descParts.push(`il giorno ${dF} del mese`);
  if (moF !== "*") descParts.push(`nel mese ${moF}`);
  const dayNames = ["Dom", "Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];
  if (wF !== "*") {
    descParts.push(`di ${dows.map((d) => dayNames[d] ?? d).join(", ")}`);
  }

  const nextRuns: string[] = [];
  const cursor = new Date();
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  const tzOffsetMin = -cursor.getTimezoneOffset();
  const tzSign = tzOffsetMin >= 0 ? "+" : "-";
  const tzLabel =
    tzMode === "utc"
      ? "UTC"
      : `UTC${tzSign}${pad2(Math.floor(Math.abs(tzOffsetMin) / 60))}:${pad2(Math.abs(tzOffsetMin) % 60)}`;

  let guard = 0;
  while (nextRuns.length < 8 && guard < 200_000) {
    guard++;
    const month = (tzMode === "utc" ? cursor.getUTCMonth() : cursor.getMonth()) + 1;
    const dom = tzMode === "utc" ? cursor.getUTCDate() : cursor.getDate();
    const dow = tzMode === "utc" ? cursor.getUTCDay() : cursor.getDay();
    const hour = tzMode === "utc" ? cursor.getUTCHours() : cursor.getHours();
    const min = tzMode === "utc" ? cursor.getUTCMinutes() : cursor.getMinutes();

    if (
      months.includes(month) &&
      doms.includes(dom) &&
      dows.includes(dow) &&
      hours.includes(hour) &&
      mins.includes(min)
    ) {
      const year = tzMode === "utc" ? cursor.getUTCFullYear() : cursor.getFullYear();
      nextRuns.push(`${year}-${pad2(month)}-${pad2(dom)} ${pad2(hour)}:${pad2(min)} ${tzLabel}`);
    }
    cursor.setMinutes(cursor.getMinutes() + 1);
  }

  return { description: descParts.join(" "), nextRuns };
}

// --- Strict Base Conversion, Byte Size & Chmod ---
export function parseStrictNumber(input: string, base: 2 | 8 | 10 | 16): number | null {
  const clean = input.trim().replace(/^0[xXbBoO]/, "").replace(/[\s_]/g, "");
  if (!clean) return null;
  const patterns: Record<number, RegExp> = {
    2: /^[01]+$/,
    8: /^[0-7]+$/,
    10: /^[0-9]+$/,
    16: /^[0-9a-fA-F]+$/,
  };
  if (!patterns[base].test(clean)) return null;
  const val = parseInt(clean, base);
  return Number.isSafeInteger(val) ? val : null;
}

export function convertByteUnits(value: number, unit: "B" | "KB" | "MB" | "GB" | "TB") {
  const mult: Record<string, number> = {
    B: 1,
    KB: 1024,
    MB: 1024 ** 2,
    GB: 1024 ** 3,
    TB: 1024 ** 4,
  };
  const bytes = Math.max(0, value) * (mult[unit] ?? 1);
  const fmt = (n: number) => (n >= 1000 || Number.isInteger(n) ? n.toLocaleString("it-IT", { maximumFractionDigits: 2 }) : n.toFixed(4).replace(/\.?0+$/, ""));
  return {
    bytes: fmt(bytes),
    kib: fmt(bytes / 1024),
    mib: fmt(bytes / 1024 ** 2),
    gib: fmt(bytes / 1024 ** 3),
    tib: fmt(bytes / 1024 ** 4),
    mbSi: fmt(bytes / 1_000_000),
    gbSi: fmt(bytes / 1_000_000_000),
  };
}

export interface ChmodInfo {
  octal: string;
  symbolic: string;
  owner: { r: boolean; w: boolean; x: boolean };
  group: { r: boolean; w: boolean; x: boolean };
  other: { r: boolean; w: boolean; x: boolean };
}

export function parseChmodOctal(octal: string): ChmodInfo | null {
  const clean = octal.trim().replace(/^0(?=\d{3})/, "");
  if (!/^[0-7]{3}$/.test(clean)) return null;
  const toFlags = (d: number) => ({ r: (d & 4) !== 0, w: (d & 2) !== 0, x: (d & 1) !== 0 });
  const toSym = (f: { r: boolean; w: boolean; x: boolean }) =>
    `${f.r ? "r" : "-"}${f.w ? "w" : "-"}${f.x ? "x" : "-"}`;
  const owner = toFlags(Number(clean[0]));
  const group = toFlags(Number(clean[1]));
  const other = toFlags(Number(clean[2]));
  return {
    octal: clean,
    symbolic: `${toSym(owner)}${toSym(group)}${toSym(other)}`,
    owner,
    group,
    other,
  };
}

// --- Color & WCAG Contrast ---
export function hexToRgb(hex: string): [number, number, number] | null {
  let c = hex.trim().replace(/^#/, "");
  if (c.length === 3) c = c.split("").map((x) => x + x).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(c)) return null;
  return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn: h = (gn - bn) / d + (gn < bn ? 6 : 0); break;
      case gn: h = (bn - rn) / d + 2; break;
      default: h = (rn - gn) / d + 4; break;
    }
    h /= 6;
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

export function contrastRatio(hexA: string, hexB: string): number | null {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  if (!a || !b) return null;
  const lum = ([r, g, bl]: [number, number, number]) => {
    const c = [r, g, bl].map((v) => {
      const n = v / 255;
      return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
