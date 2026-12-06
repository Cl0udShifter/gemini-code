use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use crate::core::{
    McpServerInfo, MentionCandidate, MentionKind, PromptMention, SessionSummary, WorkspaceRuleInfo,
};
use crate::error::{AppError, ErrorCode};

const MAX_RULE_INJECT_BYTES: usize = 32 * 1024;
const MAX_SCAN_ENTRIES: usize = 8_000;
const DEFAULT_MENTION_LIMIT: usize = 30;

const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".turbo",
    ".venv",
    "__pycache__",
    ".cache",
];

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct ResolvedPromptMentions {
    pub context_blocks: Vec<String>,
    pub resource_links: Vec<(String, String)>,
}

pub fn list_workspace_rules(workspace_path: &str) -> Result<Vec<WorkspaceRuleInfo>, AppError> {
    let ws = workspace_path.trim();
    if ws.is_empty() || !Path::new(ws).is_dir() {
        return Err(AppError::with_details(
            ErrorCode::WorkspaceNotFound,
            "Workspace directory does not exist",
            ws,
        ));
    }
    let root = fs::canonicalize(ws).unwrap_or_else(|_| PathBuf::from(ws));
    let mut rules = Vec::new();
    let mut seen = HashSet::new();

    // Workspace-scoped rules
    for fixed in ["AGENTS.md", "GEMINI.md"] {
        let p = root.join(fixed);
        if p.is_file() {
            push_rule(&mut rules, &mut seen, &p, "workspace", Some(&root));
        }
    }
    for rel_dir in [".gemini/rules", ".agent/rules", ".agents/rules"] {
        collect_markdown_rules(&root.join(rel_dir), "workspace", Some(&root), &mut rules, &mut seen);
    }

    // Global user rules under ~/.gemini
    if let Some(home) = user_home_dir() {
        let gemini_dir = home.join(".gemini");
        for fixed in ["GEMINI.md", "AGENTS.md"] {
            let p = gemini_dir.join(fixed);
            if p.is_file() {
                push_rule(&mut rules, &mut seen, &p, "global", None);
            }
        }
        collect_markdown_rules(&gemini_dir.join("rules"), "global", None, &mut rules, &mut seen);
        collect_markdown_rules(
            &gemini_dir.join("antigravity").join("rules"),
            "global",
            None,
            &mut rules,
            &mut seen,
        );
        let plugins_dir = gemini_dir.join("config").join("plugins");
        if let Ok(entries) = fs::read_dir(&plugins_dir) {
            for entry in entries.flatten() {
                if entry.path().is_dir() {
                    collect_markdown_rules(
                        &entry.path().join("rules"),
                        "global",
                        None,
                        &mut rules,
                        &mut seen,
                    );
                }
            }
        }
    }

    rules.sort_by(|a, b| {
        let scope_rank = |s: &str| if s == "workspace" { 0 } else { 1 };
        scope_rank(&a.scope)
            .cmp(&scope_rank(&b.scope))
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
            .then_with(|| a.path.cmp(&b.path))
    });

    Ok(rules)
}

