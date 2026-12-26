import React from "react";

const TOKEN_RE =
  /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

export const JsonHighlight: React.FC<{ value: string }> = ({ value }) => {
  const parts: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;

  while ((match = TOKEN_RE.exec(value)) !== null) {
    if (match.index > last) {
      parts.push(value.slice(last, match.index));
    }
    if (match[1] !== undefined) {
      if (match[2] !== undefined) {
        parts.push(
          <span key={match.index} className="json-key">
            {match[1]}
          </span>
        );
        parts.push(match[2]);
      } else {
        parts.push(
          <span key={match.index} className="json-str">
            {match[1]}
          </span>
        );
      }
    } else if (match[3] !== undefined) {
      parts.push(
        <span key={match.index} className="json-bool">
          {match[3]}
        </span>
      );
    } else {
      parts.push(
        <span key={match.index} className="json-num">
          {match[0]}
        </span>
      );
    }
    last = TOKEN_RE.lastIndex;
  }

  if (last < value.length) {
    parts.push(value.slice(last));
  }

  return <>{parts}</>;
};
