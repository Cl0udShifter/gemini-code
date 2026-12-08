use std::collections::HashMap;
use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::agy;
use crate::agy::session_manager::{
    SessionManager, StartSessionInput, UpdateSessionOptionsInput,
};
use crate::core::{
    now_unix_ms, AccountQuotaSnapshot, AgentOption, AgyHealthStatus, BtwResponse,
    CliSettingsDocument, CustomizationFileContent, CustomizationsOverview, EffortLevel,
    ElicitationAction, ElicitationRequest, ExecutionMode, HistoryItem, InspectedMediaAttachment,
    McpServerInfo, MentionCandidate, MentionKind, ModelOption, ModelUsageOverview, MultiPaneLayout,
    NotificationPreferences, PermissionDecision, PermissionSandboxOverview, PermissionSandboxScope,
    PermissionSandboxSettings, PluginInfo, PromptMediaAttachment, PromptMention,
    SessionContextStatus, SessionFilesChangedEvent, SessionState, SessionSummary, SlashCommandInfo,
    TokenUsage, Workspace, WorkspaceDirEntry, WorkspaceFileContent, WorkspaceFileMatch,
    WorkspaceRuleInfo,
};
use crate::customizations;
use crate::error::{AppError, ErrorCode};
use crate::media;
use crate::mentions;
use crate::notifications;
use crate::permissions_config;
use crate::storage::AppStore;
use crate::workspace_files;

const HEALTH_CACHE_KEY: &str = "agy_health_cache";
const MODELS_CACHE_KEY: &str = "agy_models_cache";
const USAGE_CACHE_KEY: &str = "agy_usage_cache";
const MCP_CACHE_KEY: &str = "agy_mcp_cache";
const USAGE_CACHE_TTL_MS: i64 = 5 * 60 * 1000;
const MCP_CACHE_TTL_MS: i64 = 60 * 1000;

#[derive(serde::Serialize, serde::Deserialize)]
struct CachedMcpList {
    fetched_at: i64,
    servers: Vec<McpServerInfo>,
}

#[tauri::command]
pub async fn check_agy_health(
    store: State<'_, Arc<AppStore>>,
    override_path: Option<String>,
    force_refresh: Option<bool>,
) -> Result<AgyHealthStatus, AppError> {
    let force = force_refresh.unwrap_or(false);
    let effective = match override_path {
        Some(path) if !path.trim().is_empty() => Some(path),
        _ => store.get_agy_binary_override()?,
    };

    // Fast path: reuse verified health cache when the binary path still exists on disk.
    if !force {
        if let Ok(Some(raw)) = store.get_preference(HEALTH_CACHE_KEY) {
            if let Ok(cached) = serde_json::from_str::<AgyHealthStatus>(&raw) {
                let path_matches = match (&effective, &cached.binary_path) {
                    (Some(req), Some(prev)) => req.eq_ignore_ascii_case(prev),
                    (None, Some(_)) => true,
                    _ => false,
                };
                if path_matches
                    && cached.found
                    && cached.acp_supported
                    && cached.authenticated
                    && cached
                        .binary_path
                        .as_deref()
                        .map(|p| std::path::Path::new(p).is_file())
                        .unwrap_or(false)
                {
                    return Ok(cached);
                }
            }
        }
    }

    let fresh = agy::check_health(effective.as_deref()).await;
    if fresh.found && fresh.acp_supported && fresh.authenticated {
        if let Ok(json) = serde_json::to_string(&fresh) {
            let _ = store.set_preference(HEALTH_CACHE_KEY, &json);
        }
    }
    Ok(fresh)
}

#[tauri::command]
pub fn get_ui_preference(
    store: State<'_, Arc<AppStore>>,
    key: String,
) -> Result<Option<String>, AppError> {
    store.get_preference(&key)
}

#[tauri::command]
pub fn set_ui_preference(
    store: State<'_, Arc<AppStore>>,
    key: String,
    value_json: String,
) -> Result<(), AppError> {
    store.set_preference(&key, &value_json)
}

