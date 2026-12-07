use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use crate::core::{
    WorkspaceDirEntry, WorkspaceFileContent, WorkspaceFileKind, WorkspaceFileMatch,
};
use crate::error::{AppError, ErrorCode};

pub const MAX_TEXT_FILE_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_IMAGE_FILE_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_SEARCH_FILES_SCANNED: usize = 10_000;
pub const DEFAULT_SEARCH_LIMIT: usize = 50;

const IGNORED_SEARCH_DIRS: &[&str] = &[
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

pub fn list_workspace_dir(
    workspace_path: &str,
    relative_path: Option<&str>,
) -> Result<Vec<WorkspaceDirEntry>, AppError> {
    let root = resolve_workspace_root(workspace_path)?;
    let target = match relative_path.map(str::trim).filter(|s| !s.is_empty() && *s != ".") {
        Some(rel) => resolve_path_in_workspace(&root, rel)?,
        None => root.clone(),
    };

    if !target.is_dir() {
        return Err(AppError::with_details(
            ErrorCode::InvalidInput,
            "Target path is not a directory",
            target.display().to_string(),
        ));
    }

    let read_dir = fs::read_dir(&target).map_err(|err| {
        AppError::with_details(
            ErrorCode::InvalidInput,
            "Failed to read workspace directory",
            err.to_string(),
        )
    })?;

    let mut entries = Vec::new();
    for entry in read_dir.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        if name.is_empty() {
            continue;
        }
        let is_dir = meta.is_dir();
        let extension = if is_dir {
            None
        } else {
            extract_extension(&path)
        };
        let relative_path = to_posix_relative(&root, &path);
        entries.push(WorkspaceDirEntry {
            hidden: name.starts_with('.'),
            name,
            relative_path,
            is_dir,
            size_bytes: if is_dir { None } else { Some(meta.len()) },
            extension,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(entries)
}

pub fn search_workspace_files(
    workspace_path: &str,
    query: &str,
    limit: Option<usize>,
) -> Result<Vec<WorkspaceFileMatch>, AppError> {
    let root = resolve_workspace_root(workspace_path)?;
    let max_results = limit.unwrap_or(DEFAULT_SEARCH_LIMIT).clamp(1, 200);
    let query_lower = query.trim().to_ascii_lowercase();

    let mut matches = Vec::new();
    let mut stack = vec![root.clone()];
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
            if ft.is_dir() {
                if !is_ignored_search_dir(&name) {
                    stack.push(path);
                }
                continue;
            }
            if !ft.is_file() {
                continue;
            }

            scanned += 1;
            let relative_path = to_posix_relative(&root, &path);
            let score = if query_lower.is_empty() {
                Some(0)
            } else {
                fuzzy_match_score(
                    &query_lower,
                    &relative_path.to_ascii_lowercase(),
                    &name.to_ascii_lowercase(),
                )
            };

            if let Some(score) = score {
                matches.push(WorkspaceFileMatch {
                    relative_path,
                    name,
                    extension: extract_extension(&path),
                    score,
                });
            }

            if scanned >= MAX_SEARCH_FILES_SCANNED {
                break;
            }
        }
        if scanned >= MAX_SEARCH_FILES_SCANNED {
            break;
        }
    }

    matches.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| a.relative_path.len().cmp(&b.relative_path.len()))
            .then_with(|| a.relative_path.cmp(&b.relative_path))
    });
    matches.truncate(max_results);
    Ok(matches)
}

