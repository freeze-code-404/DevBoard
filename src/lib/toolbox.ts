import yaml from "js-yaml";
import * as Diff from "diff";
import type { ModuleId } from "./types";

export type ToolboxSubId =
  | "format"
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

// --- JSON / YAML / XML / TOML (lightweight) Formatter & Converter ---
export function parseFormat(input: string, format: "json" | "yaml" | "xml"): unknown {
  if (format === "json") return JSON.parse(input);
  if (format === "yaml") return yaml.load(input);
  return xmlToObject(input);
}

export function stringifyFormat(data: unknown, format: "json" | "yaml" | "xml" | "toml", minify = false): string {
  if (format === "json") return JSON.stringify(data, null, minify ? 0 : 2);
  if (format === "yaml") return yaml.dump(data, { lineWidth: 100, noRefs: true });
  if (format === "toml") return objectToToml(data);
  return objectToXml(data, "root", minify ? 0 : 2);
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
  return [...scalars, ...sections].join("\n\n");
}

// --- JWT Inspector ---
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
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(segment.length / 4) * 4, "=");
  return decodeURIComponent(
    Array.from(atob(padded))
      .map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`)
      .join("")
  );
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
      const hrs = Math.floor(diff / 3600);
      const mins = Math.floor((diff % 3600) / 60);
      remainingText = expired
        ? `Scaduto da ${hrs}h ${mins}m`
        : `Valido per altri ${hrs}h ${mins}m`;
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

// --- Cron Explainer & Next Runs ---
function expandCronField(field: string, min: number, max: number): number[] {
  const vals = new Set<number>();
  for (const part of field.split(",")) {
    const [rangePart, stepStr] = part.split("/");
    const step = stepStr ? Math.max(1, parseInt(stepStr, 10)) : 1;
    let start = min;
    let end = max;
    if (rangePart !== "*") {
      if (rangePart.includes("-")) {
        const [a, b] = rangePart.split("-");
        start = Math.max(min, parseInt(a, 10));
        end = Math.min(max, parseInt(b, 10));
      } else {
        start = parseInt(rangePart, 10);
        end = stepStr ? max : start;
      }
    }
    if (Number.isNaN(start) || Number.isNaN(end)) return [];
    for (let i = start; i <= end; i += step) vals.add(i);
  }
  return Array.from(vals).sort((a, b) => a - b);
}

export function explainCron(expr: string): { description: string; nextRuns: string[]; error?: string } {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) {
    return { description: "", nextRuns: [], error: "Inserisci esattamente 5 campi (min ora giorno mese weekday)." };
  }
  const [mF, hF, dF, moF, wF] = parts;
  const mins = expandCronField(mF, 0, 59);
  const hours = expandCronField(hF, 0, 23);
  const doms = expandCronField(dF, 1, 31);
  const months = expandCronField(moF, 1, 12);
  const dows = expandCronField(wF, 0, 6);

  if (!mins.length || !hours.length || !doms.length || !months.length || !dows.length) {
    return { description: "", nextRuns: [], error: "Uno o più campi cron contengono valori non validi." };
  }

  const descParts: string[] = [];
  if (mF === "*" && hF === "*") descParts.push("Ogni minuto");
  else if (mF.startsWith("*/")) descParts.push(`Ogni ${mF.slice(2)} minuti`);
  else if (hF === "*") descParts.push(`Al minuto ${mF} di ogni ora`);
  else descParts.push(`Alle ${hF.padStart(2, "0")}:${mF.padStart(2, "0")}`);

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
  let guard = 0;
  while (nextRuns.length < 8 && guard < 200_000) {
    guard++;
    if (
      months.includes(cursor.getMonth() + 1) &&
      doms.includes(cursor.getDate()) &&
      dows.includes(cursor.getDay()) &&
      hours.includes(cursor.getHours()) &&
      mins.includes(cursor.getMinutes())
    ) {
      nextRuns.push(cursor.toISOString().replace("T", " ").slice(0, 16) + " UTC");
    }
    cursor.setMinutes(cursor.getMinutes() + 1);
  }

  return { description: descParts.join(" "), nextRuns };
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
