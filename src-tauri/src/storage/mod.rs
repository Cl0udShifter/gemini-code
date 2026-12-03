use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::core::{now_unix_ms, SessionSummary, TokenUsage, Workspace};
use crate::error::{AppError, ErrorCode};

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
                total_input_tokens = excluded.total_input_tokens,
                total_output_tokens = excluded.total_output_tokens,
                total_thinking_tokens = excluded.total_thinking_tokens,
                total_cache_read_tokens = excluded.total_cache_read_tokens,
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
                title: custom_title.unwrap_or_else(|| conv_id.clone()),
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
                    title: custom.unwrap_or_else(|| id.clone()),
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
                    title: custom.unwrap_or_else(|| id.clone()),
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
}