pub fn read_workspace_file(
    workspace_path: &str,
    file_path: &str,
) -> Result<WorkspaceFileContent, AppError> {
    let root = resolve_workspace_root(workspace_path)?;
    let (clean_path, requested_line) = parse_file_path_and_line(file_path);
    if clean_path.is_empty() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "File path cannot be empty",
        ));
    }

    let resolved = resolve_path_in_workspace(&root, clean_path)?;
    let meta = fs::metadata(&resolved).map_err(|err| {
        AppError::with_details(
            ErrorCode::InvalidInput,
            "Failed to inspect workspace file",
            err.to_string(),
        )
    })?;
    if !meta.is_file() {
        return Err(AppError::with_details(
            ErrorCode::InvalidInput,
            "Target path is not a regular file",
            resolved.display().to_string(),
        ));
    }

    let size_bytes = meta.len();
    let name = resolved
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let extension = extract_extension(&resolved);
    let relative_path = to_posix_relative(&root, &resolved);
    let absolute_path = strip_windows_verbatim(&resolved);
    let workspace_clean = strip_windows_verbatim(&root);

    if let Some(img_mime) = image_mime_for_extension(extension.as_deref()) {
        if size_bytes > MAX_IMAGE_FILE_BYTES {
            return Ok(WorkspaceFileContent {
                workspace_path: workspace_clean,
                relative_path,
                absolute_path,
                name,
                extension,
                kind: WorkspaceFileKind::Image,
                language: "image".to_string(),
                mime_type: img_mime.to_string(),
                size_bytes,
                line_count: None,
                truncated: true,
                text_content: None,
                data_base64: None,
                requested_line,
            });
        }

        let bytes = fs::read(&resolved).map_err(|err| {
            AppError::with_details(
                ErrorCode::InvalidInput,
                "Failed to read image file",
                err.to_string(),
            )
        })?;
        let data_base64 = Some(encode_base64(&bytes));
        let is_svg = extension
            .as_deref()
            .is_some_and(|e| e.eq_ignore_ascii_case("svg"));
        let (text_content, line_count) = if is_svg && bytes.len() <= MAX_TEXT_FILE_BYTES {
            match String::from_utf8(bytes) {
                Ok(text) => {
                    let lines = count_lines(&text);
                    (Some(text), Some(lines))
                }
                Err(_) => (None, None),
            }
        } else {
            (None, None)
        };

        return Ok(WorkspaceFileContent {
            workspace_path: workspace_clean,
            relative_path,
            absolute_path,
            name,
            extension,
            kind: WorkspaceFileKind::Image,
            language: if is_svg { "xml" } else { "image" }.to_string(),
            mime_type: img_mime.to_string(),
            size_bytes,
            line_count,
            truncated: false,
            text_content,
            data_base64,
            requested_line,
        });
    }

    let mut file = File::open(&resolved).map_err(|err| {
        AppError::with_details(
            ErrorCode::InvalidInput,
            "Failed to open workspace file",
            err.to_string(),
        )
    })?;
    let mut buffer = Vec::with_capacity((size_bytes as usize).min(MAX_TEXT_FILE_BYTES + 1));
    file.by_ref()
        .take((MAX_TEXT_FILE_BYTES + 1) as u64)
        .read_to_end(&mut buffer)
        .map_err(|err| {
            AppError::with_details(
                ErrorCode::InvalidInput,
                "Failed to read workspace file",
                err.to_string(),
            )
        })?;

    let truncated = buffer.len() > MAX_TEXT_FILE_BYTES;
    if truncated {
        buffer.truncate(MAX_TEXT_FILE_BYTES);
    }

    let probe_len = buffer.len().min(8192);
    if buffer[..probe_len].contains(&0) {
        return Ok(WorkspaceFileContent {
            workspace_path: workspace_clean,
            relative_path,
            absolute_path,
            name,
            extension,
            kind: WorkspaceFileKind::Binary,
            language: "binary".to_string(),
            mime_type: "application/octet-stream".to_string(),
            size_bytes,
            line_count: None,
            truncated,
            text_content: None,
            data_base64: None,
            requested_line,
        });
    }

    // If truncated mid-UTF-8 codepoint, step back at most 3 bytes to stay valid UTF-8.
    let text = match String::from_utf8(buffer) {
        Ok(s) => s,
        Err(err) if truncated => {
            let valid_up_to = err.utf8_error().valid_up_to();
            let mut bytes = err.into_bytes();
            bytes.truncate(valid_up_to);
            match String::from_utf8(bytes) {
                Ok(s) => s,
                Err(_) => {
                    return Ok(WorkspaceFileContent {
                        workspace_path: workspace_clean,
                        relative_path,
                        absolute_path,
                        name,
                        extension,
                        kind: WorkspaceFileKind::Binary,
                        language: "binary".to_string(),
                        mime_type: "application/octet-stream".to_string(),
                        size_bytes,
                        line_count: None,
                        truncated,
                        text_content: None,
                        data_base64: None,
                        requested_line,
                    });
                }
            }
        }
        Err(_) => {
            return Ok(WorkspaceFileContent {
                workspace_path: workspace_clean,
                relative_path,
                absolute_path,
                name,
                extension,
                kind: WorkspaceFileKind::Binary,
                language: "binary".to_string(),
                mime_type: "application/octet-stream".to_string(),
                size_bytes,
                line_count: None,
                truncated,
                text_content: None,
                data_base64: None,
                requested_line,
            });
        }
    };

    let (kind, language, mime_type) = classify_text_file(&name, extension.as_deref());
    let line_count = Some(count_lines(&text));

    Ok(WorkspaceFileContent {
        workspace_path: workspace_clean,
        relative_path,
        absolute_path,
        name,
        extension,
        kind,
        language: language.to_string(),
        mime_type: mime_type.to_string(),
        size_bytes,
        line_count,
        truncated,
        text_content: Some(text),
        data_base64: None,
        requested_line,
    })
}

