export type SyntaxTokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "type"
  | "property";

export interface SyntaxToken {
  text: string;
  kind: SyntaxTokenKind;
}

const KEYWORD_SETS: Record<string, Set<string>> = {
  js: new Set([
    "import", "export", "from", "default", "const", "let", "var", "function",
    "return", "if", "else", "for", "while", "switch", "case", "break", "continue",
    "try", "catch", "finally", "throw", "new", "async", "await", "type", "interface",
    "enum", "extends", "implements", "class", "public", "private", "protected",
    "readonly", "as", "typeof", "keyof", "in", "of", "true", "false", "null", "undefined", "void",
  ]),
  rust: new Set([
    "pub", "fn", "let", "mut", "const", "static", "struct", "enum", "impl", "trait",
    "for", "in", "while", "loop", "if", "else", "match", "return", "break", "continue",
    "use", "mod", "crate", "super", "self", "Self", "where", "async", "await", "move",
    "ref", "type", "as", "unsafe", "extern", "true", "false",
  ]),
  python: new Set([
    "def", "class", "import", "from", "as", "return", "if", "elif", "else", "for",
    "in", "while", "try", "except", "finally", "with", "yield", "lambda", "async",
    "await", "pass", "break", "continue", "raise", "and", "or", "not", "is",
    "True", "False", "None",
  ]),
  shell: new Set([
    "if", "then", "else", "fi", "for", "in", "do", "done", "while", "case", "esac",
    "function", "return", "export", "local", "echo", "exit", "true", "false",
  ]),
};

function resolveKeywordSet(language: string): Set<string> | null {
  const lang = language.toLowerCase();
  if (["ts", "tsx", "typescript", "js", "jsx", "javascript"].includes(lang)) {
    return KEYWORD_SETS.js;
  }
  if (["rust", "rs"].includes(lang)) return KEYWORD_SETS.rust;
  if (["python", "py"].includes(lang)) return KEYWORD_SETS.python;
  if (["sh", "bash", "zsh", "shell", "powershell", "ps1"].includes(lang)) {
    return KEYWORD_SETS.shell;
  }
  return null;
}

export function tokenColor(kind: SyntaxTokenKind): string {
  switch (kind) {
    case "keyword":
      return "#E59A63";
    case "string":
      return "#6FCF97";
    case "comment":
      return "#78716C";
    case "number":
      return "#D8A86C";
    case "type":
      return "#7CA6D4";
    case "property":
      return "#D6CFC7";
    default:
      return "var(--fg-secondary)";
  }
}

export function tokenizeLine(line: string, language: string): SyntaxToken[] {
  if (!line) return [{ text: " ", kind: "plain" }];
  const lang = language.toLowerCase();

  if (lang === "json") {
    return tokenizeJsonLine(line);
  }

  const keywords = resolveKeywordSet(lang);
  const hashComments = ["python", "py", "sh", "bash", "zsh", "shell", "yaml", "yml", "toml", "powershell", "ps1"].includes(lang);
  const slashComments = !hashComments;

  const tokens: SyntaxToken[] = [];
  let i = 0;

  while (i < line.length) {
    const ch = line[i];

    // Line comments
    if (slashComments && ch === "/" && line[i + 1] === "/") {
      tokens.push({ text: line.slice(i), kind: "comment" });
      break;
    }
    if (hashComments && ch === "#") {
      tokens.push({ text: line.slice(i), kind: "comment" });
      break;
    }

    // Strings
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\" && j + 1 < line.length) {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      tokens.push({ text: line.slice(i, j), kind: "string" });
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
      let j = i + 1;
      while (j < line.length && /[0-9a-fA-FxX._]/.test(line[j])) j += 1;
      tokens.push({ text: line.slice(i, j), kind: "number" });
      i = j;
      continue;
    }

    // Identifiers / keywords / PascalCase types
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_$]/.test(line[j])) j += 1;
      const word = line.slice(i, j);
      if (keywords?.has(word)) {
        tokens.push({ text: word, kind: "keyword" });
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word)) {
        tokens.push({ text: word, kind: "type" });
      } else {
        tokens.push({ text: word, kind: "plain" });
      }
      i = j;
      continue;
    }

    // Plain punctuation / whitespace run
    let j = i + 1;
    while (
      j < line.length &&
      !/[A-Za-z0-9_$"'`/#]/.test(line[j])
    ) {
      j += 1;
    }
    tokens.push({ text: line.slice(i, j), kind: "plain" });
    i = j;
  }

  return tokens;
}

function tokenizeJsonLine(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  const regex = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ text: line.slice(lastIdx, match.index), kind: "plain" });
    }
    if (match[1] !== undefined) {
      if (match[2] !== undefined) {
        tokens.push({ text: match[1], kind: "property" });
        tokens.push({ text: match[2], kind: "plain" });
      } else {
        tokens.push({ text: match[1], kind: "string" });
      }
    } else if (match[3] !== undefined) {
      tokens.push({ text: match[3], kind: "keyword" });
    } else {
      tokens.push({ text: match[0], kind: "number" });
    }
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < line.length) {
    tokens.push({ text: line.slice(lastIdx), kind: "plain" });
  }
  return tokens.length > 0 ? tokens : [{ text: line, kind: "plain" }];
}

export function parseFileLinkTarget(raw: string): { path: string; line: number | null } | null {
  const trimmed = raw.trim().replace(/^file:\/\/\/?/i, "");
  if (!trimmed || /^https?:\/\//i.test(trimmed) || trimmed.startsWith("#")) {
    return null;
  }

  let path = trimmed;
  let line: number | null = null;

  const hashMatch = path.match(/#L(\d+)(?:-L?\d+)?$/i);
  if (hashMatch) {
    line = Number(hashMatch[1]);
    path = path.slice(0, hashMatch.index);
  } else {
    const colonMatch = path.match(/:(\d+)(?::\d+)?$/);
    if (colonMatch) {
      line = Number(colonMatch[1]);
      path = path.slice(0, colonMatch.index);
    }
  }

  const cleanPath = decodeURIComponent(path).trim();
  if (!cleanPath) return null;
  // Require a recognizable file extension or path separator to avoid false positives on plain words
  if (!/[\\/]/.test(cleanPath) && !/\.[a-z0-9]{1,8}$/i.test(cleanPath)) {
    return null;
  }
  return { path: cleanPath, line: line && Number.isFinite(line) ? line : null };
}
