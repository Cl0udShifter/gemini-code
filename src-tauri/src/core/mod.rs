use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{ErrorCode, ErrorPayload};

pub const EVENT_SESSION_STATE: &str = "agy://session-state";
pub const EVENT_TEXT_DELTA: &str = "agy://text-delta";
pub const EVENT_TOOL_UPDATE: &str = "agy://tool-update";
pub const EVENT_PERMISSION_REQUEST: &str = "agy://permission-request";
pub const EVENT_USAGE_UPDATE: &str = "agy://usage-update";
pub const EVENT_TURN_COMPLETE: &str = "agy://turn-complete";
pub const EVENT_STDERR_LINE: &str = "agy://stderr-line";
pub const EVENT_SESSION_ERROR: &str = "agy://session-error";
pub const EVENT_CONTEXT_UPDATE: &str = "agy://context-update";
pub const EVENT_SESSION_HISTORY: &str = "agy://session-history";
pub const EVENT_SESSION_TITLE_UPDATED: &str = "agy://session-title-updated";
pub const EVENT_FILES_CHANGED: &str = "agy://files-changed";
pub const EVENT_AVAILABLE_COMMANDS: &str = "agy://available-commands";
pub const EVENT_ELICITATION_REQUEST: &str = "agy://elicitation-request";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgyHealthStatus {
    pub found: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    pub acp_supported: bool,
    pub authenticated: bool,
    pub error_code: Option<ErrorCode>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub thinking_tokens: u64,
    pub cache_read_tokens: u64,
    pub total_tokens: u64,
}