fn resolve_workspace_root(workspace_path: &str) -> Result<PathBuf, AppError> {
    let trimmed = workspace_path.trim();
    if trimmed.is_empty() || !Path::new(trimmed).is_dir() {
        return Err(AppError::with_details(
            ErrorCode::WorkspaceNotFound,
            "Workspace directory does not exist",
            trimmed,
        ));
    }
    fs::canonicalize(trimmed).map_err(|err| {
        AppError::with_details(
            ErrorCode::WorkspaceNotFound,
            "Failed to resolve workspace directory",
            err.to_string(),
        )
    })
}

fn resolve_path_in_workspace(root: &Path, input_path: &str) -> Result<PathBuf, AppError> {
    let trimmed = input_path.trim();
    let candidate = Path::new(trimmed);

    // Reject explicit parent-dir traversal before touching the filesystem.
    if candidate
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(AppError::with_details(
            ErrorCode::InvalidInput,
            "Path traversal outside workspace is not allowed",
            trimmed,
        ));
    }

    let joined = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        root.join(candidate)
    };

    let canonical = fs::canonicalize(&joined).map_err(|err| {
        AppError::with_details(
            ErrorCode::InvalidInput,
            "Path does not exist in workspace",
            format!("{trimmed}: {err}"),
        )
    })?;

    if !canonical.starts_with(root) {
        return Err(AppError::with_details(
            ErrorCode::InvalidInput,
            "Path escapes the selected workspace",
            trimmed,
        ));
    }

    Ok(canonical)
}

pub fn parse_file_path_and_line(raw: &str) -> (&str, Option<u32>) {
    let mut trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("file:///") {
        trimmed = rest;
    }

    // Handle `#L123` or `#L123-L145`
    if let Some((path_part, anchor)) = trimmed.rsplit_once('#') {
        if let Some(line) = parse_line_anchor(anchor) {
            return (path_part.trim(), Some(line));
        }
    }

    // Handle `path/to/file.rs:123` or `path/to/file.rs:123:4` without breaking Windows `C:\...`
    if let Some((before, after)) = trimmed.rsplit_once(':') {
        // Avoid treating Windows drive letter `C:` (len 1) as a line suffix.
        if before.len() > 1 && !after.contains('\\') && !after.contains('/') {
            if let Ok(line) = after.parse::<u32>() {
                if line > 0 {
                    // Check for `:line:col` form where `before` also ends with `:line`.
                    if let Some((path_part, prev_line)) = before.rsplit_once(':') {
                        if path_part.len() > 1 {
                            if let Ok(actual_line) = prev_line.parse::<u32>() {
                                if actual_line > 0 {
                                    return (path_part.trim(), Some(actual_line));
                                }
                            }
                        }
                    }
                    return (before.trim(), Some(line));
                }
            }
        }
    }

    (trimmed, None)
}

fn parse_line_anchor(anchor: &str) -> Option<u32> {
    let rest = anchor
        .strip_prefix('L')
        .or_else(|| anchor.strip_prefix('l'))?;
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse::<u32>().ok().filter(|&n| n > 0)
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

fn extract_extension(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| !e.is_empty())
}

