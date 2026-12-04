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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HistoryItem {
    User { text: String },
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
}
