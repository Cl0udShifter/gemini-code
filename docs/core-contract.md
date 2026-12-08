# Core Contract: Gemini Code

This document defines the authoritative boundary between the Rust Core (`src-tauri/src/`) and the React UI (`src/`), as well as how the Core interacts with the official Antigravity CLI (`agy`).

## 1. Architectural Invariants

1. **Hidden execution only**: Every `agy` subprocess on Windows MUST be spawned with `CREATE_NO_WINDOW` (`0x0800_0000`), redirected `stdin`/`stdout`/`stderr` pipes, and no taskbar window.
2. **Official `agy` only**: Authentication, model routing, tool execution, and conversation persistence belong exclusively to the local `agy` binary. Gemini Code never reads, extracts, or stores OAuth tokens and never calls model APIs directly.
3. **100% human-in-the-loop**: Every prompt turn, steering message, cancellation, and tool permission decision (`allow` / `deny`) is explicitly triggered by the user. Never pass `--dangerously-skip-permissions` and never run autonomous background loops.
4. **Source of truth split**:
   - `agy` owns conversation history, tool execution, auth keyring, and `~/.gemini/antigravity-cli/settings.json`.
   - Gemini Code SQLite (`%APPDATA%/com.cl0udshifter.gemini-code/app.db`) owns UI metadata only: known workspaces, pinned sessions, custom labels, cached token totals, and UI preferences (including optional custom `agy` binary path).

## 2. `agy` Transport Strategy (Hybrid)

- **Primary (Interactive Session)**: Persistent hidden `agy acp` process per active workspace, communicating via Agent Client Protocol (JSON-RPC 2.0 over `stdin`/`stdout`). Handles streaming text deltas, thinking output, tool calls, inline diffs, interactive Allow/Deny permission prompts, elicitation questions, steering, cancellation, model/effort switching, and slash commands.
- **Auxiliary Subcommands**: Short-lived hidden `agy` invocations for catalog and lifecycle operations:
  - `agy --version` and `agy acp --help` (health check)
  - `agy models` (available models)
  - `agy agents` (available custom agents)
  - `agy conversations list|clean|compact` (session index management)
  - `agy mcp list|enable|disable` and `agy plugin list|enable|disable` (v0.2 panels)
- **Metrics Fallback**: When granular per-step token breakdowns (`thinking_tokens`, `cache_read_tokens`) are not emitted by an ACP event, the Core may reconcile totals from `agy` session metadata or `stream-json` result envelopes where applicable.

## 3. Core Data Models

All IPC payloads serialize as camelCase JSON.

### 3.1 Health & Environment

```ts
export interface AgyHealthStatus {
  found: boolean;
  binaryPath: string | null;
  version: string | null;
  acpSupported: boolean;
  authenticated: boolean;
  errorCode: ErrorCode | null;
  errorMessage: string | null;
}
```

### 3.2 Workspaces & Sessions

```ts
export type ExecutionMode = "default" | "accept-edits" | "auto" | "plan";
export type EffortLevel = "low" | "medium" | "high" | "extra" | "max";

export interface Workspace {
  id: string;
  path: string;
  label: string;
  lastOpenedAt: number; // Unix epoch ms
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
  updatedAt: number; // Unix epoch ms
  usage: TokenUsage;
}

export interface SessionState {
  sessionId: string;
  conversationId: string;
  workspacePath: string;
  status: "idle" | "running" | "awaiting_permission" | "awaiting_question" | "awaiting_input" | "error";
  model: string | null;
  effort: EffortLevel;
  mode: ExecutionMode;
  usage: TokenUsage;
}
```

### 3.3 Turn Items, Tool Calls, Diffs & Permissions

