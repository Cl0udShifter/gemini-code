use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::core::{
    now_unix_ms, LocalFamilyUsage, ModelFamily, MultiPaneLayout, NotificationPreferences,
    SessionSummary, TokenUsage, Workspace,
};
use crate::error::{AppError, ErrorCode};

pub const NOTIFICATION_PREFS_KEY: &str = "ui_notification_preferences";
pub const PANE_LAYOUT_PREF_KEY: &str = "ui_pane_layout";

const DEFAULT_UNTITLED_SESSION_TITLE: &str = "Nova sessao";

fn resolve_display_title(custom_title: Option<String>) -> String {
    custom_title
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| DEFAULT_UNTITLED_SESSION_TITLE.to_string())
}

pub struct AppStore {
    conn: Mutex<Connection>,
}

const SCHEMA_SQL: &str = r#"
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    last_opened_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS session_metadata (
    conversation_id TEXT PRIMARY KEY,
    workspace_id TEXT,
    custom_title TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    total_input_tokens INTEGER NOT NULL DEFAULT 0,
    total_output_tokens INTEGER NOT NULL DEFAULT 0,
    total_thinking_tokens INTEGER NOT NULL DEFAULT 0,
    total_cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS ui_preferences (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deleted_sessions (
    conversation_id TEXT PRIMARY KEY,
    deleted_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_events (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    workspace_id TEXT,
    model_id TEXT,
    model_family TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    thinking_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_usage_events_created_at ON usage_events(created_at);
"#;

impl AppStore {
    pub fn open(path: &Path) -> Result<Self, AppError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        conn.execute_batch(SCHEMA_SQL)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, AppError> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(SCHEMA_SQL)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn set_preference(&self, key: &str, value_json: &str) -> Result<(), AppError> {
        let trimmed_key = key.trim();
        if trimmed_key.is_empty() {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "Preference key cannot be empty",
            ));
        }
        serde_json::from_str::<serde_json::Value>(value_json).map_err(|err| {
            AppError::with_details(
                ErrorCode::InvalidInput,
                "Preference value must be valid JSON",
                err.to_string(),
            )
        })?;

        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        conn.execute(
            "INSERT INTO ui_preferences (key, value_json) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            params![trimmed_key, value_json],
        )?;
        Ok(())
    }

    pub fn get_preference(&self, key: &str) -> Result<Option<String>, AppError> {
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        let value = conn
            .query_row(
                "SELECT value_json FROM ui_preferences WHERE key = ?1",
                params![key],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        Ok(value)
    }

    pub fn get_agy_binary_override(&self) -> Result<Option<String>, AppError> {
        let Some(raw) = self.get_preference("agy_binary_path")? else {
            return Ok(None);
        };
        let parsed = serde_json::from_str::<Option<String>>(&raw).unwrap_or(None);
        Ok(parsed.filter(|s| !s.trim().is_empty()))
    }

    pub fn get_notification_preferences(&self) -> Result<NotificationPreferences, AppError> {
        let Some(raw) = self.get_preference(NOTIFICATION_PREFS_KEY)? else {
            return Ok(NotificationPreferences::default());
        };
        Ok(serde_json::from_str::<NotificationPreferences>(&raw).unwrap_or_default())
    }

    pub fn set_notification_preferences(
        &self,
        prefs: &NotificationPreferences,
    ) -> Result<NotificationPreferences, AppError> {
        let json = serde_json::to_string(prefs).map_err(|err| {
            AppError::with_details(
                ErrorCode::InvalidInput,
                "Failed to serialize notification preferences",
                err.to_string(),
            )
        })?;
        self.set_preference(NOTIFICATION_PREFS_KEY, &json)?;
        Ok(prefs.clone())
    }

    pub fn get_pane_layout(&self) -> Result<MultiPaneLayout, AppError> {
        let Some(raw) = self.get_preference(PANE_LAYOUT_PREF_KEY)? else {
            return Ok(MultiPaneLayout::default());
        };
        let parsed = serde_json::from_str::<MultiPaneLayout>(&raw)
            .ok()
            .and_then(|layout| layout.validated().ok())
            .unwrap_or_default();
        Ok(parsed)
    }

    pub fn save_pane_layout(&self, layout: &MultiPaneLayout) -> Result<MultiPaneLayout, AppError> {
        let normalized = layout.clone().validated()?;
        let json = serde_json::to_string(&normalized).map_err(|err| {
            AppError::with_details(
                ErrorCode::InvalidInput,
                "Failed to serialize multi-pane layout",
                err.to_string(),
            )
        })?;
        self.set_preference(PANE_LAYOUT_PREF_KEY, &json)?;
        Ok(normalized)
    }

    pub fn list_workspaces(&self) -> Result<Vec<Workspace>, AppError> {
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        let mut stmt = conn.prepare(
            "SELECT id, path, label, last_opened_at
             FROM workspaces
             ORDER BY last_opened_at DESC, label ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Workspace {
                id: row.get(0)?,
                path: row.get(1)?,
                label: row.get(2)?,
                last_opened_at: row.get(3)?,
            })
        })?;

        let mut result = Vec::new();
        for row in rows {
            result.push(row?);
        }
        Ok(result)
    }

    pub fn add_workspace(&self, raw_path: &str, label: Option<&str>) -> Result<Workspace, AppError> {
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "Workspace path cannot be empty",
            ));
        }

        let path = PathBuf::from(trimmed);
        if !path.is_dir() {
            return Err(AppError::with_details(
                ErrorCode::WorkspaceNotFound,
                "Workspace directory does not exist",
                trimmed,
            ));
        }

        let normalized = normalize_path(&path);
        let derived_label = label
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| {
                path.file_name()
                    .and_then(|n| n.to_str())
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&normalized)
                    .to_string()
            });

        let now = now_unix_ms();
        let conn = self.conn.lock().expect("sqlite mutex poisoned");

        let existing: Option<String> = conn
            .query_row(
                "SELECT id FROM workspaces WHERE path = ?1",
                params![normalized],
                |row| row.get(0),
            )
            .optional()?;

        let id = existing.unwrap_or_else(|| Uuid::new_v4().to_string());
        conn.execute(
            "INSERT INTO workspaces (id, path, label, last_opened_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(path) DO UPDATE SET
                label = excluded.label,
                last_opened_at = excluded.last_opened_at",
            params![id, normalized, derived_label, now],
        )?;

        Ok(Workspace {
            id,
            path: normalized,
            label: derived_label,
            last_opened_at: now,
        })
    }

    pub fn remove_workspace(&self, workspace_id: &str) -> Result<(), AppError> {
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        let affected = conn.execute("DELETE FROM workspaces WHERE id = ?1", params![workspace_id])?;
        if affected == 0 {
            return Err(AppError::with_details(
                ErrorCode::WorkspaceNotFound,
                "Workspace id not found",
                workspace_id,
            ));
        }
        Ok(())
    }

    pub fn find_workspace_id_by_path(&self, raw_path: &str) -> Result<Option<String>, AppError> {
        let normalized = normalize_path(Path::new(raw_path));
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        let id = conn
            .query_row(
                "SELECT id FROM workspaces WHERE path = ?1",
                params![normalized],
                |row| row.get(0),
            )
            .optional()?;
        Ok(id)
    }

    pub fn upsert_session_metadata(
        &self,
        conversation_id: &str,
        workspace_id: Option<&str>,
        custom_title: Option<&str>,
        usage: &TokenUsage,
    ) -> Result<(), AppError> {
        let now = now_unix_ms();
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        conn.execute(
            "INSERT INTO session_metadata (
                conversation_id, workspace_id, custom_title, pinned,
                total_input_tokens, total_output_tokens, total_thinking_tokens, total_cache_read_tokens,
                updated_at
             ) VALUES (?1, ?2, ?3, 0, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(conversation_id) DO UPDATE SET
                workspace_id = COALESCE(excluded.workspace_id, session_metadata.workspace_id),
                custom_title = COALESCE(excluded.custom_title, session_metadata.custom_title),
                total_input_tokens = MAX(session_metadata.total_input_tokens, excluded.total_input_tokens),
                total_output_tokens = MAX(session_metadata.total_output_tokens, excluded.total_output_tokens),
                total_thinking_tokens = MAX(session_metadata.total_thinking_tokens, excluded.total_thinking_tokens),
                total_cache_read_tokens = MAX(session_metadata.total_cache_read_tokens, excluded.total_cache_read_tokens),
                updated_at = excluded.updated_at",
            params![
                conversation_id,
                workspace_id,
                custom_title,
                usage.input_tokens as i64,
                usage.output_tokens as i64,
                usage.thinking_tokens as i64,
                usage.cache_read_tokens as i64,
                now
            ],
        )?;
        Ok(())
    }

    pub fn get_session_usage(&self, conversation_id: &str) -> Result<Option<TokenUsage>, AppError> {
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        let usage = conn
            .query_row(
                "SELECT total_input_tokens, total_output_tokens, total_thinking_tokens, total_cache_read_tokens
                 FROM session_metadata
                 WHERE conversation_id = ?1",
                params![conversation_id],
                |row| {
                    let input = row.get::<_, i64>(0)?.max(0) as u64;
                    let output = row.get::<_, i64>(1)?.max(0) as u64;
                    let thinking = row.get::<_, i64>(2)?.max(0) as u64;
                    let cache_read = row.get::<_, i64>(3)?.max(0) as u64;
                    Ok(TokenUsage {
                        input_tokens: input,
                        output_tokens: output,
                        thinking_tokens: thinking,
                        cache_read_tokens: cache_read,
                        total_tokens: input.saturating_add(output).saturating_add(thinking),
                    })
                },
            )
            .optional()?;
        Ok(usage)
    }

    /// Sets `custom_title` for a conversation only if it does not already have one.
    /// Returns `Ok(Some(title))` when the title was newly assigned, or `Ok(None)` if
    /// an existing title (manual or previously auto-generated) was preserved.
    pub fn set_auto_session_title_if_absent(
        &self,
        conversation_id: &str,
        workspace_id: Option<&str>,
        title: &str,
    ) -> Result<Option<String>, AppError> {
        let conv_id = conversation_id.trim();
        let clean_title = title.trim();
        if conv_id.is_empty() || clean_title.is_empty() {
            return Ok(None);
        }

        let now = now_unix_ms();
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        let existing: Option<Option<String>> = conn
            .query_row(
                "SELECT custom_title FROM session_metadata WHERE conversation_id = ?1",
                params![conv_id],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(Some(existing_title)) = existing {
            if !existing_title.trim().is_empty() {
                return Ok(None);
            }
        }

        conn.execute(
            "INSERT INTO session_metadata (
                conversation_id, workspace_id, custom_title, pinned,
                total_input_tokens, total_output_tokens, total_thinking_tokens, total_cache_read_tokens,
                updated_at
             ) VALUES (?1, ?2, ?3, 0, 0, 0, 0, 0, ?4)
             ON CONFLICT(conversation_id) DO UPDATE SET
                workspace_id = COALESCE(session_metadata.workspace_id, excluded.workspace_id),
                custom_title = COALESCE(NULLIF(TRIM(session_metadata.custom_title), ''), excluded.custom_title),
                updated_at = excluded.updated_at",
            params![conv_id, workspace_id, clean_title, now],
        )?;

        Ok(Some(clean_title.to_string()))
    }

    pub fn list_session_metadata(
        &self,
        workspace_id: Option<&str>,
    ) -> Result<Vec<SessionSummary>, AppError> {
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        let map_row = |row: &rusqlite::Row<'_>| -> rusqlite::Result<SessionSummary> {
            let input = row.get::<_, i64>(4)?.max(0) as u64;
            let output = row.get::<_, i64>(5)?.max(0) as u64;
            let thinking = row.get::<_, i64>(6)?.max(0) as u64;
            let cache_read = row.get::<_, i64>(7)?.max(0) as u64;
            let conv_id: String = row.get(0)?;
            let custom_title: Option<String> = row.get(2)?;
            Ok(SessionSummary {
                title: resolve_display_title(custom_title),
                conversation_id: conv_id,
                workspace_id: row.get(1)?,
                pinned: row.get::<_, i64>(3)? != 0,
                updated_at: row.get(8)?,
                usage: TokenUsage {
                    input_tokens: input,
                    output_tokens: output,
                    thinking_tokens: thinking,
                    cache_read_tokens: cache_read,
                    total_tokens: input.saturating_add(output).saturating_add(thinking),
                },
            })
        };

        let mut results = Vec::new();
        if let Some(ws_id) = workspace_id {
            let mut stmt = conn.prepare(
                "SELECT conversation_id, workspace_id, custom_title, pinned,
                        total_input_tokens, total_output_tokens, total_thinking_tokens, total_cache_read_tokens,
                        updated_at
                 FROM session_metadata
                 WHERE workspace_id = ?1
                 ORDER BY pinned DESC, updated_at DESC",
            )?;
            for row in stmt.query_map(params![ws_id], map_row)? {
                results.push(row?);
            }
        } else {
            let mut stmt = conn.prepare(
                "SELECT conversation_id, workspace_id, custom_title, pinned,
                        total_input_tokens, total_output_tokens, total_thinking_tokens, total_cache_read_tokens,
                        updated_at
                 FROM session_metadata
                 ORDER BY pinned DESC, updated_at DESC",
            )?;
            for row in stmt.query_map([], map_row)? {
                results.push(row?);
            }
        }

        Ok(results)
    }

    pub fn rename_session(
        &self,
        conversation_id: &str,
        new_title: &str,
    ) -> Result<SessionSummary, AppError> {
        let conv_id = conversation_id.trim();
        let title = new_title.trim();
        if conv_id.is_empty() || title.is_empty() {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "Conversation id and session title cannot be empty",
            ));
        }

        let now = now_unix_ms();
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        conn.execute(
            "INSERT INTO session_metadata (
                conversation_id, workspace_id, custom_title, pinned,
                total_input_tokens, total_output_tokens, total_thinking_tokens, total_cache_read_tokens,
                updated_at
             ) VALUES (?1, NULL, ?2, 0, 0, 0, 0, 0, ?3)
             ON CONFLICT(conversation_id) DO UPDATE SET
                custom_title = excluded.custom_title,
                updated_at = excluded.updated_at",
            params![conv_id, title, now],
        )?;

        let summary = conn.query_row(
            "SELECT conversation_id, workspace_id, custom_title, pinned,
                    total_input_tokens, total_output_tokens, total_thinking_tokens, total_cache_read_tokens,
                    updated_at
             FROM session_metadata
             WHERE conversation_id = ?1",
            params![conv_id],
            |row| {
                let input = row.get::<_, i64>(4)?.max(0) as u64;
                let output = row.get::<_, i64>(5)?.max(0) as u64;
                let thinking = row.get::<_, i64>(6)?.max(0) as u64;
                let cache_read = row.get::<_, i64>(7)?.max(0) as u64;
                let id: String = row.get(0)?;
                let custom: Option<String> = row.get(2)?;
                Ok(SessionSummary {
                    title: resolve_display_title(custom),
                    conversation_id: id,
                    workspace_id: row.get(1)?,
                    pinned: row.get::<_, i64>(3)? != 0,
                    updated_at: row.get(8)?,
                    usage: TokenUsage {
                        input_tokens: input,
                        output_tokens: output,
                        thinking_tokens: thinking,
                        cache_read_tokens: cache_read,
                        total_tokens: input.saturating_add(output).saturating_add(thinking),
                    },
                })
            },
        )?;
        Ok(summary)
    }

    pub fn delete_session(&self, conversation_id: &str) -> Result<(), AppError> {
        let conv_id = conversation_id.trim();
        if conv_id.is_empty() {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "Conversation id cannot be empty",
            ));
        }

        let now = now_unix_ms();
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        conn.execute(
            "DELETE FROM session_metadata WHERE conversation_id = ?1",
            params![conv_id],
        )?;
        conn.execute(
            "INSERT INTO deleted_sessions (conversation_id, deleted_at) VALUES (?1, ?2)
             ON CONFLICT(conversation_id) DO UPDATE SET deleted_at = excluded.deleted_at",
            params![conv_id, now],
        )?;
        Ok(())
    }

    pub fn list_deleted_session_ids(&self) -> Result<std::collections::HashSet<String>, AppError> {
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        let mut stmt = conn.prepare("SELECT conversation_id FROM deleted_sessions")?;
        let mut ids = std::collections::HashSet::new();
        for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
            ids.insert(row?);
        }
        Ok(ids)
    }

    pub fn pin_session(
        &self,
        conversation_id: &str,
        pinned: bool,
    ) -> Result<SessionSummary, AppError> {
        let conv_id = conversation_id.trim();
        if conv_id.is_empty() {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "Conversation id cannot be empty",
            ));
        }

        let now = now_unix_ms();
        let pinned_int = if pinned { 1 } else { 0 };
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        conn.execute(
            "INSERT INTO session_metadata (
                conversation_id, workspace_id, custom_title, pinned,
                total_input_tokens, total_output_tokens, total_thinking_tokens, total_cache_read_tokens,
                updated_at
             ) VALUES (?1, NULL, NULL, ?2, 0, 0, 0, 0, ?3)
             ON CONFLICT(conversation_id) DO UPDATE SET
                pinned = excluded.pinned,
                updated_at = excluded.updated_at",
            params![conv_id, pinned_int, now],
        )?;

        let summary = conn.query_row(
            "SELECT conversation_id, workspace_id, custom_title, pinned,
                    total_input_tokens, total_output_tokens, total_thinking_tokens, total_cache_read_tokens,
                    updated_at
             FROM session_metadata
             WHERE conversation_id = ?1",
            params![conv_id],
            |row| {
                let input = row.get::<_, i64>(4)?.max(0) as u64;
                let output = row.get::<_, i64>(5)?.max(0) as u64;
                let thinking = row.get::<_, i64>(6)?.max(0) as u64;
                let cache_read = row.get::<_, i64>(7)?.max(0) as u64;
                let id: String = row.get(0)?;
                let custom: Option<String> = row.get(2)?;
                Ok(SessionSummary {
                    title: resolve_display_title(custom),
                    conversation_id: id,
                    workspace_id: row.get(1)?,
                    pinned: row.get::<_, i64>(3)? != 0,
                    updated_at: row.get(8)?,
                    usage: TokenUsage {
                        input_tokens: input,
                        output_tokens: output,
                        thinking_tokens: thinking,
                        cache_read_tokens: cache_read,
                        total_tokens: input.saturating_add(output).saturating_add(thinking),
                    },
                })
            },
        )?;
        Ok(summary)
    }

    pub fn record_usage_event(
        &self,
        conversation_id: &str,
        workspace_id: Option<&str>,
        model_id: Option<&str>,
        usage: &TokenUsage,
        created_at_ms: i64,
    ) -> Result<(), AppError> {
        let family = ModelFamily::from_model_id(model_id);
        let id = Uuid::new_v4().to_string();
        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        conn.execute(
            "INSERT INTO usage_events (
                id, conversation_id, workspace_id, model_id, model_family,
                input_tokens, output_tokens, thinking_tokens, cache_read_tokens, total_tokens,
                created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                id,
                conversation_id,
                workspace_id,
                model_id,
                family.as_str(),
                usage.input_tokens as i64,
                usage.output_tokens as i64,
                usage.thinking_tokens as i64,
                usage.cache_read_tokens as i64,
                usage.total_tokens as i64,
                created_at_ms
            ],
        )?;
        Ok(())
    }

    pub fn aggregate_local_usage(&self, now_ms: i64) -> Result<Vec<LocalFamilyUsage>, AppError> {
        const FIVE_HOURS_MS: i64 = 5 * 60 * 60 * 1000;
        const SEVEN_DAYS_MS: i64 = 7 * 24 * 60 * 60 * 1000;

        let cutoff_5h = now_ms.saturating_sub(FIVE_HOURS_MS);
        let cutoff_weekly = now_ms.saturating_sub(SEVEN_DAYS_MS);

        let conn = self.conn.lock().expect("sqlite mutex poisoned");
        let mut stmt = conn.prepare(
            "SELECT model_family,
                    SUM(CASE WHEN created_at >= ?1 THEN 1 ELSE 0 END) AS turns_5h,
                    SUM(CASE WHEN created_at >= ?1 THEN input_tokens ELSE 0 END) AS in_5h,
                    SUM(CASE WHEN created_at >= ?1 THEN output_tokens ELSE 0 END) AS out_5h,
                    SUM(CASE WHEN created_at >= ?1 THEN thinking_tokens ELSE 0 END) AS think_5h,
                    SUM(CASE WHEN created_at >= ?1 THEN cache_read_tokens ELSE 0 END) AS cache_5h,
                    SUM(CASE WHEN created_at >= ?1 THEN total_tokens ELSE 0 END) AS tot_5h,
                    COUNT(*) AS turns_w,
                    SUM(input_tokens) AS in_w,
                    SUM(output_tokens) AS out_w,
                    SUM(thinking_tokens) AS think_w,
                    SUM(cache_read_tokens) AS cache_w,
                    SUM(total_tokens) AS tot_w
             FROM usage_events
             WHERE created_at >= ?2
             GROUP BY model_family",
        )?;

        let mut by_family = std::collections::HashMap::<ModelFamily, LocalFamilyUsage>::new();
        for family in [ModelFamily::Gemini, ModelFamily::Claude, ModelFamily::Gpt] {
            by_family.insert(
                family,
                LocalFamilyUsage {
                    family,
                    turns_5h: 0,
                    usage_5h: TokenUsage::default(),
                    turns_weekly: 0,
                    usage_weekly: TokenUsage::default(),
                },
            );
        }

        let rows = stmt.query_map(params![cutoff_5h, cutoff_weekly], |row| {
            let fam_str: String = row.get(0)?;
            let family = match fam_str.as_str() {
                "gemini" => ModelFamily::Gemini,
                "claude" => ModelFamily::Claude,
                "gpt" => ModelFamily::Gpt,
                _ => ModelFamily::Other,
            };
            Ok(LocalFamilyUsage {
                family,
                turns_5h: row.get::<_, i64>(1)?.max(0) as u64,
                usage_5h: TokenUsage {
                    input_tokens: row.get::<_, i64>(2)?.max(0) as u64,
                    output_tokens: row.get::<_, i64>(3)?.max(0) as u64,
                    thinking_tokens: row.get::<_, i64>(4)?.max(0) as u64,
                    cache_read_tokens: row.get::<_, i64>(5)?.max(0) as u64,
                    total_tokens: row.get::<_, i64>(6)?.max(0) as u64,
                },
                turns_weekly: row.get::<_, i64>(7)?.max(0) as u64,
                usage_weekly: TokenUsage {
                    input_tokens: row.get::<_, i64>(8)?.max(0) as u64,
                    output_tokens: row.get::<_, i64>(9)?.max(0) as u64,
                    thinking_tokens: row.get::<_, i64>(10)?.max(0) as u64,
                    cache_read_tokens: row.get::<_, i64>(11)?.max(0) as u64,
                    total_tokens: row.get::<_, i64>(12)?.max(0) as u64,
                },
            })
        })?;

        for row in rows {
            let item = row?;
            by_family.insert(item.family, item);
        }

        let mut ordered = Vec::with_capacity(4);
        for family in [ModelFamily::Gemini, ModelFamily::Claude, ModelFamily::Gpt] {
            if let Some(item) = by_family.remove(&family) {
                ordered.push(item);
            }
        }
        if let Some(other) = by_family.remove(&ModelFamily::Other) {
            if other.turns_weekly > 0 {
                ordered.push(other);
            }
        }
        Ok(ordered)
    }
}

