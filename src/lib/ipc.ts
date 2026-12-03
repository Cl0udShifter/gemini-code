import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "./desktop";
import {
  previewAddWorkspace,
  previewCancelTurn,
  previewCheckHealth,
  previewCloseSession,
  previewDeleteSession,
  previewGetPreference,
  previewListModels,
  previewListSessions,
  previewListWorkspaces,
  previewRemoveWorkspace,
  previewRenameSession,
  previewRespondPermission,
  previewSendPrompt,
  previewSetPreference,
  previewStartSession,
  previewUpdateOptions,
  subscribePreviewEvents,
  type CoreEventHandlers,
} from "./previewBridge";

export const AGY_EVENTS = {
  SESSION_STATE: "agy://session-state",
  TEXT_DELTA: "agy://text-delta",
  TOOL_UPDATE: "agy://tool-update",
  PERMISSION_REQUEST: "agy://permission-request",
  USAGE_UPDATE: "agy://usage-update",
  TURN_COMPLETE: "agy://turn-complete",
  STDERR_LINE: "agy://stderr-line",
  SESSION_ERROR: "agy://session-error",
} as const;

export const PREF_KEYS = {
  AGY_BINARY_PATH: "agy_binary_path",
  SIDEBAR_OPEN: "ui_sidebar_open",
  DEFAULT_MODEL: "ui_default_model",
  DEFAULT_EFFORT: "ui_default_effort",
  DEFAULT_MODE: "ui_default_mode",
} as const;

export type ErrorCode =
  | "AGY_NOT_FOUND"
  | "AGY_NOT_AUTHENTICATED"
  | "AGY_VERSION_UNSUPPORTED"
  | "AGY_PROCESS_CRASHED"
  | "AGY_TIMEOUT"
  | "AGY_PROTOCOL_ERROR"
  | "WORKSPACE_NOT_FOUND"
  | "SESSION_NOT_FOUND"
  | "TURN_ALREADY_RUNNING"
  | "STORAGE_ERROR"
  | "INVALID_INPUT";

export interface ErrorPayload {
  code: ErrorCode;
  message: string;
  details: string | null;
}

export interface AgyHealthStatus {
  found: boolean;
  binaryPath: string | null;
  version: string | null;
  acpSupported: boolean;
  authenticated: boolean;
  errorCode: ErrorCode | null;
  errorMessage: string | null;
}

export type ExecutionMode = "default" | "accept-edits" | "auto" | "plan";
export type EffortLevel = "low" | "medium" | "high" | "extra" | "max";

export const EXECUTION_MODES: readonly ExecutionMode[] = [
  "default",
  "accept-edits",
  "plan",
  "auto",
];

export const EFFORT_LEVELS: readonly EffortLevel[] = [
  "low",
  "medium",
  "high",
  "extra",
  "max",
];

export interface Workspace {
  id: string;
  path: string;
  label: string;
  lastOpenedAt: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cacheReadTokens: number;
  totalTokens: number;
}

export interface SessionSummary {
  conversationId: string;
  workspaceId: string | null;
  title: string;
  pinned: boolean;
  updatedAt: number;
  usage: TokenUsage;
}

export type SessionStatus =
  | "idle"
  | "running"
  | "awaiting_permission"
  | "awaiting_question"
  | "error";

export interface SessionState {
  sessionId: string;
  conversationId: string;
  workspacePath: string;
  status: SessionStatus;
  model: string | null;
  effort: EffortLevel;
  mode: ExecutionMode;
  usage: TokenUsage;
}

export type ToolCallStatus =
  | "pending"
  | "running"
  | "awaiting_permission"
  | "done"
  | "denied"
  | "error";

export interface FileDiff {
  path: string;
  hunks: string;
  additions: number;
  deletions: number;
}

export interface ToolCallState {
  callId: string;
  name: string;
  status: ToolCallStatus;
  parameters: Record<string, unknown>;
  output: string | null;
  diff: FileDiff | null;
  error: string | null;
  durationMs: number | null;
}

export interface PermissionRequest {
  requestId: string;
  sessionId: string;
  toolName: string;
  summary: string;
  parameters: Record<string, unknown>;
  diff: FileDiff | null;
}

export type PermissionDecision = "allow_once" | "deny";

export interface ModelOption {
  id: string;
  label: string;
  supportsEffort: boolean;
}

export interface McpServerInfo {
  name: string;
  transportType: string;
  enabled: boolean;
  target: string;
}

export interface PluginInfo {
  name: string;
  enabled: boolean;
  version: string | null;
  source: string | null;
  components: string[];
}

export interface AgentOption {
  id: string;
  name: string;
  description: string | null;
}

