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
