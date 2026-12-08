import type {
  AgentOption,
  AgyHealthStatus,
  AvailableCommandsEvent,
  BtwResponse,
  CliSettingsDocument,
  CustomizationFileContent,
  CustomizationsOverview,
  EffortLevel,
  ElicitationAction,
  ElicitationRequest,
  ExecutionMode,
  HistoryItem,
  InspectedMediaAttachment,
  McpServerInfo,
  MentionCandidate,
  MentionKind,
  ModelOption,
  MultiPaneLayout,
  NotificationPreferences,
  PermissionDecision,
  PermissionRequest,
  PermissionSandboxOverview,
  PermissionSandboxScope,
  PermissionSandboxSettings,
  PluginInfo,
  PromptMediaAttachment,
  PromptMention,
  SessionContextStatus,
  SessionErrorEvent,
  SessionFilesChangedEvent,
  SessionHistoryEvent,
  SessionState,
  SessionSummary,
  SessionTitleUpdatedEvent,
  SlashCommandInfo,
  StderrLineEvent,
  TextDeltaEvent,
  ToolUpdateEvent,
  TurnCompleteEvent,
  UsageUpdateEvent,
  Workspace,
  WorkspaceDirEntry,
  WorkspaceFileContent,
  WorkspaceFileMatch,
  WorkspaceRuleInfo,
} from "./ipc";

// Strictly isolated browser preview harness: only executes when `window.__TAURI_INTERNALS__`
// is absent (e.g. `vite dev` visual inspection in a browser). Inside Tauri, real IPC runs.

export interface CoreEventHandlers {
  onSessionState?: (payload: SessionState) => void;
  onTextDelta?: (payload: TextDeltaEvent) => void;
  onToolUpdate?: (payload: ToolUpdateEvent) => void;
  onPermissionRequest?: (payload: PermissionRequest) => void;
  onUsageUpdate?: (payload: UsageUpdateEvent) => void;
  onTurnComplete?: (payload: TurnCompleteEvent) => void;
  onStderrLine?: (payload: StderrLineEvent) => void;
  onSessionError?: (payload: SessionErrorEvent) => void;
  onContextUpdate?: (payload: SessionContextStatus) => void;
  onSessionHistory?: (payload: SessionHistoryEvent) => void;
  onSessionTitleUpdated?: (payload: SessionTitleUpdatedEvent) => void;
  onFilesChanged?: (payload: SessionFilesChangedEvent) => void;
  onAvailableCommands?: (payload: AvailableCommandsEvent) => void;
  onElicitationRequest?: (payload: ElicitationRequest) => void;
}

const listeners = new Set<CoreEventHandlers>();
const preferences = new Map<string, string>();
let activeSession: SessionState | null = null;
const previewSessionsById = new Map<string, SessionState>();
let previewSessionSeq = 0;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;
let seedTimer: ReturnType<typeof setTimeout> | null = null;

const PREVIEW_WORKSPACES: Workspace[] = [
  {
    id: "ws-gemini-code",
    path: "C:\\Users\\Daniel\\Desktop\\meus projetos\\Gemini-code",
    label: "Gemini-code",
    lastOpenedAt: Date.now() - 120_000,
  },
  {
    id: "ws-acp-bridge",
    path: "C:\\Users\\Daniel\\Desktop\\meus projetos\\rust-acp-bridge",
    label: "rust-acp-bridge",
    lastOpenedAt: Date.now() - 86_400_000,
  },
];

const PREVIEW_SESSIONS: SessionSummary[] = [
  {
    conversationId: "conv-stderr-classifier",
    workspaceId: "ws-gemini-code",
    title: "Refactor stderr auth classifier",
    pinned: true,
    updatedAt: Date.now() - 60_000,
    usage: {
      inputTokens: 4820,
      outputTokens: 612,
      thinkingTokens: 1240,
      cacheReadTokens: 3100,
      totalTokens: 6672,
    },
  },
  {
    conversationId: "conv-permission-ipc",
    workspaceId: "ws-gemini-code",
    title: "Wire permission gate IPC events",
    pinned: true,
    updatedAt: Date.now() - 7_200_000,
    usage: {
      inputTokens: 10200,
      outputTokens: 2140,
      thinkingTokens: 1950,
      cacheReadTokens: 6400,
      totalTokens: 14290,
    },
  },
  {
    conversationId: "conv-sqlite-cache",
    workspaceId: "ws-gemini-code",
    title: "Fix SQLite token cache migration",
    pinned: false,
    updatedAt: Date.now() - 86_400_000,
    usage: {
      inputTokens: 6104,
      outputTokens: 1800,
      thinkingTokens: 1200,
      cacheReadTokens: 2800,
      totalTokens: 9104,
    },
  },
];

const PREVIEW_MODELS: ModelOption[] = [
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", supportsEffort: true },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", supportsEffort: true },
  { id: "gemini-2.0-flash", label: "Gemini 2.0 Flash", supportsEffort: false },
];

const SAMPLE_DIFF = [
  "@@ -41,8 +41,15 @@",
  " pub fn classify_stderr(line: &str) -> Option<ErrorCode> {",
  "     let lower = line.to_ascii_lowercase();",
  "-    if lower.contains(\"not logged in\") {",
  "-        return Some(ErrorCode::AgyNotAuthenticated);",
  "-    }",
  "+    let auth_markers = [",
  "+        \"not logged in\",",
  "+        \"token expired\",",
  "+        \"re-authenticate\",",
  "+    ];",
  "+    if auth_markers.iter().any(|m| lower.contains(m)) {",
  "+        return Some(ErrorCode::AgyNotAuthenticated);",
  "+    }",
  "     if lower.contains(\"unknown command\") && lower.contains(\"acp\") {",
  "         return Some(ErrorCode::AgyVersionUnsupported);",
  "     }",
  "     None",
  " }",
].join("\n");

function getPreviewScenario(): string {
  if (typeof window === "undefined") return "default";
  return new URLSearchParams(window.location.search).get("preview") ?? "default";
}

function emit<K extends keyof CoreEventHandlers>(
  key: K,
  payload: Parameters<NonNullable<CoreEventHandlers[K]>>[0]
) {
  for (const listener of listeners) {
    const fn = listener[key];
    if (fn) {
      (fn as (arg: typeof payload) => void)(payload);
    }
  }
}

