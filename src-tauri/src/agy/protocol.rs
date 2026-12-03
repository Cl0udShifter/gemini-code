use serde_json::{json, Value};

use crate::core::{
    CoreEvent, EffortLevel, ExecutionMode, FileDiff, ModelOption, PermissionDecision,
    PermissionRequest, TextDeltaEvent, TokenUsage, ToolCallState, ToolCallStatus, ToolUpdateEvent,
    UsageUpdateEvent,
};
use crate::error::{AppError, ErrorCode};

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

pub fn build_initialize_request(id: u64) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "initialize",
        "params": {
            "protocolVersion": 1,
            "clientCapabilities": {},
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

pub fn build_prompt_request(
    id: u64,
    acp_session_id: &str,
    text: &str,
    attachments: &[String],
) -> Value {
    let mut blocks = vec![json!({
        "type": "text",
        "text": text
    })];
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
        "tool_call" | "tool_call_update" => {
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

            Some(CoreEvent::ToolUpdate(ToolUpdateEvent {
                session_id: session_id.to_string(),
                turn_id: turn_id.to_string(),
                tool: ToolCallState {
                    call_id,
                    name,
                    status,
                    parameters,
                    output,
                    diff,
                    error,
                    duration_ms,
                },
            }))
        }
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

        let lower_id = id.to_ascii_lowercase();
        let supports_effort = lower_id.contains("low")
            || lower_id.contains("medium")
            || lower_id.contains("high")
            || lower_id.contains("xhigh")
            || lower_id.contains("max");

        models.push(ModelOption {
            id: id.to_string(),
            label: label.to_string(),
            supports_effort,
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
    if let Some(out) = update.get("rawOutput") {
        return match out {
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
        let sample = "gemini-4-neon-high\tGemini 4 Neon (High)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\n";
        let models = parse_models_tsv(sample);
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "gemini-4-neon-high");
        assert!(models[0].supports_effort);
        assert_eq!(models[1].id, "gemini-pro-orchestrator");
        assert!(!models[1].supports_effort);
    }

    #[test]
    fn parses_conversations_list_output() {
        assert!(parse_conversations_list("No saved conversations found.\n").is_empty());
        let sample = "c3b66b04-872b-4fbe-a3a4-058a026ef20a  2h ago  12 KB\n";
        let rows = parse_conversations_list(sample);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].0, "c3b66b04-872b-4fbe-a3a4-058a026ef20a");
    }
}
