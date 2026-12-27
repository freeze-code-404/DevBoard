import React, { useState } from "react";
import { ChevronRight, ChevronDown, Copy } from "lucide-react";

interface JsonTreeProps {
  data: unknown;
  onCopyPath?: (path: string, value: unknown) => void;
}

interface NodeProps {
  name?: string;
  value: unknown;
  path: string;
  depth: number;
  onCopyPath?: (path: string, value: unknown) => void;
}

const JsonNode: React.FC<NodeProps> = ({ name, value, path, depth, onCopyPath }) => {
  const isArr = Array.isArray(value);
  const isObj = value !== null && typeof value === "object";
  const [expanded, setExpanded] = useState(depth < 2);

  if (!isObj) {
    let valClass = "jtree-null";
    let display = "null";
    if (typeof value === "string") {
      valClass = "jtree-str";
      display = JSON.stringify(value);
    } else if (typeof value === "number") {
      valClass = "jtree-num";
      display = String(value);
    } else if (typeof value === "boolean") {
      valClass = "jtree-bool";
      display = String(value);
    } else if (value === undefined) {
      display = "undefined";
    }

    return (
      <div className="jtree-row" style={{ paddingLeft: depth * 14 }}>
        <span className="jtree-spacer" />
        {name !== undefined && <span className="jtree-key">{name}: </span>}
        <span className={valClass}>{display}</span>
        {onCopyPath && (
          <button
            type="button"
            className="jtree-copy"
            title={`Copia JSONPath: ${path}`}
            onClick={() => onCopyPath(path, value)}
          >
            <Copy size={10} />
            <span>{path}</span>
          </button>
        )}
      </div>
    );
  }

  const entries = isArr
    ? (value as unknown[]).map((v, i) => [String(i), v] as [string, unknown])
    : Object.entries(value as Record<string, unknown>);

  return (
    <div>
      <div className="jtree-row" style={{ paddingLeft: depth * 14 }}>
        <button
          type="button"
          className="jtree-toggle"
          onClick={() => setExpanded((e) => !e)}
          aria-label={expanded ? "Comprimi" : "Espandi"}
        >
          {expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        </button>
        {name !== undefined && <span className="jtree-key">{name}: </span>}
        <span className="jtree-brace">
          {isArr ? `[${entries.length}]` : `{${entries.length}}`}
        </span>
        {onCopyPath && (
          <button
            type="button"
            className="jtree-copy"
            title={`Copia JSONPath: ${path}`}
            onClick={() => onCopyPath(path, value)}
          >
            <Copy size={10} />
            <span>{path}</span>
          </button>
        )}
      </div>
      {expanded &&
        entries.map(([k, v]) => {
          const childPath = isArr
            ? `${path}[${k}]`
            : /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k)
            ? `${path}.${k}`
            : `${path}[${JSON.stringify(k)}]`;
          return (
            <JsonNode
              key={k}
              name={isArr ? `[${k}]` : k}
              value={v}
              path={childPath}
              depth={depth + 1}
              onCopyPath={onCopyPath}
            />
          );
        })}
    </div>
  );
};

export const JsonTree: React.FC<JsonTreeProps> = ({ data, onCopyPath }) => {
  return (
    <div className="jtree-root">
      <JsonNode value={data} path="$" depth={0} onCopyPath={onCopyPath} />
    </div>
  );
};
