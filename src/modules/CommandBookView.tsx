import React, { useEffect, useMemo, useState } from "react";
import {
  Search,
  Plus,
  Copy,
  Play,
  Star,
  Trash2,
  Download,
  Upload,
  Save,
  CopyPlus,
} from "lucide-react";
import type { ProjectInfo, Snippet } from "../lib/types";
import { backend, copyText } from "../lib/backend";

interface CommandBookViewProps {
  snippets: Snippet[];
  projects: ProjectInfo[];
  connectedDeviceSerial?: string | null;
  selectedSnippetId: string | null;
  onSelectSnippetId: (id: string | null) => void;
  onSaveSnippets: (items: Snippet[]) => Promise<void>;
  onRunTask: (label: string, command: string, cwd: string) => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

interface ParsedVar {
  raw: string;
  name: string;
  defaultValue: string;
}

function extractVars(cmd: string): ParsedVar[] {
  const seen = new Set<string>();
  const vars: ParsedVar[] = [];
  const re = /\{\{([^}:]+)(?::([^}]*))?\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cmd)) !== null) {
    const name = m[1].trim();
    if (!seen.has(name)) {
      seen.add(name);
      vars.push({ raw: m[0], name, defaultValue: m[2] ?? "" });
    }
  }
  return vars;
}

function renderCommand(cmd: string, values: Record<string, string>): string {
  return cmd.replace(/\{\{([^}:]+)(?::([^}]*))?\}\}/g, (_, rawName: string, def?: string) => {
    const key = rawName.trim();
    return values[key] !== undefined && values[key] !== "" ? values[key] : def ?? "";
  });
}