export function subscribePreviewEvents(handlers: CoreEventHandlers): () => void {
  listeners.add(handlers);
  return () => {
    listeners.delete(handlers);
  };
}

export async function previewCheckHealth(overridePath?: string | null): Promise<AgyHealthStatus> {
  const scenario = getPreviewScenario();
  if (scenario === "health-not-found" && !overridePath) {
    return {
      found: false,
      binaryPath: null,
      version: null,
      acpSupported: false,
      authenticated: false,
      errorCode: "AGY_NOT_FOUND",
      errorMessage: "Antigravity CLI (agy) was not found on PATH or at the configured path.",
    };
  }
  if (scenario === "health-auth") {
    return {
      found: true,
      binaryPath: "C:\\Program Files\\Antigravity\\agy.exe",
      version: "1.5.14",
      acpSupported: true,
      authenticated: false,
      errorCode: "AGY_NOT_AUTHENTICATED",
      errorMessage: "Authentication required. Run `agy` or `agy acp --login` in a terminal.",
    };
  }
  if (scenario === "health-version") {
    return {
      found: true,
      binaryPath: "C:\\Program Files\\Antigravity\\agy.exe",
      version: "0.9.1",
      acpSupported: false,
      authenticated: true,
      errorCode: "AGY_VERSION_UNSUPPORTED",
      errorMessage: "Installed agy version does not support `agy acp`. Run `agy update`.",
    };
  }
  return {
    found: true,
    binaryPath: overridePath || "C:\\Program Files\\Antigravity\\agy.exe",
    version: "1.5.14",
    acpSupported: true,
    authenticated: true,
    errorCode: null,
    errorMessage: null,
  };
}

export async function previewGetPreference(key: string): Promise<string | null> {
  return preferences.get(key) ?? null;
}

export async function previewSetPreference(key: string, valueJson: string): Promise<void> {
  preferences.set(key, valueJson);
}

export async function previewListWorkspaces(): Promise<Workspace[]> {
  if (getPreviewScenario() === "no-workspaces") return [];
  return [...PREVIEW_WORKSPACES];
}

export async function previewAddWorkspace(path: string, label?: string): Promise<Workspace> {
  const clean = path.trim();
  if (!clean) {
    throw { code: "INVALID_INPUT", message: "Workspace path cannot be empty", details: null };
  }
  const derived = label?.trim() || clean.split(/[\\/]/).filter(Boolean).pop() || clean;
  const ws: Workspace = {
    id: `ws-${Date.now()}`,
    path: clean,
    label: derived,
    lastOpenedAt: Date.now(),
  };
  PREVIEW_WORKSPACES.unshift(ws);
  return ws;
}

export async function previewRemoveWorkspace(workspaceId: string): Promise<void> {
  const idx = PREVIEW_WORKSPACES.findIndex((w) => w.id === workspaceId);
  if (idx >= 0) PREVIEW_WORKSPACES.splice(idx, 1);
}

export async function previewListSessions(workspaceId?: string): Promise<SessionSummary[]> {
  if (getPreviewScenario() === "empty" || getPreviewScenario() === "no-workspaces") {
    return [];
  }
  if (!workspaceId) return [...PREVIEW_SESSIONS];
  return PREVIEW_SESSIONS.filter((s) => s.workspaceId === workspaceId);
}

const PREVIEW_HISTORY_BY_CONV: Record<string, HistoryItem[]> = {
  "conv-permission-ipc": [
    {
      kind: "user",
      text: "Conecte o evento agy://permission-request no bridge IPC e garanta foco seguro no botao Allow once.",
    },
    {
      kind: "thinking",
      text: "1. Verificando src-tauri/src/commands/mod.rs e src/lib/ipc.ts.\n2. Mapeando PermissionRequest para o Inline Ledger sem auto-approve.",
    },
    {
      kind: "tool",
      tool: {
        callId: "hist-call-ipc-1",
        name: "edit_file",
        status: "done",
        parameters: { path: "src/lib/ipc.ts" },
        output: "Updated subscribeCoreEvents with AGY_EVENTS.PERMISSION_REQUEST",
        diff: {
          path: "src/lib/ipc.ts",
          hunks:
            "@@ -725,6 +725,10 @@\n+  if (handlers.onPermissionRequest) {\n+    unlisteners.push(await listen(AGY_EVENTS.PERMISSION_REQUEST, (e) => fn(e.payload)));\n+  }",
          additions: 3,
          deletions: 0,
        },
        error: null,
        durationMs: 64,
      },
    },
    {
      kind: "assistant",
      text: "Conectei `agy://permission-request` em `src/lib/ipc.ts` e validei que as decisoes `allow_once` e `deny` exigem confirmacao explicita do usuario.",
    },
  ],
  "conv-sqlite-cache": [],
};

export async function previewGetSessionHistory(
  sessionId: string
): Promise<HistoryItem[]> {
  const target = previewSessionsById.get(sessionId) ?? activeSession;
  if (!target || target.sessionId !== sessionId) return [];
  const scenario = getPreviewScenario();
  if (scenario === "history-restored") {
    return PREVIEW_HISTORY_BY_CONV["conv-permission-ipc"] ?? [];
  }
  return PREVIEW_HISTORY_BY_CONV[target.conversationId] ?? [];
}

export async function previewListModels(): Promise<ModelOption[]> {
  return [...PREVIEW_MODELS];
}