#[tauri::command]
pub fn list_workspaces(store: State<'_, Arc<AppStore>>) -> Result<Vec<Workspace>, AppError> {
    store.list_workspaces()
}

#[tauri::command]
pub fn add_workspace(
    store: State<'_, Arc<AppStore>>,
    path: String,
    label: Option<String>,
) -> Result<Workspace, AppError> {
    store.add_workspace(&path, label.as_deref())
}

#[tauri::command]
pub fn remove_workspace(
    store: State<'_, Arc<AppStore>>,
    workspace_id: String,
) -> Result<(), AppError> {
    store.remove_workspace(&workspace_id)
}

#[tauri::command]
pub async fn list_sessions(
    store: State<'_, Arc<AppStore>>,
    workspace_id: Option<String>,
) -> Result<Vec<SessionSummary>, AppError> {
    let local_rows = store.list_session_metadata(workspace_id.as_deref())?;
    let mut merged: HashMap<String, SessionSummary> = local_rows
        .into_iter()
        .map(|s| (s.conversation_id.clone(), s))
        .collect();

    if workspace_id.is_none() {
        let deleted = store.list_deleted_session_ids()?;
        let override_path = store.get_agy_binary_override()?;
        if let Ok(cli_rows) = agy::list_conversations(override_path.as_deref()).await {
            for (conv_id, title) in cli_rows {
                if deleted.contains(&conv_id) {
                    continue;
                }
                let display_title = if title.trim().is_empty() || title.trim() == conv_id {
                    "Nova sessao".to_string()
                } else {
                    title
                };
                merged.entry(conv_id.clone()).or_insert(SessionSummary {
                    conversation_id: conv_id,
                    workspace_id: None,
                    title: display_title,
                    pinned: false,
                    updated_at: 0,
                    usage: TokenUsage::default(),
                });
            }
        }
    }

    let mut list: Vec<SessionSummary> = merged.into_values().collect();
    list.sort_by(|a, b| {
        b.pinned
            .cmp(&a.pinned)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
            .then_with(|| a.conversation_id.cmp(&b.conversation_id))
    });
    Ok(list)
}

#[tauri::command]
pub async fn start_session(
    manager: State<'_, Arc<SessionManager>>,
    workspace_path: String,
    conversation_id: Option<String>,
    model: Option<String>,
    effort: Option<EffortLevel>,
    mode: Option<ExecutionMode>,
) -> Result<SessionState, AppError> {
    manager
        .start_session(StartSessionInput {
            workspace_path,
            conversation_id,
            model,
            effort,
            mode,
        })
        .await
}

#[tauri::command]
pub async fn close_session(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
) -> Result<(), AppError> {
    manager.close_session(&session_id).await
}

#[tauri::command]
pub async fn send_prompt(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
    text: String,
    attachments: Option<Vec<String>>,
    mentions: Option<Vec<PromptMention>>,
    media: Option<Vec<PromptMediaAttachment>>,
) -> Result<(), AppError> {
    manager
        .send_prompt(
            &session_id,
            text,
            attachments.unwrap_or_default(),
            mentions.unwrap_or_default(),
            media.unwrap_or_default(),
        )
        .await
}

#[tauri::command]
pub async fn cancel_turn(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
) -> Result<(), AppError> {
    manager.cancel_turn(&session_id).await
}

#[tauri::command]
pub async fn respond_permission(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
    request_id: String,
    decision: PermissionDecision,
) -> Result<(), AppError> {
    manager
        .respond_permission(&session_id, &request_id, decision)
        .await
}

#[tauri::command]
pub async fn respond_elicitation(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
    request_id: String,
    action: ElicitationAction,
    content: Option<serde_json::Map<String, serde_json::Value>>,
) -> Result<(), AppError> {
    manager
        .respond_elicitation(&session_id, &request_id, action, content)
        .await
}

#[tauri::command]
pub async fn get_pending_elicitations(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
) -> Result<Vec<ElicitationRequest>, AppError> {
    manager.get_pending_elicitations(&session_id).await
}

