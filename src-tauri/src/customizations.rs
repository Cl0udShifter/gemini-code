use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::core::{
    CustomizationFileContent, CustomizationScope, CustomizationsOverview, HookEventGroup,
    HookHandlerInfo, HookInfo, RuleInfo, SkillInfo,
};
use crate::error::{AppError, ErrorCode};

pub const MAX_CUSTOMIZATION_FILE_BYTES: usize = 512 * 1024;
const FRONTMATTER_PROBE_BYTES: usize = 16 * 1024;

const WORKSPACE_CUSTOMIZATION_DIRS: &[&str] =
    &[".agents", ".agent", "_agents", "_agent", ".gemini"];

const KNOWN_HOOK_EVENTS: &[&str] = &[
    "SessionStart",
    "PreToolUse",
    "PostToolUse",
    "PreInvocation",
    "PostInvocation",
    "Stop",
];

pub fn get_customizations_overview(
    workspace_path: Option<&str>,
) -> Result<CustomizationsOverview, AppError> {
    let home = user_home_dir();
    get_customizations_overview_with_home(workspace_path, home.as_deref())
}

pub fn get_customizations_overview_with_home(
    workspace_path: Option<&str>,
    home_dir: Option<&Path>,
) -> Result<CustomizationsOverview, AppError> {
    let workspace_root = match workspace_path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(ws) => {
            let p = Path::new(ws);
            if !p.is_dir() {
                return Err(AppError::with_details(
                    ErrorCode::WorkspaceNotFound,
                    "Workspace directory does not exist",
                    ws,
                ));
            }
            Some((
                ws.to_string(),
                fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()),
            ))
        }
        None => None,
    };

    let mut skills = Vec::new();
    let mut rules = Vec::new();
    let mut hooks = Vec::new();
    let mut seen_skills = HashSet::new();
    let mut seen_rules = HashSet::new();
    let mut seen_hooks = HashSet::new();

    // 1. Workspace customizations
    if let Some((_, ref ws_root)) = workspace_root {
        for fixed in ["AGENTS.md", "GEMINI.md"] {
            let p = ws_root.join(fixed);
            if p.is_file() {
                push_rule(
                    &p,
                    CustomizationScope::Workspace,
                    "workspace",
                    Some(ws_root),
                    &mut rules,
                    &mut seen_rules,
                );
            }
        }
        for rel_dir in WORKSPACE_CUSTOMIZATION_DIRS {
            let base = ws_root.join(rel_dir);
            collect_skills_dir(
                &base.join("skills"),
                CustomizationScope::Workspace,
                "workspace",
                Some(ws_root),
                &mut skills,
                &mut seen_skills,
            );
            collect_rules_dir(
                &base.join("rules"),
                CustomizationScope::Workspace,
                "workspace",
                Some(ws_root),
                &mut rules,
                &mut seen_rules,
            );
            collect_hooks_file(
                &base.join("hooks.json"),
                CustomizationScope::Workspace,
                "workspace",
                Some(ws_root),
                &mut hooks,
                &mut seen_hooks,
            );
        }
    }

    // 2. Global, Plugin, and Built-in customizations under ~/.gemini
    if let Some(home) = home_dir {
        let gemini_dir = home.join(".gemini");

        // Global fixed rule files
        for fixed in ["GEMINI.md", "AGENTS.md"] {
            let p = gemini_dir.join(fixed);
            if p.is_file() {
                push_rule(
                    &p,
                    CustomizationScope::Global,
                    "global",
                    None,
                    &mut rules,
                    &mut seen_rules,
                );
            }
        }

        // Global customization roots
        for global_root in [
            gemini_dir.join("config"),
            gemini_dir.clone(),
            gemini_dir.join("antigravity"),
        ] {
            collect_skills_dir(
                &global_root.join("skills"),
                CustomizationScope::Global,
                "global",
                None,
                &mut skills,
                &mut seen_skills,
            );
            collect_rules_dir(
                &global_root.join("rules"),
                CustomizationScope::Global,
                "global",
                None,
                &mut rules,
                &mut seen_rules,
            );
            collect_hooks_file(
                &global_root.join("hooks.json"),
                CustomizationScope::Global,
                "global",
                None,
                &mut hooks,
                &mut seen_hooks,
            );
        }

        // Installed plugins under ~/.gemini/config/plugins/<plugin>/
        let plugins_dir = gemini_dir.join("config").join("plugins");
        if let Ok(entries) = fs::read_dir(&plugins_dir) {
            let mut plugin_dirs: Vec<(String, PathBuf)> = entries
                .flatten()
                .filter_map(|entry| {
                    let path = entry.path();
                    if path.is_dir() {
                        let name = entry.file_name().to_string_lossy().to_string();
                        if !name.is_empty() && !name.starts_with('.') {
                            return Some((name, path));
                        }
                    }
                    None
                })
                .collect();
            plugin_dirs.sort_by_key(|a| a.0.to_ascii_lowercase());

            for (plugin_name, plugin_root) in plugin_dirs {
                collect_skills_dir(
                    &plugin_root.join("skills"),
                    CustomizationScope::Plugin,
                    &plugin_name,
                    None,
                    &mut skills,
                    &mut seen_skills,
                );
                collect_rules_dir(
                    &plugin_root.join("rules"),
                    CustomizationScope::Plugin,
                    &plugin_name,
                    None,
                    &mut rules,
                    &mut seen_rules,
                );
                collect_hooks_file(
                    &plugin_root.join("hooks.json"),
                    CustomizationScope::Plugin,
                    &plugin_name,
                    None,
                    &mut hooks,
                    &mut seen_hooks,
                );
            }
        }

        // Built-in skills under ~/.gemini/antigravity/builtin/skills/
        collect_skills_dir(
            &gemini_dir.join("antigravity").join("builtin").join("skills"),
            CustomizationScope::Builtin,
            "builtin",
            None,
            &mut skills,
            &mut seen_skills,
        );
    }

    skills.sort_by(|a, b| {
        a.scope
            .cmp(&b.scope)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
            .then_with(|| a.path.cmp(&b.path))
    });
    rules.sort_by(|a, b| {
        a.scope
            .cmp(&b.scope)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
            .then_with(|| a.path.cmp(&b.path))
    });
    hooks.sort_by(|a, b| {
        a.scope
            .cmp(&b.scope)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
            .then_with(|| a.path.cmp(&b.path))
    });

    Ok(CustomizationsOverview {
        workspace_path: workspace_root.map(|(raw, _)| raw),
        skills,
        rules,
        hooks,
    })
}

