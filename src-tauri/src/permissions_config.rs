use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};
use uuid::Uuid;

use crate::core::{
    EffectivePermissionSandbox, PermissionRuleLists, PermissionSandboxOverview,
    PermissionSandboxScope, PermissionSandboxSettings, ScopedPermissionSandboxDocument,
    ToolPermissionMode,
};
use crate::error::{AppError, ErrorCode};

const MAX_RULES_PER_LIST: usize = 500;
const MAX_RULE_LEN: usize = 512;

pub fn get_permission_sandbox_overview(
    workspace_path: Option<&str>,
) -> Result<PermissionSandboxOverview, AppError> {
    let home = resolve_user_home()?;
    get_permission_sandbox_overview_with_home(workspace_path, &home)
}

pub fn update_permission_sandbox_settings(
    scope: PermissionSandboxScope,
    workspace_path: Option<&str>,
    settings: PermissionSandboxSettings,
) -> Result<PermissionSandboxOverview, AppError> {
    let home = resolve_user_home()?;
    update_permission_sandbox_settings_with_home(scope, workspace_path, settings, &home)
}

pub fn get_permission_sandbox_overview_with_home(
    workspace_path: Option<&str>,
    home_dir: &Path,
) -> Result<PermissionSandboxOverview, AppError> {
    let global_path = global_settings_path(home_dir);
    let global_doc = read_scoped_document(PermissionSandboxScope::Global, &global_path)?;

    let (clean_ws, workspace_doc) = match workspace_path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(ws) => {
            let ws_dir = Path::new(ws);
            if !ws_dir.is_dir() {
                return Err(AppError::with_details(
                    ErrorCode::WorkspaceNotFound,
                    "Workspace directory does not exist",
                    ws,
                ));
            }
            let ws_settings_path = workspace_settings_path(ws_dir);
            let doc = read_scoped_document(PermissionSandboxScope::Workspace, &ws_settings_path)?;
            (Some(ws.to_string()), Some(doc))
        }
        None => (None, None),
    };

    let effective = compute_effective(
        &global_doc.settings,
        workspace_doc.as_ref().map(|d| &d.settings),
    );

    Ok(PermissionSandboxOverview {
        workspace_path: clean_ws,
        global: global_doc,
        workspace: workspace_doc,
        effective,
    })
}

pub fn update_permission_sandbox_settings_with_home(
    scope: PermissionSandboxScope,
    workspace_path: Option<&str>,
    settings: PermissionSandboxSettings,
    home_dir: &Path,
) -> Result<PermissionSandboxOverview, AppError> {
    let normalized = validate_and_normalize_settings(settings)?;

    let target_path = match scope {
        PermissionSandboxScope::Global => global_settings_path(home_dir),
        PermissionSandboxScope::Workspace => {
            let ws = workspace_path
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    AppError::new(
                        ErrorCode::InvalidInput,
                        "workspacePath is required when updating workspace permissions",
                    )
                })?;
            let ws_dir = Path::new(ws);
            if !ws_dir.is_dir() {
                return Err(AppError::with_details(
                    ErrorCode::WorkspaceNotFound,
                    "Workspace directory does not exist",
                    ws,
                ));
            }
            workspace_settings_path(ws_dir)
        }
    };

    write_permission_sandbox_at(&target_path, &normalized)?;
    get_permission_sandbox_overview_with_home(workspace_path, home_dir)
}

pub fn global_settings_path(home_dir: &Path) -> PathBuf {
    home_dir
        .join(".gemini")
        .join("antigravity-cli")
        .join("settings.json")
}

pub fn workspace_settings_path(workspace_dir: &Path) -> PathBuf {
    workspace_dir.join(".gemini").join("settings.json")
}

fn read_scoped_document(
    scope: PermissionSandboxScope,
    path: &Path,
) -> Result<ScopedPermissionSandboxDocument, AppError> {
    if !path.exists() {
        return Ok(ScopedPermissionSandboxDocument {
            scope,
            path: path.display().to_string(),
            exists: false,
            settings: PermissionSandboxSettings::default(),
        });
    }

    let raw = fs::read_to_string(path)?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|err| {
        AppError::with_details(
            ErrorCode::StorageError,
            "Existing settings.json contains invalid JSON",
            format!("{}: {err}", path.display()),
        )
    })?;
    let obj = parsed.as_object().ok_or_else(|| {
        AppError::with_details(
            ErrorCode::StorageError,
            "Expected JSON object in settings.json",
            path.display().to_string(),
        )
    })?;

    Ok(ScopedPermissionSandboxDocument {
        scope,
        path: path.display().to_string(),
        exists: true,
        settings: extract_settings_from_object(obj),
    })
}