pub fn search_mentions(
    workspace_path: &str,
    raw_query: &str,
    kinds: Option<&[MentionKind]>,
    limit: Option<usize>,
    sessions: &[SessionSummary],
    mcp_servers: &[McpServerInfo],
) -> Result<Vec<MentionCandidate>, AppError> {
    let ws = workspace_path.trim();
    if ws.is_empty() || !Path::new(ws).is_dir() {
        return Err(AppError::with_details(
            ErrorCode::WorkspaceNotFound,
            "Workspace directory does not exist",
            ws,
        ));
    }

    let max_results = limit.unwrap_or(DEFAULT_MENTION_LIMIT).clamp(1, 100);
    let (prefix_kind, query_str) = parse_query_prefix(raw_query);
    let query_lower = query_str.to_ascii_lowercase();

    let allowed_kinds: HashSet<MentionKind> = if let Some(pk) = prefix_kind {
        HashSet::from([pk])
    } else if let Some(explicit) = kinds.filter(|k| !k.is_empty()) {
        explicit.iter().copied().collect()
    } else {
        HashSet::from([
            MentionKind::File,
            MentionKind::Folder,
            MentionKind::Session,
            MentionKind::Mcp,
            MentionKind::Rule,
        ])
    };

    let mut candidates = Vec::new();

    if allowed_kinds.contains(&MentionKind::File) || allowed_kinds.contains(&MentionKind::Folder) {
        let root = fs::canonicalize(ws).unwrap_or_else(|_| PathBuf::from(ws));
        collect_workspace_path_mentions(
            &root,
            &query_lower,
            allowed_kinds.contains(&MentionKind::File),
            allowed_kinds.contains(&MentionKind::Folder),
            &mut candidates,
        );
    }

    if allowed_kinds.contains(&MentionKind::Session) {
        for sess in sessions {
            let label = sess.title.trim();
            let target_lower = format!("{} {}", label, sess.conversation_id).to_ascii_lowercase();
            let score = if query_lower.is_empty() {
                Some(if sess.pinned { 20 } else { 10 })
            } else {
                fuzzy_score(&query_lower, &target_lower, &label.to_ascii_lowercase())
            };
            if let Some(score) = score {
                candidates.push(MentionCandidate {
                    kind: MentionKind::Session,
                    id: sess.conversation_id.clone(),
                    label: label.to_string(),
                    detail: Some(sess.conversation_id.clone()),
                    insert_text: format!("@session:{}", sess.conversation_id),
                    score,
                });
            }
        }
    }

    if allowed_kinds.contains(&MentionKind::Mcp) {
        for srv in mcp_servers {
            let name_lower = srv.name.to_ascii_lowercase();
            let score = if query_lower.is_empty() {
                Some(if srv.enabled { 18 } else { 8 })
            } else {
                fuzzy_score(&query_lower, &name_lower, &name_lower)
            };
            if let Some(score) = score {
                let status = if srv.enabled { "enabled" } else { "disabled" };
                candidates.push(MentionCandidate {
                    kind: MentionKind::Mcp,
                    id: srv.name.clone(),
                    label: srv.name.clone(),
                    detail: Some(format!("{} ({status})", srv.transport_type)),
                    insert_text: format!("@mcp:{}", srv.name),
                    score,
                });
            }
        }
    }

    if allowed_kinds.contains(&MentionKind::Rule) {
        if let Ok(rules) = list_workspace_rules(ws) {
            for rule in rules {
                let path_for_match = rule
                    .relative_path
                    .as_deref()
                    .unwrap_or(&rule.path)
                    .to_ascii_lowercase();
                let name_lower = rule.name.to_ascii_lowercase();
                let score = if query_lower.is_empty() {
                    Some(if rule.scope == "workspace" { 25 } else { 15 })
                } else {
                    fuzzy_score(&query_lower, &path_for_match, &name_lower)
                };
                if let Some(score) = score {
                    candidates.push(MentionCandidate {
                        kind: MentionKind::Rule,
                        id: rule.path.clone(),
                        label: rule.name.clone(),
                        detail: Some(
                            rule.relative_path
                                .clone()
                                .unwrap_or_else(|| format!("global: {}", rule.path)),
                        ),
                        insert_text: format!("@rule:{}", rule.name),
                        score,
                    });
                }
            }
        }
    }

    candidates.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| a.label.len().cmp(&b.label.len()))
            .then_with(|| a.label.to_ascii_lowercase().cmp(&b.label.to_ascii_lowercase()))
    });
    candidates.truncate(max_results);
    Ok(candidates)
}