fn is_ignored_search_dir(name: &str) -> bool {
    IGNORED_SEARCH_DIRS
        .iter()
        .any(|ignored| name.eq_ignore_ascii_case(ignored))
}

fn fuzzy_match_score(query_lower: &str, path_lower: &str, name_lower: &str) -> Option<i32> {
    if name_lower == query_lower {
        return Some(1000);
    }
    if name_lower.starts_with(query_lower) {
        return Some(600 - (name_lower.len() as i32 - query_lower.len() as i32).min(200));
    }
    if let Some(pos) = name_lower.find(query_lower) {
        return Some(400 - (pos as i32).min(150));
    }
    if let Some(pos) = path_lower.find(query_lower) {
        return Some(250 - (pos as i32).min(150));
    }

    // Subsequence fuzzy scoring on relative path.
    let mut q_chars = query_lower.chars().peekable();
    let mut score = 0i32;
    let mut prev_matched = false;
    let mut prev_sep = true;

    for ch in path_lower.chars() {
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
        prev_sep = matches!(ch, '/' | '\\' | '_' | '-' | '.');
    }

    if q_chars.peek().is_none() {
        Some(score.max(1))
    } else {
        None
    }
}

fn image_mime_for_extension(ext: Option<&str>) -> Option<&'static str> {
    match ext? {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "bmp" => Some("image/bmp"),
        "ico" => Some("image/x-icon"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    }
}

fn classify_text_file(
    name: &str,
    ext: Option<&str>,
) -> (WorkspaceFileKind, &'static str, &'static str) {
    let lower_name = name.to_ascii_lowercase();
    if lower_name == "dockerfile" {
        return (WorkspaceFileKind::Text, "dockerfile", "text/plain");
    }
    if lower_name == "makefile" {
        return (WorkspaceFileKind::Text, "makefile", "text/plain");
    }

    match ext.unwrap_or("") {
        "md" | "mdx" | "markdown" => (WorkspaceFileKind::Markdown, "markdown", "text/markdown"),
        "json" | "jsonc" => (WorkspaceFileKind::Json, "json", "application/json"),
        "rs" => (WorkspaceFileKind::Text, "rust", "text/plain"),
        "ts" => (WorkspaceFileKind::Text, "typescript", "text/plain"),
        "tsx" => (WorkspaceFileKind::Text, "tsx", "text/plain"),
        "js" | "mjs" | "cjs" => (WorkspaceFileKind::Text, "javascript", "text/plain"),
        "jsx" => (WorkspaceFileKind::Text, "jsx", "text/plain"),
        "css" => (WorkspaceFileKind::Text, "css", "text/css"),
        "html" | "htm" => (WorkspaceFileKind::Text, "html", "text/html"),
        "xml" => (WorkspaceFileKind::Text, "xml", "application/xml"),
        "toml" => (WorkspaceFileKind::Text, "toml", "text/plain"),
        "yaml" | "yml" => (WorkspaceFileKind::Text, "yaml", "text/yaml"),
        "py" => (WorkspaceFileKind::Text, "python", "text/plain"),
        "go" => (WorkspaceFileKind::Text, "go", "text/plain"),
        "sh" | "bash" | "zsh" => (WorkspaceFileKind::Text, "bash", "text/plain"),
        "ps1" | "psm1" => (WorkspaceFileKind::Text, "powershell", "text/plain"),
        "sql" => (WorkspaceFileKind::Text, "sql", "text/plain"),
        "c" | "h" => (WorkspaceFileKind::Text, "c", "text/plain"),
        "cpp" | "cc" | "hpp" => (WorkspaceFileKind::Text, "cpp", "text/plain"),
        "java" => (WorkspaceFileKind::Text, "java", "text/plain"),
        "cs" => (WorkspaceFileKind::Text, "csharp", "text/plain"),
        _ => (WorkspaceFileKind::Text, "text", "text/plain"),
    }
}

fn count_lines(text: &str) -> u32 {
    if text.is_empty() {
        return 0;
    }
    text.lines().count() as u32
}