#[tauri::command]
pub async fn update_session_options(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
    model: Option<String>,
    effort: Option<EffortLevel>,
    mode: Option<ExecutionMode>,
) -> Result<SessionState, AppError> {
    manager
        .update_session_options(UpdateSessionOptionsInput {
            session_id,
            model,
            effort,
            mode,
        })
        .await
}

#[tauri::command]
pub async fn list_models(
    store: State<'_, Arc<AppStore>>,
    force_refresh: Option<bool>,
) -> Result<Vec<ModelOption>, AppError> {
    let force = force_refresh.unwrap_or(false);
    if !force {
        if let Ok(Some(raw)) = store.get_preference(MODELS_CACHE_KEY) {
            if let Ok(cached) = serde_json::from_str::<Vec<ModelOption>>(&raw) {
                if !cached.is_empty() {
                    return Ok(cached);
                }
            }
        }
    }

    let override_path = store.get_agy_binary_override()?;
    let fresh = agy::list_models(override_path.as_deref()).await?;
    if !fresh.is_empty() {
        if let Ok(json) = serde_json::to_string(&fresh) {
            let _ = store.set_preference(MODELS_CACHE_KEY, &json);
        }
    }
    Ok(fresh)
}

#[tauri::command]
pub fn rename_session(
    store: State<'_, Arc<AppStore>>,
    conversation_id: String,
    title: String,
) -> Result<SessionSummary, AppError> {
    store.rename_session(&conversation_id, &title)
}

#[tauri::command]
pub async fn delete_session(
    store: State<'_, Arc<AppStore>>,
    manager: State<'_, Arc<SessionManager>>,
    conversation_id: String,
) -> Result<(), AppError> {
    manager.close_by_conversation_id(&conversation_id).await;
    store.delete_session(&conversation_id)
}

#[tauri::command]
pub fn pin_session(
    store: State<'_, Arc<AppStore>>,
    conversation_id: String,
    pinned: bool,
) -> Result<SessionSummary, AppError> {
    store.pin_session(&conversation_id, pinned)
}

#[tauri::command]
pub async fn list_mcp_servers(
    store: State<'_, Arc<AppStore>>,
) -> Result<Vec<McpServerInfo>, AppError> {
    let override_path = store.get_agy_binary_override()?;
    let servers = agy::list_mcp_servers(override_path.as_deref()).await?;
    cache_mcp_servers(&store, &servers);
    Ok(servers)
}

#[tauri::command]
pub async fn toggle_mcp_server(
    store: State<'_, Arc<AppStore>>,
    name: String,
    enabled: bool,
) -> Result<Vec<McpServerInfo>, AppError> {
    let override_path = store.get_agy_binary_override()?;
    let servers = agy::toggle_mcp_server(override_path.as_deref(), &name, enabled).await?;
    cache_mcp_servers(&store, &servers);
    Ok(servers)
}

fn cache_mcp_servers(store: &AppStore, servers: &[McpServerInfo]) {
    let payload = CachedMcpList {
        fetched_at: now_unix_ms(),
        servers: servers.to_vec(),
    };
    if let Ok(json) = serde_json::to_string(&payload) {
        let _ = store.set_preference(MCP_CACHE_KEY, &json);
    }
}

async fn get_cached_or_fetch_mcp_servers(store: &AppStore) -> Vec<McpServerInfo> {
    let now = now_unix_ms();
    if let Ok(Some(raw)) = store.get_preference(MCP_CACHE_KEY) {
        if let Ok(cached) = serde_json::from_str::<CachedMcpList>(&raw) {
            if now.saturating_sub(cached.fetched_at) < MCP_CACHE_TTL_MS {
                return cached.servers;
            }
        }
    }
    let override_path = store.get_agy_binary_override().ok().flatten();
    match agy::list_mcp_servers(override_path.as_deref()).await {
        Ok(servers) => {
            cache_mcp_servers(store, &servers);
            servers
        }
        Err(_) => store
            .get_preference(MCP_CACHE_KEY)
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_str::<CachedMcpList>(&raw).ok())
            .map(|c| c.servers)
            .unwrap_or_default(),
    }
}