pub fn read_customization_file(
    raw_path: &str,
    workspace_path: Option<&str>,
) -> Result<CustomizationFileContent, AppError> {
    let home = user_home_dir();
    read_customization_file_with_home(raw_path, workspace_path, home.as_deref())
}

pub fn read_customization_file_with_home(
    raw_path: &str,
    workspace_path: Option<&str>,
    home_dir: Option<&Path>,
) -> Result<CustomizationFileContent, AppError> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "Customization file path cannot be empty",
        ));
    }

    let target = fs::canonicalize(trimmed).map_err(|err| {
        AppError::with_details(
            ErrorCode::InvalidInput,
            "Customization file does not exist or cannot be accessed",
            format!("{trimmed}: {err}"),
        )
    })?;

    if !target.is_file() {
        return Err(AppError::with_details(
            ErrorCode::InvalidInput,
            "Target customization path is not a file",
            trimmed,
        ));
    }

    let mut allowed_roots = Vec::new();
    if let Some(ws) = workspace_path.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(canon_ws) = fs::canonicalize(ws) {
            allowed_roots.push(canon_ws);
        }
    }
    if let Some(home) = home_dir {
        let gemini_dir = home.join(".gemini");
        if let Ok(canon_gemini) = fs::canonicalize(&gemini_dir) {
            allowed_roots.push(canon_gemini);
        }
    }

    let is_allowed = allowed_roots.iter().any(|root| target.starts_with(root));
    if !is_allowed {
        return Err(AppError::with_details(
            ErrorCode::InvalidInput,
            "Customization file must reside inside the active workspace or ~/.gemini/",
            trimmed,
        ));
    }

    let meta = fs::metadata(&target).map_err(|err| {
        AppError::with_details(
            ErrorCode::StorageError,
            "Failed to stat customization file",
            err.to_string(),
        )
    })?;
    let size_bytes = meta.len();

    let mut file = File::open(&target).map_err(|err| {
        AppError::with_details(
            ErrorCode::StorageError,
            "Failed to open customization file",
            err.to_string(),
        )
    })?;
    let mut buf = Vec::with_capacity((size_bytes as usize).min(MAX_CUSTOMIZATION_FILE_BYTES + 1));
    file.by_ref()
        .take((MAX_CUSTOMIZATION_FILE_BYTES + 1) as u64)
        .read_to_end(&mut buf)
        .map_err(|err| {
            AppError::with_details(
                ErrorCode::StorageError,
                "Failed to read customization file",
                err.to_string(),
            )
        })?;

    let truncated = buf.len() > MAX_CUSTOMIZATION_FILE_BYTES;
    if truncated {
        buf.truncate(MAX_CUSTOMIZATION_FILE_BYTES);
    }

    let content = String::from_utf8_lossy(&buf).into_owned();
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file")
        .to_string();
    let ext = target
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    let language = match ext.as_deref() {
        Some("md" | "mdx" | "markdown") => "markdown",
        Some("json" | "jsonc") => "json",
        Some("yaml" | "yml") => "yaml",
        Some("toml") => "toml",
        _ => "text",
    }
    .to_string();

    Ok(CustomizationFileContent {
        path: strip_win_verbatim_prefix(&target),
        name,
        language,
        size_bytes,
        truncated,
        content,
    })
}