export async function previewStartSession(input: {
  workspacePath: string;
  conversationId?: string;
  model?: string;
  effort?: EffortLevel;
  mode?: ExecutionMode;
}): Promise<SessionState> {
  const scenario = getPreviewScenario();
  const isSeeded =
    scenario === "default" &&
    (input.conversationId === "conv-stderr-classifier" || !input.conversationId);

  previewSessionSeq += 1;
  const sessionId = `sess-${Date.now()}-${previewSessionSeq}`;
  const state: SessionState = {
    sessionId,
    conversationId: input.conversationId ?? `conv-${Date.now()}-${previewSessionSeq}`,
    workspacePath: input.workspacePath,
    status: isSeeded ? "awaiting_permission" : scenario === "error-crash" ? "error" : "idle",
    model: input.model ?? "gemini-2.5-pro",
    effort: input.effort ?? "high",
    mode: input.mode ?? "default",
    usage: isSeeded
      ? {
          inputTokens: 4820,
          outputTokens: 612,
          thinkingTokens: 1240,
          cacheReadTokens: 3100,
          totalTokens: 6672,
        }
      : {
          inputTokens: 0,
          outputTokens: 0,
          thinkingTokens: 0,
          cacheReadTokens: 0,
          totalTokens: 0,
        },
  };
  activeSession = state;
  previewSessionsById.set(sessionId, state);

  if (seedTimer) {
    clearTimeout(seedTimer);
    seedTimer = null;
  }

  seedTimer = setTimeout(() => {
    seedTimer = null;
    if (!activeSession || activeSession.sessionId !== sessionId) return;
    emit("onStderrLine", {
      sessionId,
      line: `spawned hidden agy acp (CREATE_NO_WINDOW) cwd=${input.workspacePath}`,
      timestamp: Date.now() - 4000,
    });
    emit("onStderrLine", {
      sessionId,
      line: "acp handshake ok: agy 1.5.14, protocol=2.0, auth=valid",
      timestamp: Date.now() - 3200,
    });

    if (scenario === "error-crash") {
      emit("onSessionError", {
        sessionId,
        error: {
          code: "AGY_PROCESS_CRASHED",
          message: "agy acp stdout closed unexpectedly (exit code 101)",
          details: "thread 'main' panicked while reading stdin pipe",
        },
      });
      return;
    }

    if (scenario === "history-empty") {
      emit("onSessionHistory", {
        sessionId,
        conversationId: state.conversationId,
        items: [],
      });
      return;
    }

    if (scenario === "history-restored") {
      emit("onSessionHistory", {
        sessionId,
        conversationId: state.conversationId,
        items: PREVIEW_HISTORY_BY_CONV["conv-permission-ipc"] ?? [],
      });
      return;
    }

    if (
      !isSeeded &&
      input.conversationId &&
      Object.prototype.hasOwnProperty.call(
        PREVIEW_HISTORY_BY_CONV,
        input.conversationId
      )
    ) {
      emit("onSessionHistory", {
        sessionId,
        conversationId: state.conversationId,
        items: PREVIEW_HISTORY_BY_CONV[input.conversationId] ?? [],
      });
      return;
    }

    if (isSeeded) {
      const turnId = "turn-preview-1";
      emit("onTextDelta", {
        sessionId,
        turnId,
        isThinking: true,
        delta:
          "1. Inspecionei src-tauri/src/agy/mod.rs: o matcher atual verifica apenas \"not logged in\".\n2. Vou incluir \"token expired\" e \"re-authenticate\" mantendo case-insensitive sem quebrar AGY_VERSION_UNSUPPORTED.",
      });
      emit("onToolUpdate", {
        sessionId,
        turnId,
        tool: {
          callId: "call-read-1",
          name: "read_file",
          status: "done",
          parameters: { path: "src-tauri/src/agy/mod.rs" },
          output: "pub fn classify_stderr(line: &str) -> Option<ErrorCode> { ... }",
          diff: null,
          error: null,
          durationMs: 38,
        },
      });
      emit("onTextDelta", {
        sessionId,
        turnId,
        isThinking: false,
        delta:
          "Identifiquei o matcher em `src-tauri/src/agy/mod.rs`. Preparei a atualizacao para reconhecer expiracao de token como `AGY_NOT_AUTHENTICATED` e aguardo sua confirmacao antes de gravar o patch.",
      });
      emit("onPermissionRequest", {
        requestId: "req-preview-91a4",
        sessionId,
        toolName: "edit_file",
        summary: "Aplicar patch em src-tauri/src/agy/mod.rs",
        parameters: { path: "src-tauri/src/agy/mod.rs" },
        diff: {
          path: "src-tauri/src/agy/mod.rs",
          hunks: SAMPLE_DIFF,
          additions: 8,
          deletions: 3,
        },
      });
      emit("onStderrLine", {
        sessionId,
        line: "WARN acp tool_call edit_file awaiting explicit user permission (req-preview-91a4)",
        timestamp: Date.now() - 500,
      });
    }
  }, 40);

  return state;
}

export async function previewCloseSession(): Promise<void> {
  if (pendingTimer) clearTimeout(pendingTimer);
  if (seedTimer) clearTimeout(seedTimer);
  pendingTimer = null;
  seedTimer = null;
  activeSession = null;
}

export async function previewSendPrompt(input: {
  sessionId: string;
  text: string;
  attachments?: string[];
  mentions?: PromptMention[];
  media?: PromptMediaAttachment[];
}): Promise<void> {
  const current = previewSessionsById.get(input.sessionId) ?? activeSession;
  if (!current || current.sessionId !== input.sessionId) {
    throw { code: "SESSION_NOT_FOUND", message: "Session not found", details: input.sessionId };
  }
  const turnId = `turn-${Date.now()}`;
  const runningState: SessionState = { ...current, status: "running" };
  previewSessionsById.set(input.sessionId, runningState);
  activeSession = runningState;
  emit("onSessionState", runningState);

  // Mirror Core smart auto-title on first prompt of a brand-new untitled session
  const existingSummary = PREVIEW_SESSIONS.find(
    (s) => s.conversationId === runningState.conversationId
  );
  const trimmedPrompt = input.text.trim();
  if (
    trimmedPrompt &&
    !trimmedPrompt.startsWith("/") &&
    (!existingSummary || existingSummary.title === "Nova sessao")
  ) {
    const cleanTitle = trimmedPrompt.replace(/\s+/g, " ").slice(0, 56);
    if (existingSummary) {
      existingSummary.title = cleanTitle;
    } else {
      PREVIEW_SESSIONS.unshift({
        conversationId: runningState.conversationId,
        workspaceId: PREVIEW_WORKSPACES[0]?.id ?? null,
        title: cleanTitle,
        pinned: false,
        updatedAt: Date.now(),
        usage: runningState.usage,
      });
    }
    emit("onSessionTitleUpdated", {
      sessionId: runningState.sessionId,
      conversationId: runningState.conversationId,
      title: cleanTitle,
      autoGenerated: true,
    });
  }

  pendingTimer = setTimeout(() => {
    const latest = previewSessionsById.get(input.sessionId);
    if (!latest) return;
    emit("onTextDelta", {
      sessionId: latest.sessionId,
      turnId,
      isThinking: true,
      delta: `Analisando solicitacao: "${input.text.slice(0, 72)}"`,
    });
    emit("onTextDelta", {
      sessionId: latest.sessionId,
      turnId,
      isThinking: false,
      delta: `Recebido no modo preview: \`${input.text}\`. No aplicativo Tauri nativo, este prompt e enviado diretamente ao processo oculto \`agy acp\`.`,
    });
    const nextUsage = {
      inputTokens: latest.usage.inputTokens + 320,
      outputTokens: latest.usage.outputTokens + 95,
      thinkingTokens: latest.usage.thinkingTokens + 140,
      cacheReadTokens: latest.usage.cacheReadTokens + 200,
      totalTokens: latest.usage.totalTokens + 555,
    };
    const doneState: SessionState = { ...latest, status: "idle", usage: nextUsage };
    previewSessionsById.set(input.sessionId, doneState);
    if (activeSession?.sessionId === input.sessionId) {
      activeSession = doneState;
    }
    emit("onUsageUpdate", { sessionId: doneState.sessionId, usage: nextUsage });
    emit("onSessionState", doneState);
    emit("onTurnComplete", {
      sessionId: doneState.sessionId,
      turnId,
      status: "success",
      durationMs: 420,
    });
  }, 260);
}

