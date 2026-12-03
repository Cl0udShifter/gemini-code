import { invoke } from "@tauri-apps/api/core";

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

export async function checkAgyHealth(
  overridePath?: string | null
): Promise<AgyHealthStatus> {
  return invoke<AgyHealthStatus>("check_agy_health", {
    overridePath: overridePath ?? null,
  });
}

export async function getUiPreference(key: string): Promise<string | null> {
  return invoke<string | null>("get_ui_preference", { key });
}

export async function setUiPreference(
  key: string,
  valueJson: string
): Promise<void> {
  return invoke<void>("set_ui_preference", { key, valueJson });
}

export async function listWorkspaces(): Promise<Workspace[]> {
  return invoke<Workspace[]>("list_workspaces");
}

export async function addWorkspace(
  path: string,
  label?: string
): Promise<Workspace> {
  return invoke<Workspace>("add_workspace", { path, label: label ?? null });
}

export async function removeWorkspace(workspaceId: string): Promise<void> {
  return invoke<void>("remove_workspace", { workspaceId });
}

export async function listSessions(
  workspaceId?: string
): Promise<SessionSummary[]> {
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
  return invoke<SessionState>("start_session", {
    workspacePath: input.workspacePath,
    conversationId: input.conversationId ?? null,
    model: input.model ?? null,
    effort: input.effort ?? null,
    mode: input.mode ?? null,
  });
}

export async function closeSession(sessionId: string): Promise<void> {
  return invoke<void>("close_session", { sessionId });
}

export async function sendPrompt(input: {
  sessionId: string;
  text: string;
  attachments?: string[];
}): Promise<void> {
  return invoke<void>("send_prompt", {
    sessionId: input.sessionId,
    text: input.text,
    attachments: input.attachments ?? null,
  });
}

export async function cancelTurn(sessionId: string): Promise<void> {
  return invoke<void>("cancel_turn", { sessionId });
}

export async function respondPermission(input: {
  sessionId: string;
  requestId: string;
  decision: PermissionDecision;
}): Promise<void> {
  return invoke<void>("respond_permission", input);
}

export async function updateSessionOptions(input: {
  sessionId: string;
  model?: string;
  effort?: EffortLevel;
  mode?: ExecutionMode;
}): Promise<SessionState> {
  return invoke<SessionState>("update_session_options", {
    sessionId: input.sessionId,
    model: input.model ?? null,
    effort: input.effort ?? null,
    mode: input.mode ?? null,
  });
}

export async function listModels(): Promise<ModelOption[]> {
  return invoke<ModelOption[]>("list_models");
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