fn collect_skills_dir(
    dir: &Path,
    scope: CustomizationScope,
    source: &str,
    ws_root: Option<&Path>,
    out: &mut Vec<SkillInfo>,
    seen: &mut HashSet<String>,
) {
    if !dir.is_dir() {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let skill_dir = entry.path();
        if !skill_dir.is_dir() {
            continue;
        }
        let skill_md = skill_dir.join("SKILL.md");
        if !skill_md.is_file() {
            continue;
        }
        let canon = fs::canonicalize(&skill_md).unwrap_or_else(|_| skill_md.clone());
        let key = normalize_dedup_key(&canon);
        if !seen.insert(key) {
            continue;
        }

        let dir_name = entry.file_name().to_string_lossy().to_string();
        let size_bytes = fs::metadata(&canon).map(|m| m.len()).unwrap_or(0);
        let head = read_file_head(&canon, FRONTMATTER_PROBE_BYTES);
        let fm = parse_frontmatter(&head);

        let name = fm
            .get_scalar("name")
            .filter(|s| !s.is_empty())
            .unwrap_or(dir_name);
        let description = fm.get_scalar("description").unwrap_or_default();
        let relative_path = ws_root.and_then(|r| to_posix_relative(r, &canon));
        let clean_path = strip_win_verbatim_prefix(&canon);

        out.push(SkillInfo {
            id: clean_path.clone(),
            name,
            description,
            scope,
            source: source.to_string(),
            path: clean_path,
            relative_path,
            size_bytes,
            has_scripts: skill_dir.join("scripts").is_dir(),
            has_references: skill_dir.join("references").is_dir(),
            has_examples: skill_dir.join("examples").is_dir(),
        });
    }
}

fn collect_rules_dir(
    dir: &Path,
    scope: CustomizationScope,
    source: &str,
    ws_root: Option<&Path>,
    out: &mut Vec<RuleInfo>,
    seen: &mut HashSet<String>,
) {
    if !dir.is_dir() {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file()
            && path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
        {
            push_rule(&path, scope, source, ws_root, out, seen);
        }
    }
}

fn push_rule(
    path: &Path,
    scope: CustomizationScope,
    source: &str,
    ws_root: Option<&Path>,
    out: &mut Vec<RuleInfo>,
    seen: &mut HashSet<String>,
) {
    let canon = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let key = normalize_dedup_key(&canon);
    if !seen.insert(key) {
        return;
    }

    let size_bytes = fs::metadata(&canon).map(|m| m.len()).unwrap_or(0);
    let head = read_file_head(&canon, FRONTMATTER_PROBE_BYTES);
    let fm = parse_frontmatter(&head);

    let fallback_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("rule.md")
        .to_string();
    let name = fm
        .get_scalar("name")
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_name);
    let description = fm.get_scalar("description").filter(|s| !s.is_empty());
    let trigger = fm.get_scalar("trigger").filter(|s| !s.is_empty());
    let globs = fm.get_list("globs");

    let relative_path = ws_root.and_then(|r| to_posix_relative(r, &canon));
    let clean_path = strip_win_verbatim_prefix(&canon);

    out.push(RuleInfo {
        id: clean_path.clone(),
        name,
        description,
        trigger,
        globs,
        scope,
        source: source.to_string(),
        path: clean_path,
        relative_path,
        size_bytes,
    });
}

