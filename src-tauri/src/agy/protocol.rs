use std::collections::{HashMap, HashSet};

use serde_json::{json, Value};

use crate::core::{
    sanitize_acp_title, AccountQuotaSnapshot, AgentOption, ChangedFileStatus, CoreEvent,
    EffortLevel, ElicitationAction, ElicitationField, ElicitationFieldKind, ElicitationOption,
    ElicitationRequest, ExecutionMode, FileDiff, HistoryAttachment, HistoryItem, McpServerInfo,
    ModelOption, PermissionDecision, PermissionRequest, PluginInfo, QuotaBucket, QuotaGroup,
    SessionChangedFile, SessionFilesChangedEvent, SlashCommandExecution, SlashCommandInfo,
    SlashCommandSource, TextDeltaEvent, TokenUsage, ToolCallState, ToolCallStatus,
    ToolUpdateEvent, UsageUpdateEvent,
};
use crate::error::{AppError, ErrorCode};
use crate::media::ResolvedMediaAttachments;

#[derive(Debug, Clone)]
pub enum AcpInbound {
    Response {
        id: Value,
        result: Option<Value>,
        error: Option<Value>,
    },
    Request {
        id: Value,
        method: String,
        params: Value,
    },
    Notification {
        method: String,
        params: Value,
    },
}

#[derive(Debug, Clone)]
pub struct ParsedPermissionRequest {
    pub rpc_id: Value,
    pub request: PermissionRequest,
    pub allow_option_id: Option<String>,
    pub deny_option_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ParsedElicitationRequest {
    pub rpc_id: Value,
    pub request: ElicitationRequest,
}

pub fn build_initialize_request(id: u64) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "initialize",
        "params": {
            "protocolVersion": 1,
            "clientCapabilities": {
                "elicitation": {
                    "form": {}
                }
            },
            "clientInfo": {
                "name": "gemini-code",
                "version": env!("CARGO_PKG_VERSION")
            }
        }
    })
}

pub fn build_session_new_request(id: u64, workspace_path: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "session/new",
        "params": {
            "cwd": workspace_path,
            "mcpServers": []
        }
    })
}

pub fn build_session_load_request(id: u64, conversation_id: &str, workspace_path: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "session/load",
        "params": {
            "sessionId": conversation_id,
            "cwd": workspace_path,
            "mcpServers": []
        }
    })
}

pub fn build_session_fork_request(id: u64, acp_session_id: &str, workspace_path: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "session/fork",
        "params": {
            "sessionId": acp_session_id,
            "cwd": workspace_path,
            "mcpServers": []
        }
    })
}

pub fn build_prompt_request(
    id: u64,
    acp_session_id: &str,
    text: &str,
    attachments: &[String],
    context_blocks: &[String],
    extra_resource_links: &[(String, String)],
    media: &ResolvedMediaAttachments,
) -> Value {
    let mut blocks = Vec::new();
    for ctx in context_blocks {
        let trimmed = ctx.trim();
        if !trimmed.is_empty() {
            blocks.push(json!({
                "type": "text",
                "text": trimmed
            }));
        }
    }
    if !text.trim().is_empty() {
        blocks.push(json!({
            "type": "text",
            "text": text
        }));
    }
    for img in &media.image_blocks {
        blocks.push(json!({
            "type": "image",
            "data": img.data,
            "mimeType": img.mime_type
        }));
    }
    for path in attachments {
        let trimmed = path.trim();
        if !trimmed.is_empty() {
            blocks.push(json!({
                "type": "resource_link",
                "uri": format!("file:///{}", trimmed.replace('\\', "/")),
                "name": trimmed
            }));
        }
    }
    for res in &media.resource_links {
        let mut obj = json!({
            "type": "resource_link",
            "uri": res.uri,
            "name": res.name
        });
        if let Some(ref mime) = res.mime_type {
            obj["mimeType"] = json!(mime);
        }
        blocks.push(obj);
    }
    for (uri, name) in extra_resource_links {
        blocks.push(json!({
            "type": "resource_link",
            "uri": uri,
            "name": name
        }));
    }
    if blocks.is_empty() {
        blocks.push(json!({
            "type": "text",
            "text": text
        }));
    }
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "session/prompt",
        "params": {
            "sessionId": acp_session_id,
            "prompt": blocks
        }
    })
}

pub fn build_cancel_notification(acp_session_id: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "method": "session/cancel",
        "params": {
            "sessionId": acp_session_id
        }
    })
}

pub fn build_set_mode_request(id: u64, acp_session_id: &str, mode: ExecutionMode) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "session/set_mode",
        "params": {
            "sessionId": acp_session_id,
            "modeId": mode.as_acp_mode()
        }
    })
}

pub fn build_set_config_option_request(
    id: u64,
    acp_session_id: &str,
    config_id: &str,
    value: &str,
) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "session/set_config_option",
        "params": {
            "sessionId": acp_session_id,
            "configId": config_id,
            "value": value
        }
    })
}

pub fn build_set_effort_request(id: u64, acp_session_id: &str, effort: EffortLevel) -> Value {
    build_set_config_option_request(id, acp_session_id, "thought_level", effort.as_acp_effort())
}

pub fn build_permission_response(
    rpc_id: Value,
    decision: PermissionDecision,
    allow_option_id: Option<&str>,
    deny_option_id: Option<&str>,
) -> Value {
    let outcome = match decision {
        PermissionDecision::AllowOnce => {
            if let Some(opt) = allow_option_id {
                json!({ "outcome": "selected", "optionId": opt })
            } else {
                json!({ "outcome": "selected", "optionId": "allow_once" })
            }
        }
        PermissionDecision::Deny => {
            if let Some(opt) = deny_option_id {
                json!({ "outcome": "selected", "optionId": opt })
            } else {
                json!({ "outcome": "cancelled" })
            }
        }
    };

    json!({
        "jsonrpc": "2.0",
        "id": rpc_id,
        "result": {
            "outcome": outcome
        }
    })
}

pub fn build_elicitation_response(
    rpc_id: Value,
    action: ElicitationAction,
    content: Option<serde_json::Map<String, Value>>,
) -> Value {
    let action_str = match action {
        ElicitationAction::Accept => "accept",
        ElicitationAction::Decline => "decline",
        ElicitationAction::Cancel => "cancel",
    };

    let result = match action {
        ElicitationAction::Accept => json!({
            "action": action_str,
            "content": Value::Object(content.unwrap_or_default())
        }),
        ElicitationAction::Decline | ElicitationAction::Cancel => json!({
            "action": action_str
        }),
    };

    json!({
        "jsonrpc": "2.0",
        "id": rpc_id,
        "result": result
    })
}

pub fn parse_acp_line(line: &str) -> Result<AcpInbound, AppError> {
    let value: Value = serde_json::from_str(line).map_err(|err| {
        AppError::with_details(
            ErrorCode::AgyProtocolError,
            "Malformed JSON-RPC frame from agy acp",
            err.to_string(),
        )
    })?;

    let obj = value.as_object().ok_or_else(|| {
        AppError::new(
            ErrorCode::AgyProtocolError,
            "Expected JSON object frame from agy acp",
        )
    })?;

    let id = obj.get("id").cloned();
    let method = obj.get("method").and_then(Value::as_str).map(ToOwned::to_owned);

    match (id, method) {
        (Some(id), Some(method)) => Ok(AcpInbound::Request {
            id,
            method,
            params: obj.get("params").cloned().unwrap_or(Value::Null),
        }),
        (Some(id), None) => Ok(AcpInbound::Response {
            id,
            result: obj.get("result").cloned(),
            error: obj.get("error").cloned(),
        }),
        (None, Some(method)) => Ok(AcpInbound::Notification {
            method,
            params: obj.get("params").cloned().unwrap_or(Value::Null),
        }),
        (None, None) => Err(AppError::new(
            ErrorCode::AgyProtocolError,
            "JSON-RPC frame missing both id and method",
        )),
    }
}

pub fn translate_session_update(
    session_id: &str,
    turn_id: &str,
    params: &Value,
) -> Option<CoreEvent> {
    let update = params.get("update").unwrap_or(params);
    let kind = update
        .get("sessionUpdate")
        .or_else(|| update.get("type"))
        .and_then(Value::as_str)?;

    match kind {
        "agent_message_chunk" | "agent_thought_chunk" => {
            let delta = extract_chunk_text(update)?;
            Some(CoreEvent::TextDelta(TextDeltaEvent {
                session_id: session_id.to_string(),
                turn_id: turn_id.to_string(),
                delta,
                is_thinking: kind == "agent_thought_chunk",
            }))
        }
        "tool_call" | "tool_call_update" => Some(CoreEvent::ToolUpdate(ToolUpdateEvent {
            session_id: session_id.to_string(),
            turn_id: turn_id.to_string(),
            tool: parse_tool_call_state(update),
        })),
        "usage_update" => {
            let usage = extract_token_usage(update)?;
            Some(CoreEvent::UsageUpdate(UsageUpdateEvent {
                session_id: session_id.to_string(),
                usage,
            }))
        }
        _ => None,
    }
}