fn extract_settings_from_object(obj: &Map<String, Value>) -> PermissionSandboxSettings {
    let tool_permission = obj
        .get("toolPermission")
        .and_then(Value::as_str)
        .and_then(ToolPermissionMode::from_str_opt);

    let enable_terminal_sandbox = obj
        .get("enableTerminalSandbox")
        .and_then(Value::as_bool);

    let allow_non_workspace_access = obj
        .get("allowNonWorkspaceAccess")
        .and_then(Value::as_bool);

    let permissions = obj
        .get("permissions")
        .and_then(Value::as_object)
        .map(|perms| PermissionRuleLists {
            allow: extract_rule_list(perms.get("allow")),
            ask: extract_rule_list(perms.get("ask")),
            deny: extract_rule_list(perms.get("deny")),
        })
        .unwrap_or_default();

    PermissionSandboxSettings {
        tool_permission,
        enable_terminal_sandbox,
        allow_non_workspace_access,
        permissions,
    }
}

fn extract_rule_list(val: Option<&Value>) -> Vec<String> {
    let Some(arr) = val.and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in arr {
        if let Some(s) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) {
            if seen.insert(s.to_string()) {
                out.push(s.to_string());
            }
        }
    }
    out
}

fn validate_and_normalize_settings(
    settings: PermissionSandboxSettings,
) -> Result<PermissionSandboxSettings, AppError> {
    Ok(PermissionSandboxSettings {
        tool_permission: settings.tool_permission,
        enable_terminal_sandbox: settings.enable_terminal_sandbox,
        allow_non_workspace_access: settings.allow_non_workspace_access,
        permissions: PermissionRuleLists {
            allow: validate_and_dedup_rules("allow", settings.permissions.allow)?,
            ask: validate_and_dedup_rules("ask", settings.permissions.ask)?,
            deny: validate_and_dedup_rules("deny", settings.permissions.deny)?,
        },
    })
}

fn validate_and_dedup_rules(list_name: &str, rules: Vec<String>) -> Result<Vec<String>, AppError> {
    if rules.len() > MAX_RULES_PER_LIST {
        return Err(AppError::with_details(
            ErrorCode::InvalidInput,
            format!("Permission list '{list_name}' exceeds maximum of {MAX_RULES_PER_LIST} rules"),
            rules.len().to_string(),
        ));
    }

    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(rules.len());
    for raw in rules {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err(AppError::with_details(
                ErrorCode::InvalidInput,
                format!("Permission rule in '{list_name}' cannot be empty"),
                raw,
            ));
        }
        if trimmed.len() > MAX_RULE_LEN {
            return Err(AppError::with_details(
                ErrorCode::InvalidInput,
                format!("Permission rule in '{list_name}' exceeds {MAX_RULE_LEN} characters"),
                trimmed.chars().take(60).collect::<String>(),
            ));
        }
        if trimmed.chars().any(|c| c.is_control()) {
            return Err(AppError::with_details(
                ErrorCode::InvalidInput,
                format!("Permission rule in '{list_name}' cannot contain control characters or newlines"),
                trimmed.replace(['\r', '\n'], " "),
            ));
        }
        if seen.insert(trimmed.to_string()) {
            out.push(trimmed.to_string());
        }
    }
    Ok(out)
}

fn write_permission_sandbox_at(
    path: &Path,
    settings: &PermissionSandboxSettings,
) -> Result<(), AppError> {
    let mut current: Map<String, Value> = if path.exists() {
        let raw = fs::read_to_string(path)?;
        let parsed: Value = serde_json::from_str(&raw).map_err(|err| {
            AppError::with_details(
                ErrorCode::StorageError,
                "Existing settings.json contains invalid JSON",
                format!("{}: {err}", path.display()),
            )
        })?;
        parsed.as_object().cloned().ok_or_else(|| {
            AppError::with_details(
                ErrorCode::StorageError,
                "Expected JSON object in settings.json",
                path.display().to_string(),
            )
        })?
    } else {
        Map::new()
    };

    match settings.tool_permission {
        Some(mode) => {
            current.insert(
                "toolPermission".to_string(),
                Value::String(mode.as_str().to_string()),
            );
        }
        None => {
            current.remove("toolPermission");
        }
    }

    match settings.enable_terminal_sandbox {
        Some(v) => {
            current.insert("enableTerminalSandbox".to_string(), Value::Bool(v));
        }
        None => {
            current.remove("enableTerminalSandbox");
        }
    }

    match settings.allow_non_workspace_access {
        Some(v) => {
            current.insert("allowNonWorkspaceAccess".to_string(), Value::Bool(v));
        }
        None => {
            current.remove("allowNonWorkspaceAccess");
        }
    }

    let mut perms_obj = current
        .get("permissions")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();

    set_or_remove_rule_list(&mut perms_obj, "allow", &settings.permissions.allow);
    set_or_remove_rule_list(&mut perms_obj, "ask", &settings.permissions.ask);
    set_or_remove_rule_list(&mut perms_obj, "deny", &settings.permissions.deny);

    if perms_obj.is_empty() {
        current.remove("permissions");
    } else {
        current.insert("permissions".to_string(), Value::Object(perms_obj));
    }

    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }

    let serialized = serde_json::to_string_pretty(&Value::Object(current)).map_err(|err| {
        AppError::with_details(
            ErrorCode::StorageError,
            "Failed to serialize settings.json",
            err.to_string(),
        )
    })?;

    let tmp_path = path.with_extension(format!("json.tmp.{}", Uuid::new_v4()));
    fs::write(&tmp_path, serialized)?;
    fs::rename(&tmp_path, path)?;
    Ok(())
}