fn collect_hooks_file(
    path: &Path,
    scope: CustomizationScope,
    source: &str,
    ws_root: Option<&Path>,
    out: &mut Vec<HookInfo>,
    seen: &mut HashSet<String>,
) {
    if !path.is_file() {
        return;
    }
    let canon = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let key = normalize_dedup_key(&canon);
    if !seen.insert(key) {
        return;
    }

    let Ok(raw) = fs::read_to_string(&canon) else {
        return;
    };
    let Ok(Value::Object(root_obj)) = serde_json::from_str::<Value>(&raw) else {
        return;
    };

    let relative_path = ws_root.and_then(|r| to_posix_relative(r, &canon));
    let clean_path = strip_win_verbatim_prefix(&canon);

    for (hook_name, spec) in root_obj {
        let Some(spec_obj) = spec.as_object() else {
            continue;
        };
        let enabled = spec_obj
            .get("enabled")
            .and_then(Value::as_bool)
            .unwrap_or(true);

        let mut events = Vec::new();
        for &ev_name in KNOWN_HOOK_EVENTS {
            let Some(ev_arr) = spec_obj.get(ev_name).and_then(Value::as_array) else {
                continue;
            };
            parse_hook_event_entries(ev_name, ev_arr, &mut events);
        }

        // Also capture any custom event arrays not in the standard list.
        for (k, v) in spec_obj {
            if k == "enabled" || KNOWN_HOOK_EVENTS.contains(&k.as_str()) {
                continue;
            }
            if let Some(arr) = v.as_array() {
                parse_hook_event_entries(k, arr, &mut events);
            }
        }

        out.push(HookInfo {
            id: format!("{clean_path}#{hook_name}"),
            name: hook_name,
            enabled,
            scope,
            source: source.to_string(),
            path: clean_path.clone(),
            relative_path: relative_path.clone(),
            events,
        });
    }
}

fn parse_hook_event_entries(event_name: &str, entries: &[Value], out: &mut Vec<HookEventGroup>) {
    let mut flat_handlers = Vec::new();

    for entry in entries {
        let Some(obj) = entry.as_object() else {
            continue;
        };
        // Grouped format (`PreToolUse`, `PostToolUse`): `{ matcher?: "...", hooks: [ ... ] }`
        if let Some(inner_hooks) = obj.get("hooks").and_then(Value::as_array) {
            let matcher = obj
                .get("matcher")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            let handlers: Vec<HookHandlerInfo> =
                inner_hooks.iter().filter_map(parse_hook_handler).collect();
            if !handlers.is_empty() {
                out.push(HookEventGroup {
                    event: event_name.to_string(),
                    matcher,
                    handlers,
                });
            }
        } else if let Some(handler) = parse_hook_handler(entry) {
            flat_handlers.push(handler);
        }
    }

    if !flat_handlers.is_empty() {
        out.push(HookEventGroup {
            event: event_name.to_string(),
            matcher: None,
            handlers: flat_handlers,
        });
    }
}

fn parse_hook_handler(val: &Value) -> Option<HookHandlerInfo> {
    let obj = val.as_object()?;
    let command = obj
        .get("command")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();
    let handler_type = obj
        .get("type")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("command")
        .to_string();
    let timeout_secs = obj.get("timeout").and_then(Value::as_u64);
    Some(HookHandlerInfo {
        handler_type,
        command,
        timeout_secs,
    })
}

#[derive(Default)]
struct Frontmatter {
    scalars: HashMap<String, String>,
    lists: HashMap<String, Vec<String>>,
}

impl Frontmatter {
    fn get_scalar(&self, key: &str) -> Option<String> {
        self.scalars.get(key).cloned()
    }

    fn get_list(&self, key: &str) -> Vec<String> {
        if let Some(items) = self.lists.get(key) {
            return items.clone();
        }
        if let Some(single) = self.scalars.get(key).filter(|s| !s.is_empty()) {
            return vec![single.clone()];
        }
        Vec::new()
    }
}

