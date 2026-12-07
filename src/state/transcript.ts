import type {
  ElicitationAction,
  ElicitationRequest,
  ErrorPayload,
  HistoryItem,
  PermissionDecision,
  PermissionRequest,
  PromptMention,
  TextDeltaEvent,
  ToolCallState,
  ToolUpdateEvent,
  TurnCompleteEvent,
} from "../lib/ipc";
import type { TranscriptMediaItem } from "../lib/media";

export type TranscriptEntry =
  | {
      kind: "user";
      id: string;
      text: string;
      attachments: string[];
      mentions?: PromptMention[];
      media?: TranscriptMediaItem[];
      timestamp: number;
    }
  | {
      kind: "thinking";
      id: string;
      turnId: string;
      text: string;
      streaming: boolean;
    }
  | {
      kind: "tool";
      id: string;
      turnId: string;
      tool: ToolCallState;
      restored?: boolean;
    }
  | {
      kind: "assistant";
      id: string;
      turnId: string;
      text: string;
      streaming: boolean;
    }
  | {
      kind: "permission";
      id: string;
      request: PermissionRequest;
      decision: PermissionDecision | null;
      submitting: boolean;
    }
  | {
      kind: "elicitation";
      id: string;
      request: ElicitationRequest;
      action: ElicitationAction | null;
      answers: Record<string, unknown> | null;
      submitting: boolean;
    }
  | {
      kind: "error";
      id: string;
      error: ErrorPayload;
      timestamp: number;
    }
  | {
      kind: "notice";
      id: string;
      text: string;
      tone: "muted" | "warning";
      timestamp: number;
    }
  | {
      kind: "divider";
      id: string;
      label: string;
    };

