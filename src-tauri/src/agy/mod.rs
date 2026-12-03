pub mod protocol;
pub mod session_manager;

use std::path::{Path, PathBuf};
use std::process::Stdio;
use serde_json::{Map, Value};
use tokio::process::Command;
use uuid::Uuid;

use crate::agy::protocol::{
    parse_agents_list, parse_conversations_list, parse_mcp_list, parse_models_tsv,
    parse_plugin_list, parse_usage_json,
};
use crate::core::{
    now_unix_ms, AccountQuotaSnapshot, AgentOption, AgyHealthStatus, CliSettingsDocument,
    McpServerInfo, ModelOption, PluginInfo,
};
use crate::error::{AppError, ErrorCode};

#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
pub const DETACHED_PROCESS: u32 = 0x0000_0008;

/// Builds a hidden `agy` subprocess command for long-lived `agy acp --stdio` workers
/// (uses `CREATE_NO_WINDOW` so child MCP processes inherit the headless console).
pub fn hidden_command(binary: &PathBuf) -> Command {
    let mut cmd = Command::new(binary);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("NO_COLOR", "1")
        .env("TERM", "dumb");
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Builds a detached `agy` command for short-lived CLI subcommands (`--version`, `models`,
/// `mcp`, `plugin`, `agents`, `conversations`) so Windows never spawns `conhost.exe` at all.
pub fn hidden_cli_command(binary: &PathBuf) -> Command {
    let mut cmd = Command::new(binary);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("NO_COLOR", "1")
        .env("TERM", "dumb");
    #[cfg(windows)]
    {
        cmd.creation_flags(DETACHED_PROCESS);
    }
    cmd
}

/// Classifies known `agy` stderr diagnostics into typed `ErrorCode`s.
pub fn classify_stderr(stderr: &str) -> Option<ErrorCode> {
    let lower = stderr.to_ascii_lowercase();
    if lower.contains("authentication required")
        || lower.contains("not authenticated")
        || lower.contains("sign in")
        || lower.contains("token expired")
    {
        return Some(ErrorCode::AgyNotAuthenticated);
    }
    if lower.contains("unknown command") && lower.contains("acp") {
        return Some(ErrorCode::AgyVersionUnsupported);
    }
    None
}

pub fn resolve_binary_path(override_path: Option<&str>) -> Option<PathBuf> {
    if let Some(raw) = override_path {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let candidate = PathBuf::from(trimmed);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    if let Some(path_var) = std::env::var_os("PATH") {
        let candidates = if cfg!(windows) {
            &["agy.exe", "agy.cmd", "agy.bat"][..]
        } else {
            &["agy"][..]
        };

        for dir in std::env::split_paths(&path_var) {
            for name in candidates {
                let full = dir.join(name);
                if full.is_file() {
                    return Some(full);
                }
            }
        }
    }

    #[cfg(windows)]
    if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
        let fallback = PathBuf::from(local_app_data)
            .join("agy")
            .join("bin")
            .join("agy.exe");
        if fallback.is_file() {
            return Some(fallback);
        }
    }

    None
}

pub async fn check_health(override_path: Option<&str>) -> AgyHealthStatus {
    let Some(binary) = resolve_binary_path(override_path) else {
        return AgyHealthStatus {
            found: false,
            binary_path: None,
            version: None,
            acp_supported: false,
            authenticated: false,
            error_code: Some(ErrorCode::AgyNotFound),
            error_message: Some(
                "Antigravity CLI (agy) was not found on PATH or at the configured path."
                    .to_string(),
            ),
        };
    };

    let version_out = hidden_cli_command(&binary).arg("--version").output().await;
    let version = match version_out {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if text.is_empty() { None } else { Some(text) }
        }
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let code = classify_stderr(&stderr).unwrap_or(ErrorCode::AgyProcessCrashed);
            return AgyHealthStatus {
                found: true,
                binary_path: Some(binary.display().to_string()),
                version: None,
                acp_supported: false,
                authenticated: code != ErrorCode::AgyNotAuthenticated,
                error_code: Some(code),
                error_message: Some(if stderr.is_empty() {
                    "agy --version exited with a non-zero status".to_string()
                } else {
                    stderr
                }),
            };
        }
        Err(err) => {
            return AgyHealthStatus {
                found: true,
                binary_path: Some(binary.display().to_string()),
                version: None,
                acp_supported: false,
                authenticated: false,
                error_code: Some(ErrorCode::AgyProcessCrashed),
                error_message: Some(err.to_string()),
            };
        }
    };

    let acp_supported = hidden_cli_command(&binary)
        .args(["acp", "--help"])
        .output()
        .await
        .map(|o| o.status.success())
        .unwrap_or(false);

    AgyHealthStatus {
        found: true,
        binary_path: Some(binary.display().to_string()),
        version,
        acp_supported,
        authenticated: true,
        error_code: if acp_supported {
            None
        } else {
            Some(ErrorCode::AgyVersionUnsupported)
        },
        error_message: if acp_supported {
            None
        } else {
            Some("Installed agy binary does not support `agy acp`.".to_string())
        },
    }
}