#[tauri::command]
pub async fn list_plugins(store: State<'_, Arc<AppStore>>) -> Result<Vec<PluginInfo>, AppError> {
    let override_path = store.get_agy_binary_override()?;
    agy::list_plugins(override_path.as_deref()).await
}

#[tauri::command]
pub async fn toggle_plugin(
    store: State<'_, Arc<AppStore>>,
    name: String,
    enabled: bool,
) -> Result<Vec<PluginInfo>, AppError> {
    let override_path = store.get_agy_binary_override()?;
    agy::toggle_plugin(override_path.as_deref(), &name, enabled).await
}

#[tauri::command]
pub async fn list_agents(store: State<'_, Arc<AppStore>>) -> Result<Vec<AgentOption>, AppError> {
    let override_path = store.get_agy_binary_override()?;
    agy::list_agents(override_path.as_deref()).await
}

#[tauri::command]
pub fn read_cli_settings() -> Result<CliSettingsDocument, AppError> {
    agy::read_cli_settings()
}

#[tauri::command]
pub fn update_cli_settings(patch: serde_json::Value) -> Result<CliSettingsDocument, AppError> {
    agy::update_cli_settings(patch)
}

#[tauri::command]
pub async fn get_model_usage_overview(
    store: State<'_, Arc<AppStore>>,
    force_refresh: Option<bool>,
) -> Result<ModelUsageOverview, AppError> {
    let now = now_unix_ms();
    let force = force_refresh.unwrap_or(false);
    let local_by_family = store.aggregate_local_usage(now)?;

    let cached_quota: Option<AccountQuotaSnapshot> = store
        .get_preference(USAGE_CACHE_KEY)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<AccountQuotaSnapshot>(&raw).ok());

    if !force {
        if let Some(cached) = cached_quota.as_ref() {
            if now.saturating_sub(cached.fetched_at) < USAGE_CACHE_TTL_MS {
                return Ok(ModelUsageOverview {
                    quota: Some(AccountQuotaSnapshot {
                        stale: false,
                        ..cached.clone()
                    }),
                    quota_error: None,
                    local_by_family,
                    generated_at: now,
                });
            }
        }
    }

    let override_path = store.get_agy_binary_override()?;
    match agy::fetch_account_quota(override_path.as_deref()).await {
        Ok(fresh) => {
            if let Ok(json) = serde_json::to_string(&fresh) {
                let _ = store.set_preference(USAGE_CACHE_KEY, &json);
            }
            Ok(ModelUsageOverview {
                quota: Some(fresh),
                quota_error: None,
                local_by_family,
                generated_at: now,
            })
        }
        Err(err) => Ok(ModelUsageOverview {
            quota: cached_quota.map(|c| AccountQuotaSnapshot { stale: true, ..c }),
            quota_error: Some(err.to_payload()),
            local_by_family,
            generated_at: now,
        }),
    }
}

#[tauri::command]
pub async fn get_session_context(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
) -> Result<SessionContextStatus, AppError> {
    manager.get_session_context(&session_id).await
}

#[tauri::command]
pub async fn get_session_history(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
) -> Result<Vec<HistoryItem>, AppError> {
    manager.get_session_history(&session_id).await
}

#[tauri::command]
pub async fn get_session_changed_files(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
) -> Result<SessionFilesChangedEvent, AppError> {
    manager.get_session_changed_files(&session_id).await
}

#[tauri::command]
pub async fn compact_session(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
    instructions: Option<String>,
) -> Result<(), AppError> {
    manager.compact_session(&session_id, instructions).await
}

#[tauri::command]
pub async fn list_slash_commands(
    manager: State<'_, Arc<SessionManager>>,
    session_id: Option<String>,
) -> Result<Vec<SlashCommandInfo>, AppError> {
    manager.list_slash_commands(session_id.as_deref()).await
}