/// Lightweight YAML frontmatter parser supporting single-line scalars, quoted strings,
/// block scalars (`>`, `>-`, `|`, `|-`), inline arrays (`[a, b]`), and bullet lists.
fn parse_frontmatter(input: &str) -> Frontmatter {
    let mut fm = Frontmatter::default();
    let content = input.strip_prefix('\u{feff}').unwrap_or(input);
    let mut lines = content.lines();
    let Some(first) = lines.next() else {
        return fm;
    };
    if first.trim() != "---" {
        return fm;
    }

    let mut block_lines: Vec<&str> = Vec::new();
    let mut closed = false;
    for line in lines {
        if line.trim() == "---" {
            closed = true;
            break;
        }
        block_lines.push(line);
    }
    if !closed {
        return fm;
    }

    let mut idx = 0usize;
    while idx < block_lines.len() {
        let line = block_lines[idx];
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || line.starts_with(' ') || line.starts_with('\t') {
            idx += 1;
            continue;
        }
        let Some((raw_key, raw_val)) = line.split_once(':') else {
            idx += 1;
            continue;
        };
        let key = raw_key.trim().to_ascii_lowercase();
        let val = raw_val.trim();

        if val.is_empty() {
            // Possibly a bullet list on subsequent indented lines
            let mut items = Vec::new();
            let mut next = idx + 1;
            while next < block_lines.len() {
                let sub = block_lines[next];
                let sub_trim = sub.trim();
                if sub_trim.is_empty() {
                    next += 1;
                    continue;
                }
                if (sub.starts_with(' ') || sub.starts_with('\t')) && sub_trim.starts_with('-') {
                    let item = unquote(sub_trim.trim_start_matches('-').trim());
                    if !item.is_empty() {
                        items.push(item);
                    }
                    next += 1;
                } else {
                    break;
                }
            }
            if !items.is_empty() {
                fm.lists.insert(key, items);
                idx = next;
                continue;
            }
            idx += 1;
        } else if matches!(val, ">" | ">-" | "|" | "|-") {
            let folded = val.starts_with('>');
            let mut parts = Vec::new();
            let mut next = idx + 1;
            while next < block_lines.len() {
                let sub = block_lines[next];
                if sub.trim().is_empty() {
                    if !folded {
                        parts.push(String::new());
                    }
                    next += 1;
                    continue;
                }
                if sub.starts_with(' ') || sub.starts_with('\t') {
                    parts.push(sub.trim().to_string());
                    next += 1;
                } else {
                    break;
                }
            }
            let joined = if folded {
                parts.join(" ")
            } else {
                parts.join("\n")
            };
            fm.scalars.insert(key, joined.trim().to_string());
            idx = next;
        } else if val.starts_with('[') && val.ends_with(']') {
            let inner = &val[1..val.len() - 1];
            let items: Vec<String> = inner
                .split(',')
                .map(|s| unquote(s.trim()))
                .filter(|s| !s.is_empty())
                .collect();
            fm.lists.insert(key, items);
            idx += 1;
        } else {
            fm.scalars.insert(key, unquote(val));
            idx += 1;
        }
    }

    fm
}

fn unquote(raw: &str) -> String {
    let trimmed = raw.trim();
    if (trimmed.starts_with('"') && trimmed.ends_with('"') && trimmed.len() >= 2)
        || (trimmed.starts_with('\'') && trimmed.ends_with('\'') && trimmed.len() >= 2)
    {
        trimmed[1..trimmed.len() - 1].trim().to_string()
    } else {
        trimmed.to_string()
    }
}

fn read_file_head(path: &Path, max_bytes: usize) -> String {
    let Ok(mut file) = File::open(path) else {
        return String::new();
    };
    let mut buf = Vec::with_capacity(max_bytes.min(4096));
    let _ = file.by_ref().take(max_bytes as u64).read_to_end(&mut buf);
    String::from_utf8_lossy(&buf).into_owned()
}

fn user_home_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

fn to_posix_relative(root: &Path, target: &Path) -> Option<String> {
    let rel = target.strip_prefix(root).ok()?;
    Some(rel.to_string_lossy().replace('\\', "/"))
}

