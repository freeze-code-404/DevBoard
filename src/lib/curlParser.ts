import type { KeyValuePair, SavedHttpRequest } from "./types";

function tokenizeShell(input: string): string[] {
  const normalized = input.replace(/\\\r?\n/g, " ");
  const tokens: string[] = [];
  let cur = "";
  let quote: string | null = null;
  let escape = false;

  for (const ch of normalized) {
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

export function parseCurlCommand(raw: string): Partial<SavedHttpRequest> {
  const tokens = tokenizeShell(raw.trim());
  if (!tokens.length || tokens[0].toLowerCase() !== "curl") {
    throw new Error("Incolla un comando che inizia con curl");
  }

  let method = "GET";
  let methodExplicit = false;
  let url = "";
  const headers: KeyValuePair[] = [];
  let body = "";
  let auth_type: "none" | "bearer" | "basic" = "none";
  let auth_token = "";
  let auth_user = "";
  let auth_pass = "";

  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i];
    if ((t === "-X" || t === "--request") && tokens[i + 1]) {
      method = tokens[++i].toUpperCase();
      methodExplicit = true;
    } else if ((t === "-H" || t === "--header") && tokens[i + 1]) {
      const h = tokens[++i];
      const idx = h.indexOf(":");
      if (idx > 0) {
        const key = h.slice(0, idx).trim();
        const value = h.slice(idx + 1).trim();
        if (key.toLowerCase() === "authorization" && value.toLowerCase().startsWith("bearer ")) {
          auth_type = "bearer";
          auth_token = value.slice(7).trim();
        } else {
          headers.push({ key, value, enabled: true });
        }
      }
    } else if (
      (t === "-d" || t === "--data" || t === "--data-raw" || t === "--data-binary") &&
      tokens[i + 1]
    ) {
      body = tokens[++i];
      if (!methodExplicit) method = "POST";
    } else if ((t === "-u" || t === "--user") && tokens[i + 1]) {
      const creds = tokens[++i];
      const idx = creds.indexOf(":");
      auth_type = "basic";
      auth_user = idx >= 0 ? creds.slice(0, idx) : creds;
      auth_pass = idx >= 0 ? creds.slice(idx + 1) : "";
    } else if (t === "--url" && tokens[i + 1]) {
      url = tokens[++i];
    } else if (!t.startsWith("-") && (t.startsWith("http://") || t.startsWith("https://") || !url)) {
      url = t;
    }
  }

  return { method, url, headers, body, auth_type, auth_token, auth_user, auth_pass };
}

export function buildCurlCommand(req: SavedHttpRequest): string {
  const parts = [`curl -X ${req.method.toUpperCase()}`];
  let fullUrl = req.url.trim();
  const activeParams = req.params.filter((p) => p.enabled && p.key.trim());
  if (activeParams.length) {
    const qs = activeParams
      .map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`)
      .join("&");
    fullUrl += (fullUrl.includes("?") ? "&" : "?") + qs;
  }
  parts.push(`"${fullUrl}"`);

  for (const h of req.headers) {
    if (h.enabled && h.key.trim()) {
      parts.push(`-H "${h.key}: ${h.value}"`);
    }
  }
  if (req.auth_type === "bearer" && req.auth_token.trim()) {
    parts.push(`-H "Authorization: Bearer ${req.auth_token.trim()}"`);
  } else if (req.auth_type === "basic" && req.auth_user) {
    parts.push(`-u "${req.auth_user}:${req.auth_pass}"`);
  }
  if (req.body.trim() && !["GET", "HEAD"].includes(req.method.toUpperCase())) {
    parts.push(`-d '${req.body.replace(/'/g, `'\\''`)}'`);
  }
  return parts.join(" \\\n  ");
}