pub async fn list_models(override_path: Option<&str>) -> Result<Vec<ModelOption>, AppError> {
    let binary = resolve_binary_path(override_path).ok_or_else(|| {
        AppError::new(
            ErrorCode::AgyNotFound,
            "Antigravity CLI (agy) was not found on PATH or at the configured path.",
        )
    })?;

    let output = hidden_cli_command(&binary).arg("models").output().await?;
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let code = classify_stderr(&stderr).unwrap_or(ErrorCode::AgyProcessCrashed);
        return Err(AppError::with_details(
            code,
            "Failed to query available models from agy",
            stderr,
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    Ok(parse_models_tsv(&stdout))
}

pub async fn list_conversations(
    override_path: Option<&str>,
) -> Result<Vec<(String, String)>, AppError> {
    let binary = resolve_binary_path(override_path).ok_or_else(|| {
        AppError::new(
            ErrorCode::AgyNotFound,
            "Antigravity CLI (agy) was not found on PATH or at the configured path.",
        )
    })?;

    let output = hidden_cli_command(&binary)
        .args(["conversations", "list", "--limit", "0", "--sort", "age"])
        .output()
        .await?;
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let code = classify_stderr(&stderr).unwrap_or(ErrorCode::AgyProcessCrashed);
        return Err(AppError::with_details(
            code,
            "Failed to list saved conversations from agy",
            stderr,
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    Ok(parse_conversations_list(&stdout))
}

pub async fn list_mcp_servers(override_path: Option<&str>) -> Result<Vec<McpServerInfo>, AppError> {
    let binary = resolve_binary_path(override_path).ok_or_else(|| {
        AppError::new(
            ErrorCode::AgyNotFound,
            "Antigravity CLI (agy) was not found on PATH or at the configured path.",
        )
    })?;

    let output = hidden_cli_command(&binary).args(["mcp", "list"]).output().await?;
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let code = classify_stderr(&stderr).unwrap_or(ErrorCode::AgyProcessCrashed);
        return Err(AppError::with_details(
            code,
            "Failed to list MCP servers from agy",
            stderr,
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    Ok(parse_mcp_list(&stdout))
}

pub async fn toggle_mcp_server(
    override_path: Option<&str>,
    name: &str,
    enabled: bool,
) -> Result<Vec<McpServerInfo>, AppError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "MCP server name cannot be empty",
        ));
    }

    let binary = resolve_binary_path(override_path).ok_or_else(|| {
        AppError::new(
            ErrorCode::AgyNotFound,
            "Antigravity CLI (agy) was not found on PATH or at the configured path.",
        )
    })?;

    let action = if enabled { "enable" } else { "disable" };
    let output = hidden_cli_command(&binary)
        .args(["mcp", action, trimmed])
        .output()
        .await?;
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let code = classify_stderr(&stderr).unwrap_or(ErrorCode::AgyProcessCrashed);
        return Err(AppError::with_details(
            code,
            format!("Failed to {action} MCP server '{trimmed}'"),
            stderr,
        ));
    }

    list_mcp_servers(override_path).await
}

pub async fn list_plugins(override_path: Option<&str>) -> Result<Vec<PluginInfo>, AppError> {
    let binary = resolve_binary_path(override_path).ok_or_else(|| {
        AppError::new(
            ErrorCode::AgyNotFound,
            "Antigravity CLI (agy) was not found on PATH or at the configured path.",
        )
    })?;

    let output = hidden_cli_command(&binary)
        .args(["plugin", "list"])
        .output()
        .await?;
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let code = classify_stderr(&stderr).unwrap_or(ErrorCode::AgyProcessCrashed);
        return Err(AppError::with_details(
            code,
            "Failed to list plugins from agy",
            stderr,
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    Ok(parse_plugin_list(&stdout))
}

pub async fn toggle_plugin(
    override_path: Option<&str>,
    name: &str,
    enabled: bool,
) -> Result<Vec<PluginInfo>, AppError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "Plugin name cannot be empty",
        ));
    }

    let binary = resolve_binary_path(override_path).ok_or_else(|| {
        AppError::new(
            ErrorCode::AgyNotFound,
            "Antigravity CLI (agy) was not found on PATH or at the configured path.",
        )
    })?;

    let action = if enabled { "enable" } else { "disable" };
    let output = hidden_cli_command(&binary)
        .args(["plugin", action, trimmed])
        .output()
        .await?;
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let code = classify_stderr(&stderr).unwrap_or(ErrorCode::AgyProcessCrashed);
        return Err(AppError::with_details(
            code,
            format!("Failed to {action} plugin '{trimmed}'"),
            stderr,
        ));
    }

    list_plugins(override_path).await
}