export interface CliSettingsDocument {
  path: string;
  exists: boolean;
  settings: Record<string, unknown>;
}

export interface UpdateStatus {
  available: boolean;
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string | null;
  publishedAt: string | null;
}

export interface TextDeltaEvent {
  sessionId: string;
  turnId: string;
  delta: string;
  isThinking: boolean;
}

export interface ToolUpdateEvent {
  sessionId: string;
  turnId: string;
  tool: ToolCallState;
}

export interface UsageUpdateEvent {
  sessionId: string;
  usage: TokenUsage;
}

export interface TurnCompleteEvent {
  sessionId: string;
  turnId: string;
  status: "success" | "cancelled" | "error";
  durationMs: number;
}

export interface StderrLineEvent {
  sessionId: string | null;
  line: string;
  timestamp: number;
}

export interface SessionErrorEvent {
  sessionId: string;
  error: ErrorPayload;
}

export async function checkAgyHealth(
  overridePath?: string | null,
  forceRefresh = false
): Promise<AgyHealthStatus> {
  if (!isTauriRuntime()) return previewCheckHealth(overridePath);
  return invoke<AgyHealthStatus>("check_agy_health", {
    overridePath: overridePath ?? null,
    forceRefresh,
  });
}

export async function getUiPreference(key: string): Promise<string | null> {
  if (!isTauriRuntime()) return previewGetPreference(key);
  return invoke<string | null>("get_ui_preference", { key });
}

export async function setUiPreference(
  key: string,
  valueJson: string
): Promise<void> {
  if (!isTauriRuntime()) return previewSetPreference(key, valueJson);
  return invoke<void>("set_ui_preference", { key, valueJson });
}

export async function listWorkspaces(): Promise<Workspace[]> {
  if (!isTauriRuntime()) return previewListWorkspaces();
  return invoke<Workspace[]>("list_workspaces");
}

export async function addWorkspace(
  path: string,
  label?: string
): Promise<Workspace> {
  if (!isTauriRuntime()) return previewAddWorkspace(path, label);
  return invoke<Workspace>("add_workspace", { path, label: label ?? null });
}

export async function removeWorkspace(workspaceId: string): Promise<void> {
  if (!isTauriRuntime()) return previewRemoveWorkspace(workspaceId);
  return invoke<void>("remove_workspace", { workspaceId });
}

export async function listSessions(
  workspaceId?: string
): Promise<SessionSummary[]> {
  if (!isTauriRuntime()) return previewListSessions(workspaceId);
  return invoke<SessionSummary[]>("list_sessions", {
    workspaceId: workspaceId ?? null,
  });
}

export async function startSession(input: {
  workspacePath: string;
  conversationId?: string;
  model?: string;
  effort?: EffortLevel;
  mode?: ExecutionMode;
}): Promise<SessionState> {
  if (!isTauriRuntime()) return previewStartSession(input);
  return invoke<SessionState>("start_session", {
    workspacePath: input.workspacePath,
    conversationId: input.conversationId ?? null,
    model: input.model ?? null,
    effort: input.effort ?? null,
    mode: input.mode ?? null,
  });
}

export async function closeSession(sessionId: string): Promise<void> {
  if (!isTauriRuntime()) return previewCloseSession();
  return invoke<void>("close_session", { sessionId });
}

export async function sendPrompt(input: {
  sessionId: string;
  text: string;
  attachments?: string[];
}): Promise<void> {
  if (!isTauriRuntime()) return previewSendPrompt(input);
  return invoke<void>("send_prompt", {
    sessionId: input.sessionId,
    text: input.text,
    attachments: input.attachments ?? null,
  });
}

export async function cancelTurn(sessionId: string): Promise<void> {
  if (!isTauriRuntime()) return previewCancelTurn(sessionId);
  return invoke<void>("cancel_turn", { sessionId });
}

export async function respondPermission(input: {
  sessionId: string;
  requestId: string;
  decision: PermissionDecision;
}): Promise<void> {
  if (!isTauriRuntime()) return previewRespondPermission(input);
  return invoke<void>("respond_permission", input);
}

export async function updateSessionOptions(input: {
  sessionId: string;
  model?: string;
  effort?: EffortLevel;
  mode?: ExecutionMode;
}): Promise<SessionState> {
  if (!isTauriRuntime()) return previewUpdateOptions(input);
  return invoke<SessionState>("update_session_options", {
    sessionId: input.sessionId,
    model: input.model ?? null,
    effort: input.effort ?? null,
    mode: input.mode ?? null,
  });
}

export async function listModels(): Promise<ModelOption[]> {
  if (!isTauriRuntime()) return previewListModels();
  return invoke<ModelOption[]>("list_models");
}