```ts
export type ToolCallStatus = "pending" | "running" | "awaiting_permission" | "done" | "denied" | "error";

export interface FileDiff {
  path: string;
  hunks: string; // Unified diff payload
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

export type ElicitationAction = "accept" | "decline" | "cancel";

export type ElicitationFieldKind =
  | "single_select"
  | "multi_select"
  | "text"
  | "boolean"
  | "number";

export interface ElicitationOption {
  value: string; // Choice value sent back in `content[field.name]` (e.g. `"1"`)
  label: string; // Human-readable label shown on the interactive card
  description: string | null;
}

export interface ElicitationField {
  name: string; // Property key in `requestedSchema.properties` (e.g. `"q1"`)
  label: string; // Question text / field title
  description: string | null;
  kind: ElicitationFieldKind;
  required: boolean;
  options: ElicitationOption[]; // Populated for `single_select` and `multi_select`
  otherFieldName: string | null; // Paired free-form key (e.g. `"q1_other"`) when present in schema
  otherLabel: string | null; // Paired free-form label (e.g. `"Other"`)
  defaultValue: unknown;
}

export interface ElicitationRequest {
  requestId: string;
  sessionId: string;
  toolCallId: string | null;
  mode: string; // e.g. `"form"`
  message: string;
  fields: ElicitationField[]; // Naturally ordered (`q1`, `q2`, ..., `q10`) with `*_other` paired onto its parent field
  rawSchema: unknown; // Original JSON Schema from `agy acp` `elicitation/create`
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
  remainingFraction: number; // 0.0 to 1.0
  resetTime: string | null; // ISO-8601 UTC timestamp
}

export interface QuotaGroup {
  name: string;
  description: string;
  buckets: QuotaBucket[];
}

export interface AccountQuotaSnapshot {
  description: string | null;
  groups: QuotaGroup[];
  fetchedAt: number; // Unix epoch ms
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
  generatedAt: number; // Unix epoch ms
}

export type ContextAlertLevel = "normal" | "warning" | "critical";

export interface SessionContextStatus {
  sessionId: string;
  usedTokens: number;
  maxTokens: number;
  remainingTokens: number;
  fillRatio: number; // 0.0 to 1.0
  level: ContextAlertLevel; // normal (<0.75), warning (>=0.75), critical (>=0.90)
  shouldCompact: boolean;
  estimatedLimit: boolean; // true when maxTokens came from model-family fallback (Gemini 1M, Claude/GPT 200k)
  compactionCount: number;
}

export type MediaAttachmentKind = "image" | "resource";

export interface PromptMediaAttachment {
  name: string;
  mimeType?: string | null;
  path?: string | null; // Local file path (drag-and-drop / file picker from any local folder)
  dataBase64?: string | null; // Raw base64 or `data:<mime>;base64,...` (clipboard paste `Ctrl+V`)
}

export interface InspectedMediaAttachment {
  kind: MediaAttachmentKind;
  name: string;
  path: string;
  mimeType: string;
  sizeBytes: number;
  previewBase64: string | null; // Present for raster images (png, jpeg, webp, gif <= 10 MB)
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
  hunks: string; // Unified diff payload computed from originalText -> modifiedText
  originalText: string | null; // Initial content before first edit in this session (for side-by-side diff)
  modifiedText: string | null; // Latest content after most recent edit in this session (for side-by-side diff)
  editCount: number; // Number of distinct tool calls that modified this file
  lastCallId: string;
}

export interface SessionFilesChangedEvent {
  sessionId: string;
  files: SessionChangedFile[];
  totalAdditions: number;
  totalDeletions: number;
}
```

### 3.4 In-App Updater & Desktop Notifications

```ts
export interface UpdateStatus {
  available: boolean;
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string | null;
  publishedAt: string | null;
}

export interface NotificationPreferences {
  enabled: boolean; // default: true
  notifyOnPermission: boolean; // default: true (immediate toast when main window is unfocused/minimized)
  notifyOnLongTurn: boolean; // default: true (notifies when AI finishes a task with success/error and waits for next prompt; cancelled turns never notify)
  longTurnThresholdMs: number; // default: 0 (notify on any completed turn; set > 0 to only notify long turns)
}

export type LayoutPreset = "1x1" | "2x1" | "3x1" | "2x2";

export type PaneContent =
  | { kind: "chat"; workspacePath: string | null; conversationId: string | null }
  | { kind: "file"; workspacePath: string | null; filePath: string; line: number | null }
  | { kind: "diff"; workspacePath: string | null; filePath: string; title: string | null }
  | { kind: "preview"; workspacePath: string | null; filePath: string; title: string | null };

export interface PaneDescriptor {
  id: string;
  content: PaneContent;
}

export interface MultiPaneLayout {
  preset: LayoutPreset; // default: "1x1"
  activePaneId: string;
  panes: PaneDescriptor[]; // 1..preset capacity, unique non-empty ids
  colRatios: number[]; // normalized fractions summing to 1.0 (min 0.15 per column)
  rowRatios: number[]; // normalized fractions summing to 1.0 (min 0.15 per row)
}

export interface WorkspaceDirEntry {
  name: string;
  relativePath: string; // POSIX `/` normalized path relative to workspace root
  isDir: boolean;
  sizeBytes: number | null;
  extension: string | null; // lowercase without leading dot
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
  language: string; // syntax hint (e.g. "rust", "tsx", "markdown", "json", "image")
  mimeType: string;
  sizeBytes: number;
  lineCount: number | null;
  truncated: boolean; // true when text exceeds 2 MB or image exceeds 10 MB
  textContent: string | null; // populated for text/markdown/json and <=2 MB svg
  dataBase64: string | null; // populated for <=10 MB images (compatible with CSP data: URLs)
  requestedLine: number | null; // parsed from optional `#L123` or `:123` suffix in filePath
}