pub async fn list_agents(override_path: Option<&str>) -> Result<Vec<AgentOption>, AppError> {
    let binary = resolve_binary_path(override_path).ok_or_else(|| {
        AppError::new(
            ErrorCode::AgyNotFound,
            "Antigravity CLI (agy) was not found on PATH or at the configured path.",
        )
    })?;

    let output = hidden_cli_command(&binary).arg("agents").output().await?;
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let code = classify_stderr(&stderr).unwrap_or(ErrorCode::AgyProcessCrashed);
        return Err(AppError::with_details(
            code,
            "Failed to list custom agents from agy",
            stderr,
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    Ok(parse_agents_list(&stdout))
}

pub async fn fetch_account_quota(
    override_path: Option<&str>,
) -> Result<AccountQuotaSnapshot, AppError> {
    let binary = resolve_binary_path(override_path).ok_or_else(|| {
        AppError::new(
            ErrorCode::AgyNotFound,
            "Antigravity CLI (agy) was not found on PATH or at the configured path.",
        )
    })?;

    let output = hidden_cli_command(&binary)
        .args(["usage", "--json"])
        .output()
        .await?;
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let code = classify_stderr(&stderr).unwrap_or(ErrorCode::AgyProcessCrashed);
        return Err(AppError::with_details(
            code,
            "Failed to query account quota from `agy usage --json`",
            stderr,
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_usage_json(&stdout, now_unix_ms())
}

pub fn default_cli_settings_path() -> Result<PathBuf, AppError> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::StorageError,
                "Could not resolve user home directory for agy settings.json",
            )
        })?;
    Ok(PathBuf::from(home)
        .join(".gemini")
        .join("antigravity-cli")
        .join("settings.json"))
}