pub fn resolve_prompt_mentions(
    workspace_path: &str,
    mentions: &[PromptMention],
) -> ResolvedPromptMentions {
    let mut resolved = ResolvedPromptMentions::default();
    let root = Path::new(workspace_path.trim());

    for mention in mentions {
        let target = mention.target.trim();
        if target.is_empty() {
            continue;
        }
        match mention.kind {
            MentionKind::File | MentionKind::Folder => {
                let path_buf = {
                    let p = Path::new(target);
                    if p.is_absolute() {
                        p.to_path_buf()
                    } else {
                        root.join(p)
                    }
                };
                let normalized = strip_windows_verbatim(&path_buf);
                let uri = format!("file:///{}", normalized.replace('\\', "/"));
                let name = mention
                    .label
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(target)
                    .to_string();
                resolved.resource_links.push((uri, name));
            }
            MentionKind::Rule => {
                let path_buf = {
                    let p = Path::new(target);
                    if p.is_absolute() {
                        p.to_path_buf()
                    } else {
                        root.join(p)
                    }
                };
                let label = mention
                    .label
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
                    .or_else(|| {
                        path_buf
                            .file_name()
                            .map(|n| n.to_string_lossy().to_string())
                    })
                    .unwrap_or_else(|| target.to_string());

                if let Some(content) = read_utf8_capped(&path_buf, MAX_RULE_INJECT_BYTES) {
                    resolved.context_blocks.push(format!(
                        "<rule name=\"{label}\" path=\"{}\">\n{}\n</rule>",
                        strip_windows_verbatim(&path_buf),
                        content.trim_end()
                    ));
                } else {
                    resolved
                        .context_blocks
                        .push(format!("[Referenced rule: {label} ({target})]"));
                }
            }
            MentionKind::Mcp => {
                let label = mention
                    .label
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(target);
                resolved.context_blocks.push(format!(
                    "[Context: Use MCP server \"{label}\" when relevant to this request.]"
                ));
            }
            MentionKind::Session => {
                let label = mention
                    .label
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(target);
                resolved.context_blocks.push(format!(
                    "[Referenced session: \"{label}\" (conversation_id: {target})]"
                ));
            }
        }
    }

    resolved
}

fn parse_query_prefix(raw: &str) -> (Option<MentionKind>, &str) {
    let trimmed = raw.trim().strip_prefix('@').unwrap_or(raw.trim());
    if let Some((prefix, rest)) = trimmed.split_once(':') {
        let kind = match prefix.trim().to_ascii_lowercase().as_str() {
            "file" | "arquivo" => Some(MentionKind::File),
            "folder" | "dir" | "pasta" => Some(MentionKind::Folder),
            "session" | "sessao" => Some(MentionKind::Session),
            "mcp" => Some(MentionKind::Mcp),
            "rule" | "regra" => Some(MentionKind::Rule),
            _ => None,
        };
        if kind.is_some() {
            return (kind, rest.trim());
        }
    }
    (None, trimmed)
}

fn collect_workspace_path_mentions(
    root: &Path,
    query_lower: &str,
    include_files: bool,
    include_folders: bool,
    out: &mut Vec<MentionCandidate>,
) {
    let mut stack = vec![root.to_path_buf()];
    let mut scanned = 0usize;

    while let Some(dir) = stack.pop() {
        let Ok(read_dir) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in read_dir.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_symlink() {
                continue;
            }
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if name.is_empty() {
                continue;
            }
            let rel = to_posix_relative(root, &path);
            let rel_lower = rel.to_ascii_lowercase();
            let name_lower = name.to_ascii_lowercase();

            if ft.is_dir() {
                if is_ignored_dir(&name) {
                    continue;
                }
                stack.push(path);
                if include_folders {
                    scanned += 1;
                    let score = if query_lower.is_empty() {
                        Some(5)
                    } else {
                        fuzzy_score(query_lower, &rel_lower, &name_lower)
                    };
                    if let Some(score) = score {
                        out.push(MentionCandidate {
                            kind: MentionKind::Folder,
                            id: rel.clone(),
                            label: format!("{rel}/"),
                            detail: Some("folder".to_string()),
                            insert_text: format!("@{rel}/"),
                            score,
                        });
                    }
                }
            } else if ft.is_file() && include_files {
                scanned += 1;
                let score = if query_lower.is_empty() {
                    Some(10)
                } else {
                    fuzzy_score(query_lower, &rel_lower, &name_lower)
                };
                if let Some(score) = score {
                    out.push(MentionCandidate {
                        kind: MentionKind::File,
                        id: rel.clone(),
                        label: name,
                        detail: Some(rel.clone()),
                        insert_text: format!("@{rel}"),
                        score,
                    });
                }
            }

            if scanned >= MAX_SCAN_ENTRIES {
                return;
            }
        }
    }
}

