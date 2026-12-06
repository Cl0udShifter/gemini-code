import type { MentionKind } from "./ipc";

export interface ActiveMentionTrigger {
  start: number;
  end: number;
  query: string;
}

export interface MentionKindMeta {
  kind: MentionKind;
  badge: "FILE" | "DIR" | "SESS" | "MCP" | "RULE";
  tabLabel: string;
  color: string;
}

const VALID_PREFIX_CHARS = new Set([" ", "\t", "\n", "\r", "(", "[", "{", "\"", "'", ","]);

export const MENTION_KIND_META: Record<MentionKind, MentionKindMeta> = {
  file: {
    kind: "file",
    badge: "FILE",
    tabLabel: "file",
    color: "var(--fg-secondary)",
  },
  folder: {
    kind: "folder",
    badge: "DIR",
    tabLabel: "folder",
    color: "var(--accent-amber)",
  },
  session: {
    kind: "session",
    badge: "SESS",
    tabLabel: "session",
    color: "var(--status-info)",
  },
  mcp: {
    kind: "mcp",
    badge: "MCP",
    tabLabel: "mcp",
    color: "var(--status-success)",
  },
  rule: {
    kind: "rule",
    badge: "RULE",
    tabLabel: "rule",
    color: "var(--accent-amber)",
  },
};

export const MENTION_FILTER_TABS: Array<{ id: "all" | MentionKind; label: string }> = [
  { id: "all", label: "all" },
  { id: "file", label: "file" },
  { id: "folder", label: "folder" },
  { id: "session", label: "session" },
  { id: "mcp", label: "mcp" },
  { id: "rule", label: "rule" },
];

export function findActiveMentionTrigger(
  text: string,
  caretPos: number
): ActiveMentionTrigger | null {
  const clamped = Math.max(0, Math.min(caretPos, text.length));
  let i = clamped - 1;
  while (i >= 0) {
    const ch = text[i];
    if (ch === "@") {
      if (i === 0 || VALID_PREFIX_CHARS.has(text[i - 1])) {
        return {
          start: i,
          end: clamped,
          query: text.slice(i + 1, clamped),
        };
      }
      return null;
    }
    if (/\s/.test(ch)) {
      return null;
    }
    i -= 1;
  }
  return null;
}

export function stripMentionTrigger(
  text: string,
  trigger: { start: number; end: number }
): { nextText: string; nextCaret: number } {
  const before = text.slice(0, trigger.start);
  let after = text.slice(trigger.end);
  if (before.endsWith(" ") && after.startsWith(" ")) {
    after = after.slice(1);
  }
  const nextText = `${before}${after}`;
  return { nextText, nextCaret: before.length };
}

export function applyMentionInsertion(
  text: string,
  trigger: { start: number; end: number },
  insertText: string
): { nextText: string; nextCaret: number } {
  const before = text.slice(0, trigger.start);
  const after = text.slice(trigger.end);
  const needsSpace = after.length === 0 || !/^\s/.test(after);
  const inserted = needsSpace ? `${insertText} ` : insertText;
  const nextText = `${before}${inserted}${after}`;
  const nextCaret = before.length + inserted.length;
  return { nextText, nextCaret };
}

export function removeMentionToken(text: string, insertText: string): string {
  const idx = text.indexOf(insertText);
  if (idx === -1) return text;
  const before = text.slice(0, idx);
  let after = text.slice(idx + insertText.length);
  if (after.startsWith(" ")) {
    after = after.slice(1);
  } else if (before.endsWith(" ") && after.length === 0) {
    return before.slice(0, -1);
  }
  return `${before}${after}`;
}
