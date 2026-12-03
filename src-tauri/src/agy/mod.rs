pub mod protocol;
pub mod session_manager;

use std::path::PathBuf;
use std::process::Stdio;
use tokio::process::Command;

use crate::agy::protocol::{parse_conversations_list, parse_models_tsv};
use crate::core::{AgyHealthStatus, ModelOption};
use crate::error::{AppError, ErrorCode};

#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Builds a hidden `agy` subprocess command that never spawns a console window on Windows.
pub fn hidden_command(binary: &PathBuf) -> Command {
    let mut cmd = Command::new(binary);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("NO_COLOR", "1");
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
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

    let version_out = hidden_command(&binary).arg("--version").output().await;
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

    let acp_supported = hidden_command(&binary)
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

    let output = hidden_command(&binary).arg("models").output().await?;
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

    let output = hidden_command(&binary)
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
}