#[tauri::command]
pub async fn fork_session(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
    title: Option<String>,
) -> Result<SessionState, AppError> {
    manager.fork_session(&session_id, title).await
}

#[tauri::command]
pub async fn ask_btw(
    manager: State<'_, Arc<SessionManager>>,
    session_id: String,
    question: String,
) -> Result<BtwResponse, AppError> {
    manager.ask_btw(&session_id, question).await
}

#[tauri::command]
pub fn get_notification_preferences(
    store: State<'_, Arc<AppStore>>,
) -> Result<NotificationPreferences, AppError> {
    store.get_notification_preferences()
}

#[tauri::command]
pub fn set_notification_preferences(
    store: State<'_, Arc<AppStore>>,
    preferences: NotificationPreferences,
) -> Result<NotificationPreferences, AppError> {
    store.set_notification_preferences(&preferences)
}

#[tauri::command]
pub fn send_test_notification(app: AppHandle) -> Result<(), AppError> {
    notifications::send_desktop_notification(
        &app,
        "Gemini Code",
        "Windows desktop notifications are enabled.",
    )
}

#[tauri::command]
pub async fn list_active_sessions(
    manager: State<'_, Arc<SessionManager>>,
) -> Result<Vec<SessionState>, AppError> {
    Ok(manager.list_active_sessions().await)
}

#[tauri::command]
pub fn get_pane_layout(store: State<'_, Arc<AppStore>>) -> Result<MultiPaneLayout, AppError> {
    store.get_pane_layout()
}

#[tauri::command]
pub fn save_pane_layout(
    store: State<'_, Arc<AppStore>>,
    layout: MultiPaneLayout,
) -> Result<MultiPaneLayout, AppError> {
    store.save_pane_layout(&layout)
}

#[tauri::command]
pub async fn list_workspace_dir(
    workspace_path: String,
    relative_path: Option<String>,
) -> Result<Vec<WorkspaceDirEntry>, AppError> {
    tokio::task::spawn_blocking(move || {
        workspace_files::list_workspace_dir(&workspace_path, relative_path.as_deref())
    })
    .await
    .map_err(|err| {
        AppError::with_details(
            ErrorCode::InvalidInput,
            "Workspace directory listing task failed",
            err.to_string(),
        )
    })?
}