fn normalize_path(path: &Path) -> String {
    let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let raw = canonical.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string()
    }
    #[cfg(not(windows))]
    {
        raw
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initializes_schema_and_roundtrips_preferences() {
        let store = AppStore::open_in_memory().expect("open in-memory db");
        assert_eq!(store.get_preference("agy_binary_path").unwrap(), None);

        store
            .set_preference("agy_binary_path", "\"C:\\\\bin\\\\agy.exe\"")
            .unwrap();
        assert_eq!(
            store.get_preference("agy_binary_path").unwrap().as_deref(),
            Some("\"C:\\\\bin\\\\agy.exe\"")
        );
        assert_eq!(
            store.get_agy_binary_override().unwrap().as_deref(),
            Some("C:\\bin\\agy.exe")
        );
    }

    #[test]
    fn rejects_invalid_json_preference() {
        let store = AppStore::open_in_memory().unwrap();
        let err = store.set_preference("theme", "{not-json").unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn workspaces_crud_and_missing_dir_error() {
        let store = AppStore::open_in_memory().unwrap();
        let temp_dir = std::env::temp_dir().join(format!("gemini-code-ws-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();

        let ws = store
            .add_workspace(temp_dir.to_str().unwrap(), Some("Test WS"))
            .unwrap();
        assert_eq!(ws.label, "Test WS");

        let listed = store.list_workspaces().unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, ws.id);

        // Removing workspace does not delete directory on disk
        store.remove_workspace(&ws.id).unwrap();
        assert!(temp_dir.is_dir());
        assert!(store.list_workspaces().unwrap().is_empty());

        // Non-existent directory returns WORKSPACE_NOT_FOUND
        let missing = store
            .add_workspace("C:\\nonexistent\\path\\gemini-code-404", None)
            .unwrap_err();
        assert_eq!(missing.to_payload().code, ErrorCode::WorkspaceNotFound);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn session_metadata_upsert_and_workspace_filter() {
        let store = AppStore::open_in_memory().unwrap();
        let temp_dir = std::env::temp_dir().join(format!("gemini-code-s-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();

        let ws = store
            .add_workspace(temp_dir.to_str().unwrap(), Some("Proj"))
            .unwrap();

        let usage = TokenUsage {
            input_tokens: 100,
            output_tokens: 40,
            thinking_tokens: 10,
            cache_read_tokens: 50,
            total_tokens: 150,
        };
        store
            .upsert_session_metadata("conv-1", Some(&ws.id), Some("Refactor core"), &usage)
            .unwrap();

        let filtered = store.list_session_metadata(Some(&ws.id)).unwrap();
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].title, "Refactor core");
        assert_eq!(filtered[0].usage.total_tokens, 150);

        // Deleting workspace sets workspace_id to NULL instead of deleting session metadata
        store.remove_workspace(&ws.id).unwrap();
        let all = store.list_session_metadata(None).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].workspace_id, None);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn renames_and_deletes_sessions_with_validation() {
        let store = AppStore::open_in_memory().unwrap();
        let err = store.rename_session("conv-1", "   ").unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::InvalidInput);

        let renamed = store
            .rename_session("conv-1", "Minha sessao renomeada")
            .unwrap();
        assert_eq!(renamed.conversation_id, "conv-1");
        assert_eq!(renamed.title, "Minha sessao renomeada");

        let list = store.list_session_metadata(None).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].title, "Minha sessao renomeada");

        store.delete_session("conv-1").unwrap();
        assert!(store.list_session_metadata(None).unwrap().is_empty());
        assert!(store.list_deleted_session_ids().unwrap().contains("conv-1"));
    }

    #[test]
    fn pins_and_unpins_sessions() {
        let store = AppStore::open_in_memory().unwrap();
        let pinned = store.pin_session("conv-pin", true).unwrap();
        assert!(pinned.pinned);

        let unpinned = store.pin_session("conv-pin", false).unwrap();
        assert!(!unpinned.pinned);
    }

    #[test]
    fn aggregates_local_usage_by_5h_and_weekly_windows_and_model_family() {
        let store = AppStore::open_in_memory().unwrap();
        let now = 1_800_000_000_000i64;
        let one_hour = 60 * 60 * 1000i64;
        let one_day = 24 * one_hour;

        let u1 = TokenUsage {
            input_tokens: 1000,
            output_tokens: 200,
            thinking_tokens: 100,
            cache_read_tokens: 500,
            total_tokens: 1300,
        };
        let u2 = TokenUsage {
            input_tokens: 2000,
            output_tokens: 500,
            thinking_tokens: 0,
            cache_read_tokens: 0,
            total_tokens: 2500,
        };

        // Inside 5h window (Gemini)
        store
            .record_usage_event("c1", None, Some("gemini-4-neon-high"), &u1, now - one_hour)
            .unwrap();
        // Outside 5h, inside 7d (Gemini)
        store
            .record_usage_event("c1", None, Some("gemini-4-carbon-low"), &u2, now - 2 * one_day)
            .unwrap();
        // Outside 7d (should be excluded)
        store
            .record_usage_event("c1", None, Some("gemini-4-neon-high"), &u2, now - 10 * one_day)
            .unwrap();
        // Inside 5h (Claude)
        store
            .record_usage_event("c2", None, Some("claude-opus-5-5-high"), &u1, now - 2 * one_hour)
            .unwrap();

        let agg = store.aggregate_local_usage(now).unwrap();
        assert_eq!(agg.len(), 3); // Gemini, Claude, Gpt

        let gemini = agg.iter().find(|x| x.family == ModelFamily::Gemini).unwrap();
        assert_eq!(gemini.turns_5h, 1);
        assert_eq!(gemini.usage_5h.total_tokens, 1300);
        assert_eq!(gemini.turns_weekly, 2);
        assert_eq!(gemini.usage_weekly.total_tokens, 3800);

        let claude = agg.iter().find(|x| x.family == ModelFamily::Claude).unwrap();
        assert_eq!(claude.turns_5h, 1);
        assert_eq!(claude.turns_weekly, 1);

        let gpt = agg.iter().find(|x| x.family == ModelFamily::Gpt).unwrap();
        assert_eq!(gpt.turns_5h, 0);
        assert_eq!(gpt.turns_weekly, 0);
    }

    #[test]
    fn roundtrips_notification_preferences_with_defaults() {
        let store = AppStore::open_in_memory().unwrap();
        let defaults = store.get_notification_preferences().unwrap();
        assert_eq!(defaults, NotificationPreferences::default());

        let custom = NotificationPreferences {
            enabled: true,
            notify_on_permission: true,
            notify_on_long_turn: false,
            long_turn_threshold_ms: 30_000,
        };
        let saved = store.set_notification_preferences(&custom).unwrap();
        assert_eq!(saved, custom);
        assert_eq!(store.get_notification_preferences().unwrap(), custom);
    }

    #[test]
    fn sets_auto_session_title_only_when_absent_and_preserves_manual_renames() {
        let store = AppStore::open_in_memory().unwrap();
        let conv = "c3b66b04-872b-4fbe-a3a4-058a026ef20a";

        // Newly created untitled session must display clean placeholder instead of raw UUID
        store
            .upsert_session_metadata(conv, None, None, &TokenUsage::default())
            .unwrap();
        let initial_list = store.list_session_metadata(None).unwrap();
        assert_eq!(initial_list[0].title, "Nova sessao");

        // Initially absent -> assigns auto title
        let first = store
            .set_auto_session_title_if_absent(conv, None, "Corrigir bug no parser")
            .unwrap();
        assert_eq!(first.as_deref(), Some("Corrigir bug no parser"));

        // Second auto-title attempt must not overwrite existing title
        let second = store
            .set_auto_session_title_if_absent(conv, None, "Outro titulo")
            .unwrap();
        assert_eq!(second, None);

        // Manual rename overrides auto title
        let renamed = store.rename_session(conv, "Meu titulo manual").unwrap();
        assert_eq!(renamed.title, "Meu titulo manual");

        // Subsequent auto-title attempt must preserve manual title
        let third = store
            .set_auto_session_title_if_absent(conv, None, "Nao sobrescrever")
            .unwrap();
        assert_eq!(third, None);

        let list = store.list_session_metadata(None).unwrap();
        assert_eq!(list[0].title, "Meu titulo manual");
    }

    #[test]
    fn preserves_persisted_session_usage_across_restart_upsert() {
        let store = AppStore::open_in_memory().unwrap();
        let conv = "conv-usage-persist";

        let initial_usage = TokenUsage {
            input_tokens: 12_900,
            output_tokens: 186,
            thinking_tokens: 420,
            cache_read_tokens: 4_000,
            total_tokens: 13_506,
        };
        store
            .upsert_session_metadata(conv, None, None, &initial_usage)
            .unwrap();

        // Resuming the session loads persisted usage and a zero-usage upsert must not wipe it
        let loaded = store.get_session_usage(conv).unwrap().expect("saved usage");
        assert_eq!(loaded, initial_usage);

        store
            .upsert_session_metadata(conv, None, None, &TokenUsage::default())
            .unwrap();
        let after_zero_upsert = store.get_session_usage(conv).unwrap().expect("preserved usage");
        assert_eq!(after_zero_upsert, initial_usage);

        // Accumulating additional tokens updates the persisted totals
        let mut accumulated = loaded;
        accumulated.accumulate(&TokenUsage {
            input_tokens: 1_000,
            output_tokens: 200,
            thinking_tokens: 0,
            cache_read_tokens: 500,
            total_tokens: 1_200,
        });
        store
            .upsert_session_metadata(conv, None, None, &accumulated)
            .unwrap();
        let updated = store.get_session_usage(conv).unwrap().expect("updated usage");
        assert_eq!(updated.total_tokens, 14_706);
        assert_eq!(updated.input_tokens, 13_900);
        assert_eq!(updated.output_tokens, 386);
        assert_eq!(updated.cache_read_tokens, 4_500);
    }

    #[test]
    fn roundtrips_multi_pane_layout_in_sqlite() {
        use crate::core::{LayoutPreset, PaneContent, PaneDescriptor};

        let store = AppStore::open_in_memory().unwrap();
        let default_layout = store.get_pane_layout().unwrap();
        assert_eq!(default_layout, MultiPaneLayout::default());

        let custom = MultiPaneLayout {
            preset: LayoutPreset::Triple,
            active_pane_id: "p2".to_string(),
            panes: vec![
                PaneDescriptor {
                    id: "p1".to_string(),
                    content: PaneContent::Chat {
                        workspace_path: Some("C:\\ws-1".to_string()),
                        conversation_id: Some("conv-1".to_string()),
                    },
                },
                PaneDescriptor {
                    id: "p2".to_string(),
                    content: PaneContent::File {
                        workspace_path: Some("C:\\ws-1".to_string()),
                        file_path: "src/App.tsx".to_string(),
                        line: Some(10),
                    },
                },
                PaneDescriptor {
                    id: "p3".to_string(),
                    content: PaneContent::Preview {
                        workspace_path: Some("C:\\ws-2".to_string()),
                        file_path: "README.md".to_string(),
                        title: Some("README".to_string()),
                    },
                },
            ],
            col_ratios: vec![0.4, 0.3, 0.3],
            row_ratios: vec![1.0],
        };

        let saved = store.save_pane_layout(&custom).unwrap();
        assert_eq!(saved.preset, LayoutPreset::Triple);
        assert_eq!(saved.panes.len(), 3);
        let reloaded = store.get_pane_layout().unwrap();
        assert_eq!(reloaded, saved);
    }
}