pub(crate) fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn create_temp_workspace() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("gemini_code_ws_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::create_dir_all(dir.join("node_modules/pkg")).unwrap();
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::write(dir.join("README.md"), "# Gemini Code\n\nLine 3").unwrap();
        fs::write(dir.join("package.json"), r#"{"name":"gemini-code"}"#).unwrap();
        fs::write(dir.join("src/App.tsx"), "export function App() {\n  return null;\n}\n").unwrap();
        fs::write(dir.join("node_modules/pkg/index.js"), "module.exports = 1;").unwrap();
        fs::write(dir.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(dir.join("logo.png"), [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).unwrap();
        fs::write(dir.join("blob.bin"), [0x01, 0x02, 0x00, 0x03]).unwrap();
        dir
    }

    #[test]
    fn lists_workspace_dir_sorted_and_blocks_path_traversal() {
        let dir = create_temp_workspace();
        let ws = dir.to_string_lossy().to_string();

        let entries = list_workspace_dir(&ws, None).unwrap();
        // Directories come before files
        let first_file_idx = entries.iter().position(|e| !e.is_dir).unwrap();
        assert!(entries[..first_file_idx].iter().all(|e| e.is_dir));
        assert!(entries.iter().any(|e| e.name == ".git" && e.hidden));
        assert!(entries.iter().any(|e| e.name == "node_modules" && e.is_dir));

        let src_entries = list_workspace_dir(&ws, Some("src")).unwrap();
        assert_eq!(src_entries.len(), 1);
        assert_eq!(src_entries[0].relative_path, "src/App.tsx");

        // Path traversal must be rejected
        let err = list_workspace_dir(&ws, Some("../")).unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::InvalidInput);

        let err = list_workspace_dir("C:\\nonexistent\\ws-404", None).unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::WorkspaceNotFound);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn searches_workspace_files_fuzzy_and_skips_heavy_dirs() {
        let dir = create_temp_workspace();
        let ws = dir.to_string_lossy().to_string();

        let all = search_workspace_files(&ws, "", Some(50)).unwrap();
        assert!(!all.iter().any(|m| m.relative_path.contains("node_modules")));
        assert!(!all.iter().any(|m| m.relative_path.starts_with(".git")));

        let fuzzy = search_workspace_files(&ws, "aptsx", Some(10)).unwrap();
        assert_eq!(fuzzy.len(), 1);
        assert_eq!(fuzzy[0].relative_path, "src/App.tsx");

        let exact = search_workspace_files(&ws, "package.json", Some(10)).unwrap();
        assert_eq!(exact[0].relative_path, "package.json");
        assert_eq!(exact[0].score, 1000);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_code_markdown_json_image_binary_and_line_anchors() {
        let dir = create_temp_workspace();
        let ws = dir.to_string_lossy().to_string();

        let tsx = read_workspace_file(&ws, "src/App.tsx#L2").unwrap();
        assert_eq!(tsx.kind, WorkspaceFileKind::Text);
        assert_eq!(tsx.language, "tsx");
        assert_eq!(tsx.requested_line, Some(2));
        assert_eq!(tsx.line_count, Some(3));
        assert!(!tsx.truncated);

        let md = read_workspace_file(&ws, "README.md:3").unwrap();
        assert_eq!(md.kind, WorkspaceFileKind::Markdown);
        assert_eq!(md.requested_line, Some(3));

        let json_doc = read_workspace_file(&ws, "package.json").unwrap();
        assert_eq!(json_doc.kind, WorkspaceFileKind::Json);

        let img = read_workspace_file(&ws, "logo.png").unwrap();
        assert_eq!(img.kind, WorkspaceFileKind::Image);
        assert_eq!(img.mime_type, "image/png");
        assert_eq!(img.data_base64.as_deref(), Some("iVBORw0KGgo="));
        assert!(img.text_content.is_none());

        let bin = read_workspace_file(&ws, "blob.bin").unwrap();
        assert_eq!(bin.kind, WorkspaceFileKind::Binary);
        assert!(bin.text_content.is_none());

        let err = read_workspace_file(&ws, "../outside.txt").unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::InvalidInput);

        // Windows drive letters are preserved while stripping `:line`
        assert_eq!(
            parse_file_path_and_line(r"C:\repo\src\main.rs:42"),
            (r"C:\repo\src\main.rs", Some(42))
        );
        assert_eq!(
            parse_file_path_and_line(r"C:\repo\src\main.rs"),
            (r"C:\repo\src\main.rs", None)
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