export async function previewCancelTurn(sessionId: string): Promise<void> {
  if (pendingTimer) clearTimeout(pendingTimer);
  if (activeSession && activeSession.sessionId === sessionId) {
    activeSession = { ...activeSession, status: "idle" };
    emit("onSessionState", activeSession);
    emit("onTurnComplete", {
      sessionId,
      turnId: "cancelled",
      status: "cancelled",
      durationMs: 120,
    });
  }
}

export async function previewRespondPermission(input: {
  sessionId: string;
  requestId: string;
  decision: PermissionDecision;
}): Promise<void> {
  if (!activeSession || activeSession.sessionId !== input.sessionId) return;
  const turnId = "turn-preview-1";
  activeSession = { ...activeSession, status: "running" };
  emit("onSessionState", activeSession);

  setTimeout(() => {
    if (!activeSession) return;
    emit("onToolUpdate", {
      sessionId: activeSession.sessionId,
      turnId,
      tool: {
        callId: input.requestId,
        name: "edit_file",
        status: input.decision === "allow_once" ? "done" : "denied",
        parameters: { path: "src-tauri/src/agy/mod.rs" },
        output:
          input.decision === "allow_once"
            ? "Patch aplicado em src-tauri/src/agy/mod.rs (+8 -3)"
            : null,
        diff: null,
        error: input.decision === "deny" ? "Permissao negada pelo usuario" : null,
        durationMs: 64,
      },
    });
    activeSession = { ...activeSession, status: "idle" };
    emit("onSessionState", activeSession);
    emit("onTurnComplete", {
      sessionId: activeSession.sessionId,
      turnId,
      status: "success",
      durationMs: 640,
    });
  }, 180);
}

export async function previewUpdateOptions(input: {
  sessionId: string;
  model?: string;
  effort?: EffortLevel;
  mode?: ExecutionMode;
}): Promise<SessionState> {
  if (!activeSession || activeSession.sessionId !== input.sessionId) {
    throw { code: "SESSION_NOT_FOUND", message: "Session not found", details: input.sessionId };
  }
  activeSession = {
    ...activeSession,
    model: input.model ?? activeSession.model,
    effort: input.effort ?? activeSession.effort,
    mode: input.mode ?? activeSession.mode,
  };
  emit("onSessionState", activeSession);
  return activeSession;
}

export async function previewRenameSession(
  conversationId: string,
  title: string
): Promise<SessionSummary> {
  const trimmed = title.trim();
  if (!trimmed) {
    throw { code: "INVALID_INPUT", message: "Session title cannot be empty", details: null };
  }
  const existing = PREVIEW_SESSIONS.find((s) => s.conversationId === conversationId);
  if (existing) {
    existing.title = trimmed;
    existing.updatedAt = Date.now();
    return { ...existing };
  }
  const created: SessionSummary = {
    conversationId,
    workspaceId: PREVIEW_WORKSPACES[0]?.id ?? null,
    title: trimmed,
    pinned: false,
    updatedAt: Date.now(),
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
      cacheReadTokens: 0,
      totalTokens: 0,
    },
  };
  PREVIEW_SESSIONS.unshift(created);
  return { ...created };
}

export async function previewDeleteSession(conversationId: string): Promise<void> {
  const idx = PREVIEW_SESSIONS.findIndex((s) => s.conversationId === conversationId);
  if (idx >= 0) {
    PREVIEW_SESSIONS.splice(idx, 1);
  }
  if (activeSession?.conversationId === conversationId) {
    activeSession = null;
  }
}

export async function previewPinSession(
  conversationId: string,
  pinned: boolean
): Promise<SessionSummary> {
  const existing = PREVIEW_SESSIONS.find((s) => s.conversationId === conversationId);
  if (existing) {
    existing.pinned = pinned;
    return { ...existing };
  }
  const created: SessionSummary = {
    conversationId,
    workspaceId: PREVIEW_WORKSPACES[0]?.id ?? null,
    title: conversationId,
    pinned,
    updatedAt: Date.now(),
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
      cacheReadTokens: 0,
      totalTokens: 0,
    },
  };
  PREVIEW_SESSIONS.unshift(created);
  return { ...created };
}

const PREVIEW_MCP_SERVERS: McpServerInfo[] = [
  {
    name: "context7",
    transportType: "stdio",
    enabled: true,
    target: "npx -y @upstash/context7-mcp",
  },
  {
    name: "playwright",
    transportType: "stdio",
    enabled: true,
    target: "npx -y @playwright/mcp@latest",
  },
  {
    name: "postgres-local",
    transportType: "http",
    enabled: false,
    target: "http://127.0.0.1:8787/mcp",
  },
];