let seq = 0;
function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now()}-${seq}`;
}

export function appendUserEntry(
  entries: TranscriptEntry[],
  text: string,
  attachments: string[],
  mentions?: PromptMention[],
  media?: TranscriptMediaItem[]
): TranscriptEntry[] {
  return [
    ...entries,
    {
      kind: "user",
      id: nextId("usr"),
      text,
      attachments,
      mentions: mentions && mentions.length > 0 ? mentions : undefined,
      media: media && media.length > 0 ? media : undefined,
      timestamp: Date.now(),
    },
  ];
}

export function applyTextDelta(
  entries: TranscriptEntry[],
  event: TextDeltaEvent
): TranscriptEntry[] {
  if (!event.delta) return entries;
  const targetKind = event.isThinking ? "thinking" : "assistant";
  const last = entries[entries.length - 1];

  if (last && last.kind === targetKind && last.turnId === event.turnId) {
    const updated = [...entries];
    updated[updated.length - 1] = {
      ...last,
      text: last.text + event.delta,
      streaming: true,
    };
    return updated;
  }

  return [
    ...entries,
    {
      kind: targetKind,
      id: nextId(targetKind),
      turnId: event.turnId,
      text: event.delta,
      streaming: true,
    },
  ];
}

export function applyToolUpdate(
  entries: TranscriptEntry[],
  event: ToolUpdateEvent
): TranscriptEntry[] {
  const existingIndex = entries.findIndex(
    (entry) => entry.kind === "tool" && entry.tool.callId === event.tool.callId
  );

  if (existingIndex >= 0) {
    const updated = [...entries];
    updated[existingIndex] = {
      kind: "tool",
      id: entries[existingIndex].id,
      turnId: event.turnId,
      tool: event.tool,
    };
    return updated;
  }

  return [
    ...entries,
    {
      kind: "tool",
      id: nextId("tool"),
      turnId: event.turnId,
      tool: event.tool,
    },
  ];
}

export function applyPermissionRequest(
  entries: TranscriptEntry[],
  request: PermissionRequest
): TranscriptEntry[] {
  const exists = entries.some(
    (entry) =>
      entry.kind === "permission" && entry.request.requestId === request.requestId
  );
  if (exists) return entries;

  const settled = entries.map((entry) =>
    (entry.kind === "assistant" || entry.kind === "thinking") && entry.streaming
      ? { ...entry, streaming: false }
      : entry
  );

  return [
    ...settled,
    {
      kind: "permission",
      id: `perm-${request.requestId}`,
      request,
      decision: null,
      submitting: false,
    },
  ];
}

export function setPermissionSubmitting(
  entries: TranscriptEntry[],
  requestId: string,
  submitting: boolean
): TranscriptEntry[] {
  return entries.map((entry) =>
    entry.kind === "permission" && entry.request.requestId === requestId
      ? { ...entry, submitting }
      : entry
  );
}

export function resolvePermissionEntry(
  entries: TranscriptEntry[],
  requestId: string,
  decision: PermissionDecision
): TranscriptEntry[] {
  return entries.map((entry) =>
    entry.kind === "permission" && entry.request.requestId === requestId
      ? { ...entry, decision, submitting: false }
      : entry
  );
}

export function applyTurnComplete(
  entries: TranscriptEntry[],
  event: TurnCompleteEvent
): TranscriptEntry[] {
  const settled = entries.map((entry) => {
    if (
      (entry.kind === "assistant" || entry.kind === "thinking") &&
      entry.streaming
    ) {
      return { ...entry, streaming: false };
    }
    return entry;
  });

  if (event.status === "cancelled") {
    return [
      ...settled,
      {
        kind: "notice",
        id: nextId("notice"),
        text: "Turno cancelado pelo usuario.",
        tone: "warning",
        timestamp: Date.now(),
      },
    ];
  }

  return settled;
}

export function applySessionError(
  entries: TranscriptEntry[],
  error: ErrorPayload
): TranscriptEntry[] {
  const isCrash = error.code === "AGY_PROCESS_CRASHED";
  const settled = entries.map((entry) => {
    if (
      (entry.kind === "assistant" || entry.kind === "thinking") &&
      entry.streaming
    ) {
      return { ...entry, streaming: false };
    }
    if (
      isCrash &&
      entry.kind === "tool" &&
      (entry.tool.status === "running" ||
        entry.tool.status === "pending" ||
        entry.tool.status === "awaiting_permission")
    ) {
      return {
        ...entry,
        tool: {
          ...entry.tool,
          status: "error" as const,
          error: "Interrompido: processo agy acp encerrado.",
        },
      };
    }
    return entry;
  });

  return [
    ...settled,
    {
      kind: "error",
      id: nextId("err"),
      error,
      timestamp: Date.now(),
    },
  ];
}

export function findPendingPermission(
  entries: TranscriptEntry[]
): PermissionRequest | null {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry.kind === "permission" && entry.decision === null) {
      return entry.request;
    }
  }
  return null;
}

export function applyElicitationRequest(
  entries: TranscriptEntry[],
  request: ElicitationRequest
): TranscriptEntry[] {
  const exists = entries.some(
    (entry) =>
      entry.kind === "elicitation" && entry.request.requestId === request.requestId
  );
  if (exists) return entries;
  return [
    ...entries,
    {
      kind: "elicitation",
      id: nextId("ask"),
      request,
      action: null,
      answers: null,
      submitting: false,
    },
  ];
}

export function setElicitationSubmitting(
  entries: TranscriptEntry[],
  requestId: string,
  submitting: boolean
): TranscriptEntry[] {
  return entries.map((entry) =>
    entry.kind === "elicitation" && entry.request.requestId === requestId
      ? { ...entry, submitting }
      : entry
  );
}

export function resolveElicitationEntry(
  entries: TranscriptEntry[],
  requestId: string,
  action: ElicitationAction,
  answers: Record<string, unknown> | null
): TranscriptEntry[] {
  return entries.map((entry) =>
    entry.kind === "elicitation" && entry.request.requestId === requestId
      ? { ...entry, action, answers, submitting: false }
      : entry
  );
}

export function findPendingElicitation(
  entries: TranscriptEntry[]
): ElicitationRequest | null {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry.kind === "elicitation" && entry.action === null) {
      return entry.request;
    }
  }
  return null;
}

export function hydrateHistoryItems(items: HistoryItem[]): TranscriptEntry[] {
  if (items.length === 0) return [];
  const baseTs = Date.now();
  const hydrated: TranscriptEntry[] = items.map((item, idx) => {
    const id = `hist-${idx}-${item.kind}`;
    if (item.kind === "user") {
      const restoredMedia: TranscriptMediaItem[] | undefined =
        item.attachments && item.attachments.length > 0
          ? item.attachments.map((att) => ({
              kind: att.kind,
              name: att.name,
              mimeType: att.mimeType,
              path: att.path,
              previewUrl: null,
            }))
          : undefined;
      return {
        kind: "user",
        id,
        text: item.text,
        attachments: [],
        media: restoredMedia,
        timestamp: baseTs,
      };
    }
    if (item.kind === "assistant") {
      return {
        kind: "assistant",
        id,
        turnId: "history",
        text: item.text,
        streaming: false,
      };
    }
    if (item.kind === "thinking") {
      return {
        kind: "thinking",
        id,
        turnId: "history",
        text: item.text,
        streaming: false,
      };
    }
    return {
      kind: "tool",
      id: `hist-${idx}-tool-${item.tool.callId}`,
      turnId: "history",
      tool: item.tool,
      restored: true,
    };
  });

  hydrated.push({
    kind: "divider",
    id: "hist-divider",
    label: "historico restaurado",
  });

  return hydrated;
}