export async function renameSession(
  conversationId: string,
  title: string
): Promise<SessionSummary> {
  if (!isTauriRuntime()) return previewRenameSession(conversationId, title);
  return invoke<SessionSummary>("rename_session", { conversationId, title });
}

export async function deleteSession(conversationId: string): Promise<void> {
  if (!isTauriRuntime()) return previewDeleteSession(conversationId);
  return invoke<void>("delete_session", { conversationId });
}

export async function pinSession(
  conversationId: string,
  pinned: boolean
): Promise<SessionSummary> {
  if (!isTauriRuntime()) {
    return {
      conversationId,
      workspaceId: null,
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
  }
  return invoke<SessionSummary>("pin_session", { conversationId, pinned });
}

export async function listMcpServers(): Promise<McpServerInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<McpServerInfo[]>("list_mcp_servers");
}

export async function toggleMcpServer(
  name: string,
  enabled: boolean
): Promise<McpServerInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<McpServerInfo[]>("toggle_mcp_server", { name, enabled });
}

export async function listPlugins(): Promise<PluginInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<PluginInfo[]>("list_plugins");
}

export async function togglePlugin(
  name: string,
  enabled: boolean
): Promise<PluginInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<PluginInfo[]>("toggle_plugin", { name, enabled });
}

export async function listAgents(): Promise<AgentOption[]> {
  if (!isTauriRuntime()) return [];
  return invoke<AgentOption[]>("list_agents");
}

export async function readCliSettings(): Promise<CliSettingsDocument> {
  if (!isTauriRuntime()) {
    return { path: "~/.gemini/antigravity-cli/settings.json", exists: false, settings: {} };
  }
  return invoke<CliSettingsDocument>("read_cli_settings");
}

export async function updateCliSettings(
  patch: Record<string, unknown>
): Promise<CliSettingsDocument> {
  if (!isTauriRuntime()) {
    return { path: "~/.gemini/antigravity-cli/settings.json", exists: true, settings: patch };
  }
  return invoke<CliSettingsDocument>("update_cli_settings", { patch });
}

export async function subscribeCoreEvents(
  handlers: CoreEventHandlers
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return subscribePreviewEvents(handlers);
  }

  const unlisteners: UnlistenFn[] = [];
  if (handlers.onSessionState) {
    const fn = handlers.onSessionState;
    unlisteners.push(
      await listen<SessionState>(AGY_EVENTS.SESSION_STATE, (e) => fn(e.payload))
    );
  }
  if (handlers.onTextDelta) {
    const fn = handlers.onTextDelta;
    unlisteners.push(
      await listen<TextDeltaEvent>(AGY_EVENTS.TEXT_DELTA, (e) => fn(e.payload))
    );
  }
  if (handlers.onToolUpdate) {
    const fn = handlers.onToolUpdate;
    unlisteners.push(
      await listen<ToolUpdateEvent>(AGY_EVENTS.TOOL_UPDATE, (e) => fn(e.payload))
    );
  }
  if (handlers.onPermissionRequest) {
    const fn = handlers.onPermissionRequest;
    unlisteners.push(
      await listen<PermissionRequest>(AGY_EVENTS.PERMISSION_REQUEST, (e) =>
        fn(e.payload)
      )
    );
  }
  if (handlers.onUsageUpdate) {
    const fn = handlers.onUsageUpdate;
    unlisteners.push(
      await listen<UsageUpdateEvent>(AGY_EVENTS.USAGE_UPDATE, (e) =>
        fn(e.payload)
      )
    );
  }
  if (handlers.onTurnComplete) {
    const fn = handlers.onTurnComplete;
    unlisteners.push(
      await listen<TurnCompleteEvent>(AGY_EVENTS.TURN_COMPLETE, (e) =>
        fn(e.payload)
      )
    );
  }
  if (handlers.onStderrLine) {
    const fn = handlers.onStderrLine;
    unlisteners.push(
      await listen<StderrLineEvent>(AGY_EVENTS.STDERR_LINE, (e) => fn(e.payload))
    );
  }
  if (handlers.onSessionError) {
    const fn = handlers.onSessionError;
    unlisteners.push(
      await listen<SessionErrorEvent>(AGY_EVENTS.SESSION_ERROR, (e) =>
        fn(e.payload)
      )
    );
  }

  return () => {
    for (const unlisten of unlisteners) {
      unlisten();
    }
  };
}

export function formatAgySummary(status: AgyHealthStatus): string {
  if (!status.found) {
    return "agy binary not found";
  }
  const version = status.version ?? "unknown version";
  return status.authenticated
    ? `agy ${version} (ready)`
    : `agy ${version} (auth required)`;
}

export function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}