const PREVIEW_PLUGINS: PluginInfo[] = [
  {
    name: "web-design-craft",
    enabled: true,
    version: "1.4.2",
    source: "marketplace",
    components: ["skills", "rules"],
  },
  {
    name: "modern-web-guidance",
    enabled: true,
    version: "2.1.0",
    source: "official",
    components: ["skills", "hooks"],
  },
  {
    name: "legacy-git-macros",
    enabled: false,
    version: "0.8.0",
    source: "local",
    components: ["commands"],
  },
];

const PREVIEW_AGENTS: AgentOption[] = [
  {
    id: "rust-auditor",
    name: "Rust Core Auditor",
    description: "Revisa seguranca de subprocessos, erros tipados e testes em src-tauri.",
  },
  {
    id: "ui-craft",
    name: "TUI Craft Reviewer",
    description: "Audita aderencia ao DESIGN.md, contraste WCAG e atalhos de teclado.",
  },
  {
    id: "release-prep",
    name: "Release Checklist",
    description: "Valida versoes, changelog e pipeline NSIS antes de tags v*.*.*.",
  },
];

let previewCliSettings: Record<string, unknown> = {
  defaultModel: "gemini-2.5-pro",
  defaultEffort: "high",
  defaultMode: "default",
  autoCompact: true,
  trustedWorkspaces: [
    "C:\\Users\\Daniel\\Desktop\\meus projetos\\Gemini-code",
  ],
  permissions: {
    allow: ["read_file", "list_dir"],
    deny: ["rm -rf"],
  },
};

export async function previewListMcpServers(): Promise<McpServerInfo[]> {
  return PREVIEW_MCP_SERVERS.map((s) => ({ ...s }));
}

export async function previewToggleMcpServer(
  name: string,
  enabled: boolean
): Promise<McpServerInfo[]> {
  const item = PREVIEW_MCP_SERVERS.find((s) => s.name === name);
  if (item) item.enabled = enabled;
  return PREVIEW_MCP_SERVERS.map((s) => ({ ...s }));
}

export async function previewListPlugins(): Promise<PluginInfo[]> {
  return PREVIEW_PLUGINS.map((p) => ({ ...p, components: [...p.components] }));
}

export async function previewTogglePlugin(
  name: string,
  enabled: boolean
): Promise<PluginInfo[]> {
  const item = PREVIEW_PLUGINS.find((p) => p.name === name);
  if (item) item.enabled = enabled;
  return PREVIEW_PLUGINS.map((p) => ({ ...p, components: [...p.components] }));
}

export async function previewListAgents(): Promise<AgentOption[]> {
  return PREVIEW_AGENTS.map((a) => ({ ...a }));
}

export async function previewReadCliSettings(): Promise<CliSettingsDocument> {
  return {
    path: "C:\\Users\\Daniel\\.gemini\\antigravity-cli\\settings.json",
    exists: true,
    settings: { ...previewCliSettings },
  };
}

export async function previewUpdateCliSettings(
  patch: Record<string, unknown>
): Promise<CliSettingsDocument> {
  previewCliSettings = {
    ...previewCliSettings,
    ...patch,
  };
  return {
    path: "C:\\Users\\Daniel\\.gemini\\antigravity-cli\\settings.json",
    exists: true,
    settings: { ...previewCliSettings },
  };
}

let previewNotificationPrefs: NotificationPreferences = {
  enabled: true,
  notifyOnPermission: true,
  notifyOnLongTurn: true,
  longTurnThresholdMs: 0,
};

export async function previewGetNotificationPreferences(): Promise<NotificationPreferences> {
  return { ...previewNotificationPrefs };
}

export async function previewSetNotificationPreferences(
  preferences: NotificationPreferences
): Promise<NotificationPreferences> {
  previewNotificationPrefs = { ...preferences };
  return { ...previewNotificationPrefs };
}

export async function previewSendTestNotification(): Promise<void> {
  // No-op in browser preview
}

let previewPaneLayout: MultiPaneLayout = {
  preset: "1x1",
  activePaneId: "pane-1",
  panes: [
    {
      id: "pane-1",
      content: {
        kind: "chat",
        workspacePath: null,
        conversationId: null,
      },
    },
  ],
  colRatios: [1],
  rowRatios: [1],
};

export async function previewListActiveSessions(): Promise<SessionState[]> {
  return Array.from(previewSessionsById.values()).map((s) => ({ ...s }));
}

export async function previewGetPaneLayout(): Promise<MultiPaneLayout> {
  return {
    ...previewPaneLayout,
    panes: previewPaneLayout.panes.map((p) => ({
      ...p,
      content: { ...p.content },
    })),
    colRatios: [...previewPaneLayout.colRatios],
    rowRatios: [...previewPaneLayout.rowRatios],
  };
}

export async function previewSavePaneLayout(
  layout: MultiPaneLayout
): Promise<MultiPaneLayout> {
  previewPaneLayout = {
    ...layout,
    panes: layout.panes.map((p) => ({ ...p, content: { ...p.content } })),
    colRatios: [...layout.colRatios],
    rowRatios: [...layout.rowRatios],
  };
  return previewGetPaneLayout();
}

export async function previewReadTextFile(path: string): Promise<string> {
  const clean = path.trim();
  if (!clean) {
    throw { code: "INVALID_INPUT", message: "File path cannot be empty", details: null };
  }
  if (clean.endsWith(".md") || clean.endsWith(".markdown")) {
    return `# Preview: ${clean.split(/[\\/]/).pop()}\n\nArquivo renderizado no painel de **preview** do Gemini Code.\n\n- Layout multi-painel ativo\n- Sem dependencias externas`;
  }
  return [
    `// Preview file: ${clean}`,
    "pub fn classify_stderr(line: &str) -> Option<ErrorCode> {",
    "    let lower = line.to_ascii_lowercase();",
    "    if lower.contains(\"token expired\") {",
    "        return Some(ErrorCode::AgyNotAuthenticated);",
    "    }",
    "    None",
    "}",
  ].join("\n");
}