fn collect_markdown_rules(
    dir: &Path,
    scope: &str,
    workspace_root: Option<&Path>,
    out: &mut Vec<WorkspaceRuleInfo>,
    seen: &mut HashSet<String>,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file()
            && path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("md"))
        {
            push_rule(out, seen, &path, scope, workspace_root);
        }
    }
}

fn push_rule(
    out: &mut Vec<WorkspaceRuleInfo>,
    seen: &mut HashSet<String>,
    path: &Path,
    scope: &str,
    workspace_root: Option<&Path>,
) {
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let clean = strip_windows_verbatim(&canonical);
    let dedup_key = clean.to_ascii_lowercase();
    if !seen.insert(dedup_key) {
        return;
    }
    let name = canonical
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| clean.clone());
    let relative_path = workspace_root.map(|root| to_posix_relative(root, &canonical));
    out.push(WorkspaceRuleInfo {
        id: clean.clone(),
        name,
        scope: scope.to_string(),
        path: clean,
        relative_path,
    });
}

fn user_home_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
}

fn read_utf8_capped(path: &Path, max_bytes: usize) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let mut buf = Vec::new();
    file.by_ref()
        .take((max_bytes + 1) as u64)
        .read_to_end(&mut buf)
        .ok()?;
    let truncated = buf.len() > max_bytes;
    if truncated {
        buf.truncate(max_bytes);
    }
    match String::from_utf8(buf) {
        Ok(s) => Some(s),
        Err(err) if truncated => {
            let valid = err.utf8_error().valid_up_to();
            let mut bytes = err.into_bytes();
            bytes.truncate(valid);
            String::from_utf8(bytes).ok()
        }
        Err(_) => None,
    }
}

fn is_ignored_dir(name: &str) -> bool {
    IGNORED_DIRS
        .iter()
        .any(|ignored| name.eq_ignore_ascii_case(ignored))
}

fn to_posix_relative(root: &Path, target: &Path) -> String {
    let rel = target.strip_prefix(root).unwrap_or(target);
    rel.components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/")
}

fn strip_windows_verbatim(path: &Path) -> String {
    let raw = path.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string()
    }
    #[cfg(not(windows))]
    {
        raw
    }
}