fn strip_win_verbatim_prefix(path: &Path) -> String {
    let s = path.to_string_lossy();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

fn normalize_dedup_key(path: &Path) -> String {
    let clean = strip_win_verbatim_prefix(path).replace('\\', "/");
    #[cfg(windows)]
    {
        clean.to_ascii_lowercase()
    }
    #[cfg(not(windows))]
    {
        clean
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn temp_root(prefix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("{prefix}-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn discovers_skills_rules_and_hooks_across_all_scopes() {
        let ws = temp_root("gemini-code-cust-ws");
        let home = temp_root("gemini-code-cust-home");

        // Workspace: AGENTS.md, .agents/rules/ts.md, .agents/skills/deploy/SKILL.md + scripts/, .agents/hooks.json
        fs::write(ws.join("AGENTS.md"), "# Workspace Rules\n").unwrap();
        fs::create_dir_all(ws.join(".agents/rules")).unwrap();
        fs::write(
            ws.join(".agents/rules/ts.md"),
            "---\ntrigger: glob\nglobs: [\"src/**/*.ts\", \"src/**/*.tsx\"]\ndescription: TypeScript conventions\n---\nUse strict mode.\n",
        )
        .unwrap();
        fs::create_dir_all(ws.join(".agents/skills/deploy/scripts")).unwrap();
        fs::write(
            ws.join(".agents/skills/deploy/SKILL.md"),
            "---\nname: deploy-release\ndescription: >-\n  Deploy signed builds\n  to GitHub Releases.\n---\n# Deploy\n",
        )
        .unwrap();
        fs::write(
            ws.join(".agents/hooks.json"),
            r#"{
              "lint-guard": {
                "PostToolUse": [
                  {
                    "matcher": "edit_file|write_file",
                    "hooks": [
                      { "type": "command", "command": "./scripts/lint.ps1", "timeout": 15 }
                    ]
                  }
                ]
              },
              "session-banner": {
                "enabled": false,
                "SessionStart": [
                  { "command": "echo ready" }
                ]
              }
            }"#,
        )
        .unwrap();

        // Global: ~/.gemini/GEMINI.md, ~/.gemini/config/skills/global-helper/SKILL.md
        fs::create_dir_all(home.join(".gemini/config/skills/global-helper/references")).unwrap();
        fs::write(home.join(".gemini/GEMINI.md"), "# Global Gemini\n").unwrap();
        fs::write(
            home.join(".gemini/config/skills/global-helper/SKILL.md"),
            "---\nname: global-helper\ndescription: \"Shared personal runbook\"\n---\n",
        )
        .unwrap();

        // Plugin: ~/.gemini/config/plugins/my-plug/{skills,rules,hooks.json}
        fs::create_dir_all(home.join(".gemini/config/plugins/my-plug/skills/audit")).unwrap();
        fs::create_dir_all(home.join(".gemini/config/plugins/my-plug/rules")).unwrap();
        fs::write(
            home.join(".gemini/config/plugins/my-plug/skills/audit/SKILL.md"),
            "---\nname: plugin-audit\ndescription: Run security audit\n---\n",
        )
        .unwrap();
        fs::write(
            home.join(".gemini/config/plugins/my-plug/rules/style.md"),
            "# Plugin style\n",
        )
        .unwrap();
        fs::write(
            home.join(".gemini/config/plugins/my-plug/hooks.json"),
            r#"{ "plug-stop": { "Stop": [{ "command": "node ./stop.js" }] } }"#,
        )
        .unwrap();

        // Builtin: ~/.gemini/antigravity/builtin/skills/plan/SKILL.md
        fs::create_dir_all(home.join(".gemini/antigravity/builtin/skills/plan")).unwrap();
        fs::write(
            home.join(".gemini/antigravity/builtin/skills/plan/SKILL.md"),
            "---\nname: builtin-plan\ndescription: Built-in planner\n---\n",
        )
        .unwrap();

        let overview =
            get_customizations_overview_with_home(Some(ws.to_str().unwrap()), Some(&home)).unwrap();

        // Skills ordered: workspace -> global -> plugin -> builtin
        assert_eq!(overview.skills.len(), 4);
        assert_eq!(overview.skills[0].name, "deploy-release");
        assert_eq!(overview.skills[0].scope, CustomizationScope::Workspace);
        assert_eq!(
            overview.skills[0].description,
            "Deploy signed builds to GitHub Releases."
        );
        assert!(overview.skills[0].has_scripts);
        assert!(!overview.skills[0].has_references);

        assert_eq!(overview.skills[1].name, "global-helper");
        assert_eq!(overview.skills[1].scope, CustomizationScope::Global);
        assert!(overview.skills[1].has_references);

        assert_eq!(overview.skills[2].name, "plugin-audit");
        assert_eq!(overview.skills[2].scope, CustomizationScope::Plugin);
        assert_eq!(overview.skills[2].source, "my-plug");

        assert_eq!(overview.skills[3].name, "builtin-plan");
        assert_eq!(overview.skills[3].scope, CustomizationScope::Builtin);

        // Rules: AGENTS.md, ts.md (workspace), GEMINI.md (global), style.md (plugin)
        assert_eq!(overview.rules.len(), 4);
        let ts_rule = overview
            .rules
            .iter()
            .find(|r| r.name == "ts.md")
            .expect("ts.md rule");
        assert_eq!(ts_rule.trigger.as_deref(), Some("glob"));
        assert_eq!(ts_rule.globs, vec!["src/**/*.ts", "src/**/*.tsx"]);
        assert_eq!(ts_rule.description.as_deref(), Some("TypeScript conventions"));

        // Hooks: lint-guard (enabled, grouped), session-banner (disabled, flat), plug-stop (plugin)
        assert_eq!(overview.hooks.len(), 3);
        let lint_hook = overview
            .hooks
            .iter()
            .find(|h| h.name == "lint-guard")
            .expect("lint-guard");
        assert!(lint_hook.enabled);
        assert_eq!(lint_hook.events.len(), 1);
        assert_eq!(lint_hook.events[0].event, "PostToolUse");
        assert_eq!(
            lint_hook.events[0].matcher.as_deref(),
            Some("edit_file|write_file")
        );
        assert_eq!(lint_hook.events[0].handlers[0].timeout_secs, Some(15));

        let banner_hook = overview
            .hooks
            .iter()
            .find(|h| h.name == "session-banner")
            .expect("session-banner");
        assert!(!banner_hook.enabled);
        assert_eq!(banner_hook.events[0].event, "SessionStart");
        assert_eq!(banner_hook.events[0].matcher, None);

        let plug_hook = overview
            .hooks
            .iter()
            .find(|h| h.name == "plug-stop")
            .expect("plug-stop");
        assert_eq!(plug_hook.scope, CustomizationScope::Plugin);
        assert_eq!(plug_hook.source, "my-plug");

        let _ = fs::remove_dir_all(&ws);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn read_customization_file_enforces_workspace_or_gemini_boundary() {
        let ws = temp_root("gemini-code-cust-read-ws");
        let home = temp_root("gemini-code-cust-read-home");
        let outside = temp_root("gemini-code-cust-read-outside");

        let ws_rule = ws.join("AGENTS.md");
        fs::write(&ws_rule, "# Local rule\n").unwrap();
        fs::create_dir_all(home.join(".gemini")).unwrap();
        let global_rule = home.join(".gemini/GEMINI.md");
        fs::write(&global_rule, "# Global rule\n").unwrap();
        let secret = outside.join("secret.txt");
        fs::write(&secret, "private").unwrap();

        let ok_ws = read_customization_file_with_home(
            ws_rule.to_str().unwrap(),
            Some(ws.to_str().unwrap()),
            Some(&home),
        )
        .unwrap();
        assert_eq!(ok_ws.language, "markdown");
        assert_eq!(ok_ws.content, "# Local rule\n");

        let ok_global = read_customization_file_with_home(
            global_rule.to_str().unwrap(),
            Some(ws.to_str().unwrap()),
            Some(&home),
        )
        .unwrap();
        assert_eq!(ok_global.content, "# Global rule\n");

        let err = read_customization_file_with_home(
            secret.to_str().unwrap(),
            Some(ws.to_str().unwrap()),
            Some(&home),
        )
        .unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::InvalidInput);

        let _ = fs::remove_dir_all(&ws);
        let _ = fs::remove_dir_all(&home);
        let _ = fs::remove_dir_all(&outside);
    }
}