const PREVIEW_WORKSPACE_TREE: Record<string, WorkspaceDirEntry[]> = {
  "": [
    { name: "docs", relativePath: "docs", isDir: true, sizeBytes: null, extension: null, hidden: false },
    { name: "src", relativePath: "src", isDir: true, sizeBytes: null, extension: null, hidden: false },
    { name: "package.json", relativePath: "package.json", isDir: false, sizeBytes: 512, extension: "json", hidden: false },
    { name: "README.md", relativePath: "README.md", isDir: false, sizeBytes: 240, extension: "md", hidden: false },
  ],
  src: [
    { name: "App.tsx", relativePath: "src/App.tsx", isDir: false, sizeBytes: 1280, extension: "tsx", hidden: false },
  ],
  docs: [
    { name: "core-contract.md", relativePath: "docs/core-contract.md", isDir: false, sizeBytes: 4096, extension: "md", hidden: false },
  ],
};

export async function previewListWorkspaceDir(
  _workspacePath: string,
  relativePath?: string | null
): Promise<WorkspaceDirEntry[]> {
  const key = (relativePath ?? "").replace(/^[/\\]+|[/\\]+$/g, "");
  return (PREVIEW_WORKSPACE_TREE[key] ?? []).map((e) => ({ ...e }));
}

export async function previewSearchWorkspaceFiles(
  _workspacePath: string,
  query: string,
  limit = 50
): Promise<WorkspaceFileMatch[]> {
  const q = query.trim().toLowerCase();
  const files = Object.values(PREVIEW_WORKSPACE_TREE)
    .flat()
    .filter((e) => !e.isDir);
  return files
    .filter((f) => !q || f.relativePath.toLowerCase().includes(q))
    .slice(0, limit)
    .map((f) => ({
      relativePath: f.relativePath,
      name: f.name,
      extension: f.extension,
      score: q ? 500 : 0,
    }));
}