fn fuzzy_score(query_lower: &str, candidate_lower: &str, name_lower: &str) -> Option<i32> {
    if name_lower == query_lower {
        return Some(1000);
    }
    if name_lower.starts_with(query_lower) {
        return Some(600 - (name_lower.len() as i32 - query_lower.len() as i32).min(200));
    }
    if let Some(pos) = name_lower.find(query_lower) {
        return Some(400 - (pos as i32).min(150));
    }
    if let Some(pos) = candidate_lower.find(query_lower) {
        return Some(250 - (pos as i32).min(150));
    }

    let mut q_chars = query_lower.chars().peekable();
    let mut score = 0i32;
    let mut prev_matched = false;
    let mut prev_sep = true;

    for ch in candidate_lower.chars() {
        if let Some(&target) = q_chars.peek() {
            if ch == target {
                q_chars.next();
                score += 10;
                if prev_matched {
                    score += 8;
                }
                if prev_sep {
                    score += 12;
                }
                prev_matched = true;
            } else {
                prev_matched = false;
            }
        }
        prev_sep = matches!(ch, '/' | '\\' | '_' | '-' | '.' | ' ');
    }

    if q_chars.peek().is_none() {
        Some(score.max(1))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::TokenUsage;

    fn create_temp_workspace() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("gemini_code_mentions_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join("src/components")).unwrap();
        fs::create_dir_all(dir.join(".gemini/rules")).unwrap();
        fs::create_dir_all(dir.join("node_modules/foo")).unwrap();
        fs::write(dir.join("AGENTS.md"), "# Workspace Rules\nAlways run tests.\n").unwrap();
        fs::write(dir.join(".gemini/rules/style.md"), "No em dashes.\n").unwrap();
        fs::write(dir.join("src/components/Composer.tsx"), "export const Composer = () => null;\n")
            .unwrap();
        fs::write(dir.join("node_modules/foo/index.js"), "ignored").unwrap();
        dir
    }

    #[test]
    fn lists_workspace_rules_and_searches_all_mention_kinds() {
        let dir = create_temp_workspace();
        let ws = dir.to_string_lossy().to_string();

        let rules = list_workspace_rules(&ws).unwrap();
        assert!(rules
            .iter()
            .any(|r| r.scope == "workspace" && r.name == "AGENTS.md"));
        assert!(rules
            .iter()
            .any(|r| r.scope == "workspace" && r.name == "style.md"));

        let sessions = vec![SessionSummary {
            conversation_id: "conv-auth-1".to_string(),
            workspace_id: None,
            title: "Refactor auth classifier".to_string(),
            pinned: true,
            updated_at: 100,
            usage: TokenUsage::default(),
        }];
        let mcps = vec![McpServerInfo {
            name: "context7".to_string(),
            transport_type: "stdio".to_string(),
            enabled: true,
            target: "npx context7".to_string(),
        }];

        // Fuzzy file search skips node_modules
        let file_hits = search_mentions(&ws, "comp", None, Some(20), &sessions, &mcps).unwrap();
        assert!(file_hits
            .iter()
            .any(|c| c.kind == MentionKind::File && c.label == "Composer.tsx"));
        assert!(file_hits
            .iter()
            .any(|c| c.kind == MentionKind::Folder && c.id == "src/components"));
        assert!(!file_hits.iter().any(|c| c.id.contains("node_modules")));

        // Prefix filtering works for @mcp, @session, and @rule
        let mcp_hits = search_mentions(&ws, "mcp:ctx", None, Some(10), &sessions, &mcps).unwrap();
        assert_eq!(mcp_hits.len(), 1);
        assert_eq!(mcp_hits[0].kind, MentionKind::Mcp);
        assert_eq!(mcp_hits[0].insert_text, "@mcp:context7");

        let sess_hits =
            search_mentions(&ws, "session:auth", None, Some(10), &sessions, &mcps).unwrap();
        assert_eq!(sess_hits.len(), 1);
        assert_eq!(sess_hits[0].kind, MentionKind::Session);

        let rule_hits =
            search_mentions(&ws, "rule:style", None, Some(10), &sessions, &mcps).unwrap();
        assert!(rule_hits
            .iter()
            .any(|r| r.kind == MentionKind::Rule && r.label == "style.md"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolves_prompt_mentions_into_acp_blocks_and_resource_links() {
        let dir = create_temp_workspace();
        let ws = dir.to_string_lossy().to_string();

        let resolved = resolve_prompt_mentions(
            &ws,
            &[
                PromptMention {
                    kind: MentionKind::File,
                    target: "src/components/Composer.tsx".to_string(),
                    label: Some("Composer.tsx".to_string()),
                },
                PromptMention {
                    kind: MentionKind::Folder,
                    target: "src/components".to_string(),
                    label: None,
                },
                PromptMention {
                    kind: MentionKind::Rule,
                    target: "AGENTS.md".to_string(),
                    label: Some("AGENTS.md".to_string()),
                },
                PromptMention {
                    kind: MentionKind::Mcp,
                    target: "context7".to_string(),
                    label: None,
                },
                PromptMention {
                    kind: MentionKind::Session,
                    target: "conv-auth-1".to_string(),
                    label: Some("Refactor auth classifier".to_string()),
                },
            ],
        );

        assert_eq!(resolved.resource_links.len(), 2);
        assert!(resolved.resource_links[0].0.starts_with("file:///"));
        assert_eq!(resolved.context_blocks.len(), 3);
        assert!(resolved.context_blocks[0].contains("<rule name=\"AGENTS.md\""));
        assert!(resolved.context_blocks[0].contains("Always run tests."));
        assert!(resolved.context_blocks[1].contains("MCP server \"context7\""));
        assert!(resolved.context_blocks[2].contains("conv-auth-1"));

        let _ = fs::remove_dir_all(&dir);
    }
}