export const CommandBookView: React.FC<CommandBookViewProps> = ({
  snippets,
  projects,
  connectedDeviceSerial,
  selectedSnippetId,
  onSelectSnippetId,
  onSaveSnippets,
  onRunTask,
  onToast,
}) => {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [values, setValues] = useState<Record<string, string>>({});
  const [runCwd, setRunCwd] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Snippet | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>(["All"]);
    snippets.forEach((s) => set.add(s.category));
    return Array.from(set);
  }, [snippets]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snippets
      .filter((s) => {
        if (category !== "All" && s.category !== category) return false;
        if (!q) return true;
        return (
          s.title.toLowerCase().includes(q) ||
          s.command.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q) ||
          s.tags.some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => Number(b.favorite) - Number(a.favorite));
  }, [snippets, query, category]);

  const active =
    snippets.find((s) => s.id === selectedSnippetId) ?? filtered[0] ?? snippets[0] ?? null;

  const vars = useMemo(() => (active ? extractVars(active.command) : []), [active?.id, active?.command]);

  useEffect(() => {
    if (!active) return;
    const init: Record<string, string> = {};
    for (const v of extractVars(active.command)) {
      if (v.name.toLowerCase() === "serial" && connectedDeviceSerial) {
        init[v.name] = connectedDeviceSerial;
      } else {
        init[v.name] = v.defaultValue;
      }
    }
    setValues(init);
    setEditing(false);
    setDraft(null);
    if (!runCwd && projects[0]) setRunCwd(projects[0].path);
  }, [active?.id, connectedDeviceSerial]);

  const rendered = active ? renderCommand(active.command, values) : "";

  const handleNew = () => {
    const item: Snippet = {
      id: crypto.randomUUID(),
      title: "Nuovo comando",
      command: "echo {{message:hello}}",
      description: "",
      category: "Custom",
      tags: ["custom"],
      favorite: false,
      updated_at: Math.floor(Date.now() / 1000),
    };
    setDraft(item);
    setEditing(true);
  };

  const handleDuplicate = async (src: Snippet) => {
    const copy: Snippet = {
      ...src,
      id: crypto.randomUUID(),
      title: `${src.title} (copia)`,
      updated_at: Math.floor(Date.now() / 1000),
    };
    await onSaveSnippets([copy, ...snippets]);
    onSelectSnippetId(copy.id);
    onToast("success", "Comando duplicato.");
  };

  const handleSaveDraft = async () => {
    if (!draft) return;
    const exists = snippets.some((s) => s.id === draft.id);
    const updated = { ...draft, updated_at: Math.floor(Date.now() / 1000) };
    const next = exists
      ? snippets.map((s) => (s.id === draft.id ? updated : s))
      : [updated, ...snippets];
    await onSaveSnippets(next);
    onSelectSnippetId(updated.id);
    setEditing(false);
    setDraft(null);
    onToast("success", "Comando salvato nel Command Book.");
  };

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(snippets, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "devboard-commands.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text()) as Snippet[];
      if (!Array.isArray(parsed)) throw new Error("Formato JSON non valido");
      await onSaveSnippets(parsed);
      onToast("success", `Importati ${parsed.length} comandi.`);
    } catch (err) {
      onToast("error", String(err));
    }
  };

  return (
    <div className="split-view wide-left">
      <aside className="explorer-pane">
        <div className="pane-header">
          <span className="pane-title">Command Book ({filtered.length})</span>
          <div className="row" style={{ gap: 2 }}>
            <button type="button" className="btn btn-ghost btn-icon sm" onClick={handleNew} title="Nuovo comando">
              <Plus size={13} />
            </button>
            <button type="button" className="btn btn-ghost btn-icon sm" onClick={handleExport} title="Esporta JSON">
              <Download size={12} />
            </button>
            <label className="btn btn-ghost btn-icon sm" title="Importa JSON" style={{ cursor: "pointer" }}>
              <Upload size={12} />
              <input type="file" accept=".json" style={{ display: "none" }} onChange={handleImport} />
            </label>
          </div>
        </div>

        <div style={{ padding: "8px 10px", borderBottom: "1px solid var(--border-subtle)" }} className="col">
          <div className="search-box">
            <Search size={13} />
            <input className="input input-sm" placeholder="Cerca comando o tag…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="chip-row">
            {categories.map((c) => (
              <button key={c} type="button" className={`chip ${category === c ? "active" : ""}`} onClick={() => setCategory(c)}>
                {c}
              </button>
            ))}
          </div>
        </div>

        <div className="pane-scroll">
          {filtered.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`list-item ${active?.id === s.id && !editing ? "active" : ""}`}
              onClick={() => {
                onSelectSnippetId(s.id);
                setEditing(false);
                setDraft(null);
              }}
            >
              <div className="list-item-row">
                <span className="row truncate" style={{ gap: 5, fontWeight: 500 }}>
                  {s.favorite && <Star size={11} style={{ color: "var(--warning)", flexShrink: 0 }} />}
                  <span className="truncate">{s.title}</span>
                </span>
                <span className="badge">{s.category}</span>
              </div>
              <div className="mono truncate" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                {s.command}
              </div>
            </button>
          ))}
        </div>
      </aside>

      <main className="detail-pane">
        {editing && draft ? (
          <div className="detail-scroll col" style={{ gap: 12 }}>
            <div className="row-between">
              <h1 style={{ margin: 0, fontSize: 16 }}>Modifica Comando Parametrico</h1>
              <div className="row">
                <button type="button" className="btn btn-sm" onClick={() => { setEditing(false); setDraft(null); }}>Annulla</button>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveDraft}>
                  <Save size={12} /> Salva
                </button>
              </div>
            </div>
            <input className="input" placeholder="Titolo" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            <div className="grid-2">
              <input className="input" placeholder="Categoria (Git, Docker, ADB…)" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} />
              <input className="input" placeholder="Tag separati da virgola" value={draft.tags.join(", ")} onChange={(e) => setDraft({ ...draft, tags: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} />
            </div>
            <textarea className="textarea" placeholder="Descrizione…" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            <div className="col" style={{ gap: 4 }}>
              <span className="pane-title">Template (usa <code>{"{{nome:default}}"}</code> per variabili)</span>
              <textarea className="code-editor" style={{ minHeight: 140 }} value={draft.command} onChange={(e) => setDraft({ ...draft, command: e.target.value })} />
            </div>
          </div>
        ) : active ? (
          <>
            <div className="detail-header" style={{ flexWrap: "wrap" }}>
              <div>
                <div className="row" style={{ gap: 8 }}>
                  <h1 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{active.title}</h1>
                  <span className="badge badge-accent">{active.category}</span>
                </div>
                {active.description && (
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 3 }}>
                    {active.description}
                  </div>
                )}
              </div>
              <div className="row">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    onSaveSnippets(
                      snippets.map((s) => (s.id === active.id ? { ...s, favorite: !s.favorite } : s))
                    )
                  }
                >
                  <Star size={12} /> {active.favorite ? "Preferito" : "Segna"}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => handleDuplicate(active)} title="Duplica comando">
                  <CopyPlus size={12} />
                </button>
                <button type="button" className="btn btn-sm" onClick={() => { setDraft(active); setEditing(true); }}>
                  Modifica
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    await onSaveSnippets(snippets.filter((s) => s.id !== active.id));
                    onToast("info", "Comando eliminato.");
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>

            <div className="detail-scroll col" style={{ gap: 16 }}>
              {vars.length > 0 && (
                <div className="panel col">
                  <span className="section-label" style={{ marginBottom: 0 }}>Parametri dinamici</span>
                  <div className="grid-2">
                    {vars.map((v) => (
                      <label key={v.name} className="col" style={{ gap: 4, fontSize: 11.5 }}>
                        <span className="mono var-pill">{`{{${v.name}}}`}</span>
                        <input
                          className="input mono"
                          value={values[v.name] ?? ""}
                          placeholder={v.defaultValue}
                          onChange={(e) => setValues((prev) => ({ ...prev, [v.name]: e.target.value }))}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="panel col">
                <div className="section-label" style={{ marginBottom: 0 }}>
                  <span>Comando pronto</span>
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        copyText(rendered);
                        backend.clipboardAction("record", { text: rendered });
                        onToast("success", "Comando copiato negli appunti.");
                      }}
                    >
                      <Copy size={12} /> Copia
                    </button>
                  </div>
                </div>
                <pre className="code-output" style={{ minHeight: 80, margin: 0 }}>{rendered}</pre>
                <div className="row-wrap" style={{ marginTop: 4 }}>
                  {projects.length > 0 && (
                    <select
                      className="select select-sm"
                      style={{ maxWidth: 190 }}
                      value={projects.some((p) => p.path === runCwd) ? runCwd : ""}
                      onChange={(e) => {
                        if (e.target.value) setRunCwd(e.target.value);
                      }}
                      title="Scegli cartella da un progetto"
                    >
                      <option value="">Scegli progetto…</option>
                      {projects.map((p) => (
                        <option key={p.path} value={p.path}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    className="input input-sm mono"
                    style={{ flex: 1, minWidth: 180 }}
                    placeholder="Cartella di esecuzione (cwd)…"
                    value={runCwd}
                    onChange={(e) => setRunCwd(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onRunTask(active.title, rendered, runCwd)}
                  >
                    <Play size={12} /> Esegui in Console
                  </button>
                </div>
              </div>
            </div>
          </>
        ) : null}
      </main>
    </div>
  );
};