fn set_or_remove_rule_list(obj: &mut Map<String, Value>, key: &str, rules: &[String]) {
    if rules.is_empty() {
        obj.remove(key);
    } else {
        obj.insert(
            key.to_string(),
            Value::Array(rules.iter().cloned().map(Value::String).collect()),
        );
    }
}

pub fn compute_effective(
    global: &PermissionSandboxSettings,
    workspace: Option<&PermissionSandboxSettings>,
) -> EffectivePermissionSandbox {
    let tool_permission = workspace
        .and_then(|w| w.tool_permission)
        .or(global.tool_permission)
        .unwrap_or(ToolPermissionMode::RequestReview);

    let enable_terminal_sandbox = workspace
        .and_then(|w| w.enable_terminal_sandbox)
        .or(global.enable_terminal_sandbox)
        .unwrap_or(false);

    let allow_non_workspace_access = workspace
        .and_then(|w| w.allow_non_workspace_access)
        .or(global.allow_non_workspace_access)
        .unwrap_or(false);

    let permissions = PermissionRuleLists {
        allow: merge_dedup(
            &global.permissions.allow,
            workspace.map(|w| w.permissions.allow.as_slice()).unwrap_or(&[]),
        ),
        ask: merge_dedup(
            &global.permissions.ask,
            workspace.map(|w| w.permissions.ask.as_slice()).unwrap_or(&[]),
        ),
        deny: merge_dedup(
            &global.permissions.deny,
            workspace.map(|w| w.permissions.deny.as_slice()).unwrap_or(&[]),
        ),
    };

    EffectivePermissionSandbox {
        tool_permission,
        enable_terminal_sandbox,
        allow_non_workspace_access,
        permissions,
    }
}

fn merge_dedup(first: &[String], second: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(first.len() + second.len());
    for item in first.iter().chain(second.iter()) {
        if seen.insert(item.clone()) {
            out.push(item.clone());
        }
    }
    out
}

