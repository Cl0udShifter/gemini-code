import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "./desktop";
import {
  previewAddWorkspace,
  previewAskBtw,
  previewCancelTurn,
  previewCheckHealth,
  previewCloseSession,
  previewDeleteSession,
  previewForkSession,
  previewGetCustomizationsOverview,
  previewGetNotificationPreferences,
  previewGetPaneLayout,
  previewGetPendingElicitations,
  previewGetPermissionSandboxOverview,
  previewGetPreference,
  previewGetSessionChangedFiles,
  previewGetSessionHistory,
  previewInspectMediaAttachment,
  previewListActiveSessions,
  previewListAgents,
  previewListMcpServers,
  previewListModels,
  previewListPlugins,
  previewListSessions,
  previewListSlashCommands,
  previewListWorkspaceDir,
  previewListWorkspaceRules,
  previewListWorkspaces,
  previewPinSession,
  previewReadCliSettings,
  previewReadCustomizationFile,
  previewReadTextFile,
  previewReadWorkspaceFile,
  previewRemoveWorkspace,
  previewRenameSession,
  previewRespondElicitation,
  previewRespondPermission,
  previewSavePaneLayout,
  previewSearchMentions,
  previewSearchWorkspaceFiles,
  previewSendPrompt,
  previewSendTestNotification,
  previewSetNotificationPreferences,
  previewSetPreference,
  previewStartSession,
  previewToggleMcpServer,
  previewTogglePlugin,
  previewUpdateCliSettings,
  previewUpdateOptions,
  previewUpdatePermissionSandboxSettings,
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
  CONTEXT_UPDATE: "agy://context-update",
  SESSION_HISTORY: "agy://session-history",
  SESSION_TITLE_UPDATED: "agy://session-title-updated",
  FILES_CHANGED: "agy://files-changed",
  AVAILABLE_COMMANDS: "agy://available-commands",
  ELICITATION_REQUEST: "agy://elicitation-request",
} as const;