pub fn read_cli_settings_at(path: &Path) -> Result<CliSettingsDocument, AppError> {
    if !path.exists() {
        return Ok(CliSettingsDocument {
            path: path.display().to_string(),
            exists: false,
            settings: Map::new(),
        });
    }

    let raw = std::fs::read_to_string(path)?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|err| {
        AppError::with_details(
            ErrorCode::StorageError,
            "Existing agy settings.json contains invalid JSON",
            err.to_string(),
        )
    })?;
    let settings = parsed.as_object().cloned().ok_or_else(|| {
        AppError::new(
            ErrorCode::StorageError,
            "Expected JSON object in agy settings.json",
        )
    })?;

    Ok(CliSettingsDocument {
        path: path.display().to_string(),
        exists: true,
        settings,
    })
}

pub fn update_cli_settings_at(
    path: &Path,
    patch: Value,
) -> Result<CliSettingsDocument, AppError> {
    let patch_obj = patch.as_object().ok_or_else(|| {
        AppError::new(
            ErrorCode::InvalidInput,
            "CLI settings patch must be a JSON object",
        )
    })?;

    let mut current = if path.exists() {
        read_cli_settings_at(path)?.settings
    } else {
        Map::new()
    };

    for (key, value) in patch_obj {
        current.insert(key.clone(), value.clone());
    }

    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let serialized = serde_json::to_string_pretty(&Value::Object(current.clone())).map_err(|e| {
        AppError::with_details(
            ErrorCode::StorageError,
            "Failed to serialize agy settings.json",
            e.to_string(),
        )
    })?;

    let tmp_path = path.with_extension(format!("json.tmp.{}", Uuid::new_v4()));
    std::fs::write(&tmp_path, serialized)?;
    std::fs::rename(&tmp_path, path)?;

    Ok(CliSettingsDocument {
        path: path.display().to_string(),
        exists: true,
        settings: current,
    })
}

pub fn read_cli_settings() -> Result<CliSettingsDocument, AppError> {
    let path = default_cli_settings_path()?;
    read_cli_settings_at(&path)
}

pub fn update_cli_settings(patch: Value) -> Result<CliSettingsDocument, AppError> {
    let path = default_cli_settings_path()?;
    update_cli_settings_at(&path, patch)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_auth_errors_from_stderr() {
        assert_eq!(
            classify_stderr("Error: authentication required. Run `agy` to sign in."),
            Some(ErrorCode::AgyNotAuthenticated)
        );
    }

    #[test]
    fn classifies_missing_acp_subcommand() {
        assert_eq!(
            classify_stderr("unknown command \"acp\" for \"agy\""),
            Some(ErrorCode::AgyVersionUnsupported)
        );
    }

    #[test]
    fn returns_none_for_unrecognized_stderr() {
        assert_eq!(classify_stderr("transient warning"), None);
    }

    #[cfg(windows)]
    #[test]
    fn uses_expected_windows_process_creation_flags() {
        assert_eq!(CREATE_NO_WINDOW, 0x0800_0000);
        assert_eq!(DETACHED_PROCESS, 0x0000_0008);
    }

    #[test]
    fn merges_and_writes_cli_settings_atomically_preserving_unknown_keys() {
        let dir = std::env::temp_dir().join(format!("gemini-code-cfg-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");

        std::fs::write(
            &path,
            r#"{"trustedWorkspaces":["C:\\Users\\Daniel"],"verbosity":"medium"}"#,
        )
        .unwrap();

        let doc = read_cli_settings_at(&path).unwrap();
        assert!(doc.exists);
        assert_eq!(doc.settings["verbosity"], "medium");

        let updated = update_cli_settings_at(
            &path,
            serde_json::json!({ "verbosity": "high", "notifications": true }),
        )
        .unwrap();
        assert_eq!(updated.settings["verbosity"], "high");
        assert_eq!(updated.settings["notifications"], true);
        assert_eq!(
            updated.settings["trustedWorkspaces"],
            serde_json::json!(["C:\\Users\\Daniel"])
        );

        let err = update_cli_settings_at(&path, serde_json::json!(["not-an-object"])).unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::InvalidInput);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