#[tauri::command]
pub async fn search_workspace_files(
    workspace_path: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<WorkspaceFileMatch>, AppError> {
    tokio::task::spawn_blocking(move || {
        workspace_files::search_workspace_files(&workspace_path, &query, limit)
    })
    .await
    .map_err(|err| {
        AppError::with_details(
            ErrorCode::InvalidInput,
            "Workspace file search task failed",
            err.to_string(),
        )
    })?
}

#[tauri::command]
pub async fn read_workspace_file(
    workspace_path: String,
    file_path: String,
) -> Result<WorkspaceFileContent, AppError> {
    tokio::task::spawn_blocking(move || {
        workspace_files::read_workspace_file(&workspace_path, &file_path)
    })
    .await
    .map_err(|err| {
        AppError::with_details(
            ErrorCode::InvalidInput,
            "Workspace file read task failed",
            err.to_string(),
        )
    })?
}

#[tauri::command]
pub async fn list_workspace_rules(
    workspace_path: String,
) -> Result<Vec<WorkspaceRuleInfo>, AppError> {
    tokio::task::spawn_blocking(move || mentions::list_workspace_rules(&workspace_path))
        .await
        .map_err(|err| {
            AppError::with_details(
                ErrorCode::InvalidInput,
                "Workspace rules listing task failed",
                err.to_string(),
            )
        })?
}

#[tauri::command]
pub async fn search_mentions(
    store: State<'_, Arc<AppStore>>,
    workspace_path: String,
    query: String,
    kinds: Option<Vec<MentionKind>>,
    limit: Option<usize>,
) -> Result<Vec<MentionCandidate>, AppError> {
    let need_sessions = kinds
        .as_deref()
        .map(|k| k.is_empty() || k.contains(&MentionKind::Session))
        .unwrap_or(true);
    let need_mcp = kinds
        .as_deref()
        .map(|k| k.is_empty() || k.contains(&MentionKind::Mcp))
        .unwrap_or(true);

    let sessions = if need_sessions {
        store.list_session_metadata(None).unwrap_or_default()
    } else {
        Vec::new()
    };
    let mcp_servers = if need_mcp {
        get_cached_or_fetch_mcp_servers(&store).await
    } else {
        Vec::new()
    };

    tokio::task::spawn_blocking(move || {
        mentions::search_mentions(
            &workspace_path,
            &query,
            kinds.as_deref(),
            limit,
            &sessions,
            &mcp_servers,
        )
    })
    .await
    .map_err(|err| {
        AppError::with_details(
            ErrorCode::InvalidInput,
            "Mention search task failed",
            err.to_string(),
        )
    })?
}

const MAX_READ_TEXT_FILE_BYTES: usize = 512 * 1024;

pub(crate) fn read_text_file_bounded(raw_path: &str) -> Result<String, AppError> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "File path cannot be empty",
        ));
    }
    let path = std::path::Path::new(trimmed);
    if !path.is_file() {
        return Err(AppError::with_details(
            ErrorCode::InvalidInput,
            "File does not exist or is not a regular file",
            trimmed,
        ));
    }
    let bytes = std::fs::read(path).map_err(|err| {
        AppError::with_details(
            ErrorCode::StorageError,
            "Failed to read file",
            err.to_string(),
        )
    })?;
    if bytes.len() > MAX_READ_TEXT_FILE_BYTES {
        let mut out = String::from_utf8_lossy(&bytes[..MAX_READ_TEXT_FILE_BYTES]).into_owned();
        out.push_str("\n\n// [truncated: file exceeds 512 KB]");
        Ok(out)
    } else {
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }
}

#[tauri::command]
pub fn read_text_file(path: String) -> Result<String, AppError> {
    read_text_file_bounded(&path)
}

#[tauri::command]
pub fn inspect_media_attachment(path: String) -> Result<InspectedMediaAttachment, AppError> {
    media::inspect_media_attachment(&path)
}

#[tauri::command]
pub fn get_customizations_overview(
    workspace_path: Option<String>,
) -> Result<CustomizationsOverview, AppError> {
    customizations::get_customizations_overview(workspace_path.as_deref())
}

#[tauri::command]
pub fn read_customization_file(
    path: String,
    workspace_path: Option<String>,
) -> Result<CustomizationFileContent, AppError> {
    customizations::read_customization_file(&path, workspace_path.as_deref())
}

#[tauri::command]
pub fn get_permission_sandbox_overview(
    workspace_path: Option<String>,
) -> Result<PermissionSandboxOverview, AppError> {
    permissions_config::get_permission_sandbox_overview(workspace_path.as_deref())
}

#[tauri::command]
pub fn update_permission_sandbox_settings(
    scope: PermissionSandboxScope,
    workspace_path: Option<String>,
    settings: PermissionSandboxSettings,
) -> Result<PermissionSandboxOverview, AppError> {
    permissions_config::update_permission_sandbox_settings(
        scope,
        workspace_path.as_deref(),
        settings,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_text_file_and_rejects_missing_path() {
        let missing = read_text_file_bounded("C:\\nonexistent\\file-404.txt").unwrap_err();
        assert_eq!(missing.to_payload().code, ErrorCode::InvalidInput);

        let temp_file =
            std::env::temp_dir().join(format!("gemini-code-read-{}.txt", uuid::Uuid::new_v4()));
        std::fs::write(&temp_file, "line 1\nline 2\n").unwrap();
        let content = read_text_file_bounded(temp_file.to_str().unwrap()).unwrap();
        assert_eq!(content, "line 1\nline 2\n");
        let _ = std::fs::remove_file(&temp_file);
    }
}