fn resolve_user_home() -> Result<PathBuf, AppError> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::StorageError,
                "Could not resolve user home directory for settings.json",
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(prefix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("{prefix}-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn defaults_and_effective_inheritance_between_global_and_workspace() {
        let home = temp_dir("gemini-code-perm-home");
        let ws = temp_dir("gemini-code-perm-ws");

        // Initial defaults when neither settings.json exists
        let initial =
            get_permission_sandbox_overview_with_home(Some(ws.to_str().unwrap()), &home).unwrap();
        assert!(!initial.global.exists);
        assert!(!initial.workspace.as_ref().unwrap().exists);
        assert_eq!(initial.effective.tool_permission, ToolPermissionMode::RequestReview);
        assert!(!initial.effective.enable_terminal_sandbox);
        assert!(!initial.effective.allow_non_workspace_access);

        // Pre-populate global settings.json with unrelated keys that must be preserved
        let gpath = global_settings_path(&home);
        fs::create_dir_all(gpath.parent().unwrap()).unwrap();
        fs::write(
            &gpath,
            r#"{"defaultModel":"gemini-4-neon-medium","trustedWorkspaces":["C:\\repo"]}"#,
        )
        .unwrap();

        // Update global permissions & sandbox
        let after_global = update_permission_sandbox_settings_with_home(
            PermissionSandboxScope::Global,
            Some(ws.to_str().unwrap()),
            PermissionSandboxSettings {
                tool_permission: Some(ToolPermissionMode::ProceedInSandbox),
                enable_terminal_sandbox: Some(true),
                allow_non_workspace_access: Some(false),
                permissions: PermissionRuleLists {
                    allow: vec![" command(git status) ".to_string(), "command(git status)".to_string()],
                    ask: vec!["command(*)".to_string()],
                    deny: vec!["command(sudo)".to_string()],
                },
            },
            &home,
        )
        .unwrap();

        assert_eq!(
            after_global.effective.tool_permission,
            ToolPermissionMode::ProceedInSandbox
        );
        assert!(after_global.effective.enable_terminal_sandbox);
        assert_eq!(after_global.global.settings.permissions.allow, vec!["command(git status)"]);

        // Unknown keys in global settings.json must survive atomic write
        let raw_global: Value = serde_json::from_str(&fs::read_to_string(&gpath).unwrap()).unwrap();
        assert_eq!(raw_global["defaultModel"], "gemini-4-neon-medium");
        assert_eq!(raw_global["trustedWorkspaces"][0], "C:\\repo");

        // Override only toolPermission + add workspace allow/deny rules; sandbox inherits from global
        let after_ws = update_permission_sandbox_settings_with_home(
            PermissionSandboxScope::Workspace,
            Some(ws.to_str().unwrap()),
            PermissionSandboxSettings {
                tool_permission: Some(ToolPermissionMode::Strict),
                enable_terminal_sandbox: None,
                allow_non_workspace_access: Some(true),
                permissions: PermissionRuleLists {
                    allow: vec!["write_file(src/)".to_string(), "command(git status)".to_string()],
                    ask: vec![],
                    deny: vec!["write_file(.git/)".to_string()],
                },
            },
            &home,
        )
        .unwrap();

        assert!(after_ws.workspace.as_ref().unwrap().exists);
        assert_eq!(after_ws.effective.tool_permission, ToolPermissionMode::Strict);
        assert!(after_ws.effective.enable_terminal_sandbox); // inherited from global
        assert!(after_ws.effective.allow_non_workspace_access); // overridden by workspace
        assert_eq!(
            after_ws.effective.permissions.allow,
            vec!["command(git status)", "write_file(src/)"]
        );
        assert_eq!(
            after_ws.effective.permissions.deny,
            vec!["command(sudo)", "write_file(.git/)"]
        );

        // Clearing workspace override back to None restores inheritance from global
        let cleared_ws = update_permission_sandbox_settings_with_home(
            PermissionSandboxScope::Workspace,
            Some(ws.to_str().unwrap()),
            PermissionSandboxSettings::default(),
            &home,
        )
        .unwrap();
        assert_eq!(
            cleared_ws.effective.tool_permission,
            ToolPermissionMode::ProceedInSandbox
        );
        assert!(!cleared_ws.effective.allow_non_workspace_access);

        let _ = fs::remove_dir_all(&home);
        let _ = fs::remove_dir_all(&ws);
    }

    #[test]
    fn rejects_empty_or_control_char_rules_and_missing_workspace() {
        let home = temp_dir("gemini-code-perm-err-home");
        let ws = temp_dir("gemini-code-perm-err-ws");

        let empty_rule = update_permission_sandbox_settings_with_home(
            PermissionSandboxScope::Global,
            Some(ws.to_str().unwrap()),
            PermissionSandboxSettings {
                permissions: PermissionRuleLists {
                    allow: vec!["   ".to_string()],
                    ask: vec![],
                    deny: vec![],
                },
                ..Default::default()
            },
            &home,
        )
        .unwrap_err();
        assert_eq!(empty_rule.to_payload().code, ErrorCode::InvalidInput);

        let newline_rule = update_permission_sandbox_settings_with_home(
            PermissionSandboxScope::Global,
            Some(ws.to_str().unwrap()),
            PermissionSandboxSettings {
                permissions: PermissionRuleLists {
                    allow: vec![],
                    ask: vec![],
                    deny: vec!["command(rm)\ncommand(sudo)".to_string()],
                },
                ..Default::default()
            },
            &home,
        )
        .unwrap_err();
        assert_eq!(newline_rule.to_payload().code, ErrorCode::InvalidInput);

        let missing_ws = update_permission_sandbox_settings_with_home(
            PermissionSandboxScope::Workspace,
            None,
            PermissionSandboxSettings::default(),
            &home,
        )
        .unwrap_err();
        assert_eq!(missing_ws.to_payload().code, ErrorCode::InvalidInput);

        let _ = fs::remove_dir_all(&home);
        let _ = fs::remove_dir_all(&ws);
    }
}