/// Buffers and coalesces ACP `session/update` notifications into structured transcript items.
#[derive(Debug, Default)]
pub struct ReplayAccumulator {
    items: Vec<HistoryItem>,
    tool_indices: HashMap<String, usize>,
}

impl ReplayAccumulator {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn from_items(items: Vec<HistoryItem>) -> Self {
        let mut tool_indices = HashMap::new();
        for (idx, item) in items.iter().enumerate() {
            if let HistoryItem::Tool { tool } = item {
                tool_indices.insert(tool.call_id.clone(), idx);
            }
        }
        Self {
            items,
            tool_indices,
        }
    }

    pub fn push_user_message(&mut self, text: String, attachments: Vec<HistoryAttachment>) {
        if text.is_empty() && attachments.is_empty() {
            return;
        }
        self.items.push(HistoryItem::User { text, attachments });
    }

    pub fn ingest_replay_update(&mut self, params: &Value) {
        self.ingest_update_inner(params, true);
    }

    pub fn ingest_live_update(&mut self, params: &Value) {
        self.ingest_update_inner(params, false);
    }

    fn ingest_update_inner(&mut self, params: &Value, include_user_chunks: bool) {
        let update = params.get("update").unwrap_or(params);
        let Some(kind) = update
            .get("sessionUpdate")
            .or_else(|| update.get("type"))
            .and_then(Value::as_str)
        else {
            return;
        };

        match kind {
            "user_message_chunk" if include_user_chunks => {
                if let Some(delta) = extract_chunk_text(update) {
                    if delta.is_empty() {
                        return;
                    }
                    if let Some(HistoryItem::User { text, .. }) = self.items.last_mut() {
                        text.push_str(&delta);
                    } else {
                        self.items.push(HistoryItem::User {
                            text: delta,
                            attachments: Vec::new(),
                        });
                    }
                }
            }
            "agent_message_chunk" => {
                if let Some(delta) = extract_chunk_text(update) {
                    if delta.is_empty() {
                        return;
                    }
                    if let Some(HistoryItem::Assistant { text }) = self.items.last_mut() {
                        text.push_str(&delta);
                    } else {
                        self.items.push(HistoryItem::Assistant { text: delta });
                    }
                }
            }
            "agent_thought_chunk" => {
                if let Some(delta) = extract_chunk_text(update) {
                    if delta.is_empty() {
                        return;
                    }
                    if let Some(HistoryItem::Thinking { text }) = self.items.last_mut() {
                        text.push_str(&delta);
                    } else {
                        self.items.push(HistoryItem::Thinking { text: delta });
                    }
                }
            }
            "tool_call" | "tool_call_update" => {
                let incoming = parse_tool_call_state(update);
                let has_explicit_status = update.get("status").and_then(Value::as_str).is_some();
                let has_explicit_name = update
                    .get("title")
                    .or_else(|| update.get("name"))
                    .or_else(|| update.get("kind"))
                    .and_then(Value::as_str)
                    .is_some();
                let has_non_empty_params = incoming
                    .parameters
                    .as_object()
                    .map(|o| !o.is_empty())
                    .unwrap_or(!incoming.parameters.is_null());

                if let Some(&idx) = self.tool_indices.get(&incoming.call_id) {
                    if let Some(HistoryItem::Tool { tool }) = self.items.get_mut(idx) {
                        if has_explicit_status {
                            tool.status = incoming.status;
                        }
                        if has_explicit_name && (tool.name == "tool" || incoming.name != "tool") {
                            tool.name = incoming.name;
                        }
                        if has_non_empty_params {
                            tool.parameters = incoming.parameters;
                        }
                        if incoming.output.is_some() {
                            tool.output = incoming.output;
                        }
                        if incoming.diff.is_some() {
                            tool.diff = incoming.diff;
                        }
                        if incoming.error.is_some() {
                            tool.error = incoming.error;
                        }
                        if incoming.duration_ms.is_some() {
                            tool.duration_ms = incoming.duration_ms;
                        }
                        return;
                    }
                }

                let idx = self.items.len();
                self.tool_indices.insert(incoming.call_id.clone(), idx);
                self.items.push(HistoryItem::Tool { tool: incoming });
            }
            _ => {}
        }
    }

    /// Normalizes historical tool calls after `session/load` completes so completed turns
    /// without a trailing `tool_call_update` are not left stuck in `running` or `pending`.
    pub fn finalize_replay(&mut self) {
        for item in &mut self.items {
            if let HistoryItem::Tool { tool } = item {
                if matches!(
                    tool.status,
                    ToolCallStatus::Pending | ToolCallStatus::Running
                ) {
                    tool.status = if tool.error.is_some() {
                        ToolCallStatus::Error
                    } else {
                        ToolCallStatus::Done
                    };
                }
            }
        }
    }

    pub fn snapshot(&self) -> Vec<HistoryItem> {
        self.items.clone()
    }
}

#[derive(Debug, Clone)]
struct RawFileChange {
    call_id: String,
    path: String,
    old_text: Option<String>,
    new_text: Option<String>,
    fallback_status: Option<ChangedFileStatus>,
}

/// Consolidates file creations, edits, and deletions reported by ACP tool calls in a session.
#[derive(Debug, Default)]
pub struct ChangedFilesTracker {
    files: Vec<SessionChangedFile>,
    index_by_key: HashMap<String, usize>,
    seen_call_keys: HashMap<String, Vec<String>>,
}

impl ChangedFilesTracker {
    pub fn new() -> Self {
        Self::default()
    }

    /// Ingests an ACP `session/update` payload and returns `true` if the consolidated
    /// changed-files summary was modified.
    pub fn ingest_update(&mut self, params: &Value) -> bool {
        let changes = extract_raw_file_changes(params);
        if changes.is_empty() {
            return false;
        }
        let mut changed = false;
        for ch in changes {
            let key = normalize_file_key(&ch.path);
            if key.is_empty() {
                continue;
            }
            changed = true;
            if let Some(&idx) = self.index_by_key.get(&key) {
                let entry = &mut self.files[idx];
                let seen_calls = self.seen_call_keys.entry(key.clone()).or_default();
                let is_new_call = !seen_calls.iter().any(|id| id == &ch.call_id);
                if is_new_call {
                    seen_calls.push(ch.call_id.clone());
                    entry.edit_count = entry.edit_count.saturating_add(1);
                }
                entry.last_call_id = ch.call_id;
                if entry.original_text.is_none() && ch.old_text.is_some() {
                    entry.original_text = ch.old_text;
                }
                if ch.new_text.is_some() {
                    entry.modified_text = ch.new_text;
                }
                let orig = entry.original_text.as_deref().unwrap_or("");
                let modified = entry.modified_text.as_deref().unwrap_or("");
                let (hunks, additions, deletions) = compute_line_diff(orig, modified);
                entry.hunks = hunks;
                entry.additions = additions;
                entry.deletions = deletions;
                entry.status = determine_changed_status(orig, modified, Some(entry.status));
            } else {
                let orig = ch.old_text.as_deref().unwrap_or("");
                let modified = ch.new_text.as_deref().unwrap_or("");
                let (hunks, additions, deletions) = compute_line_diff(orig, modified);
                let status = determine_changed_status(orig, modified, ch.fallback_status);
                let idx = self.files.len();
                self.index_by_key.insert(key.clone(), idx);
                self.seen_call_keys.insert(key, vec![ch.call_id.clone()]);
                self.files.push(SessionChangedFile {
                    path: ch.path,
                    status,
                    additions,
                    deletions,
                    hunks,
                    original_text: ch.old_text,
                    modified_text: ch.new_text,
                    edit_count: 1,
                    last_call_id: ch.call_id,
                });
            }
        }
        changed
    }

    pub fn snapshot(&self, session_id: &str) -> SessionFilesChangedEvent {
        let mut total_additions = 0u32;
        let mut total_deletions = 0u32;
        for f in &self.files {
            total_additions = total_additions.saturating_add(f.additions);
            total_deletions = total_deletions.saturating_add(f.deletions);
        }
        SessionFilesChangedEvent {
            session_id: session_id.to_string(),
            files: self.files.clone(),
            total_additions,
            total_deletions,
        }
    }
}