export const PREF_KEYS = {
  AGY_BINARY_PATH: "agy_binary_path",
  SIDEBAR_OPEN: "ui_sidebar_open",
  DEFAULT_MODEL: "ui_default_model",
  DEFAULT_EFFORT: "ui_default_effort",
  DEFAULT_MODE: "ui_default_mode",
  NOTIFICATION_PREFERENCES: "ui_notification_preferences",
  PANE_LAYOUT: "ui_pane_layout",
  DIFF_VIEW_MODE: "ui_diff_view_mode",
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
  | "awaiting_input"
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

export type ModelFamily = "gemini" | "claude" | "gpt" | "other";

export interface QuotaBucket {
  id: string;
  name: string;
  description: string;
  window: "weekly" | "5h" | string;
  remainingFraction: number;
  resetTime: string | null;
}

export interface QuotaGroup {
  name: string;
  description: string;
  buckets: QuotaBucket[];
}

export interface AccountQuotaSnapshot {
  description: string | null;
  groups: QuotaGroup[];
  fetchedAt: number;
  stale: boolean;
}

export interface LocalFamilyUsage {
  family: ModelFamily;
  turns5h: number;
  usage5h: TokenUsage;
  turnsWeekly: number;
  usageWeekly: TokenUsage;
}

export interface ModelUsageOverview {
  quota: AccountQuotaSnapshot | null;
  quotaError: ErrorPayload | null;
  localByFamily: LocalFamilyUsage[];
  generatedAt: number;
}

export type ContextAlertLevel = "normal" | "warning" | "critical";

export interface SessionContextStatus {
  sessionId: string;
  usedTokens: number;
  maxTokens: number;
  remainingTokens: number;
  fillRatio: number;
  level: ContextAlertLevel;
  shouldCompact: boolean;
  estimatedLimit: boolean;
  compactionCount: number;
}

export interface UpdateStatus {
  available: boolean;
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string | null;
  publishedAt: string | null;
}

export interface NotificationPreferences {
  enabled: boolean;
  notifyOnPermission: boolean;
  notifyOnLongTurn: boolean;
  longTurnThresholdMs: number;
}

export type LayoutPreset = "1x1" | "2x1" | "3x1" | "2x2";

export type PaneContent =
  | {
      kind: "chat";
      workspacePath: string | null;
      conversationId: string | null;
    }
  | {
      kind: "file";
      workspacePath: string | null;
      filePath: string;
      line: number | null;
    }
  | {
      kind: "diff";
      workspacePath: string | null;
      filePath: string;
      title: string | null;
    }
  | {
      kind: "preview";
      workspacePath: string | null;
      filePath: string;
      title: string | null;
    };

export interface PaneDescriptor {
  id: string;
  content: PaneContent;
}

export interface MultiPaneLayout {
  preset: LayoutPreset;
  activePaneId: string;
  panes: PaneDescriptor[];
  colRatios: number[];
  rowRatios: number[];
}

export interface WorkspaceDirEntry {
  name: string;
  relativePath: string;
  isDir: boolean;
  sizeBytes: number | null;
  extension: string | null;
  hidden: boolean;
}

export interface WorkspaceFileMatch {
  relativePath: string;
  name: string;
  extension: string | null;
  score: number;
}

export type WorkspaceFileKind = "text" | "markdown" | "json" | "image" | "binary";

export interface WorkspaceFileContent {
  workspacePath: string;
  relativePath: string;
  absolutePath: string;
  name: string;
  extension: string | null;
  kind: WorkspaceFileKind;
  language: string;
  mimeType: string;
  sizeBytes: number;
  lineCount: number | null;
  truncated: boolean;
  textContent: string | null;
  dataBase64: string | null;
  requestedLine: number | null;
}

export type MentionKind = "file" | "folder" | "session" | "mcp" | "rule";

export interface MentionCandidate {
  kind: MentionKind;
  id: string;
  label: string;
  detail: string | null;
  insertText: string;
  score: number;
}

export interface WorkspaceRuleInfo {
  id: string;
  name: string;
  scope: "workspace" | "global" | string;
  path: string;
  relativePath: string | null;
}

export interface PromptMention {
  kind: MentionKind;
  target: string;
  label?: string | null;
}

export type SlashCommandSource = "builtin" | "acp";
export type SlashCommandExecution = "core_action" | "prompt_passthrough";

export interface SlashCommandInfo {
  name: string;
  command: string;
  description: string;
  shortcut: string | null;
  argumentHint: string | null;
  source: SlashCommandSource;
  execution: SlashCommandExecution;
}

export interface AvailableCommandsEvent {
  sessionId: string;
  commands: SlashCommandInfo[];
}

export interface BtwResponse {
  sessionId: string;
  question: string;
  answer: string;
  durationMs: number;
  usage: TokenUsage | null;
}

export type ElicitationAction = "accept" | "decline" | "cancel";

export type ElicitationFieldKind =
  | "single_select"
  | "multi_select"
  | "text"
  | "boolean"
  | "number";

export interface ElicitationOption {
  value: string;
  label: string;
  description: string | null;
}

export interface ElicitationField {
  name: string;
  label: string;
  description: string | null;
  kind: ElicitationFieldKind;
  required: boolean;
  options: ElicitationOption[];
  otherFieldName: string | null;
  otherLabel: string | null;
  defaultValue: unknown;
}

export interface ElicitationRequest {
  requestId: string;
  sessionId: string;
  toolCallId: string | null;
  mode: string;
  message: string;
  fields: ElicitationField[];
  rawSchema: unknown;
}

export type CustomizationScope = "workspace" | "global" | "plugin" | "builtin";

export interface SkillInfo {
  id: string;
  name: string;
  description: string;
  scope: CustomizationScope;
  source: string;
  path: string;
  relativePath: string | null;
  sizeBytes: number;
  hasScripts: boolean;
  hasReferences: boolean;
  hasExamples: boolean;
}

export interface RuleInfo {
  id: string;
  name: string;
  description: string | null;
  trigger: string | null;
  globs: string[];
  scope: CustomizationScope;
  source: string;
  path: string;
  relativePath: string | null;
  sizeBytes: number;
}

export interface HookHandlerInfo {
  handlerType: string;
  command: string;
  timeoutSecs: number | null;
}

export interface HookEventGroup {
  event: string;
  matcher: string | null;
  handlers: HookHandlerInfo[];
}

export interface HookInfo {
  id: string;
  name: string;
  enabled: boolean;
  scope: CustomizationScope;
  source: string;
  path: string;
  relativePath: string | null;
  events: HookEventGroup[];
}

export interface CustomizationsOverview {
  workspacePath: string | null;
  skills: SkillInfo[];
  rules: RuleInfo[];
  hooks: HookInfo[];
}

export interface CustomizationFileContent {
  path: string;
  name: string;
  language: string;
  sizeBytes: number;
  truncated: boolean;
  content: string;
}

export type ToolPermissionMode =
  | "request-review"
  | "proceed-in-sandbox"
  | "strict"
  | "always-proceed";

export type PermissionSandboxScope = "global" | "workspace";

export interface PermissionRuleLists {
  allow: string[];
  ask: string[];
  deny: string[];
}

export interface PermissionSandboxSettings {
  toolPermission: ToolPermissionMode | null;
  enableTerminalSandbox: boolean | null;
  allowNonWorkspaceAccess: boolean | null;
  permissions: PermissionRuleLists;
}

export interface ScopedPermissionSandboxDocument {
  scope: PermissionSandboxScope;
  path: string;
  exists: boolean;
  settings: PermissionSandboxSettings;
}

export interface EffectivePermissionSandbox {
  toolPermission: ToolPermissionMode;
  enableTerminalSandbox: boolean;
  allowNonWorkspaceAccess: boolean;
  permissions: PermissionRuleLists;
}

export interface PermissionSandboxOverview {
  workspacePath: string | null;
  global: ScopedPermissionSandboxDocument;
  workspace: ScopedPermissionSandboxDocument | null;
  effective: EffectivePermissionSandbox;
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

export type MediaAttachmentKind = "image" | "resource";

export interface PromptMediaAttachment {
  name: string;
  mimeType?: string | null;
  path?: string | null;
  dataBase64?: string | null;
}

export interface InspectedMediaAttachment {
  kind: MediaAttachmentKind;
  name: string;
  path: string;
  mimeType: string;
  sizeBytes: number;
  previewBase64: string | null;
}

export interface HistoryAttachment {
  kind: MediaAttachmentKind;
  name: string;
  mimeType: string;
  path: string | null;
}

export type HistoryItem =
  | { kind: "user"; text: string; attachments?: HistoryAttachment[] }
  | { kind: "assistant"; text: string }
  | { kind: "thinking"; text: string }
  | { kind: "tool"; tool: ToolCallState };

export interface SessionHistoryEvent {
  sessionId: string;
  conversationId: string;
  items: HistoryItem[];
}

export interface SessionTitleUpdatedEvent {
  sessionId: string;
  conversationId: string;
  title: string;
  autoGenerated: boolean;
}

export type ChangedFileStatus = "created" | "modified" | "deleted";
export type DiffViewMode = "unified" | "side_by_side";

export interface SessionChangedFile {
  path: string;
  status: ChangedFileStatus;
  additions: number;
  deletions: number;
  hunks: string;
  originalText: string | null;
  modifiedText: string | null;
  editCount: number;
  lastCallId: string;
}

export interface SessionFilesChangedEvent {
  sessionId: string;
  files: SessionChangedFile[];
  totalAdditions: number;
  totalDeletions: number;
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
  mentions?: PromptMention[];
  media?: PromptMediaAttachment[];
}): Promise<void> {
  if (!isTauriRuntime()) return previewSendPrompt(input);
  return invoke<void>("send_prompt", {
    sessionId: input.sessionId,
    text: input.text,
    attachments: input.attachments ?? null,
    mentions: input.mentions ?? null,
    media: input.media ?? null,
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

export async function respondElicitation(input: {
  sessionId: string;
  requestId: string;
  action: ElicitationAction;
  content?: Record<string, unknown> | null;
}): Promise<void> {
  if (!isTauriRuntime()) return previewRespondElicitation(input);
  return invoke<void>("respond_elicitation", {
    sessionId: input.sessionId,
    requestId: input.requestId,
    action: input.action,
    content: input.content ?? null,
  });
}

export async function getPendingElicitations(
  sessionId: string
): Promise<ElicitationRequest[]> {
  if (!isTauriRuntime()) return previewGetPendingElicitations(sessionId);
  return invoke<ElicitationRequest[]>("get_pending_elicitations", { sessionId });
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

export async function listModels(forceRefresh = false): Promise<ModelOption[]> {
  if (!isTauriRuntime()) return previewListModels();
  return invoke<ModelOption[]>("list_models", { forceRefresh });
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
  if (!isTauriRuntime()) return previewPinSession(conversationId, pinned);
  return invoke<SessionSummary>("pin_session", { conversationId, pinned });
}

export async function listMcpServers(): Promise<McpServerInfo[]> {
  if (!isTauriRuntime()) return previewListMcpServers();
  return invoke<McpServerInfo[]>("list_mcp_servers");
}

export async function toggleMcpServer(
  name: string,
  enabled: boolean
): Promise<McpServerInfo[]> {
  if (!isTauriRuntime()) return previewToggleMcpServer(name, enabled);
  return invoke<McpServerInfo[]>("toggle_mcp_server", { name, enabled });
}

export async function listPlugins(): Promise<PluginInfo[]> {
  if (!isTauriRuntime()) return previewListPlugins();
  return invoke<PluginInfo[]>("list_plugins");
}

export async function togglePlugin(
  name: string,
  enabled: boolean
): Promise<PluginInfo[]> {
  if (!isTauriRuntime()) return previewTogglePlugin(name, enabled);
  return invoke<PluginInfo[]>("toggle_plugin", { name, enabled });
}

export async function listAgents(): Promise<AgentOption[]> {
  if (!isTauriRuntime()) return previewListAgents();
  return invoke<AgentOption[]>("list_agents");
}

export async function readCliSettings(): Promise<CliSettingsDocument> {
  if (!isTauriRuntime()) return previewReadCliSettings();
  return invoke<CliSettingsDocument>("read_cli_settings");
}

export async function updateCliSettings(
  patch: Record<string, unknown>
): Promise<CliSettingsDocument> {
  if (!isTauriRuntime()) return previewUpdateCliSettings(patch);
  return invoke<CliSettingsDocument>("update_cli_settings", { patch });
}

export async function getModelUsageOverview(
  forceRefresh = false
): Promise<ModelUsageOverview> {
  if (!isTauriRuntime()) {
    const now = Date.now();
    return {
      quota: {
        description: "Within each group, models share a weekly limit and a 5-hour limit.",
        groups: [
          {
            name: "Gemini Models",
            description: "Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen",
            buckets: [
              {
                id: "gemini-weekly",
                name: "Weekly Limit Remaining",
                description: "Refreshes in 6 days",
                window: "weekly",
                remainingFraction: 0.66,
                resetTime: new Date(now + 6 * 86_400_000).toISOString(),
              },
              {
                id: "gemini-5h",
                name: "Five Hour Limit Remaining",
                description: "Refreshes in 2 hours",
                window: "5h",
                remainingFraction: 0.22,
                resetTime: new Date(now + 2 * 3_600_000).toISOString(),
              },
            ],
          },
          {
            name: "Claude and GPT models",
            description: "Claude Opus 5.5, Claude Sonnet 5.5",
            buckets: [
              {
                id: "3p-weekly",
                name: "Weekly Limit Remaining",
                description: "Refreshes in 6 days",
                window: "weekly",
                remainingFraction: 0.96,
                resetTime: new Date(now + 6 * 86_400_000).toISOString(),
              },
              {
                id: "3p-5h",
                name: "Five Hour Limit Remaining",
                description: "Refreshes in 2 hours",
                window: "5h",
                remainingFraction: 0.91,
                resetTime: new Date(now + 2 * 3_600_000).toISOString(),
              },
            ],
          },
        ],
        fetchedAt: now,
        stale: false,
      },
      quotaError: null,
      localByFamily: [
        {
          family: "gemini",
          turns5h: 4,
          usage5h: {
            inputTokens: 12_400,
            outputTokens: 2_300,
            thinkingTokens: 1_800,
            cacheReadTokens: 8_100,
            totalTokens: 16_500,
          },
          turnsWeekly: 18,
          usageWeekly: {
            inputTokens: 64_200,
            outputTokens: 11_400,
            thinkingTokens: 7_900,
            cacheReadTokens: 39_000,
            totalTokens: 83_500,
          },
        },
        {
          family: "claude",
          turns5h: 1,
          usage5h: {
            inputTokens: 3_100,
            outputTokens: 720,
            thinkingTokens: 0,
            cacheReadTokens: 1_200,
            totalTokens: 3_820,
          },
          turnsWeekly: 3,
          usageWeekly: {
            inputTokens: 9_800,
            outputTokens: 2_400,
            thinkingTokens: 0,
            cacheReadTokens: 4_100,
            totalTokens: 12_200,
          },
        },
        {
          family: "gpt",
          turns5h: 0,
          usage5h: {
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
            cacheReadTokens: 0,
            totalTokens: 0,
          },
          turnsWeekly: 0,
          usageWeekly: {
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
            cacheReadTokens: 0,
            totalTokens: 0,
          },
        },
      ],
      generatedAt: now,
    };
  }
  return invoke<ModelUsageOverview>("get_model_usage_overview", { forceRefresh });
}

export async function getSessionContext(
  sessionId: string
): Promise<SessionContextStatus> {
  if (!isTauriRuntime()) {
    const scenario =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("preview")
        : null;
    if (scenario === "context-warning") {
      return {
        sessionId,
        usedTokens: 820_000,
        maxTokens: 1_000_000,
        remainingTokens: 180_000,
        fillRatio: 0.82,
        level: "warning",
        shouldCompact: true,
        estimatedLimit: true,
        compactionCount: 1,
      };
    }
    if (scenario === "context-critical") {
      return {
        sessionId,
        usedTokens: 188_000,
        maxTokens: 200_000,
        remainingTokens: 12_000,
        fillRatio: 0.94,
        level: "critical",
        shouldCompact: true,
        estimatedLimit: false,
        compactionCount: 2,
      };
    }
    return {
      sessionId,
      usedTokens: 5432,
      maxTokens: 1_000_000,
      remainingTokens: 994_568,
      fillRatio: 0.005432,
      level: "normal",
      shouldCompact: false,
      estimatedLimit: true,
      compactionCount: 0,
    };
  }
  return invoke<SessionContextStatus>("get_session_context", { sessionId });
}

export async function getSessionHistory(
  sessionId: string
): Promise<HistoryItem[]> {
  if (!isTauriRuntime()) {
    return previewGetSessionHistory(sessionId);
  }
  return invoke<HistoryItem[]>("get_session_history", { sessionId });
}

export async function getSessionChangedFiles(
  sessionId: string
): Promise<SessionFilesChangedEvent> {
  if (!isTauriRuntime()) {
    return previewGetSessionChangedFiles(sessionId);
  }
  return invoke<SessionFilesChangedEvent>("get_session_changed_files", {
    sessionId,
  });
}

export async function compactSession(input: {
  sessionId: string;
  instructions?: string;
}): Promise<void> {
  if (!isTauriRuntime()) {
    const prompt = input.instructions?.trim()
      ? `/compact ${input.instructions.trim()}`
      : "/compact";
    return previewSendPrompt({ sessionId: input.sessionId, text: prompt });
  }
  return invoke<void>("compact_session", {
    sessionId: input.sessionId,
    instructions: input.instructions ?? null,
  });
}

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  if (!isTauriRuntime()) return previewGetNotificationPreferences();
  return invoke<NotificationPreferences>("get_notification_preferences");
}

export async function setNotificationPreferences(
  preferences: NotificationPreferences
): Promise<NotificationPreferences> {
  if (!isTauriRuntime()) return previewSetNotificationPreferences(preferences);
  return invoke<NotificationPreferences>("set_notification_preferences", {
    preferences,
  });
}

export async function sendTestNotification(): Promise<void> {
  if (!isTauriRuntime()) return previewSendTestNotification();
  return invoke<void>("send_test_notification");
}

export async function listActiveSessions(): Promise<SessionState[]> {
  if (!isTauriRuntime()) return previewListActiveSessions();
  return invoke<SessionState[]>("list_active_sessions");
}

export async function getPaneLayout(): Promise<MultiPaneLayout> {
  if (!isTauriRuntime()) return previewGetPaneLayout();
  return invoke<MultiPaneLayout>("get_pane_layout");
}

export async function savePaneLayout(
  layout: MultiPaneLayout
): Promise<MultiPaneLayout> {
  if (!isTauriRuntime()) return previewSavePaneLayout(layout);
  return invoke<MultiPaneLayout>("save_pane_layout", { layout });
}

export async function readTextFile(path: string): Promise<string> {
  if (!isTauriRuntime()) return previewReadTextFile(path);
  return invoke<string>("read_text_file", { path });
}

export async function listWorkspaceDir(
  workspacePath: string,
  relativePath?: string | null
): Promise<WorkspaceDirEntry[]> {
  if (!isTauriRuntime()) return previewListWorkspaceDir(workspacePath, relativePath);
  return invoke<WorkspaceDirEntry[]>("list_workspace_dir", {
    workspacePath,
    relativePath: relativePath ?? null,
  });
}

export async function searchWorkspaceFiles(
  workspacePath: string,
  query: string,
  limit?: number
): Promise<WorkspaceFileMatch[]> {
  if (!isTauriRuntime()) return previewSearchWorkspaceFiles(workspacePath, query, limit);
  return invoke<WorkspaceFileMatch[]>("search_workspace_files", {
    workspacePath,
    query,
    limit: limit ?? null,
  });
}

export async function readWorkspaceFile(
  workspacePath: string,
  filePath: string
): Promise<WorkspaceFileContent> {
  if (!isTauriRuntime()) return previewReadWorkspaceFile(workspacePath, filePath);
  return invoke<WorkspaceFileContent>("read_workspace_file", {
    workspacePath,
    filePath,
  });
}

export async function listWorkspaceRules(
  workspacePath: string
): Promise<WorkspaceRuleInfo[]> {
  if (!isTauriRuntime()) return previewListWorkspaceRules(workspacePath);
  return invoke<WorkspaceRuleInfo[]>("list_workspace_rules", { workspacePath });
}

export async function searchMentions(input: {
  workspacePath: string;
  query: string;
  kinds?: MentionKind[];
  limit?: number;
}): Promise<MentionCandidate[]> {
  if (!isTauriRuntime()) return previewSearchMentions(input);
  return invoke<MentionCandidate[]>("search_mentions", {
    workspacePath: input.workspacePath,
    query: input.query,
    kinds: input.kinds ?? null,
    limit: input.limit ?? null,
  });
}

export async function listSlashCommands(
  sessionId?: string | null
): Promise<SlashCommandInfo[]> {
  if (!isTauriRuntime()) return previewListSlashCommands();
  return invoke<SlashCommandInfo[]>("list_slash_commands", {
    sessionId: sessionId ?? null,
  });
}

export async function forkSession(input: {
  sessionId: string;
  title?: string;
}): Promise<SessionState> {
  if (!isTauriRuntime()) return previewForkSession(input.sessionId);
  return invoke<SessionState>("fork_session", {
    sessionId: input.sessionId,
    title: input.title ?? null,
  });
}

export async function askBtw(input: {
  sessionId: string;
  question: string;
}): Promise<BtwResponse> {
  if (!isTauriRuntime()) return previewAskBtw(input.sessionId, input.question);
  return invoke<BtwResponse>("ask_btw", {
    sessionId: input.sessionId,
    question: input.question,
  });
}

export async function inspectMediaAttachment(
  path: string
): Promise<InspectedMediaAttachment> {
  if (!isTauriRuntime()) return previewInspectMediaAttachment(path);
  return invoke<InspectedMediaAttachment>("inspect_media_attachment", { path });
}

export async function getCustomizationsOverview(
  workspacePath?: string | null
): Promise<CustomizationsOverview> {
  if (!isTauriRuntime()) return previewGetCustomizationsOverview(workspacePath);
  return invoke<CustomizationsOverview>("get_customizations_overview", {
    workspacePath: workspacePath ?? null,
  });
}

export async function readCustomizationFile(
  path: string,
  workspacePath?: string | null
): Promise<CustomizationFileContent> {
  if (!isTauriRuntime()) return previewReadCustomizationFile(path);
  return invoke<CustomizationFileContent>("read_customization_file", {
    path,
    workspacePath: workspacePath ?? null,
  });
}

export async function getPermissionSandboxOverview(
  workspacePath?: string | null
): Promise<PermissionSandboxOverview> {
  if (!isTauriRuntime()) return previewGetPermissionSandboxOverview(workspacePath);
  return invoke<PermissionSandboxOverview>("get_permission_sandbox_overview", {
    workspacePath: workspacePath ?? null,
  });
}

export async function updatePermissionSandboxSettings(input: {
  scope: PermissionSandboxScope;
  workspacePath?: string | null;
  settings: PermissionSandboxSettings;
}): Promise<PermissionSandboxOverview> {
  if (!isTauriRuntime()) return previewUpdatePermissionSandboxSettings(input);
  return invoke<PermissionSandboxOverview>("update_permission_sandbox_settings", {
    scope: input.scope,
    workspacePath: input.workspacePath ?? null,
    settings: input.settings,
  });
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
  if (handlers.onContextUpdate) {
    const fn = handlers.onContextUpdate;
    unlisteners.push(
      await listen<SessionContextStatus>(AGY_EVENTS.CONTEXT_UPDATE, (e) =>
        fn(e.payload)
      )
    );
  }
  if (handlers.onSessionHistory) {
    const fn = handlers.onSessionHistory;
    unlisteners.push(
      await listen<SessionHistoryEvent>(AGY_EVENTS.SESSION_HISTORY, (e) =>
        fn(e.payload)
      )
    );
  }
  if (handlers.onSessionTitleUpdated) {
    const fn = handlers.onSessionTitleUpdated;
    unlisteners.push(
      await listen<SessionTitleUpdatedEvent>(
        AGY_EVENTS.SESSION_TITLE_UPDATED,
        (e) => fn(e.payload)
      )
    );
  }
  if (handlers.onFilesChanged) {
    const fn = handlers.onFilesChanged;
    unlisteners.push(
      await listen<SessionFilesChangedEvent>(AGY_EVENTS.FILES_CHANGED, (e) =>
        fn(e.payload)
      )
    );
  }
  if (handlers.onAvailableCommands) {
    const fn = handlers.onAvailableCommands;
    unlisteners.push(
      await listen<AvailableCommandsEvent>(AGY_EVENTS.AVAILABLE_COMMANDS, (e) =>
        fn(e.payload)
      )
    );
  }
  if (handlers.onElicitationRequest) {
    const fn = handlers.onElicitationRequest;
    unlisteners.push(
      await listen<ElicitationRequest>(AGY_EVENTS.ELICITATION_REQUEST, (e) =>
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