export async function previewReadWorkspaceFile(
  workspacePath: string,
  filePath: string
): Promise<WorkspaceFileContent> {
  const text = await previewReadTextFile(filePath);
  const clean = filePath.replace(/#L\d+.*$/, "").replace(/:\d+(:\d+)?$/, "");
  const name = clean.split(/[\\/]/).pop() ?? clean;
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : null;
  const kind =
    ext === "md" || ext === "markdown"
      ? "markdown"
      : ext === "json"
        ? "json"
        : "text";
  return {
    workspacePath,
    relativePath: clean,
    absolutePath: `${workspacePath}\\${clean.replace(/\//g, "\\")}`,
    name,
    extension: ext,
    kind,
    language: kind === "markdown" ? "markdown" : kind === "json" ? "json" : "tsx",
    mimeType: "text/plain",
    sizeBytes: text.length,
    lineCount: text.split("\n").length,
    truncated: false,
    textContent: text,
    dataBase64: null,
    requestedLine: null,
  };
}

export async function previewGetSessionChangedFiles(
  sessionId: string
): Promise<SessionFilesChangedEvent> {
  return {
    sessionId,
    files: [
      {
        path: "src-tauri/src/agy/mod.rs",
        status: "modified",
        additions: 8,
        deletions: 3,
        hunks: SAMPLE_DIFF,
        originalText:
          "pub fn classify_stderr(line: &str) -> Option<ErrorCode> {\n    let lower = line.to_ascii_lowercase();\n    if lower.contains(\"not logged in\") {\n        return Some(ErrorCode::AgyNotAuthenticated);\n    }\n    None\n}\n",
        modifiedText:
          "pub fn classify_stderr(line: &str) -> Option<ErrorCode> {\n    let lower = line.to_ascii_lowercase();\n    let auth_markers = [\"not logged in\", \"token expired\", \"re-authenticate\"];\n    if auth_markers.iter().any(|m| lower.contains(m)) {\n        return Some(ErrorCode::AgyNotAuthenticated);\n    }\n    None\n}\n",
        editCount: 1,
        lastCallId: "preview-diff-1",
      },
    ],
    totalAdditions: 8,
    totalDeletions: 3,
  };
}

export async function previewListWorkspaceRules(
  workspacePath: string
): Promise<WorkspaceRuleInfo[]> {
  return [
    {
      id: `${workspacePath}\\AGENTS.md`,
      name: "AGENTS.md",
      scope: "workspace",
      path: `${workspacePath}\\AGENTS.md`,
      relativePath: "AGENTS.md",
    },
  ];
}

export async function previewSearchMentions(input: {
  workspacePath: string;
  query: string;
  kinds?: MentionKind[];
  limit?: number;
}): Promise<MentionCandidate[]> {
  const q = input.query.trim().toLowerCase().replace(/^@/, "");
  const all: MentionCandidate[] = [
    {
      kind: "file",
      id: "src/App.tsx",
      label: "App.tsx",
      detail: "src/App.tsx",
      insertText: "@src/App.tsx",
      score: 500,
    },
    {
      kind: "folder",
      id: "src",
      label: "src/",
      detail: "folder",
      insertText: "@src/",
      score: 400,
    },
    {
      kind: "session",
      id: PREVIEW_SESSIONS[0].conversationId,
      label: PREVIEW_SESSIONS[0].title,
      detail: PREVIEW_SESSIONS[0].conversationId,
      insertText: `@session:${PREVIEW_SESSIONS[0].conversationId}`,
      score: 350,
    },
    {
      kind: "mcp",
      id: PREVIEW_MCP_SERVERS[0].name,
      label: PREVIEW_MCP_SERVERS[0].name,
      detail: `${PREVIEW_MCP_SERVERS[0].transportType} (enabled)`,
      insertText: `@mcp:${PREVIEW_MCP_SERVERS[0].name}`,
      score: 300,
    },
    {
      kind: "rule",
      id: `${input.workspacePath}\\AGENTS.md`,
      label: "AGENTS.md",
      detail: "AGENTS.md",
      insertText: "@rule:AGENTS.md",
      score: 280,
    },
  ];
  const allowed = input.kinds?.length ? new Set(input.kinds) : null;
  return all
    .filter((c) => (!allowed || allowed.has(c.kind)))
    .filter(
      (c) =>
        !q ||
        c.label.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        c.insertText.toLowerCase().includes(q)
    )
    .slice(0, input.limit ?? 30);
}

const PREVIEW_SLASH_COMMANDS: SlashCommandInfo[] = [
  { name: "compact", command: "/compact", description: "Compact conversation history to free up the context window", shortcut: null, argumentHint: "[instructions]", source: "builtin", execution: "core_action" },
  { name: "diff", command: "/diff", description: "Open the Files Changed diff view for the active session", shortcut: null, argumentHint: null, source: "builtin", execution: "core_action" },
  { name: "context", command: "/context", description: "Inspect active context window fill ratio and token budget", shortcut: null, argumentHint: null, source: "builtin", execution: "core_action" },
  { name: "effort", command: "/effort", description: "Change reasoning effort level for the active session", shortcut: null, argumentHint: "<low|medium|high|extra|max>", source: "builtin", execution: "core_action" },
  { name: "fork", command: "/fork", description: "Branch the current conversation into a new session", shortcut: null, argumentHint: "[title]", source: "builtin", execution: "core_action" },
  { name: "clear", command: "/clear", description: "Clear local transcript and start a fresh context", shortcut: null, argumentHint: null, source: "builtin", execution: "core_action" },
  { name: "btw", command: "/btw", description: "Ask a quick side question without interrupting the active turn", shortcut: null, argumentHint: "<question>", source: "builtin", execution: "core_action" },
  { name: "codesearch", command: "/codesearch", description: "Search symbols and code patterns across the workspace", shortcut: null, argumentHint: "<query>", source: "builtin", execution: "prompt_passthrough" },
  { name: "learn", command: "/learn", description: "Capture reusable rules or skills from recent corrections", shortcut: null, argumentHint: "[topic]", source: "builtin", execution: "prompt_passthrough" },
  { name: "grill-me", command: "/grill-me", description: "Align on requirements and design decisions through targeted questions", shortcut: null, argumentHint: "[topic]", source: "builtin", execution: "prompt_passthrough" },
];

export async function previewListSlashCommands(): Promise<SlashCommandInfo[]> {
  return PREVIEW_SLASH_COMMANDS.map((c) => ({ ...c }));
}

export async function previewForkSession(
  sessionId: string
): Promise<SessionState> {
  const base = previewSessionsById.get(sessionId) ?? activeSession;
  if (!base) {
    throw { code: "SESSION_NOT_FOUND", message: "Session not found", details: sessionId };
  }
  const forked: SessionState = {
    ...base,
    sessionId: `sess-fork-${Date.now()}`,
    conversationId: `conv-fork-${Date.now()}`,
    status: "idle",
  };
  previewSessionsById.set(forked.sessionId, forked);
  activeSession = forked;
  emit("onSessionState", forked);
  return forked;
}

export async function previewAskBtw(
  sessionId: string,
  question: string
): Promise<BtwResponse> {
  const clean = question.trim();
  if (!clean) {
    throw { code: "INVALID_INPUT", message: "Side question cannot be empty", details: null };
  }
  return {
    sessionId,
    question: clean,
    answer: `Preview /btw answer for: "${clean}"`,
    durationMs: 120,
    usage: null,
  };
}

export async function previewInspectMediaAttachment(
  path: string
): Promise<InspectedMediaAttachment> {
  const clean = path.trim();
  if (!clean) {
    throw { code: "INVALID_INPUT", message: "Attachment path cannot be empty", details: null };
  }
  const name = clean.split(/[\\/]/).pop() ?? "attachment";
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  const isImage = ["png", "jpg", "jpeg", "webp", "gif"].includes(ext);
  const mimeType =
    ext === "png"
      ? "image/png"
      : ext === "jpg" || ext === "jpeg"
        ? "image/jpeg"
        : ext === "webp"
          ? "image/webp"
          : ext === "gif"
            ? "image/gif"
            : ext === "pdf"
              ? "application/pdf"
              : ext === "md"
                ? "text/markdown"
                : "application/octet-stream";

  return {
    kind: isImage ? "image" : "resource",
    name,
    path: clean,
    mimeType,
    sizeBytes: isImage ? 4096 : 2048,
    previewBase64: isImage
      ? "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
      : null,
  };
}

const previewPendingElicitations = new Map<string, ElicitationRequest[]>();

export async function previewGetPendingElicitations(
  sessionId: string
): Promise<ElicitationRequest[]> {
  return (previewPendingElicitations.get(sessionId) ?? []).map((req) => ({
    ...req,
    fields: req.fields.map((f) => ({ ...f, options: f.options.map((o) => ({ ...o })) })),
  }));
}

export async function previewRespondElicitation(input: {
  sessionId: string;
  requestId: string;
  action: ElicitationAction;
  content?: Record<string, unknown> | null;
}): Promise<void> {
  const list = previewPendingElicitations.get(input.sessionId) ?? [];
  const next = list.filter((item) => item.requestId !== input.requestId);
  previewPendingElicitations.set(input.sessionId, next);

  const current = previewSessionsById.get(input.sessionId) ?? activeSession;
  if (current && current.sessionId === input.sessionId) {
    const updated: SessionState = {
      ...current,
      status: next.length > 0 ? "awaiting_input" : "running",
    };
    previewSessionsById.set(input.sessionId, updated);
    activeSession = updated;
    emit("onSessionState", updated);
  }
}

export async function previewGetCustomizationsOverview(
  workspacePath?: string | null
): Promise<CustomizationsOverview> {
  const ws = workspacePath?.trim() || "C:\\Users\\Daniel\\Desktop\\meus projetos\\Gemini-code";
  return {
    workspacePath: ws,
    skills: [
      {
        id: `${ws}\\.agents\\skills\\release-check\\SKILL.md`,
        name: "release-check",
        description: "Verify build, clippy, and signed release notes before tagging.",
        scope: "workspace",
        source: "workspace",
        path: `${ws}\\.agents\\skills\\release-check\\SKILL.md`,
        relativePath: ".agents/skills/release-check/SKILL.md",
        sizeBytes: 1240,
        hasScripts: true,
        hasReferences: false,
        hasExamples: false,
      },
      {
        id: "C:\\Users\\Daniel\\.gemini\\config\\plugins\\web-design-craft\\skills\\animate\\SKILL.md",
        name: "animate",
        description: "Build purposeful web animations with springs, timing, and reduced motion.",
        scope: "plugin",
        source: "web-design-craft",
        path: "C:\\Users\\Daniel\\.gemini\\config\\plugins\\web-design-craft\\skills\\animate\\SKILL.md",
        relativePath: null,
        sizeBytes: 4820,
        hasScripts: false,
        hasReferences: true,
        hasExamples: false,
      },
      {
        id: "C:\\Users\\Daniel\\.gemini\\antigravity\\builtin\\skills\\agy-customizations\\SKILL.md",
        name: "agy-customizations",
        description: "Comprehensive guide for Antigravity skills, rules, plugins, and hooks.",
        scope: "builtin",
        source: "builtin",
        path: "C:\\Users\\Daniel\\.gemini\\antigravity\\builtin\\skills\\agy-customizations\\SKILL.md",
        relativePath: null,
        sizeBytes: 3910,
        hasScripts: false,
        hasReferences: false,
        hasExamples: false,
      },
    ],
    rules: [
      {
        id: `${ws}\\AGENTS.md`,
        name: "AGENTS.md",
        description: "Workspace architecture and verification commands",
        trigger: "always_on",
        globs: [],
        scope: "workspace",
        source: "workspace",
        path: `${ws}\\AGENTS.md`,
        relativePath: "AGENTS.md",
        sizeBytes: 1850,
      },
      {
        id: "C:\\Users\\Daniel\\.gemini\\GEMINI.md",
        name: "GEMINI.md",
        description: null,
        trigger: "always_on",
        globs: [],
        scope: "global",
        source: "global",
        path: "C:\\Users\\Daniel\\.gemini\\GEMINI.md",
        relativePath: null,
        sizeBytes: 640,
      },
    ],
    hooks: [
      {
        id: `${ws}\\.agents\\hooks.json#lint-guard`,
        name: "lint-guard",
        enabled: true,
        scope: "workspace",
        source: "workspace",
        path: `${ws}\\.agents\\hooks.json`,
        relativePath: ".agents/hooks.json",
        events: [
          {
            event: "PostToolUse",
            matcher: "edit_file|write_file",
            handlers: [
              {
                handlerType: "command",
                command: "./scripts/lint.ps1",
                timeoutSecs: 15,
              },
            ],
          },
        ],
      },
    ],
  };
}

export async function previewReadCustomizationFile(
  path: string
): Promise<CustomizationFileContent> {
  const clean = path.trim();
  if (!clean) {
    throw { code: "INVALID_INPUT", message: "Customization file path cannot be empty", details: null };
  }
  const name = clean.split(/[\\/]/).pop() ?? "file";
  const isJson = name.toLowerCase().endsWith(".json");
  const content = isJson
    ? JSON.stringify(
        {
          "lint-guard": {
            PostToolUse: [
              {
                matcher: "edit_file|write_file",
                hooks: [{ type: "command", command: "./scripts/lint.ps1", timeout: 15 }],
              },
            ],
          },
        },
        null,
        2
      )
    : `---\nname: ${name.replace(/\.md$/i, "")}\n---\n\n# ${name}\n\nPreview content for customization inspection.\n`;

  return {
    path: clean,
    name,
    language: isJson ? "json" : "markdown",
    sizeBytes: content.length,
    truncated: false,
    content,
  };
}

let previewGlobalPermSettings: PermissionSandboxSettings = {
  toolPermission: "proceed-in-sandbox",
  enableTerminalSandbox: true,
  allowNonWorkspaceAccess: false,
  permissions: {
    allow: ["command(git status)", "command(bun run test)"],
    ask: ["command(*)"],
    deny: ["command(rm -rf)"],
  },
};

const previewWorkspacePermSettings = new Map<string, PermissionSandboxSettings>();

function mergePreviewLists(a: string[], b: string[]): string[] {
  return Array.from(new Set([...a, ...b]));
}

export async function previewGetPermissionSandboxOverview(
  workspacePath?: string | null
): Promise<PermissionSandboxOverview> {
  const ws = workspacePath?.trim() || null;
  const wsSettings = ws ? previewWorkspacePermSettings.get(ws) ?? null : null;
  const emptyWs: PermissionSandboxSettings = {
    toolPermission: null,
    enableTerminalSandbox: null,
    allowNonWorkspaceAccess: null,
    permissions: { allow: [], ask: [], deny: [] },
  };
  const activeWs = wsSettings ?? emptyWs;

  return {
    workspacePath: ws,
    global: {
      scope: "global",
      path: "C:\\Users\\Daniel\\.gemini\\antigravity-cli\\settings.json",
      exists: true,
      settings: structuredClone(previewGlobalPermSettings),
    },
    workspace: ws
      ? {
          scope: "workspace",
          path: `${ws}\\.gemini\\settings.json`,
          exists: wsSettings !== null,
          settings: structuredClone(activeWs),
        }
      : null,
    effective: {
      toolPermission:
        activeWs.toolPermission ?? previewGlobalPermSettings.toolPermission ?? "request-review",
      enableTerminalSandbox:
        activeWs.enableTerminalSandbox ?? previewGlobalPermSettings.enableTerminalSandbox ?? false,
      allowNonWorkspaceAccess:
        activeWs.allowNonWorkspaceAccess ??
        previewGlobalPermSettings.allowNonWorkspaceAccess ??
        false,
      permissions: {
        allow: mergePreviewLists(
          previewGlobalPermSettings.permissions.allow,
          activeWs.permissions.allow
        ),
        ask: mergePreviewLists(
          previewGlobalPermSettings.permissions.ask,
          activeWs.permissions.ask
        ),
        deny: mergePreviewLists(
          previewGlobalPermSettings.permissions.deny,
          activeWs.permissions.deny
        ),
      },
    },
  };
}

export async function previewUpdatePermissionSandboxSettings(input: {
  scope: PermissionSandboxScope;
  workspacePath?: string | null;
  settings: PermissionSandboxSettings;
}): Promise<PermissionSandboxOverview> {
  if (input.scope === "global") {
    previewGlobalPermSettings = structuredClone(input.settings);
  } else {
    const ws = input.workspacePath?.trim();
    if (!ws) {
      throw {
        code: "INVALID_INPUT",
        message: "workspacePath is required when updating workspace permissions",
        details: null,
      };
    }
    previewWorkspacePermSettings.set(ws, structuredClone(input.settings));
  }
  return previewGetPermissionSandboxOverview(input.workspacePath);
}