fn normalize_file_key(path: &str) -> String {
    let normalized = path.trim().replace('\\', "/");
    #[cfg(windows)]
    {
        normalized.to_ascii_lowercase()
    }
    #[cfg(not(windows))]
    {
        normalized
    }
}

fn determine_changed_status(
    original: &str,
    modified: &str,
    hint: Option<ChangedFileStatus>,
) -> ChangedFileStatus {
    if original.is_empty() && !modified.is_empty() {
        return ChangedFileStatus::Created;
    }
    if !original.is_empty() && modified.is_empty() {
        return ChangedFileStatus::Deleted;
    }
    hint.unwrap_or(ChangedFileStatus::Modified)
}

fn extract_raw_file_changes(params: &Value) -> Vec<RawFileChange> {
    let update = params.get("update").unwrap_or(params);
    let Some(kind) = update
        .get("sessionUpdate")
        .or_else(|| update.get("type"))
        .and_then(Value::as_str)
    else {
        return Vec::new();
    };
    if !matches!(kind, "tool_call" | "tool_call_update") {
        return Vec::new();
    }

    let call_id = update
        .get("toolCallId")
        .or_else(|| update.get("id"))
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();

    let mut out = Vec::new();

    // Primary: explicit ACP `content: [{ type: "diff", path, oldText, newText }]` blocks.
    if let Some(contents) = update.get("content").and_then(Value::as_array) {
        for item in contents {
            if item.get("type").and_then(Value::as_str) == Some("diff") {
                let path = item
                    .get("path")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .unwrap_or("");
                if path.is_empty() {
                    continue;
                }
                let old_text = item
                    .get("oldText")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned);
                let new_text = item
                    .get("newText")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned);
                out.push(RawFileChange {
                    call_id: call_id.clone(),
                    path: path.to_string(),
                    old_text,
                    new_text,
                    fallback_status: None,
                });
            }
        }
    }

    if !out.is_empty() {
        return out;
    }

    // Fallback: extract file write/edit metadata from tool parameters when no explicit diff block exists.
    let tool_name = update
        .get("name")
        .or_else(|| update.get("title"))
        .or_else(|| update.get("kind"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    let params_obj = update
        .get("rawInput")
        .or_else(|| update.get("parameters"))
        .or_else(|| update.get("args"));
    let Some(obj) = params_obj.and_then(Value::as_object) else {
        return out;
    };

    let path = obj
        .get("Path")
        .or_else(|| obj.get("path"))
        .or_else(|| obj.get("filePath"))
        .or_else(|| obj.get("file_path"))
        .or_else(|| obj.get("TargetFile"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let Some(path) = path else {
        return out;
    };

    let is_write = tool_name.contains("write_file")
        || tool_name.contains("create_file")
        || tool_name.contains("write_to_file");
    let is_edit = tool_name.contains("edit_file")
        || tool_name.contains("replace_file")
        || tool_name.contains("patch");

    if is_write {
        if let Some(content) = obj
            .get("Content")
            .or_else(|| obj.get("content"))
            .or_else(|| obj.get("CodeContent"))
            .and_then(Value::as_str)
        {
            out.push(RawFileChange {
                call_id,
                path: path.to_string(),
                old_text: Some(String::new()),
                new_text: Some(content.to_string()),
                fallback_status: Some(ChangedFileStatus::Created),
            });
        }
    } else if is_edit {
        let old_text = obj
            .get("Target")
            .or_else(|| obj.get("oldText"))
            .or_else(|| obj.get("old_string"))
            .or_else(|| obj.get("TargetContent"))
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let new_text = obj
            .get("Replacement")
            .or_else(|| obj.get("newText"))
            .or_else(|| obj.get("new_string"))
            .or_else(|| obj.get("ReplacementContent"))
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        if old_text.is_some() || new_text.is_some() {
            out.push(RawFileChange {
                call_id,
                path: path.to_string(),
                old_text,
                new_text,
                fallback_status: Some(ChangedFileStatus::Modified),
            });
        }
    }

    out
}

/// Computes a unified diff string plus exact `(additions, deletions)` counts between two texts.
/// Uses line-level LCS for normal files and falls back to full replace for very large files.
fn compute_line_diff(old_text: &str, new_text: &str) -> (String, u32, u32) {
    let old_lines: Vec<&str> = old_text.lines().collect();
    let new_lines: Vec<&str> = new_text.lines().collect();

    if old_lines.is_empty() && new_lines.is_empty() {
        return (String::new(), 0, 0);
    }

    // Guard DP memory for huge files (> 1000 lines on either side).
    if old_lines.len().saturating_mul(new_lines.len()) > 400_000 {
        let mut hunks = String::new();
        for line in &old_lines {
            hunks.push('-');
            hunks.push_str(line);
            hunks.push('\n');
        }
        for line in &new_lines {
            hunks.push('+');
            hunks.push_str(line);
            hunks.push('\n');
        }
        return (hunks, new_lines.len() as u32, old_lines.len() as u32);
    }

    let n = old_lines.len();
    let m = new_lines.len();
    let mut dp = vec![vec![0u32; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            dp[i][j] = if old_lines[i] == new_lines[j] {
                dp[i + 1][j + 1] + 1
            } else {
                dp[i + 1][j].max(dp[i][j + 1])
            };
        }
    }

    let mut hunks = String::new();
    let mut additions = 0u32;
    let mut deletions = 0u32;
    let (mut i, mut j) = (0usize, 0usize);
    while i < n && j < m {
        if old_lines[i] == new_lines[j] {
            hunks.push(' ');
            hunks.push_str(old_lines[i]);
            hunks.push('\n');
            i += 1;
            j += 1;
        } else if dp[i + 1][j] >= dp[i][j + 1] {
            hunks.push('-');
            hunks.push_str(old_lines[i]);
            hunks.push('\n');
            deletions += 1;
            i += 1;
        } else {
            hunks.push('+');
            hunks.push_str(new_lines[j]);
            hunks.push('\n');
            additions += 1;
            j += 1;
        }
    }
    while i < n {
        hunks.push('-');
        hunks.push_str(old_lines[i]);
        hunks.push('\n');
        deletions += 1;
        i += 1;
    }
    while j < m {
        hunks.push('+');
        hunks.push_str(new_lines[j]);
        hunks.push('\n');
        additions += 1;
        j += 1;
    }

    (hunks, additions, deletions)
}

fn parse_tool_call_state(update: &Value) -> ToolCallState {
    let call_id = update
        .get("toolCallId")
        .or_else(|| update.get("id"))
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();
    let name = update
        .get("title")
        .or_else(|| update.get("name"))
        .or_else(|| update.get("kind"))
        .and_then(Value::as_str)
        .unwrap_or("tool")
        .to_string();
    let status = parse_tool_status(update.get("status").and_then(Value::as_str));
    let parameters = update
        .get("rawInput")
        .or_else(|| update.get("parameters"))
        .or_else(|| update.get("args"))
        .cloned()
        .unwrap_or_else(|| json!({}));
    let output = extract_tool_output(update);
    let diff = extract_file_diff(update);
    let error = update
        .get("error")
        .and_then(|e| e.get("message").or(Some(e)))
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let duration_ms = update.get("durationMs").and_then(Value::as_u64);

    ToolCallState {
        call_id,
        name,
        status,
        parameters,
        output,
        diff,
        error,
        duration_ms,
    }
}

pub fn parse_permission_request(
    session_id: &str,
    rpc_id: Value,
    params: &Value,
) -> ParsedPermissionRequest {
    let tool_call = params.get("toolCall").unwrap_or(params);
    let request_id = tool_call
        .get("toolCallId")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| rpc_id.to_string());
    let tool_name = tool_call
        .get("kind")
        .or_else(|| tool_call.get("name"))
        .or_else(|| tool_call.get("title"))
        .and_then(Value::as_str)
        .unwrap_or("tool")
        .to_string();
    let summary = tool_call
        .get("title")
        .or_else(|| params.get("message"))
        .and_then(Value::as_str)
        .unwrap_or("Tool execution requires approval")
        .to_string();
    let parameters = tool_call
        .get("rawInput")
        .or_else(|| tool_call.get("parameters"))
        .cloned()
        .unwrap_or_else(|| json!({}));
    let diff = extract_file_diff(tool_call);

    let mut allow_option_id = None;
    let mut deny_option_id = None;
    if let Some(options) = params.get("options").and_then(Value::as_array) {
        for opt in options {
            let kind = opt.get("kind").and_then(Value::as_str).unwrap_or("");
            let id = opt.get("optionId").and_then(Value::as_str);
            if let Some(id) = id {
                if allow_option_id.is_none() && (kind == "allow_once" || kind == "allow") {
                    allow_option_id = Some(id.to_string());
                } else if deny_option_id.is_none()
                    && (kind == "reject_once" || kind == "deny" || kind == "reject")
                {
                    deny_option_id = Some(id.to_string());
                }
            }
        }
    }

    ParsedPermissionRequest {
        rpc_id,
        request: PermissionRequest {
            request_id,
            session_id: session_id.to_string(),
            tool_name,
            summary,
            parameters,
            diff,
        },
        allow_option_id,
        deny_option_id,
    }
}

pub fn parse_elicitation_request(
    session_id: &str,
    rpc_id: Value,
    params: &Value,
) -> ParsedElicitationRequest {
    let tool_call_id = params
        .get("toolCallId")
        .or_else(|| params.get("tool_call_id"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let request_id = match &rpc_id {
        Value::String(s) if !s.trim().is_empty() => s.clone(),
        other => other.to_string(),
    };

    let mode = params
        .get("mode")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("form")
        .to_string();

    let message = params
        .get("message")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("The agent has a question.")
        .to_string();

    let raw_schema = params
        .get("requestedSchema")
        .or_else(|| params.get("requested_schema"))
        .cloned()
        .unwrap_or_else(|| json!({}));

    let fields = parse_elicitation_schema_fields(&raw_schema);

    ParsedElicitationRequest {
        rpc_id,
        request: ElicitationRequest {
            request_id,
            session_id: session_id.to_string(),
            tool_call_id,
            mode,
            message,
            fields,
            raw_schema,
        },
    }
}

fn parse_elicitation_schema_fields(schema: &Value) -> Vec<ElicitationField> {
    let Some(props) = schema.get("properties").and_then(Value::as_object) else {
        return Vec::new();
    };

    let required_set: HashSet<&str> = schema
        .get("required")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();

    // Identify `*_other` sibling fields paired with choice fields (e.g. `q1_other` -> `q1`).
    let mut paired_other_keys: HashSet<String> = HashSet::new();
    for key in props.keys() {
        if let Some(base) = key.strip_suffix("_other") {
            if let Some(base_prop) = props.get(base) {
                let (base_kind, _) = classify_elicitation_property(base_prop);
                if matches!(
                    base_kind,
                    ElicitationFieldKind::SingleSelect | ElicitationFieldKind::MultiSelect
                ) {
                    paired_other_keys.insert(key.clone());
                }
            }
        }
    }

    let mut keys: Vec<&String> = props
        .keys()
        .filter(|k| !paired_other_keys.contains(k.as_str()))
        .collect();
    keys.sort_by(|a, b| compare_field_keys_naturally(a, b));

    let mut fields = Vec::with_capacity(keys.len());
    for key in keys {
        let prop = &props[key];
        let (kind, options) = classify_elicitation_property(prop);
        let label = prop
            .get("title")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(key.as_str())
            .to_string();
        let description = prop
            .get("description")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let default_value = prop.get("default").cloned();

        let other_key = format!("{key}_other");
        let (other_field_name, other_label) = if paired_other_keys.contains(&other_key) {
            let lbl = props
                .get(&other_key)
                .and_then(|p| p.get("title"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Other")
                .to_string();
            (Some(other_key), Some(lbl))
        } else {
            (None, None)
        };

        fields.push(ElicitationField {
            name: key.clone(),
            label,
            description,
            kind,
            required: required_set.contains(key.as_str()),
            options,
            other_field_name,
            other_label,
            default_value,
        });
    }

    fields
}

fn classify_elicitation_property(prop: &Value) -> (ElicitationFieldKind, Vec<ElicitationOption>) {
    let ty = prop.get("type").and_then(Value::as_str).unwrap_or("string");

    if ty == "array" {
        let items = prop.get("items").unwrap_or(&Value::Null);
        let opts = extract_schema_options(items);
        if !opts.is_empty() {
            return (ElicitationFieldKind::MultiSelect, opts);
        }
        return (ElicitationFieldKind::Text, Vec::new());
    }

    if ty == "boolean" {
        return (ElicitationFieldKind::Boolean, Vec::new());
    }

    if ty == "number" || ty == "integer" {
        return (ElicitationFieldKind::Number, Vec::new());
    }

    let opts = extract_schema_options(prop);
    if !opts.is_empty() {
        return (ElicitationFieldKind::SingleSelect, opts);
    }

    (ElicitationFieldKind::Text, Vec::new())
}

fn extract_schema_options(node: &Value) -> Vec<ElicitationOption> {
    if let Some(variants) = node
        .get("oneOf")
        .or_else(|| node.get("anyOf"))
        .and_then(Value::as_array)
    {
        let mut out = Vec::with_capacity(variants.len());
        for item in variants {
            let Some(val) = item.get("const").and_then(value_to_option_string) else {
                continue;
            };
            let label = item
                .get("title")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(val.as_str())
                .to_string();
            let description = item
                .get("description")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            out.push(ElicitationOption {
                value: val,
                label,
                description,
            });
        }
        if !out.is_empty() {
            return out;
        }
    }

    if let Some(enum_vals) = node.get("enum").and_then(Value::as_array) {
        let enum_names = node.get("enumNames").and_then(Value::as_array);
        let mut out = Vec::with_capacity(enum_vals.len());
        for (idx, item) in enum_vals.iter().enumerate() {
            let Some(val) = value_to_option_string(item) else {
                continue;
            };
            let label = enum_names
                .and_then(|names| names.get(idx))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(val.as_str())
                .to_string();
            out.push(ElicitationOption {
                value: val,
                label,
                description: None,
            });
        }
        return out;
    }

    Vec::new()
}

fn value_to_option_string(val: &Value) -> Option<String> {
    match val {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

fn compare_field_keys_naturally(a: &str, b: &str) -> std::cmp::Ordering {
    fn split_prefix_num(s: &str) -> (&str, Option<u64>) {
        let idx = s.find(|c: char| c.is_ascii_digit());
        if let Some(i) = idx {
            let (prefix, rest) = s.split_at(i);
            if let Ok(num) = rest.parse::<u64>() {
                return (prefix, Some(num));
            }
        }
        (s, None)
    }

    let (ap, an) = split_prefix_num(a);
    let (bp, bn) = split_prefix_num(b);
    ap.cmp(bp).then_with(|| an.cmp(&bn)).then_with(|| a.cmp(b))
}

pub fn extract_token_usage(value: &Value) -> Option<TokenUsage> {
    let usage = value
        .get("usage")
        .or_else(|| value.get("_meta").and_then(|m| m.get("usage")))
        .unwrap_or(value);

    let input_tokens = usage
        .get("inputTokens")
        .or_else(|| usage.get("input_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let output_tokens = usage
        .get("outputTokens")
        .or_else(|| usage.get("output_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let thinking_tokens = usage
        .get("thinkingTokens")
        .or_else(|| usage.get("thinking_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let cache_read_tokens = usage
        .get("cacheReadTokens")
        .or_else(|| usage.get("cache_read_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let total_tokens = usage
        .get("totalTokens")
        .or_else(|| usage.get("total_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or_else(|| {
            input_tokens
                .saturating_add(output_tokens)
                .saturating_add(thinking_tokens)
        });

    if input_tokens == 0
        && output_tokens == 0
        && thinking_tokens == 0
        && cache_read_tokens == 0
        && total_tokens == 0
    {
        return None;
    }

    Some(TokenUsage {
        input_tokens,
        output_tokens,
        thinking_tokens,
        cache_read_tokens,
        total_tokens,
    })
}

/// Extracts dynamic slash commands from an ACP `available_commands_update` notification.
pub fn parse_available_commands_update(params: &Value) -> Option<Vec<SlashCommandInfo>> {
    let update = params.get("update").unwrap_or(params);
    let kind = update
        .get("sessionUpdate")
        .or_else(|| update.get("type"))
        .and_then(Value::as_str)?;
    if kind != "available_commands_update" {
        return None;
    }
    let raw_list = update.get("availableCommands").and_then(Value::as_array)?;
    let mut out = Vec::with_capacity(raw_list.len());
    for item in raw_list {
        let Some(raw_name) = item.get("name").and_then(Value::as_str) else {
            continue;
        };
        let name = raw_name.trim().trim_start_matches('/').to_string();
        if name.is_empty() {
            continue;
        }
        let description = item
            .get("description")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let argument_hint = item
            .get("input")
            .and_then(|i| i.get("hint"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        out.push(SlashCommandInfo {
            command: format!("/{name}"),
            name,
            description,
            shortcut: None,
            argument_hint,
            source: SlashCommandSource::Acp,
            execution: SlashCommandExecution::PromptPassthrough,
        });
    }
    Some(out)
}

/// Extracts a human-readable session title from a `session/new` or `session/load` RPC response.
pub fn extract_session_title_from_response(value: &Value) -> Option<String> {
    let raw = value
        .get("title")
        .or_else(|| value.get("sessionTitle"))
        .and_then(Value::as_str)?;
    sanitize_acp_title(raw)
}

/// Extracts a human-readable session title from an ACP `session/update` notification
/// (such as `session_info_update`), ignoring unrelated updates like `tool_call`.
pub fn extract_session_title_from_update(params: &Value) -> Option<String> {
    let update = params.get("update").unwrap_or(params);
    let kind = update
        .get("sessionUpdate")
        .or_else(|| update.get("type"))
        .and_then(Value::as_str)?;
    if !matches!(
        kind,
        "session_info_update" | "session_title_update" | "title_update"
    ) {
        return None;
    }
    let raw = update
        .get("title")
        .or_else(|| update.get("sessionTitle"))
        .and_then(Value::as_str)?;
    sanitize_acp_title(raw)
}

/// Extracts `(used_tokens, optional_max_tokens)` representing the active context window fill
/// from an ACP `usage_update` notification or `session/prompt` result.
pub fn extract_context_snapshot(value: &Value) -> Option<(u64, Option<u64>)> {
    let update = value.get("update").unwrap_or(value);
    let reported_max = update
        .get("size")
        .or_else(|| update.get("contextWindow"))
        .or_else(|| update.get("maxTokens"))
        .or_else(|| update.get("max_tokens"))
        .and_then(Value::as_u64)
        .filter(|&m| m > 0);

    if let Some(used) = update
        .get("used")
        .or_else(|| update.get("contextUsed"))
        .or_else(|| update.get("usedTokens"))
        .and_then(Value::as_u64)
    {
        return Some((used, reported_max));
    }

    let usage = extract_token_usage(update)?;
    let used = usage.input_tokens.saturating_add(usage.output_tokens);
    if used > 0 {
        Some((used, reported_max))
    } else {
        None
    }
}

pub fn parse_models_tsv(stdout: &str) -> Vec<ModelOption> {
    let mut models = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.splitn(2, '\t');
        let Some(id) = parts.next().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let label = parts
            .next()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(id);

        // `agy models` encodes effort tiers directly into each model ID/label
        // (e.g. `gemini-4-neon-medium` -> `Gemini 4 Neon (Medium)`), so exposing
        // a separate effort selector duplicates and conflicts with the model choice.
        models.push(ModelOption {
            id: id.to_string(),
            label: label.to_string(),
            supports_effort: false,
        });
    }
    models
}

pub fn parse_conversations_list(stdout: &str) -> Vec<(String, String)> {
    let mut items = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("No saved conversations")
            || trimmed.starts_with("ID")
            || trimmed.starts_with("---")
        {
            continue;
        }
        let mut cols = trimmed.split_whitespace();
        let Some(first) = cols.next() else {
            continue;
        };
        if uuid::Uuid::parse_str(first).is_ok() {
            let rest: Vec<&str> = cols.collect();
            let title = if rest.is_empty() {
                first.to_string()
            } else {
                rest.join(" ")
            };
            items.push((first.to_string(), title));
        }
    }
    items
}

pub fn parse_mcp_list(stdout: &str) -> Vec<McpServerInfo> {
    let mut servers = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("NAME")
            || trimmed.starts_with("No MCP")
            || trimmed.starts_with("---")
        {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(name) = parts.next() else {
            continue;
        };
        let Some(transport_type) = parts.next() else {
            continue;
        };
        let Some(status) = parts.next() else {
            continue;
        };
        let rest: Vec<&str> = parts.collect();
        servers.push(McpServerInfo {
            name: name.to_string(),
            transport_type: transport_type.to_string(),
            enabled: status.eq_ignore_ascii_case("enabled"),
            target: rest.join(" "),
        });
    }
    servers
}

pub fn parse_plugin_list(stdout: &str) -> Vec<PluginInfo> {
    let mut plugins: Vec<PluginInfo> = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("Installed plugins")
            || trimmed.starts_with("No plugins")
        {
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("- ") {
            let (name, meta) = match rest.split_once('(') {
                Some((n, m)) => (n.trim(), m.trim_end_matches(')').trim()),
                None => (rest.trim(), ""),
            };
            let mut enabled = false;
            let mut version = None;
            for token in meta.split(',').map(str::trim).filter(|s| !s.is_empty()) {
                if token.eq_ignore_ascii_case("enabled") {
                    enabled = true;
                } else if token.eq_ignore_ascii_case("disabled") {
                    enabled = false;
                } else if version.is_none() {
                    version = Some(token.to_string());
                }
            }
            plugins.push(PluginInfo {
                name: name.to_string(),
                enabled,
                version,
                source: None,
                components: Vec::new(),
            });
        } else if let Some(current) = plugins.last_mut() {
            if let Some(src) = trimmed.strip_prefix("Source:") {
                let s = src.trim();
                if !s.is_empty() {
                    current.source = Some(s.to_string());
                }
            } else if let Some(comp) = trimmed.strip_prefix("Components:") {
                current.components = comp
                    .split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
                    .collect();
            }
        }
    }
    plugins
}

pub fn parse_agents_list(stdout: &str) -> Vec<AgentOption> {
    let mut agents = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("No ")
            || trimmed.starts_with("NAME")
            || trimmed.starts_with("Available")
        {
            continue;
        }
        let cleaned = trimmed.strip_prefix("- ").unwrap_or(trimmed);
        if let Some((id, desc)) = cleaned.split_once('\t') {
            let id = id.trim();
            let desc = desc.trim();
            if !id.is_empty() {
                agents.push(AgentOption {
                    id: id.to_string(),
                    name: id.to_string(),
                    description: if desc.is_empty() {
                        None
                    } else {
                        Some(desc.to_string())
                    },
                });
            }
        } else {
            let mut parts = cleaned.splitn(2, " - ");
            let id = parts.next().unwrap_or("").trim();
            let desc = parts.next().map(str::trim).filter(|s| !s.is_empty());
            if !id.is_empty() {
                agents.push(AgentOption {
                    id: id.to_string(),
                    name: id.to_string(),
                    description: desc.map(ToOwned::to_owned),
                });
            }
        }
    }
    agents
}

pub fn parse_usage_json(stdout: &str, fetched_at: i64) -> Result<AccountQuotaSnapshot, AppError> {
    let parsed: Value = serde_json::from_str(stdout.trim()).map_err(|err| {
        AppError::with_details(
            ErrorCode::AgyProtocolError,
            "Failed to parse JSON output from `agy usage --json`",
            err.to_string(),
        )
    })?;

    let data = parsed
        .get("command")
        .and_then(|c| c.get("data"))
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::AgyProtocolError,
                "Missing `command.data` in `agy usage --json` payload",
            )
        })?;

    let description = data
        .get("description")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);

    let mut groups = Vec::new();
    if let Some(raw_groups) = data.get("groups").and_then(Value::as_array) {
        for g in raw_groups {
            let name = g
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let g_desc = g
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let mut buckets = Vec::new();
            if let Some(raw_buckets) = g.get("buckets").and_then(Value::as_array) {
                for b in raw_buckets {
                    let id = b
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let b_name = b
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let b_desc = b
                        .get("description")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let window = b
                        .get("window")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let remaining_fraction = b
                        .get("remaining_fraction")
                        .and_then(Value::as_f64)
                        .unwrap_or(0.0)
                        .clamp(0.0, 1.0);
                    let reset_time = b
                        .get("reset_time")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned);
                    buckets.push(QuotaBucket {
                        id,
                        name: b_name,
                        description: b_desc,
                        window,
                        remaining_fraction,
                        reset_time,
                    });
                }
            }
            groups.push(QuotaGroup {
                name,
                description: g_desc,
                buckets,
            });
        }
    }

    Ok(AccountQuotaSnapshot {
        description,
        groups,
        fetched_at,
        stale: false,
    })
}

fn extract_chunk_text(update: &Value) -> Option<String> {
    if let Some(text) = update
        .get("content")
        .and_then(|c| c.get("text"))
        .and_then(Value::as_str)
    {
        return Some(text.to_string());
    }
    update
        .get("text")
        .or_else(|| update.get("text_delta"))
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
}

fn parse_tool_status(raw: Option<&str>) -> ToolCallStatus {
    match raw.unwrap_or("running") {
        "pending" => ToolCallStatus::Pending,
        "in_progress" | "running" => ToolCallStatus::Running,
        "awaiting_permission" => ToolCallStatus::AwaitingPermission,
        "completed" | "done" => ToolCallStatus::Done,
        "denied" | "cancelled" => ToolCallStatus::Denied,
        "failed" | "error" => ToolCallStatus::Error,
        _ => ToolCallStatus::Running,
    }
}

fn extract_tool_output(update: &Value) -> Option<String> {
    if let Some(out) = update
        .get("rawOutput")
        .or_else(|| update.get("output"))
        .or_else(|| update.get("result"))
    {
        return match out {
            Value::Null => None,
            Value::String(s) => Some(s.clone()),
            other => Some(other.to_string()),
        };
    }
    if let Some(contents) = update.get("content").and_then(Value::as_array) {
        let texts: Vec<&str> = contents
            .iter()
            .filter_map(|item| {
                item.get("content")
                    .and_then(|c| c.get("text"))
                    .or_else(|| item.get("text"))
                    .and_then(Value::as_str)
            })
            .collect();
        if !texts.is_empty() {
            return Some(texts.join("\n"));
        }
    }
    None
}

fn extract_file_diff(update: &Value) -> Option<FileDiff> {
    let contents = update.get("content").and_then(Value::as_array)?;
    for item in contents {
        if item.get("type").and_then(Value::as_str) == Some("diff") {
            let path = item
                .get("path")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let old_text = item.get("oldText").and_then(Value::as_str).unwrap_or("");
            let new_text = item.get("newText").and_then(Value::as_str).unwrap_or("");
            let mut hunks = String::new();
            let mut additions = 0u32;
            let mut deletions = 0u32;
            for line in old_text.lines() {
                deletions += 1;
                hunks.push('-');
                hunks.push_str(line);
                hunks.push('\n');
            }
            for line in new_text.lines() {
                additions += 1;
                hunks.push('+');
                hunks.push_str(line);
                hunks.push('\n');
            }
            return Some(FileDiff {
                path,
                hunks,
                additions,
                deletions,
            });
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_and_malformed_acp_frames() {
        let resp = parse_acp_line(r#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}"#)
            .expect("parse response");
        assert!(matches!(resp, AcpInbound::Response { .. }));

        let notif = parse_acp_line(r#"{"jsonrpc":"2.0","method":"session/update","params":{}}"#)
            .expect("parse notification");
        assert!(matches!(notif, AcpInbound::Notification { .. }));

        let req = parse_acp_line(
            r#"{"jsonrpc":"2.0","id":7,"method":"session/request_permission","params":{}}"#,
        )
        .expect("parse request");
        assert!(matches!(req, AcpInbound::Request { .. }));

        let err = parse_acp_line("{broken-json").unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::AgyProtocolError);
    }

    #[test]
    fn translates_text_thought_and_tool_diff_updates() {
        let msg = json!({
            "update": {
                "sessionUpdate": "agent_message_chunk",
                "content": { "type": "text", "text": "Hello" }
            }
        });
        let ev = translate_session_update("s1", "t1", &msg).unwrap();
        match ev {
            CoreEvent::TextDelta(d) => {
                assert_eq!(d.delta, "Hello");
                assert!(!d.is_thinking);
            }
            _ => panic!("expected TextDelta"),
        }

        let thought = json!({
            "update": {
                "sessionUpdate": "agent_thought_chunk",
                "content": { "type": "text", "text": "Thinking..." }
            }
        });
        let ev = translate_session_update("s1", "t1", &thought).unwrap();
        match ev {
            CoreEvent::TextDelta(d) => {
                assert_eq!(d.delta, "Thinking...");
                assert!(d.is_thinking);
            }
            _ => panic!("expected thinking TextDelta"),
        }

        let tool = json!({
            "update": {
                "sessionUpdate": "tool_call_update",
                "toolCallId": "call-1",
                "title": "edit_file",
                "status": "completed",
                "content": [{
                    "type": "diff",
                    "path": "src/main.rs",
                    "oldText": "let x = 1;",
                    "newText": "let x = 2;\nlet y = 3;"
                }]
            }
        });
        let ev = translate_session_update("s1", "t1", &tool).unwrap();
        match ev {
            CoreEvent::ToolUpdate(t) => {
                assert_eq!(t.tool.status, ToolCallStatus::Done);
                let diff = t.tool.diff.expect("diff present");
                assert_eq!(diff.path, "src/main.rs");
                assert_eq!(diff.deletions, 1);
                assert_eq!(diff.additions, 2);
            }
            _ => panic!("expected ToolUpdate"),
        }
    }

    #[test]
    fn parses_permission_request_and_builds_decision_response() {
        let params = json!({
            "toolCall": {
                "toolCallId": "perm-99",
                "kind": "run_command",
                "title": "Run cargo test",
                "rawInput": { "command": "cargo test" }
            },
            "options": [
                { "optionId": "opt-allow", "kind": "allow_once", "name": "Allow" },
                { "optionId": "opt-deny", "kind": "reject_once", "name": "Deny" }
            ]
        });

        let parsed = parse_permission_request("s1", json!(42), &params);
        assert_eq!(parsed.request.request_id, "perm-99");
        assert_eq!(parsed.allow_option_id.as_deref(), Some("opt-allow"));
        assert_eq!(parsed.deny_option_id.as_deref(), Some("opt-deny"));

        let allow_resp = build_permission_response(
            parsed.rpc_id.clone(),
            PermissionDecision::AllowOnce,
            parsed.allow_option_id.as_deref(),
            parsed.deny_option_id.as_deref(),
        );
        assert_eq!(allow_resp["result"]["outcome"]["optionId"], "opt-allow");

        let deny_resp = build_permission_response(
            parsed.rpc_id,
            PermissionDecision::Deny,
            parsed.allow_option_id.as_deref(),
            parsed.deny_option_id.as_deref(),
        );
        assert_eq!(deny_resp["result"]["outcome"]["optionId"], "opt-deny");
    }

    #[test]
    fn parses_agy_models_tsv_output() {
        let sample = "\
gemini-4-neon-high\tGemini 4 Neon (High)
gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)
gemini-4-neon-medium\tGemini 4 Neon (Medium)
gemini-4-neon-low\tGemini 4 Neon (Low)
claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)
gemini-pro-orchestrator\tOrchestrator (Carbon)
";
        let models = parse_models_tsv(sample);
        assert_eq!(models.len(), 6);
        assert_eq!(models[0].id, "gemini-4-neon-high");
        assert_eq!(models[0].label, "Gemini 4 Neon (High)");
        assert!(models.iter().all(|m| !m.supports_effort));
    }

    #[test]
    fn parses_conversations_list_output() {
        assert!(parse_conversations_list("No saved conversations found.\n").is_empty());
        let sample = "c3b66b04-872b-4fbe-a3a4-058a026ef20a  2h ago  12 KB\n";
        let rows = parse_conversations_list(sample);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].0, "c3b66b04-872b-4fbe-a3a4-058a026ef20a");
    }

    #[test]
    fn parses_mcp_plugin_and_agents_outputs() {
        let mcp_out = "\
NAME             TYPE   STATUS    COMMAND/URL
frontend-design  stdio  enabled   node index.js
screenrove       http   disabled  https://screenrove.com/mcp
";
        let mcps = parse_mcp_list(mcp_out);
        assert_eq!(mcps.len(), 2);
        assert_eq!(mcps[0].name, "frontend-design");
        assert!(mcps[0].enabled);
        assert_eq!(mcps[0].target, "node index.js");
        assert_eq!(mcps[1].transport_type, "http");
        assert!(!mcps[1].enabled);

        let plugin_out = "\
Installed plugins:
- context7 (enabled, 1.0.1)
    Source:     antigravity-plugins-partners
    Components: 1 skill, 1 MCP server
- custom-rules (disabled)
    Components: 1 rule
";
        let plugins = parse_plugin_list(plugin_out);
        assert_eq!(plugins.len(), 2);
        assert_eq!(plugins[0].name, "context7");
        assert!(plugins[0].enabled);
        assert_eq!(plugins[0].version.as_deref(), Some("1.0.1"));
        assert_eq!(
            plugins[0].source.as_deref(),
            Some("antigravity-plugins-partners")
        );
        assert_eq!(plugins[0].components, vec!["1 skill", "1 MCP server"]);
        assert!(!plugins[1].enabled);
        assert_eq!(plugins[1].version, None);

        assert!(parse_agents_list("").is_empty());
        let agents = parse_agents_list("reviewer\tCode review specialist\n");
        assert_eq!(agents.len(), 1);
        assert_eq!(agents[0].id, "reviewer");
        assert_eq!(
            agents[0].description.as_deref(),
            Some("Code review specialist")
        );
    }

    #[test]
    fn parses_agy_usage_json_and_rejects_malformed() {
        let sample = r#"{
            "status":"SUCCESS",
            "command":{
                "name":"usage",
                "data":{
                    "description":"Shared weekly and 5h limits.",
                    "groups":[
                        {
                            "name":"Gemini Models",
                            "description":"Gemini 4 Neon, Carbon",
                            "buckets":[
                                {"id":"gemini-weekly","name":"Weekly Limit Remaining","description":"6d left","window":"weekly","remaining_fraction":0.66,"reset_time":"2026-12-10T04:25:51Z"},
                                {"id":"gemini-5h","name":"Five Hour Limit Remaining","description":"2h left","window":"5h","remaining_fraction":0.21,"reset_time":"2026-12-03T20:17:22Z"}
                            ]
                        },
                        {
                            "name":"Claude and GPT models",
                            "description":"Claude Opus 5.5",
                            "buckets":[
                                {"id":"3p-weekly","name":"Weekly Limit Remaining","description":"6d left","window":"weekly","remaining_fraction":0.96,"reset_time":"2026-12-10T15:09:58Z"}
                            ]
                        }
                    ]
                }
            }
        }"#;

        let snap = parse_usage_json(sample, 12345).unwrap();
        assert_eq!(snap.fetched_at, 12345);
        assert!(!snap.stale);
        assert_eq!(snap.groups.len(), 2);
        assert_eq!(snap.groups[0].name, "Gemini Models");
        assert_eq!(snap.groups[0].buckets.len(), 2);
        assert_eq!(snap.groups[0].buckets[1].window, "5h");
        assert!((snap.groups[0].buckets[1].remaining_fraction - 0.21).abs() < 1e-6);

        let err = parse_usage_json("{invalid", 0).unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::AgyProtocolError);
    }

    #[test]
    fn extracts_context_snapshot_from_acp_used_size_or_usage() {
        let direct = json!({
            "update": {
                "sessionUpdate": "usage_update",
                "used": 160000,
                "size": 200000
            }
        });
        assert_eq!(extract_context_snapshot(&direct), Some((160_000, Some(200_000))));

        let from_usage = json!({
            "usage": {
                "input_tokens": 12000,
                "output_tokens": 800
            }
        });
        assert_eq!(extract_context_snapshot(&from_usage), Some((12_800, None)));
    }

    #[test]
    fn accumulates_and_coalesces_session_load_replay() {
        let mut acc = ReplayAccumulator::new();

        // Empty replay yields empty history
        assert!(acc.snapshot().is_empty());

        // Consecutive user chunks coalesce into one User item
        acc.ingest_replay_update(&json!({
            "sessionId": "conv-1",
            "update": {
                "sessionUpdate": "user_message_chunk",
                "content": { "type": "text", "text": "crie uma pasta " }
            }
        }));
        acc.ingest_replay_update(&json!({
            "sessionId": "conv-1",
            "update": {
                "sessionUpdate": "user_message_chunk",
                "content": { "type": "text", "text": "chamada teste" }
            }
        }));

        // Consecutive thinking chunks coalesce into one Thinking item
        acc.ingest_replay_update(&json!({
            "sessionId": "conv-1",
            "update": {
                "sessionUpdate": "agent_thought_chunk",
                "content": { "type": "text", "text": "Planning " }
            }
        }));
        acc.ingest_replay_update(&json!({
            "sessionId": "conv-1",
            "update": {
                "sessionUpdate": "agent_thought_chunk",
                "content": { "type": "text", "text": "command." }
            }
        }));

        // Replayed tool_call using `args` field, merged with subsequent tool_call_update
        acc.ingest_replay_update(&json!({
            "sessionId": "conv-1",
            "update": {
                "sessionUpdate": "tool_call",
                "toolCallId": "toolu_1",
                "name": "run_command",
                "args": { "CommandLine": "mkdir teste" }
            }
        }));
        acc.ingest_replay_update(&json!({
            "sessionId": "conv-1",
            "update": {
                "sessionUpdate": "tool_call_update",
                "toolCallId": "toolu_1",
                "status": "completed",
                "output": "Created C:\\Users\\Daniel\\Desktop\\teste"
            }
        }));

        // Replayed tool_call without trailing tool_call_update should finalize to Done
        acc.ingest_replay_update(&json!({
            "sessionId": "conv-1",
            "update": {
                "sessionUpdate": "tool_call",
                "toolCallId": "toolu_2",
                "name": "read_file",
                "args": { "Path": "README.md" }
            }
        }));

        // Consecutive assistant chunks coalesce
        acc.ingest_replay_update(&json!({
            "sessionId": "conv-1",
            "update": {
                "sessionUpdate": "agent_message_chunk",
                "content": { "type": "text", "text": "Criei a pasta " }
            }
        }));
        acc.ingest_replay_update(&json!({
            "sessionId": "conv-1",
            "update": {
                "sessionUpdate": "agent_message_chunk",
                "content": { "type": "text", "text": "teste." }
            }
        }));

        acc.finalize_replay();
        let items = acc.snapshot();
        assert_eq!(items.len(), 5);
        assert_eq!(
            items[0],
            HistoryItem::User {
                text: "crie uma pasta chamada teste".to_string(),
                attachments: Vec::new(),
            }
        );
        assert_eq!(
            items[1],
            HistoryItem::Thinking {
                text: "Planning command.".to_string()
            }
        );
        match &items[2] {
            HistoryItem::Tool { tool } => {
                assert_eq!(tool.call_id, "toolu_1");
                assert_eq!(tool.name, "run_command");
                assert_eq!(tool.status, ToolCallStatus::Done);
                assert_eq!(tool.parameters["CommandLine"], "mkdir teste");
                assert_eq!(
                    tool.output.as_deref(),
                    Some("Created C:\\Users\\Daniel\\Desktop\\teste")
                );
            }
            other => panic!("expected merged Tool item, got {other:?}"),
        }
        match &items[3] {
            HistoryItem::Tool { tool } => {
                assert_eq!(tool.call_id, "toolu_2");
                assert_eq!(tool.status, ToolCallStatus::Done);
                assert_eq!(tool.parameters["Path"], "README.md");
            }
            other => panic!("expected finalized Tool item, got {other:?}"),
        }
        assert_eq!(
            items[4],
            HistoryItem::Assistant {
                text: "Criei a pasta teste.".to_string()
            }
        );
    }

    #[test]
    fn extracts_acp_session_titles_and_ignores_tool_titles() {
        let resp = json!({
            "sessionId": "8c9fcd7c-18b1-4f97-9c2d-97553b01c7f3",
            "title": "Fix desktop notification AUMID"
        });
        assert_eq!(
            extract_session_title_from_response(&resp),
            Some("Fix desktop notification AUMID".to_string())
        );

        let uuid_resp = json!({ "title": "8c9fcd7c-18b1-4f97-9c2d-97553b01c7f3" });
        assert_eq!(extract_session_title_from_response(&uuid_resp), None);

        let info_update = json!({
            "sessionId": "s1",
            "update": {
                "sessionUpdate": "session_info_update",
                "title": "Refactor SQLite store"
            }
        });
        assert_eq!(
            extract_session_title_from_update(&info_update),
            Some("Refactor SQLite store".to_string())
        );

        let tool_update = json!({
            "sessionId": "s1",
            "update": {
                "sessionUpdate": "tool_call",
                "toolCallId": "c1",
                "title": "Run cargo test"
            }
        });
        assert_eq!(extract_session_title_from_update(&tool_update), None);
    }

    #[test]
    fn consolidates_changed_files_across_multiple_edits_and_fallbacks() {
        let mut tracker = ChangedFilesTracker::new();

        // First edit to src/main.rs via ACP diff content
        assert!(tracker.ingest_update(&json!({
            "update": {
                "sessionUpdate": "tool_call_update",
                "toolCallId": "call-1",
                "status": "completed",
                "content": [{
                    "type": "diff",
                    "path": "src/main.rs",
                    "oldText": "fn main() {\n    println!(\"v1\");\n}\n",
                    "newText": "fn main() {\n    println!(\"v2\");\n}\n"
                }]
            }
        })));

        // Duplicate notification for the same call_id does not bump edit_count
        assert!(tracker.ingest_update(&json!({
            "update": {
                "sessionUpdate": "tool_call_update",
                "toolCallId": "call-1",
                "status": "completed",
                "content": [{
                    "type": "diff",
                    "path": "src/main.rs",
                    "oldText": "fn main() {\n    println!(\"v1\");\n}\n",
                    "newText": "fn main() {\n    println!(\"v2\");\n}\n"
                }]
            }
        })));

        // Second edit to src/main.rs preserves original v1 text and updates to v3 + extra line
        assert!(tracker.ingest_update(&json!({
            "update": {
                "sessionUpdate": "tool_call_update",
                "toolCallId": "call-2",
                "status": "completed",
                "content": [{
                    "type": "diff",
                    "path": "src/main.rs",
                    "oldText": "fn main() {\n    println!(\"v2\");\n}\n",
                    "newText": "fn main() {\n    println!(\"v3\");\n    println!(\"done\");\n}\n"
                }]
            }
        })));

        // Fallback creation via write_file parameters without explicit diff block
        assert!(tracker.ingest_update(&json!({
            "update": {
                "sessionUpdate": "tool_call",
                "toolCallId": "call-3",
                "name": "write_file",
                "args": {
                    "Path": "docs/notes.md",
                    "Content": "# Notes\nLine 2\n"
                }
            }
        })));

        let snap = tracker.snapshot("s1");
        assert_eq!(snap.files.len(), 2);

        let main_file = &snap.files[0];
        assert_eq!(main_file.path, "src/main.rs");
        assert_eq!(main_file.status, ChangedFileStatus::Modified);
        assert_eq!(main_file.edit_count, 2);
        assert_eq!(main_file.deletions, 1);
        assert_eq!(main_file.additions, 2);
        assert!(main_file.original_text.as_deref().unwrap().contains("v1"));
        assert!(main_file.modified_text.as_deref().unwrap().contains("v3"));

        let created = &snap.files[1];
        assert_eq!(created.path, "docs/notes.md");
        assert_eq!(created.status, ChangedFileStatus::Created);
        assert_eq!(created.additions, 2);
        assert_eq!(created.deletions, 0);

        assert_eq!(snap.total_additions, 4);
        assert_eq!(snap.total_deletions, 1);
    }

    #[test]
    fn parses_available_commands_update_and_builds_session_fork_request() {
        let notif = json!({
            "sessionId": "s1",
            "update": {
                "sessionUpdate": "available_commands_update",
                "availableCommands": [
                    { "name": "compact", "description": "Compact conversation now." },
                    {
                        "name": "/grill-me",
                        "description": "Interview me to align on a plan.",
                        "input": { "hint": "<topic>" }
                    }
                ]
            }
        });
        let cmds = parse_available_commands_update(&notif).expect("parsed commands");
        assert_eq!(cmds.len(), 2);
        assert_eq!(cmds[0].command, "/compact");
        assert_eq!(cmds[1].name, "grill-me");
        assert_eq!(cmds[1].argument_hint.as_deref(), Some("<topic>"));

        let other = json!({
            "update": { "sessionUpdate": "usage_update", "used": 100 }
        });
        assert!(parse_available_commands_update(&other).is_none());

        let fork_req = build_session_fork_request(9, "conv-123", "C:\\repo");
        assert_eq!(fork_req["method"], "session/fork");
        assert_eq!(fork_req["params"]["sessionId"], "conv-123");
        assert_eq!(fork_req["params"]["cwd"], "C:\\repo");
    }

    #[test]
    fn builds_prompt_request_with_image_and_media_resource_blocks() {
        let resolved = ResolvedMediaAttachments {
            image_blocks: vec![crate::media::AcpImageBlock {
                data: "iVBORw0KGgo=".to_string(),
                mime_type: "image/png".to_string(),
            }],
            resource_links: vec![crate::media::AcpResourceLinkBlock {
                uri: "file:///C:/Users/Daniel/Downloads/spec.pdf".to_string(),
                name: "spec.pdf".to_string(),
                mime_type: Some("application/pdf".to_string()),
            }],
            history_attachments: Vec::new(),
        };

        let req = build_prompt_request(12, "s-media", "", &[], &[], &[], &resolved);
        let blocks = req["params"]["prompt"].as_array().expect("prompt array");
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0]["type"], "image");
        assert_eq!(blocks[0]["mimeType"], "image/png");
        assert_eq!(blocks[0]["data"], "iVBORw0KGgo=");
        assert_eq!(blocks[1]["type"], "resource_link");
        assert_eq!(blocks[1]["name"], "spec.pdf");
        assert_eq!(blocks[1]["mimeType"], "application/pdf");

        let mut acc = ReplayAccumulator::new();
        acc.push_user_message(
            "".to_string(),
            vec![HistoryAttachment {
                kind: crate::core::MediaAttachmentKind::Image,
                name: "clipboard.png".to_string(),
                mime_type: "image/png".to_string(),
                path: None,
            }],
        );
        let items = acc.snapshot();
        assert_eq!(items.len(), 1);
        match &items[0] {
            HistoryItem::User { text, attachments } => {
                assert!(text.is_empty());
                assert_eq!(attachments.len(), 1);
                assert_eq!(attachments[0].name, "clipboard.png");
            }
            other => panic!("expected User item, got {other:?}"),
        }
    }

    #[test]
    fn parses_elicitation_schema_with_choice_other_and_generic_fields() {
        let init = build_initialize_request(1);
        assert!(init["params"]["clientCapabilities"]["elicitation"]["form"].is_object());

        let params = json!({
            "sessionId": "s-1",
            "toolCallId": "call_999",
            "mode": "form",
            "message": "The agent has a question.",
            "requestedSchema": {
                "type": "object",
                "required": ["q1"],
                "properties": {
                    "q10": {
                        "type": "boolean",
                        "title": "Enable verbose logs?",
                        "default": false
                    },
                    "q2": {
                        "type": "array",
                        "title": "Select targets",
                        "items": {
                            "oneOf": [
                                { "const": "1", "title": "Windows" },
                                { "const": "2", "title": "macOS" }
                            ]
                        }
                    },
                    "q2_other": {
                        "type": "string",
                        "title": "Other OS"
                    },
                    "q1": {
                        "type": "string",
                        "title": "Pick a color",
                        "oneOf": [
                            { "const": "1", "title": "Red" },
                            { "const": "2", "title": "Blue" }
                        ]
                    },
                    "q1_other": {
                        "type": "string",
                        "title": "Other",
                        "description": "Optional free-form answer"
                    },
                    "retries": {
                        "type": "integer",
                        "title": "Max retries"
                    }
                }
            }
        });

        let parsed = parse_elicitation_request("sess-1", json!("1"), &params);
        assert_eq!(parsed.request.request_id, "1");
        assert_eq!(parsed.request.tool_call_id.as_deref(), Some("call_999"));
        assert_eq!(parsed.request.fields.len(), 4);

        // Natural ordering: q1, q2, q10, retries
        assert_eq!(parsed.request.fields[0].name, "q1");
        assert_eq!(parsed.request.fields[0].kind, ElicitationFieldKind::SingleSelect);
        assert!(parsed.request.fields[0].required);
        assert_eq!(parsed.request.fields[0].options.len(), 2);
        assert_eq!(parsed.request.fields[0].other_field_name.as_deref(), Some("q1_other"));
        assert_eq!(parsed.request.fields[0].other_label.as_deref(), Some("Other"));

        assert_eq!(parsed.request.fields[1].name, "q2");
        assert_eq!(parsed.request.fields[1].kind, ElicitationFieldKind::MultiSelect);
        assert_eq!(parsed.request.fields[1].options.len(), 2);
        assert_eq!(parsed.request.fields[1].other_field_name.as_deref(), Some("q2_other"));
        assert_eq!(parsed.request.fields[1].other_label.as_deref(), Some("Other OS"));

        assert_eq!(parsed.request.fields[2].name, "q10");
        assert_eq!(parsed.request.fields[2].kind, ElicitationFieldKind::Boolean);
        assert_eq!(parsed.request.fields[2].default_value, Some(json!(false)));

        assert_eq!(parsed.request.fields[3].name, "retries");
        assert_eq!(parsed.request.fields[3].kind, ElicitationFieldKind::Number);

        let mut content = serde_json::Map::new();
        content.insert("q1".to_string(), json!("1"));
        let accept = build_elicitation_response(json!("1"), ElicitationAction::Accept, Some(content));
        assert_eq!(accept["result"]["action"], "accept");
        assert_eq!(accept["result"]["content"]["q1"], "1");

        let decline = build_elicitation_response(json!("1"), ElicitationAction::Decline, None);
        assert_eq!(decline["result"]["action"], "decline");
        assert!(decline["result"].get("content").is_none());

        let cancel = build_elicitation_response(json!("1"), ElicitationAction::Cancel, None);
        assert_eq!(cancel["result"]["action"], "cancel");
        assert!(cancel["result"].get("content").is_none());
    }
}
