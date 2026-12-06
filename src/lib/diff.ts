export type DiffLineKind = "hunk" | "add" | "del" | "ctx";

export interface ParsedDiffLine {
  kind: DiffLineKind;
  oldLine: string;
  newLine: string;
  sign: string;
  content: string;
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;

export function parseUnifiedDiff(hunks: string): ParsedDiffLine[] {
  const rawLines = hunks.replace(/\r\n/g, "\n").split("\n");
  const parsed: ParsedDiffLine[] = [];
  let oldNum = 1;
  let newNum = 1;

  for (const line of rawLines) {
    if (line.startsWith("--- ") || line.startsWith("+++ ")) {
      continue;
    }

    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch) {
      oldNum = Number.parseInt(hunkMatch[1], 10);
      newNum = Number.parseInt(hunkMatch[2], 10);
      parsed.push({
        kind: "hunk",
        oldLine: "",
        newLine: "",
        sign: "@@",
        content: line,
      });
      continue;
    }

    if (line.startsWith("+")) {
      parsed.push({
        kind: "add",
        oldLine: "",
        newLine: String(newNum),
        sign: "+",
        content: line.slice(1),
      });
      newNum += 1;
    } else if (line.startsWith("-")) {
      parsed.push({
        kind: "del",
        oldLine: String(oldNum),
        newLine: "",
        sign: "-",
        content: line.slice(1),
      });
      oldNum += 1;
    } else if (line.length > 0 || parsed.length > 0) {
      const text = line.startsWith(" ") ? line.slice(1) : line;
      parsed.push({
        kind: "ctx",
        oldLine: String(oldNum),
        newLine: String(newNum),
        sign: " ",
        content: text,
      });
      oldNum += 1;
      newNum += 1;
    }
  }

  // Trim a trailing empty context line produced by final newline
  while (
    parsed.length > 0 &&
    parsed[parsed.length - 1].kind === "ctx" &&
    parsed[parsed.length - 1].content === ""
  ) {
    parsed.pop();
  }

  return parsed;
}

export interface SideBySideCell {
  kind: "add" | "del" | "ctx" | "empty";
  lineNumber: string;
  sign: string;
  content: string;
}

export type SideBySideRow =
  | { kind: "hunk"; content: string }
  | { kind: "pair"; left: SideBySideCell; right: SideBySideCell };

const EMPTY_CELL: SideBySideCell = {
  kind: "empty",
  lineNumber: "",
  sign: "",
  content: "",
};

function splitLinesPreservingContent(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n");
  if (!normalized) return [];
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

export function buildSideBySideRows(
  hunks: string,
  originalText?: string | null,
  modifiedText?: string | null
): SideBySideRow[] {
  const parsed = parseUnifiedDiff(hunks);
  const rows: SideBySideRow[] = [];

  if (parsed.length === 0) {
    if (modifiedText != null && originalText == null) {
      const addLines = splitLinesPreservingContent(modifiedText);
      return addLines.map((content, idx) => ({
        kind: "pair",
        left: EMPTY_CELL,
        right: {
          kind: "add",
          lineNumber: String(idx + 1),
          sign: "+",
          content,
        },
      }));
    }
    if (originalText != null && modifiedText == null) {
      const delLines = splitLinesPreservingContent(originalText);
      return delLines.map((content, idx) => ({
        kind: "pair",
        left: {
          kind: "del",
          lineNumber: String(idx + 1),
          sign: "-",
          content,
        },
        right: EMPTY_CELL,
      }));
    }
    return rows;
  }

  let pendingDels: ParsedDiffLine[] = [];
  let pendingAdds: ParsedDiffLine[] = [];

  const flushPending = () => {
    const count = Math.max(pendingDels.length, pendingAdds.length);
    for (let i = 0; i < count; i += 1) {
      const del = pendingDels[i];
      const add = pendingAdds[i];
      rows.push({
        kind: "pair",
        left: del
          ? {
              kind: "del",
              lineNumber: del.oldLine,
              sign: "-",
              content: del.content,
            }
          : EMPTY_CELL,
        right: add
          ? {
              kind: "add",
              lineNumber: add.newLine,
              sign: "+",
              content: add.content,
            }
          : EMPTY_CELL,
      });
    }
    pendingDels = [];
    pendingAdds = [];
  };

  for (const line of parsed) {
    if (line.kind === "del") {
      pendingDels.push(line);
      continue;
    }
    if (line.kind === "add") {
      pendingAdds.push(line);
      continue;
    }

    flushPending();

    if (line.kind === "hunk") {
      rows.push({ kind: "hunk", content: line.content });
    } else {
      rows.push({
        kind: "pair",
        left: {
          kind: "ctx",
          lineNumber: line.oldLine,
          sign: " ",
          content: line.content,
        },
        right: {
          kind: "ctx",
          lineNumber: line.newLine,
          sign: " ",
          content: line.content,
        },
      });
    }
  }

  flushPending();
  return rows;
}