export type MentionKind = "file" | "folder" | "session" | "mcp" | "rule";

export interface MentionCandidate {
  kind: MentionKind;
  id: string;
  label: string;
  detail: string | null;
  insertText: string; // token to insert into composer (e.g. "@src/App.tsx", "@mcp:context7", "@rule:AGENTS.md")
  score: number;
}

export interface WorkspaceRuleInfo {
  id: string;
  name: string;
  scope: "workspace" | "global";
  path: string;
  relativePath: string | null;
}

export interface PromptMention {
  kind: MentionKind;
  target: string; // workspace-relative/absolute path for file/folder/rule, conversationId for session, server name for mcp
  label?: string | null;
}

export type SlashCommandSource = "builtin" | "acp";
export type SlashCommandExecution = "core_action" | "prompt_passthrough";

export interface SlashCommandInfo {
  name: string; // e.g. "compact", "fork", "btw", "grill-me"
  command: string; // e.g. "/compact"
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

export type CustomizationScope = "workspace" | "global" | "plugin" | "builtin";

export interface SkillInfo {
  id: string;
  name: string;
  description: string;
  scope: CustomizationScope;
  source: string; // `"workspace"`, `"global"`, `"builtin"`, or plugin name
  path: string; // Full path to `SKILL.md`
  relativePath: string | null; // POSIX path relative to workspace when `scope === "workspace"`
  sizeBytes: number;
  hasScripts: boolean;
  hasReferences: boolean;
  hasExamples: boolean;
}

export interface RuleInfo {
  id: string;
  name: string;
  description: string | null;
  trigger: string | null; // Optional frontmatter trigger (e.g. `"always_on"`, `"model_decision"`, `"glob"`)
  globs: string[]; // Optional frontmatter glob patterns
  scope: CustomizationScope;
  source: string;
  path: string;
  relativePath: string | null;
  sizeBytes: number;
}

export interface HookHandlerInfo {
  handlerType: string; // e.g. `"command"`
  command: string;
  timeoutSecs: number | null;
}

export interface HookEventGroup {
  event: string; // e.g. `"SessionStart"`, `"PreToolUse"`, `"PostToolUse"`, `"PreInvocation"`, `"PostInvocation"`, `"Stop"`
  matcher: string | null; // Tool regex matcher for `PreToolUse` / `PostToolUse`
  handlers: HookHandlerInfo[];
}

export interface HookInfo {
  id: string; // `<path>#<hookName>`
  name: string;
  enabled: boolean; // Defaults to `true` unless `"enabled": false` in `hooks.json`
  scope: CustomizationScope;
  source: string;
  path: string; // Full path to `hooks.json`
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
  language: string; // `"markdown"`, `"json"`, `"yaml"`, `"toml"`, or `"text"`
  sizeBytes: number;
  truncated: boolean; // True if file exceeds 512 KB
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
  toolPermission: ToolPermissionMode | null; // `null` on workspace inherits from global
  enableTerminalSandbox: boolean | null; // `null` on workspace inherits from global
  allowNonWorkspaceAccess: boolean | null; // `null` on workspace inherits from global
  permissions: PermissionRuleLists; // Deduplicated non-empty rules (e.g. `command(git status)`, `write_file(src/)`)
}

export interface ScopedPermissionSandboxDocument {
  scope: PermissionSandboxScope;
  path: string; // `~/.gemini/antigravity-cli/settings.json` (global) or `<workspace>/.gemini/settings.json` (workspace)
  exists: boolean;
  settings: PermissionSandboxSettings;
}

export interface EffectivePermissionSandbox {
  toolPermission: ToolPermissionMode; // Resolved `workspace ?? global ?? "request-review"`
  enableTerminalSandbox: boolean; // Resolved `workspace ?? global ?? false`
  allowNonWorkspaceAccess: boolean; // Resolved `workspace ?? global ?? false`
  permissions: PermissionRuleLists; // Merged deduplicated global + workspace lists (`Deny > Ask > Allow` precedence in agy)
}

export interface PermissionSandboxOverview {
  workspacePath: string | null;
  global: ScopedPermissionSandboxDocument;
  workspace: ScopedPermissionSandboxDocument | null;
  effective: EffectivePermissionSandbox;
}
```

## 4. Error Contract

Every fallible Tauri command returns `Result<T, ErrorPayload>`:

```ts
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
```

### Handled Edge Cases & `stderr` Classification

| Condition | Mapped `ErrorCode` | Core / UI Recovery |
| --- | --- | --- |
| `agy` missing from `PATH` and override path | `AGY_NOT_FOUND` | Show diagnostic screen with binary path picker and install link |
| `stderr` matches auth required / token expired | `AGY_NOT_AUTHENTICATED` | Prompt user to sign in via terminal (`agy` or `agy acp --login`), then re-check health |
| `agy acp --help` fails / unknown command | `AGY_VERSION_UNSUPPORTED` | Show current version and instruct user to run `agy update` |
| `agy` exits unexpectedly mid-turn | `AGY_PROCESS_CRASHED` | Emit `agy://session-error`, mark active tool calls failed, allow clean session restart |
| User cancels running prompt | N/A (clean abort) | Send ACP cancel request; if unresponsive after 3s, terminate child process tree cleanly |
| Malformed JSON-RPC frame on `stdout` | `AGY_PROTOCOL_ERROR` | Log raw frame to diagnostics buffer without crashing UI; surface recoverable warning |
| `stderr` warning / diagnostic line | N/A | Emit `agy://stderr-line` to diagnostics drawer; inspect for auth/fatal patterns |

## 5. Tauri Commands (UI -> Core)

### MVP (v0.1)

| Command | Input | Output | Purpose |
| --- | --- | --- | --- |
| `check_agy_health` | `{ overridePath?: string \| null, forceRefresh?: boolean }` | `AgyHealthStatus` | Verify binary, version, and ACP support (uses SQLite cache unless `forceRefresh`) |
| `get_ui_preference` | `{ key: string }` | `string \| null` | Read JSON-encoded preference from SQLite |
| `set_ui_preference` | `{ key: string, valueJson: string }` | `void` | Persist JSON-encoded preference |
| `list_workspaces` | `void` | `Workspace[]` | List recent workspaces from SQLite |
| `add_workspace` | `{ path: string, label?: string }` | `Workspace` | Register and validate a local workspace folder |
| `remove_workspace` | `{ workspaceId: string }` | `void` | Remove workspace from UI list (never deletes files) |
| `list_sessions` | `{ workspaceId?: string }` | `SessionSummary[]` | Merge `agy conversations list` with SQLite metadata |
| `start_session` | `{ workspacePath: string, conversationId?: string, model?: string, effort?: EffortLevel, mode?: ExecutionMode }` | `SessionState` | Spawn hidden `agy acp` and initialize or resume thread |
| `close_session` | `{ sessionId: string }` | `void` | Gracefully shut down `agy acp` subprocess |
| `send_prompt` | `{ sessionId: string, text: string, attachments?: string[], mentions?: PromptMention[], media?: PromptMediaAttachment[] }` | `void` | Send user prompt or mid-turn steering message with optional attachments, structured `@` mentions (`file`/`folder` as ACP `resource_link`, `rule` content up to 32 KB, `mcp`/`session` context blocks), and structured `media` attachments (pasted/dropped raster images as ACP `image` base64 blocks up to 10 MB; other local files as ACP `resource_link` with `mimeType` up to 20 MB; max 10 attachments per prompt) |
| `cancel_turn` | `{ sessionId: string }` | `void` | Cancel in-flight generation and pending tool calls |
| `respond_permission` | `{ sessionId: string, requestId: string, decision: PermissionDecision }` | `void` | Send explicit user Allow/Deny decision to `agy acp` |
| `update_session_options` | `{ sessionId: string, model?: string, effort?: EffortLevel, mode?: ExecutionMode }` | `SessionState` | Update active model, effort, or execution mode |
| `list_models` | `{ forceRefresh?: boolean }` | `ModelOption[]` | Query available models via SQLite cache or hidden `agy models` |
| `rename_session` | `{ conversationId: string, title: string }` | `SessionSummary` | Persist a custom session title in SQLite |
| `delete_session` | `{ conversationId: string }` | `void` | Detach active session and delete/hide from SQLite session list |
| `pin_session` | `{ conversationId: string, pinned: boolean }` | `SessionSummary` | Pin or unpin a session in SQLite metadata |

### Phase 2 (v0.2 - Implemented in Core)

| Command | Input | Output | Purpose |
| --- | --- | --- | --- |
| `list_mcp_servers` | `void` | `McpServerInfo[]` | List configured MCP servers via hidden `agy mcp list` |
| `toggle_mcp_server` | `{ name: string, enabled: boolean }` | `McpServerInfo[]` | Run `agy mcp enable\|disable <name>` and return updated list (does not restart active ACP workers) |
| `list_plugins` | `void` | `PluginInfo[]` | List installed plugins via hidden `agy plugin list` |
| `toggle_plugin` | `{ name: string, enabled: boolean }` | `PluginInfo[]` | Run `agy plugin enable\|disable <name>` and return updated list (does not restart active ACP workers) |
| `list_agents` | `void` | `AgentOption[]` | List custom agents via hidden `agy agents` |
| `read_cli_settings` | `void` | `CliSettingsDocument` | Read `~/.gemini/antigravity-cli/settings.json` |
| `update_cli_settings` | `{ patch: Record<string, unknown> }` | `CliSettingsDocument` | Partial-merge keys into `~/.gemini/antigravity-cli/settings.json` atomically, preserving unknown keys |
| `get_model_usage_overview` | `{ forceRefresh?: boolean }` | `ModelUsageOverview` | Return official `agy usage --json` quotas (5-min SQLite cache + stale fallback) combined with local 5h/weekly token ledger by model family |
| `get_session_context` | `{ sessionId: string }` | `SessionContextStatus` | Return live context window usage, alert level (75%/90%), and compaction counter for an active session |
| `get_session_history` | `{ sessionId: string }` | `HistoryItem[]` | Return structured session transcript buffered from `agy acp` `session/load` replay plus turns sent in the active session (empty array if `agy` has no replayable turns) |
| `get_session_changed_files` | `{ sessionId: string }` | `SessionFilesChangedEvent` | Return consolidated list of files created/edited/deleted by tool calls in the active session (with `+add / -del`, unified `hunks`, and `originalText`/`modifiedText` for side-by-side diff) |
| `compact_session` | `{ sessionId: string, instructions?: string }` | `void` | Explicitly trigger `/compact [instructions]` on the active ACP session (human-in-the-loop) |
| `get_notification_preferences` | `void` | `NotificationPreferences` | Read Windows desktop notification preferences from SQLite (`ui_notification_preferences`) with defaults |
| `set_notification_preferences` | `{ preferences: NotificationPreferences }` | `NotificationPreferences` | Persist Windows desktop notification preferences in SQLite |
| `send_test_notification` | `void` | `void` | Register the Windows AUMID (`HKCU\Software\Classes\AppUserModelId\com.cl0udshifter.gemini-code`) and synchronously send a native WinRT test toast regardless of window focus |
| `list_active_sessions` | `void` | `SessionState[]` | Return all live ACP sessions currently running across workspaces/panes |
| `get_pane_layout` | `void` | `MultiPaneLayout` | Read persisted multi-pane grid layout (`ui_pane_layout`) from SQLite with validated `1x1` default |
| `save_pane_layout` | `{ layout: MultiPaneLayout }` | `MultiPaneLayout` | Validate pane IDs/capacity, normalize split divider ratios (min 15%, sum 1.0), and persist multi-pane layout in SQLite |
| `list_workspace_dir` | `{ workspacePath: string, relativePath?: string \| null }` | `WorkspaceDirEntry[]` | Lazily list a directory inside `workspacePath` (directories first, alphabetical; blocks `../` path traversal with `INVALID_INPUT`) |
| `search_workspace_files` | `{ workspacePath: string, query: string, limit?: number }` | `WorkspaceFileMatch[]` | Fuzzy-search workspace files for Quick Open (`Ctrl+P`), skipping heavy directories (`.git`, `node_modules`, `target`, `dist`, `build`, `.venv`) |
| `read_workspace_file` | `{ workspacePath: string, filePath: string }` | `WorkspaceFileContent` | Read a file inside `workspacePath` (accepts relative/absolute paths and `#L123` / `:123` line anchors) with 2 MB text / 10 MB image guards, base64 image encoding, binary detection, and language/kind classification |
| `list_workspace_rules` | `{ workspacePath: string }` | `WorkspaceRuleInfo[]` | Discover local workspace (`AGENTS.md`, `GEMINI.md`, `.gemini/rules/*.md`, `.agent/rules/*.md`) and global (`~/.gemini/`) Markdown rule files |
| `search_mentions` | `{ workspacePath: string, query: string, kinds?: MentionKind[], limit?: number }` | `MentionCandidate[]` | Unified fuzzy autocomplete across `@file`, `@folder`, `@session`, `@mcp` (with 60s SQLite cache), and `@rule`, supporting prefix shorthand (`mcp:`, `rule:`, `session:`, `folder:`, `file:`) |
| `list_slash_commands` | `{ sessionId?: string \| null }` | `SlashCommandInfo[]` | Return deduplicated slash command catalog merging built-in commands (`/compact`, `/diff`, `/context`, `/effort`, `/fork`, `/clear`, `/btw`, `/codesearch`, `/learn`, `/grill-me`) with dynamic ACP `available_commands_update` commands for the session |
| `fork_session` | `{ sessionId: string, title?: string \| null }` | `SessionState` | Branch an active conversation via ACP `session/fork` into a new live session on the same workspace worker, preserving parent history and emitting initial state/history/commands events |
| `ask_btw` | `{ sessionId: string, question: string }` | `BtwResponse` | Run a quick `/btw` side question on an ephemeral ACP session on the same workspace worker without interrupting the main session's running turn or polluting SQLite history |
| `read_text_file` | `{ path: string }` | `string` | Read a local UTF-8 text file (capped at 512 KB) for `file` and `preview` panes |
| `inspect_media_attachment` | `{ path: string }` | `InspectedMediaAttachment` | Inspect and validate a local file dragged or picked from any local folder (rejects directories, missing files, >10 MB raster images, >20 MB general files with `INVALID_INPUT`) and return base64 thumbnail preview for raster images |
| `respond_elicitation` | `{ sessionId: string, requestId: string, action: ElicitationAction, content?: Record<string, unknown> \| null }` | `void` | Reply to an active ACP `elicitation/create` interactive question (`accept` with selected answers map, `decline`, or `cancel`) and transition session status back to `running` |
| `get_pending_elicitations` | `{ sessionId: string }` | `ElicitationRequest[]` | Return any unanswered `elicitation/create` requests currently waiting on the active session (useful when remounting or switching panes) |
| `get_customizations_overview` | `{ workspacePath?: string \| null }` | `CustomizationsOverview` | Read-only inventory of active Skills (`SKILL.md` with YAML frontmatter), Rules (`AGENTS.md`, `GEMINI.md`, `rules/*.md`), and Hooks (`hooks.json`) across `workspace`, `global` (`~/.gemini/`), installed `plugin` folders (`~/.gemini/config/plugins/`), and `builtin` (`~/.gemini/antigravity/builtin/skills/`), deduplicated by canonical path |
| `read_customization_file` | `{ path: string, workspacePath?: string \| null }` | `CustomizationFileContent` | Read full content (up to 512 KB) of a Skill, Rule, or Hook file, enforcing that the resolved path resides inside `workspacePath` or `~/.gemini/` (`INVALID_INPUT` otherwise) |
| `get_permission_sandbox_overview` | `{ workspacePath?: string \| null }` | `PermissionSandboxOverview` | Read global (`~/.gemini/antigravity-cli/settings.json`) and optional workspace (`<workspace>/.gemini/settings.json`) permission/sandbox settings plus the computed `effective` merged configuration |
| `update_permission_sandbox_settings` | `{ scope: PermissionSandboxScope, workspacePath?: string \| null, settings: PermissionSandboxSettings }` | `PermissionSandboxOverview` | Validate, trim/deduplicate `allow`/`ask`/`deny` rules, atomically update `toolPermission`, `enableTerminalSandbox`, `allowNonWorkspaceAccess`, and `permissions` in the target scope's `settings.json` (removing keys set to `null` to inherit and preserving all unknown JSON keys), and return the updated overview |

## 6. Tauri Events (Core -> UI)

| Event Name | Payload | Emitted When |
| --- | --- | --- |
| `agy://session-state` | `SessionState` | Session transitions between `idle`, `running`, `awaiting_permission`, `awaiting_input`, `error` |
| `agy://text-delta` | `{ sessionId: string, turnId: string, delta: string, isThinking: boolean }` | Streaming response or reasoning chunk arrives |
| `agy://tool-update` | `{ sessionId: string, turnId: string, tool: ToolCallState }` | Tool call starts, streams output, emits diff, or finishes |
| `agy://permission-request` | `PermissionRequest` | `agy acp` pauses and requires user Allow/Deny approval |
| `agy://usage-update` | `{ sessionId: string, usage: TokenUsage }` | Step or turn token counts update |
| `agy://turn-complete` | `{ sessionId: string, turnId: string, status: "success" \| "cancelled" \| "error", durationMs: number }` | Active turn completes |
| `agy://stderr-line` | `{ sessionId: string \| null, line: string, timestamp: number }` | Diagnostic line received from `agy` `stderr` |
| `agy://session-error` | `{ sessionId: string, error: ErrorPayload }` | Process crash, auth expiration, or protocol failure |
| `agy://context-update` | `SessionContextStatus` | Active session context fill ratio, model window, or compaction count updates |
| `agy://session-history` | `SessionHistoryEvent` | Emitted when `start_session` finishes loading or resuming a session with its coalesced `HistoryItem[]` transcript |
| `agy://session-title-updated` | `SessionTitleUpdatedEvent` | Emitted when the Core auto-assigns a human-readable session title (from ACP `session_info_update`/response, first user prompt, or first replayed user message) without overwriting existing/manual titles |
| `agy://files-changed` | `SessionFilesChangedEvent` | Emitted when files are created/edited/deleted by tool calls in the active session and when a session finishes loading/resuming |
| `agy://available-commands` | `AvailableCommandsEvent` | Emitted when `agy acp` sends `available_commands_update` (merged with built-in commands) or when a session is forked |
| `agy://elicitation-request` | `ElicitationRequest` | Emitted when `agy acp` sends an `elicitation/create` interactive question (also triggers a background Windows toast when `notifyOnPermission` is enabled) |

## 7. Local SQLite Schema

Stored at `%APPDATA%\com.cl0udshifter.gemini-code\app.db`:

- `workspaces(id, path, label, last_opened_at)`
- `session_metadata(conversation_id, workspace_id, custom_title, pinned, total_input_tokens, total_output_tokens, total_thinking_tokens, total_cache_read_tokens, updated_at)`
- `ui_preferences(key, value_json)`
- `deleted_sessions(conversation_id, deleted_at)`
- `usage_events(id, conversation_id, workspace_id, model_id, model_family, input_tokens, output_tokens, thinking_tokens, cache_read_tokens, total_tokens, created_at)`

## 8. In-App Updater Contract

- Uses `tauri-plugin-updater` pointed at `https://github.com/Cl0udShifter/gemini-code/releases/latest/download/latest.json`.
- Releases are built and signed with minisign via `.github/workflows/release.yml` on `v*.*.*` git tags.
- Before the first public release, generate a minisign keypair (`bun run tauri signer generate`), place the public key in `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`), and store `TAURI_SIGNING_PRIVATE_KEY` + `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` in GitHub Repository Secrets.