impl TokenUsage {
    pub fn accumulate(&mut self, delta: &TokenUsage) {
        self.input_tokens = self.input_tokens.saturating_add(delta.input_tokens);
        self.output_tokens = self.output_tokens.saturating_add(delta.output_tokens);
        self.thinking_tokens = self.thinking_tokens.saturating_add(delta.thinking_tokens);
        self.cache_read_tokens = self.cache_read_tokens.saturating_add(delta.cache_read_tokens);
        let computed = self
            .input_tokens
            .saturating_add(self.output_tokens)
            .saturating_add(self.thinking_tokens);
        self.total_tokens = if delta.total_tokens > 0 {
            self.total_tokens.saturating_add(delta.total_tokens)
        } else {
            computed
        };
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ExecutionMode {
    #[default]
    Default,
    AcceptEdits,
    Auto,
    Plan,
}

impl ExecutionMode {
    pub fn as_acp_mode(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::AcceptEdits => "accept-edits",
            Self::Auto => "auto",
            Self::Plan => "plan",
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum EffortLevel {
    Low,
    #[default]
    Medium,
    High,
    Extra,
    Max,
}

impl EffortLevel {
    pub fn as_acp_effort(self) -> &'static str {
        match self {
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
            Self::Extra => "xhigh",
            Self::Max => "max",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub path: String,
    pub label: String,
    pub last_opened_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub conversation_id: String,
    pub workspace_id: Option<String>,
    pub title: String,
    pub pinned: bool,
    pub updated_at: i64,
    pub usage: TokenUsage,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SessionStatus {
    Idle,
    Running,
    AwaitingPermission,
    AwaitingQuestion,
    AwaitingInput,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionState {
    pub session_id: String,
    pub conversation_id: String,
    pub workspace_path: String,
    pub status: SessionStatus,
    pub model: Option<String>,
    pub effort: EffortLevel,
    pub mode: ExecutionMode,
    pub usage: TokenUsage,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallStatus {
    Pending,
    Running,
    AwaitingPermission,
    Done,
    Denied,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub hunks: String,
    pub additions: u32,
    pub deletions: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolCallState {
    pub call_id: String,
    pub name: String,
    pub status: ToolCallStatus,
    pub parameters: Value,
    pub output: Option<String>,
    pub diff: Option<FileDiff>,
    pub error: Option<String>,
    pub duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PermissionRequest {
    pub request_id: String,
    pub session_id: String,
    pub tool_name: String,
    pub summary: String,
    pub parameters: Value,
    pub diff: Option<FileDiff>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PermissionDecision {
    AllowOnce,
    Deny,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelOption {
    pub id: String,
    pub label: String,
    pub supports_effort: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerInfo {
    pub name: String,
    pub transport_type: String,
    pub enabled: bool,
    pub target: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub name: String,
    pub enabled: bool,
    pub version: Option<String>,
    pub source: Option<String>,
    pub components: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentOption {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CliSettingsDocument {
    pub path: String,
    pub exists: bool,
    pub settings: serde_json::Map<String, Value>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum ModelFamily {
    Gemini,
    Claude,
    Gpt,
    Other,
}

impl ModelFamily {
    pub fn from_model_id(model_id: Option<&str>) -> Self {
        let Some(raw) = model_id else {
            return Self::Other;
        };
        let lower = raw.trim().to_ascii_lowercase();
        if lower.contains("gemini") || lower.contains("orchestrator") {
            Self::Gemini
        } else if lower.contains("claude") {
            Self::Claude
        } else if lower.contains("gpt")
            || lower.starts_with("o1")
            || lower.starts_with("o3")
            || lower.starts_with("o4")
        {
            Self::Gpt
        } else {
            Self::Other
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Gemini => "gemini",
            Self::Claude => "claude",
            Self::Gpt => "gpt",
            Self::Other => "other",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaBucket {
    pub id: String,
    pub name: String,
    pub description: String,
    pub window: String,
    pub remaining_fraction: f64,
    pub reset_time: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaGroup {
    pub name: String,
    pub description: String,
    pub buckets: Vec<QuotaBucket>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AccountQuotaSnapshot {
    pub description: Option<String>,
    pub groups: Vec<QuotaGroup>,
    pub fetched_at: i64,
    pub stale: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalFamilyUsage {
    pub family: ModelFamily,
    pub turns_5h: u64,
    pub usage_5h: TokenUsage,
    pub turns_weekly: u64,
    pub usage_weekly: TokenUsage,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelUsageOverview {
    pub quota: Option<AccountQuotaSnapshot>,
    pub quota_error: Option<ErrorPayload>,
    pub local_by_family: Vec<LocalFamilyUsage>,
    pub generated_at: i64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ContextAlertLevel {
    Normal,
    Warning,
    Critical,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionContextStatus {
    pub session_id: String,
    pub used_tokens: u64,
    pub max_tokens: u64,
    pub remaining_tokens: u64,
    pub fill_ratio: f64,
    pub level: ContextAlertLevel,
    pub should_compact: bool,
    pub estimated_limit: bool,
    pub compaction_count: u32,
}

pub const CONTEXT_WARNING_THRESHOLD: f64 = 0.75;
pub const CONTEXT_CRITICAL_THRESHOLD: f64 = 0.90;

impl SessionContextStatus {
    pub fn default_window_for_model(model_id: Option<&str>) -> u64 {
        match ModelFamily::from_model_id(model_id) {
            ModelFamily::Gemini => 1_000_000,
            ModelFamily::Claude | ModelFamily::Gpt | ModelFamily::Other => 200_000,
        }
    }

    pub fn compute(
        session_id: impl Into<String>,
        model_id: Option<&str>,
        used_tokens: u64,
        reported_max_tokens: Option<u64>,
        compaction_count: u32,
    ) -> Self {
        let (max_tokens, estimated_limit) = match reported_max_tokens.filter(|&m| m > 0) {
            Some(exact) => (exact, false),
            None => (Self::default_window_for_model(model_id), true),
        };

        let remaining_tokens = max_tokens.saturating_sub(used_tokens);
        let fill_ratio = (used_tokens as f64 / max_tokens as f64).clamp(0.0, 1.0);
        let level = if fill_ratio >= CONTEXT_CRITICAL_THRESHOLD {
            ContextAlertLevel::Critical
        } else if fill_ratio >= CONTEXT_WARNING_THRESHOLD {
            ContextAlertLevel::Warning
        } else {
            ContextAlertLevel::Normal
        };

        Self {
            session_id: session_id.into(),
            used_tokens,
            max_tokens,
            remaining_tokens,
            fill_ratio,
            level,
            should_compact: level != ContextAlertLevel::Normal,
            estimated_limit,
            compaction_count,
        }
    }
}

pub const DEFAULT_LONG_TURN_THRESHOLD_MS: u64 = 0;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPreferences {
    pub enabled: bool,
    pub notify_on_permission: bool,
    pub notify_on_long_turn: bool,
    pub long_turn_threshold_ms: u64,
}

impl Default for NotificationPreferences {
    fn default() -> Self {
        Self {
            enabled: true,
            notify_on_permission: true,
            notify_on_long_turn: true,
            long_turn_threshold_ms: DEFAULT_LONG_TURN_THRESHOLD_MS,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DesktopNotification {
    pub title: String,
    pub body: String,
}

pub fn build_desktop_notification(
    event: &CoreEvent,
    prefs: &NotificationPreferences,
    window_in_background: bool,
) -> Option<DesktopNotification> {
    if !prefs.enabled || !window_in_background {
        return None;
    }

    match event {
        CoreEvent::PermissionRequest(req) if prefs.notify_on_permission => {
            let summary = truncate_chars(req.summary.trim(), 140);
            let body = if summary.is_empty() {
                format!("Tool `{}` requires your approval.", req.tool_name)
            } else {
                format!("{}: {}", req.tool_name, summary)
            };
            Some(DesktopNotification {
                title: "Gemini Code: Approval required".to_string(),
                body,
            })
        }
        CoreEvent::ElicitationRequest(req) if prefs.notify_on_permission => {
            let first_prompt = req
                .fields
                .first()
                .map(|f| f.label.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| req.message.trim());
            let body = if first_prompt.is_empty() {
                "The agent is waiting for your answer.".to_string()
            } else {
                truncate_chars(first_prompt, 140)
            };
            Some(DesktopNotification {
                title: "Gemini Code: Question for you".to_string(),
                body,
            })
        }
        CoreEvent::TurnComplete(ev) if prefs.notify_on_long_turn => {
            let dur = format_duration_short(ev.duration_ms);
            match ev.status {
                TurnCompleteStatus::Success => Some(DesktopNotification {
                    title: "Gemini Code: Task completed".to_string(),
                    body: format!("Finished in {dur}. Ready for your next prompt."),
                }),
                TurnCompleteStatus::Error => Some(DesktopNotification {
                    title: "Gemini Code: Turn failed".to_string(),
                    body: format!("Stopped with an error after {dur}."),
                }),
                TurnCompleteStatus::Cancelled => None,
            }
        }
        _ => None,
    }
}

fn format_duration_short(duration_ms: u64) -> String {
    if duration_ms < 1000 {
        return "<1s".to_string();
    }
    let total_secs = duration_ms / 1000;
    if total_secs < 60 {
        format!("{total_secs}s")
    } else {
        let mins = total_secs / 60;
        let secs = total_secs % 60;
        if secs == 0 {
            format!("{mins}m")
        } else {
            format!("{mins}m {secs}s")
        }
    }
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max_chars.saturating_sub(3)).collect();
    out.push_str("...");
    out
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub available: bool,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub release_notes: Option<String>,
    pub published_at: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TurnCompleteStatus {
    Success,
    Cancelled,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TextDeltaEvent {
    pub session_id: String,
    pub turn_id: String,
    pub delta: String,
    pub is_thinking: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolUpdateEvent {
    pub session_id: String,
    pub turn_id: String,
    pub tool: ToolCallState,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UsageUpdateEvent {
    pub session_id: String,
    pub usage: TokenUsage,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TurnCompleteEvent {
    pub session_id: String,
    pub turn_id: String,
    pub status: TurnCompleteStatus,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StderrLineEvent {
    pub session_id: Option<String>,
    pub line: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionErrorEvent {
    pub session_id: String,
    pub error: ErrorPayload,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MediaAttachmentKind {
    Image,
    Resource,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PromptMediaAttachment {
    pub name: String,
    pub mime_type: Option<String>,
    pub path: Option<String>,
    pub data_base64: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InspectedMediaAttachment {
    pub kind: MediaAttachmentKind,
    pub name: String,
    pub path: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub preview_base64: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryAttachment {
    pub kind: MediaAttachmentKind,
    pub name: String,
    pub mime_type: String,
    pub path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HistoryItem {
    User {
        text: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        attachments: Vec<HistoryAttachment>,
    },
    Assistant { text: String },
    Thinking { text: String },
    Tool { tool: ToolCallState },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionHistoryEvent {
    pub session_id: String,
    pub conversation_id: String,
    pub items: Vec<HistoryItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionTitleUpdatedEvent {
    pub session_id: String,
    pub conversation_id: String,
    pub title: String,
    pub auto_generated: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ChangedFileStatus {
    Created,
    Modified,
    Deleted,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionChangedFile {
    pub path: String,
    pub status: ChangedFileStatus,
    pub additions: u32,
    pub deletions: u32,
    pub hunks: String,
    pub original_text: Option<String>,
    pub modified_text: Option<String>,
    pub edit_count: u32,
    pub last_call_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionFilesChangedEvent {
    pub session_id: String,
    pub files: Vec<SessionChangedFile>,
    pub total_additions: u32,
    pub total_deletions: u32,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
pub enum LayoutPreset {
    #[default]
    #[serde(rename = "1x1")]
    Single,
    #[serde(rename = "2x1")]
    Double,
    #[serde(rename = "3x1")]
    Triple,
    #[serde(rename = "2x2")]
    Quad,
}

impl LayoutPreset {
    pub fn max_panes(self) -> usize {
        match self {
            Self::Single => 1,
            Self::Double => 2,
            Self::Triple => 3,
            Self::Quad => 4,
        }
    }

    pub fn expected_columns(self) -> usize {
        match self {
            Self::Single => 1,
            Self::Double | Self::Quad => 2,
            Self::Triple => 3,
        }
    }

    pub fn expected_rows(self) -> usize {
        match self {
            Self::Single | Self::Double | Self::Triple => 1,
            Self::Quad => 2,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PaneContent {
    #[serde(rename_all = "camelCase")]
    Chat {
        workspace_path: Option<String>,
        conversation_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    File {
        workspace_path: Option<String>,
        file_path: String,
        line: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    Diff {
        workspace_path: Option<String>,
        file_path: String,
        title: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Preview {
        workspace_path: Option<String>,
        file_path: String,
        title: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PaneDescriptor {
    pub id: String,
    pub content: PaneContent,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MultiPaneLayout {
    pub preset: LayoutPreset,
    pub active_pane_id: String,
    pub panes: Vec<PaneDescriptor>,
    pub col_ratios: Vec<f64>,
    pub row_ratios: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDirEntry {
    pub name: String,
    pub relative_path: String,
    pub is_dir: bool,
    pub size_bytes: Option<u64>,
    pub extension: Option<String>,
    pub hidden: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileMatch {
    pub relative_path: String,
    pub name: String,
    pub extension: Option<String>,
    pub score: i32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceFileKind {
    Text,
    Markdown,
    Json,
    Image,
    Binary,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileContent {
    pub workspace_path: String,
    pub relative_path: String,
    pub absolute_path: String,
    pub name: String,
    pub extension: Option<String>,
    pub kind: WorkspaceFileKind,
    pub language: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub line_count: Option<u32>,
    pub truncated: bool,
    pub text_content: Option<String>,
    pub data_base64: Option<String>,
    pub requested_line: Option<u32>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum MentionKind {
    File,
    Folder,
    Session,
    Mcp,
    Rule,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MentionCandidate {
    pub kind: MentionKind,
    pub id: String,
    pub label: String,
    pub detail: Option<String>,
    pub insert_text: String,
    pub score: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRuleInfo {
    pub id: String,
    pub name: String,
    pub scope: String,
    pub path: String,
    pub relative_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PromptMention {
    pub kind: MentionKind,
    pub target: String,
    pub label: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SlashCommandSource {
    Builtin,
    Acp,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SlashCommandExecution {
    CoreAction,
    PromptPassthrough,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SlashCommandInfo {
    pub name: String,
    pub command: String,
    pub description: String,
    pub shortcut: Option<String>,
    pub argument_hint: Option<String>,
    pub source: SlashCommandSource,
    pub execution: SlashCommandExecution,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AvailableCommandsEvent {
    pub session_id: String,
    pub commands: Vec<SlashCommandInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BtwResponse {
    pub session_id: String,
    pub question: String,
    pub answer: String,
    pub duration_ms: u64,
    pub usage: Option<TokenUsage>,
}

pub fn builtin_slash_commands() -> Vec<SlashCommandInfo> {
    vec![
        SlashCommandInfo {
            name: "compact".to_string(),
            command: "/compact".to_string(),
            description: "Compact conversation history to free up the context window".to_string(),
            shortcut: None,
            argument_hint: Some("[instructions]".to_string()),
            source: SlashCommandSource::Builtin,
            execution: SlashCommandExecution::CoreAction,
        },
        SlashCommandInfo {
            name: "diff".to_string(),
            command: "/diff".to_string(),
            description: "Open the Files Changed diff view for the active session".to_string(),
            shortcut: None,
            argument_hint: None,
            source: SlashCommandSource::Builtin,
            execution: SlashCommandExecution::CoreAction,
        },
        SlashCommandInfo {
            name: "context".to_string(),
            command: "/context".to_string(),
            description: "Inspect active context window fill ratio and token budget".to_string(),
            shortcut: None,
            argument_hint: None,
            source: SlashCommandSource::Builtin,
            execution: SlashCommandExecution::CoreAction,
        },
        SlashCommandInfo {
            name: "effort".to_string(),
            command: "/effort".to_string(),
            description: "Change reasoning effort level for the active session".to_string(),
            shortcut: None,
            argument_hint: Some("<low|medium|high|extra|max>".to_string()),
            source: SlashCommandSource::Builtin,
            execution: SlashCommandExecution::CoreAction,
        },
        SlashCommandInfo {
            name: "fork".to_string(),
            command: "/fork".to_string(),
            description: "Branch the current conversation into a new session".to_string(),
            shortcut: None,
            argument_hint: Some("[title]".to_string()),
            source: SlashCommandSource::Builtin,
            execution: SlashCommandExecution::CoreAction,
        },
        SlashCommandInfo {
            name: "clear".to_string(),
            command: "/clear".to_string(),
            description: "Clear local transcript and start a fresh context".to_string(),
            shortcut: None,
            argument_hint: None,
            source: SlashCommandSource::Builtin,
            execution: SlashCommandExecution::CoreAction,
        },
        SlashCommandInfo {
            name: "btw".to_string(),
            command: "/btw".to_string(),
            description: "Ask a quick side question without interrupting the active turn".to_string(),
            shortcut: None,
            argument_hint: Some("<question>".to_string()),
            source: SlashCommandSource::Builtin,
            execution: SlashCommandExecution::CoreAction,
        },
        SlashCommandInfo {
            name: "codesearch".to_string(),
            command: "/codesearch".to_string(),
            description: "Search symbols and code patterns across the workspace".to_string(),
            shortcut: None,
            argument_hint: Some("<query>".to_string()),
            source: SlashCommandSource::Builtin,
            execution: SlashCommandExecution::PromptPassthrough,
        },
        SlashCommandInfo {
            name: "learn".to_string(),
            command: "/learn".to_string(),
            description: "Capture reusable rules or skills from recent corrections".to_string(),
            shortcut: None,
            argument_hint: Some("[topic]".to_string()),
            source: SlashCommandSource::Builtin,
            execution: SlashCommandExecution::PromptPassthrough,
        },
        SlashCommandInfo {
            name: "grill-me".to_string(),
            command: "/grill-me".to_string(),
            description: "Align on requirements and design decisions through targeted questions"
                .to_string(),
            shortcut: None,
            argument_hint: Some("[topic]".to_string()),
            source: SlashCommandSource::Builtin,
            execution: SlashCommandExecution::PromptPassthrough,
        },
    ]
}

/// Merges dynamic ACP `available_commands_update` entries with built-in commands,
/// deduplicating by lowercase name and preserving built-in Core action routing.
pub fn merge_slash_commands(acp_commands: &[SlashCommandInfo]) -> Vec<SlashCommandInfo> {
    use std::collections::HashMap;

    let mut merged = builtin_slash_commands();
    let mut index_by_name: HashMap<String, usize> = merged
        .iter()
        .enumerate()
        .map(|(i, c)| (c.name.to_ascii_lowercase(), i))
        .collect();

    for cmd in acp_commands {
        let key = cmd.name.trim().trim_start_matches('/').to_ascii_lowercase();
        if key.is_empty() {
            continue;
        }
        if let Some(&idx) = index_by_name.get(&key) {
            // Keep built-in execution/shortcut/argument_hint, optionally enriching empty descriptions.
            if merged[idx].description.is_empty() && !cmd.description.trim().is_empty() {
                merged[idx].description = cmd.description.trim().to_string();
            }
            if merged[idx].argument_hint.is_none() && cmd.argument_hint.is_some() {
                merged[idx].argument_hint = cmd.argument_hint.clone();
            }
        } else {
            let idx = merged.len();
            index_by_name.insert(key.clone(), idx);
            merged.push(SlashCommandInfo {
                name: key.clone(),
                command: format!("/{key}"),
                description: cmd.description.trim().to_string(),
                shortcut: cmd.shortcut.clone(),
                argument_hint: cmd.argument_hint.clone(),
                source: SlashCommandSource::Acp,
                execution: SlashCommandExecution::PromptPassthrough,
            });
        }
    }

    merged
}

impl Default for MultiPaneLayout {
    fn default() -> Self {
        Self {
            preset: LayoutPreset::Single,
            active_pane_id: "pane-1".to_string(),
            panes: vec![PaneDescriptor {
                id: "pane-1".to_string(),
                content: PaneContent::Chat {
                    workspace_path: None,
                    conversation_id: None,
                },
            }],
            col_ratios: vec![1.0],
            row_ratios: vec![1.0],
        }
    }
}

impl MultiPaneLayout {
    pub fn validated(mut self) -> Result<Self, crate::error::AppError> {
        use std::collections::HashSet;

        if self.panes.is_empty() {
            return Err(crate::error::AppError::new(
                ErrorCode::InvalidInput,
                "Multi-pane layout must contain at least one pane",
            ));
        }
        let max_panes = self.preset.max_panes();
        if self.panes.len() > max_panes {
            return Err(crate::error::AppError::with_details(
                ErrorCode::InvalidInput,
                "Pane count exceeds selected layout preset capacity",
                format!("{} panes > max {max_panes}", self.panes.len()),
            ));
        }

        let mut seen = HashSet::new();
        for pane in &mut self.panes {
            let trimmed = pane.id.trim().to_string();
            if trimmed.is_empty() || !seen.insert(trimmed.clone()) {
                return Err(crate::error::AppError::new(
                    ErrorCode::InvalidInput,
                    "Pane IDs must be non-empty and unique",
                ));
            }
            pane.id = trimmed;
        }

        if !self.panes.iter().any(|p| p.id == self.active_pane_id) {
            self.active_pane_id = self.panes[0].id.clone();
        }

        self.col_ratios = normalize_split_ratios(&self.col_ratios, self.preset.expected_columns());
        self.row_ratios = normalize_split_ratios(&self.row_ratios, self.preset.expected_rows());

        Ok(self)
    }
}

fn normalize_split_ratios(raw: &[f64], expected_len: usize) -> Vec<f64> {
    if expected_len <= 1 {
        return vec![1.0];
    }
    if raw.len() != expected_len || raw.iter().any(|v| !v.is_finite() || *v <= 0.0) {
        return vec![1.0 / expected_len as f64; expected_len];
    }
    let min_ratio = 0.15_f64;
    let sum: f64 = raw.iter().sum();
    let clamped: Vec<f64> = raw.iter().map(|v| (*v / sum).max(min_ratio)).collect();
    let clamped_sum: f64 = clamped.iter().sum();
    clamped.into_iter().map(|v| v / clamped_sum).collect()
}

pub const MAX_AUTO_TITLE_CHARS: usize = 60;

/// Derives a clean, human-readable session title from a user's first prompt.
/// Returns `None` for empty inputs or bare slash commands without arguments.
pub fn derive_session_title(raw_text: &str) -> Option<String> {
    let trimmed = raw_text.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Strip a leading slash command (e.g. `/plan refactor auth` -> `refactor auth`).
    // A bare slash command like `/compact` does not produce a session title.
    let without_slash = if trimmed.starts_with('/') {
        let mut parts = trimmed.splitn(2, char::is_whitespace);
        let _cmd = parts.next();
        parts.next().map(str::trim).filter(|s| !s.is_empty())?
    } else {
        trimmed
    };

    // Prefer the first non-empty, non-fence line so multi-paragraph prompts stay concise.
    let first_line = without_slash
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with("```"))
        .unwrap_or(without_slash);

    let stripped = first_line
        .trim_start_matches(['#', '>', '-', '*', '`'])
        .trim();

    let collapsed = collapse_whitespace(&stripped.replace('`', ""));
    if collapsed.is_empty() {
        return None;
    }

    let truncated = truncate_word_boundary(&collapsed, MAX_AUTO_TITLE_CHARS);
    Some(capitalize_first(&truncated))
}

/// Validates and normalizes a session title reported by `agy acp`,
/// rejecting blanks and bare UUID strings.
pub fn sanitize_acp_title(raw: &str) -> Option<String> {
    let collapsed = collapse_whitespace(raw);
    if collapsed.is_empty() || uuid::Uuid::parse_str(&collapsed).is_ok() {
        return None;
    }
    Some(truncate_word_boundary(&collapsed, 80))
}

fn collapse_whitespace(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn truncate_word_boundary(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        return s.to_string();
    }
    let budget = max_chars.saturating_sub(3);
    let prefix: String = s.chars().take(budget).collect();
    let trimmed = match prefix.rfind(' ') {
        Some(idx) if idx >= budget / 2 => prefix[..idx].trim_end(),
        _ => prefix.trim_end(),
    };
    format!("{trimmed}...")
}

fn capitalize_first(s: &str) -> String {
    let mut chars = s.chars();
    let Some(first) = chars.next() else {
        return String::new();
    };
    if first.is_lowercase() {
        let mut out = first.to_uppercase().to_string();
        out.push_str(chars.as_str());
        out
    } else {
        s.to_string()
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ElicitationAction {
    Accept,
    Decline,
    Cancel,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ElicitationFieldKind {
    SingleSelect,
    MultiSelect,
    Text,
    Boolean,
    Number,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ElicitationOption {
    pub value: String,
    pub label: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ElicitationField {
    pub name: String,
    pub label: String,
    pub description: Option<String>,
    pub kind: ElicitationFieldKind,
    pub required: bool,
    pub options: Vec<ElicitationOption>,
    pub other_field_name: Option<String>,
    pub other_label: Option<String>,
    pub default_value: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ElicitationRequest {
    pub request_id: String,
    pub session_id: String,
    pub tool_call_id: Option<String>,
    pub mode: String,
    pub message: String,
    pub fields: Vec<ElicitationField>,
    pub raw_schema: Value,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum CustomizationScope {
    Workspace,
    Global,
    Plugin,
    Builtin,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub scope: CustomizationScope,
    pub source: String,
    pub path: String,
    pub relative_path: Option<String>,
    pub size_bytes: u64,
    pub has_scripts: bool,
    pub has_references: bool,
    pub has_examples: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuleInfo {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub trigger: Option<String>,
    pub globs: Vec<String>,
    pub scope: CustomizationScope,
    pub source: String,
    pub path: String,
    pub relative_path: Option<String>,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HookHandlerInfo {
    pub handler_type: String,
    pub command: String,
    pub timeout_secs: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HookEventGroup {
    pub event: String,
    pub matcher: Option<String>,
    pub handlers: Vec<HookHandlerInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HookInfo {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub scope: CustomizationScope,
    pub source: String,
    pub path: String,
    pub relative_path: Option<String>,
    pub events: Vec<HookEventGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CustomizationsOverview {
    pub workspace_path: Option<String>,
    pub skills: Vec<SkillInfo>,
    pub rules: Vec<RuleInfo>,
    pub hooks: Vec<HookInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CustomizationFileContent {
    pub path: String,
    pub name: String,
    pub language: String,
    pub size_bytes: u64,
    pub truncated: bool,
    pub content: String,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ToolPermissionMode {
    #[default]
    RequestReview,
    ProceedInSandbox,
    Strict,
    AlwaysProceed,
}

impl ToolPermissionMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::RequestReview => "request-review",
            Self::ProceedInSandbox => "proceed-in-sandbox",
            Self::Strict => "strict",
            Self::AlwaysProceed => "always-proceed",
        }
    }

    pub fn from_str_opt(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "request-review" => Some(Self::RequestReview),
            "proceed-in-sandbox" => Some(Self::ProceedInSandbox),
            "strict" => Some(Self::Strict),
            "always-proceed" => Some(Self::AlwaysProceed),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PermissionSandboxScope {
    Global,
    Workspace,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PermissionRuleLists {
    #[serde(default)]
    pub allow: Vec<String>,
    #[serde(default)]
    pub ask: Vec<String>,
    #[serde(default)]
    pub deny: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PermissionSandboxSettings {
    pub tool_permission: Option<ToolPermissionMode>,
    pub enable_terminal_sandbox: Option<bool>,
    pub allow_non_workspace_access: Option<bool>,
    #[serde(default)]
    pub permissions: PermissionRuleLists,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScopedPermissionSandboxDocument {
    pub scope: PermissionSandboxScope,
    pub path: String,
    pub exists: bool,
    pub settings: PermissionSandboxSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EffectivePermissionSandbox {
    pub tool_permission: ToolPermissionMode,
    pub enable_terminal_sandbox: bool,
    pub allow_non_workspace_access: bool,
    pub permissions: PermissionRuleLists,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PermissionSandboxOverview {
    pub workspace_path: Option<String>,
    pub global: ScopedPermissionSandboxDocument,
    pub workspace: Option<ScopedPermissionSandboxDocument>,
    pub effective: EffectivePermissionSandbox,
}

#[derive(Debug, Clone)]
pub enum CoreEvent {
    SessionState(SessionState),
    TextDelta(TextDeltaEvent),
    ToolUpdate(ToolUpdateEvent),
    PermissionRequest(PermissionRequest),
    UsageUpdate(UsageUpdateEvent),
    TurnComplete(TurnCompleteEvent),
    StderrLine(StderrLineEvent),
    SessionError(SessionErrorEvent),
    ContextUpdate(SessionContextStatus),
    SessionHistory(SessionHistoryEvent),
    SessionTitleUpdated(SessionTitleUpdatedEvent),
    FilesChanged(SessionFilesChangedEvent),
    AvailableCommands(AvailableCommandsEvent),
    ElicitationRequest(ElicitationRequest),
}

pub fn now_unix_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_context_thresholds_and_model_fallbacks() {
        let normal = SessionContextStatus::compute(
            "s1",
            Some("gemini-4-neon-high"),
            500_000,
            None,
            0,
        );
        assert_eq!(normal.max_tokens, 1_000_000);
        assert!(normal.estimated_limit);
        assert_eq!(normal.level, ContextAlertLevel::Normal);
        assert!(!normal.should_compact);

        let warning = SessionContextStatus::compute(
            "s1",
            Some("claude-opus-5-5-high"),
            150_000,
            None,
            0,
        );
        assert_eq!(warning.max_tokens, 200_000);
        assert_eq!(warning.level, ContextAlertLevel::Warning);
        assert!(warning.should_compact);

        let critical = SessionContextStatus::compute(
            "s1",
            Some("claude-opus-5-5-high"),
            185_000,
            Some(200_000),
            1,
        );
        assert!(!critical.estimated_limit);
        assert_eq!(critical.level, ContextAlertLevel::Critical);
        assert!(critical.should_compact);
        assert_eq!(critical.remaining_tokens, 15_000);
        assert_eq!(critical.compaction_count, 1);

        let clamped = SessionContextStatus::compute("s1", None, 999_999, Some(100_000), 0);
        assert_eq!(clamped.fill_ratio, 1.0);
        assert_eq!(clamped.remaining_tokens, 0);
    }

    #[test]
    fn maps_extra_effort_to_acp_xhigh() {
        assert_eq!(EffortLevel::Extra.as_acp_effort(), "xhigh");
        assert_eq!(ExecutionMode::AcceptEdits.as_acp_mode(), "accept-edits");
    }

    #[test]
    fn builds_desktop_notifications_only_in_background_and_matching_rules() {
        let prefs = NotificationPreferences::default();

        let perm_ev = CoreEvent::PermissionRequest(PermissionRequest {
            request_id: "req-1".to_string(),
            session_id: "s1".to_string(),
            tool_name: "run_command".to_string(),
            summary: "Run cargo test".to_string(),
            parameters: serde_json::json!({}),
            diff: None,
        });

        // Focused window never notifies
        assert!(build_desktop_notification(&perm_ev, &prefs, false).is_none());

        // Background window notifies for permission requests
        let notif = build_desktop_notification(&perm_ev, &prefs, true).expect("permission toast");
        assert_eq!(notif.title, "Gemini Code: Approval required");
        assert!(notif.body.contains("run_command"));

        // Master disabled suppresses all notifications
        let disabled = NotificationPreferences {
            enabled: false,
            ..prefs.clone()
        };
        assert!(build_desktop_notification(&perm_ev, &disabled, true).is_none());

        // Permission toggle disabled suppresses permission notifications
        let no_perm = NotificationPreferences {
            notify_on_permission: false,
            ..prefs.clone()
        };

        let elic_ev = CoreEvent::ElicitationRequest(ElicitationRequest {
            request_id: "elic-1".to_string(),
            session_id: "s1".to_string(),
            tool_call_id: Some("call_1".to_string()),
            mode: "form".to_string(),
            message: "The agent has a question.".to_string(),
            fields: vec![ElicitationField {
                name: "q1".to_string(),
                label: "Pick a color".to_string(),
                description: None,
                kind: ElicitationFieldKind::SingleSelect,
                required: false,
                options: vec![],
                other_field_name: None,
                other_label: None,
                default_value: None,
            }],
            raw_schema: serde_json::json!({}),
        });
        assert!(build_desktop_notification(&elic_ev, &prefs, false).is_none());
        let elic_notif =
            build_desktop_notification(&elic_ev, &prefs, true).expect("elicitation toast");
        assert_eq!(elic_notif.title, "Gemini Code: Question for you");
        assert_eq!(elic_notif.body, "Pick a color");
        assert!(build_desktop_notification(&elic_ev, &no_perm, true).is_none());
        assert!(build_desktop_notification(&perm_ev, &no_perm, true).is_none());

        // Default threshold (0ms) notifies as soon as the AI finishes and waits for next prompt
        let quick_turn = CoreEvent::TurnComplete(TurnCompleteEvent {
            session_id: "s1".to_string(),
            turn_id: "t0".to_string(),
            status: TurnCompleteStatus::Success,
            duration_ms: 650,
        });
        let notif = build_desktop_notification(&quick_turn, &prefs, true)
            .expect("quick completed task toast");
        assert_eq!(notif.title, "Gemini Code: Task completed");
        assert_eq!(notif.body, "Finished in <1s. Ready for your next prompt.");

        // Legacy non-zero threshold in SQLite no longer suppresses completed task notifications
        let with_legacy_threshold = NotificationPreferences {
            long_turn_threshold_ms: 15_000,
            ..prefs.clone()
        };
        let short_turn = CoreEvent::TurnComplete(TurnCompleteEvent {
            session_id: "s1".to_string(),
            turn_id: "t1".to_string(),
            status: TurnCompleteStatus::Success,
            duration_ms: 2_500,
        });
        let notif = build_desktop_notification(&short_turn, &with_legacy_threshold, true)
            .expect("completed task toast ignores legacy threshold");
        assert_eq!(notif.title, "Gemini Code: Task completed");
        assert_eq!(notif.body, "Finished in 2s. Ready for your next prompt.");

        // Long successful turn notifies with formatted minutes/seconds
        let long_turn = CoreEvent::TurnComplete(TurnCompleteEvent {
            session_id: "s1".to_string(),
            turn_id: "t2".to_string(),
            status: TurnCompleteStatus::Success,
            duration_ms: 75_000,
        });
        let notif = build_desktop_notification(&long_turn, &prefs, true)
            .expect("long turn toast");
        assert_eq!(notif.title, "Gemini Code: Task completed");
        assert_eq!(notif.body, "Finished in 1m 15s. Ready for your next prompt.");

        // Long failed turn notifies with error title
        let failed_turn = CoreEvent::TurnComplete(TurnCompleteEvent {
            session_id: "s1".to_string(),
            turn_id: "t3".to_string(),
            status: TurnCompleteStatus::Error,
            duration_ms: 20_000,
        });
        let notif = build_desktop_notification(&failed_turn, &prefs, true).expect("error toast");
        assert_eq!(notif.title, "Gemini Code: Turn failed");
        assert_eq!(notif.body, "Stopped with an error after 20s.");

        // Cancelled turn never notifies even when above threshold
        let cancelled_turn = CoreEvent::TurnComplete(TurnCompleteEvent {
            session_id: "s1".to_string(),
            turn_id: "t4".to_string(),
            status: TurnCompleteStatus::Cancelled,
            duration_ms: 60_000,
        });
        assert!(build_desktop_notification(&cancelled_turn, &prefs, true).is_none());

        // Long turn toggle disabled suppresses turn notifications
        let no_turn = NotificationPreferences {
            notify_on_long_turn: false,
            ..prefs
        };
        assert!(build_desktop_notification(&long_turn, &no_turn, true).is_none());
    }

    #[test]
    fn derives_clean_session_titles_from_prompts_and_acp_titles() {
        assert_eq!(derive_session_title("   "), None);
        assert_eq!(derive_session_title("/compact"), None);
        assert_eq!(
            derive_session_title("/plan refatorar autenticacao do backend"),
            Some("Refatorar autenticacao do backend".to_string())
        );
        assert_eq!(
            derive_session_title("## corrigir `bug` no parser\nsegunda linha detalhada"),
            Some("Corrigir bug no parser".to_string())
        );

        let long_prompt =
            "implementar sistema completo de cache local para sessoes antigas no desktop windows";
        let derived = derive_session_title(long_prompt).expect("derived title");
        assert!(derived.chars().count() <= MAX_AUTO_TITLE_CHARS);
        assert!(derived.ends_with("..."));
        assert!(derived.starts_with("Implementar "));

        assert_eq!(
            sanitize_acp_title("8c9fcd7c-18b1-4f97-9c2d-97553b01c7f3"),
            None
        );
        assert_eq!(
            sanitize_acp_title("  Fix   Windows toast AUMID  "),
            Some("Fix Windows toast AUMID".to_string())
        );
    }

    #[test]
    fn validates_and_normalizes_multi_pane_layouts() {
        let default_layout = MultiPaneLayout::default().validated().unwrap();
        assert_eq!(default_layout.preset, LayoutPreset::Single);
        assert_eq!(default_layout.col_ratios, vec![1.0]);
        assert_eq!(default_layout.row_ratios, vec![1.0]);

        // Quad layout with mixed pane kinds, stale active_pane_id, and unnormalized ratios
        let quad = MultiPaneLayout {
            preset: LayoutPreset::Quad,
            active_pane_id: "missing-pane".to_string(),
            panes: vec![
                PaneDescriptor {
                    id: "p1".to_string(),
                    content: PaneContent::Chat {
                        workspace_path: Some("C:\\ws-a".to_string()),
                        conversation_id: Some("conv-1".to_string()),
                    },
                },
                PaneDescriptor {
                    id: "p2".to_string(),
                    content: PaneContent::Chat {
                        workspace_path: Some("C:\\ws-b".to_string()),
                        conversation_id: None,
                    },
                },
                PaneDescriptor {
                    id: "p3".to_string(),
                    content: PaneContent::File {
                        workspace_path: Some("C:\\ws-a".to_string()),
                        file_path: "src/main.rs".to_string(),
                        line: Some(42),
                    },
                },
                PaneDescriptor {
                    id: "p4".to_string(),
                    content: PaneContent::Diff {
                        workspace_path: Some("C:\\ws-a".to_string()),
                        file_path: "src/lib.rs".to_string(),
                        title: Some("lib.rs diff".to_string()),
                    },
                },
            ],
            col_ratios: vec![0.02, 0.98],
            row_ratios: vec![2.0, 2.0],
        }
        .validated()
        .unwrap();

        assert_eq!(quad.active_pane_id, "p1");
        assert_eq!(quad.col_ratios.len(), 2);
        assert!(quad.col_ratios[0] >= 0.13);
        assert!((quad.col_ratios.iter().sum::<f64>() - 1.0).abs() < 1e-6);
        assert!((quad.row_ratios[0] - 0.5).abs() < 1e-6);

        // Triple layout rejects 4 panes
        let overflow = MultiPaneLayout {
            preset: LayoutPreset::Triple,
            ..quad.clone()
        }
        .validated()
        .unwrap_err();
        assert_eq!(overflow.to_payload().code, ErrorCode::InvalidInput);

        // Duplicate pane IDs rejected
        let dup = MultiPaneLayout {
            preset: LayoutPreset::Double,
            active_pane_id: "p1".to_string(),
            panes: vec![
                PaneDescriptor {
                    id: "p1".to_string(),
                    content: PaneContent::Chat {
                        workspace_path: None,
                        conversation_id: None,
                    },
                },
                PaneDescriptor {
                    id: "p1".to_string(),
                    content: PaneContent::Preview {
                        workspace_path: None,
                        file_path: "README.md".to_string(),
                        title: None,
                    },
                },
            ],
            col_ratios: vec![0.5, 0.5],
            row_ratios: vec![1.0],
        }
        .validated()
        .unwrap_err();
        assert_eq!(dup.to_payload().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn merges_builtin_and_acp_slash_commands_without_duplicates() {
        let acp = vec![
            SlashCommandInfo {
                name: "compact".to_string(),
                command: "/compact".to_string(),
                description: "ACP compact description".to_string(),
                shortcut: None,
                argument_hint: None,
                source: SlashCommandSource::Acp,
                execution: SlashCommandExecution::PromptPassthrough,
            },
            SlashCommandInfo {
                name: "plan".to_string(),
                command: "/plan".to_string(),
                description: "Plan carefully before executing a task.".to_string(),
                shortcut: None,
                argument_hint: None,
                source: SlashCommandSource::Acp,
                execution: SlashCommandExecution::PromptPassthrough,
            },
        ];

        let merged = merge_slash_commands(&acp);
        // Should not duplicate `compact` and should preserve its CoreAction execution
        let compacts: Vec<_> = merged.iter().filter(|c| c.name == "compact").collect();
        assert_eq!(compacts.len(), 1);
        assert_eq!(compacts[0].execution, SlashCommandExecution::CoreAction);
        assert_eq!(compacts[0].source, SlashCommandSource::Builtin);

        // Should include all 10 built-ins plus dynamic `plan`
        assert!(merged.iter().any(|c| c.name == "fork" && c.execution == SlashCommandExecution::CoreAction));
        assert!(merged.iter().any(|c| c.name == "btw" && c.execution == SlashCommandExecution::CoreAction));
        assert!(merged.iter().any(|c| c.name == "plan" && c.source == SlashCommandSource::Acp));
    }
}
