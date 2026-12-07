use std::fs;
use std::path::Path;

use crate::core::{
    HistoryAttachment, InspectedMediaAttachment, MediaAttachmentKind, PromptMediaAttachment,
};
use crate::error::{AppError, ErrorCode};
use crate::workspace_files::encode_base64;

pub const MAX_MEDIA_IMAGE_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_MEDIA_FILE_BYTES: u64 = 20 * 1024 * 1024;
pub const MAX_MEDIA_ATTACHMENTS_PER_PROMPT: usize = 10;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AcpImageBlock {
    pub data: String,
    pub mime_type: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AcpResourceLinkBlock {
    pub uri: String,
    pub name: String,
    pub mime_type: Option<String>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct ResolvedMediaAttachments {
    pub image_blocks: Vec<AcpImageBlock>,
    pub resource_links: Vec<AcpResourceLinkBlock>,
    pub history_attachments: Vec<HistoryAttachment>,
}

/// Inspects a local file path (drag-and-drop or file picker) from any accessible local directory.
/// Validates existence, file type, and size limits, and returns a base64 preview for raster images.
pub fn inspect_media_attachment(raw_path: &str) -> Result<InspectedMediaAttachment, AppError> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "Attachment path cannot be empty",
        ));
    }

    let path = Path::new(trimmed);
    let meta = fs::metadata(path).map_err(|err| {
        AppError::with_details(
            ErrorCode::InvalidInput,
            "Attachment file does not exist or cannot be accessed",
            format!("{trimmed}: {err}"),
        )
    })?;

    if !meta.is_file() {
        return Err(AppError::with_details(
            ErrorCode::InvalidInput,
            "Only files can be attached as media (directories are not supported)",
            trimmed,
        ));
    }

    let size_bytes = meta.len();
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("attachment")
        .to_string();

    let mime_type = detect_mime_from_path(path);
    let is_raster_image = is_supported_raster_image_mime(&mime_type);

    if is_raster_image {
        if size_bytes > MAX_MEDIA_IMAGE_BYTES {
            return Err(AppError::with_details(
                ErrorCode::InvalidInput,
                "Image attachment exceeds the 10 MB limit",
                format!("{name} ({size_bytes} bytes)"),
            ));
        }
        let bytes = fs::read(path).map_err(|err| {
            AppError::with_details(
                ErrorCode::InvalidInput,
                "Failed to read image attachment",
                format!("{trimmed}: {err}"),
            )
        })?;
        Ok(InspectedMediaAttachment {
            kind: MediaAttachmentKind::Image,
            name,
            path: trimmed.to_string(),
            mime_type,
            size_bytes,
            preview_base64: Some(encode_base64(&bytes)),
        })
    } else {
        if size_bytes > MAX_MEDIA_FILE_BYTES {
            return Err(AppError::with_details(
                ErrorCode::InvalidInput,
                "File attachment exceeds the 20 MB limit",
                format!("{name} ({size_bytes} bytes)"),
            ));
        }
        Ok(InspectedMediaAttachment {
            kind: MediaAttachmentKind::Resource,
            name,
            path: trimmed.to_string(),
            mime_type,
            size_bytes,
            preview_base64: None,
        })
    }
}

/// Validates and resolves structured media attachments into ACP `image` and `resource_link` blocks,
/// plus lightweight metadata for `HistoryItem::User`.
pub fn resolve_prompt_media(
    legacy_attachments: &[String],
    media: &[PromptMediaAttachment],
) -> Result<ResolvedMediaAttachments, AppError> {
    let legacy_count = legacy_attachments
        .iter()
        .filter(|p| !p.trim().is_empty())
        .count();
    let total_count = legacy_count + media.len();
    if total_count > MAX_MEDIA_ATTACHMENTS_PER_PROMPT {
        return Err(AppError::with_details(
            ErrorCode::InvalidInput,
            "Too many attachments in a single prompt",
            format!("{total_count} attachments > max {MAX_MEDIA_ATTACHMENTS_PER_PROMPT}"),
        ));
    }

    let mut resolved = ResolvedMediaAttachments::default();

    for item in media {
        let fallback_name = item
            .path
            .as_deref()
            .and_then(|p| Path::new(p.trim()).file_name().and_then(|n| n.to_str()))
            .unwrap_or("attachment");
        let name = if item.name.trim().is_empty() {
            fallback_name.to_string()
        } else {
            item.name.trim().to_string()
        };

        if let Some(raw_b64) = item
            .data_base64
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let (data_url_mime, clean_b64) = strip_data_url_prefix(raw_b64);
            let normalized_b64: String = clean_b64
                .chars()
                .filter(|c| !c.is_ascii_whitespace())
                .collect();

            let decoded_bytes = validate_and_measure_base64(&normalized_b64)?;
            if decoded_bytes > MAX_MEDIA_IMAGE_BYTES {
                return Err(AppError::with_details(
                    ErrorCode::InvalidInput,
                    "Pasted image exceeds the 10 MB limit",
                    format!("{name} ({decoded_bytes} bytes)"),
                ));
            }

            let raw_mime = item
                .mime_type
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or(data_url_mime)
                .unwrap_or("image/png");
            let mime_type = normalize_mime(raw_mime);
            if !is_supported_raster_image_mime(&mime_type) {
                return Err(AppError::with_details(
                    ErrorCode::InvalidInput,
                    "Unsupported inline image MIME type (supported: png, jpeg, webp, gif)",
                    mime_type,
                ));
            }

            resolved.image_blocks.push(AcpImageBlock {
                data: normalized_b64,
                mime_type: mime_type.clone(),
            });
            resolved.history_attachments.push(HistoryAttachment {
                kind: MediaAttachmentKind::Image,
                name,
                mime_type,
                path: item
                    .path
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned),
            });
            continue;
        }

        let Some(raw_path) = item
            .path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            return Err(AppError::with_details(
                ErrorCode::InvalidInput,
                "Media attachment must provide either path or dataBase64",
                name,
            ));
        };

        let path = Path::new(raw_path);
        let meta = fs::metadata(path).map_err(|err| {
            AppError::with_details(
                ErrorCode::InvalidInput,
                "Attachment file does not exist or cannot be accessed",
                format!("{raw_path}: {err}"),
            )
        })?;
        if !meta.is_file() {
            return Err(AppError::with_details(
                ErrorCode::InvalidInput,
                "Only files can be attached as media (directories are not supported)",
                raw_path,
            ));
        }

        let size_bytes = meta.len();
        let mime_type = item
            .mime_type
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(normalize_mime)
            .unwrap_or_else(|| detect_mime_from_path(path));

        if is_supported_raster_image_mime(&mime_type) {
            if size_bytes > MAX_MEDIA_IMAGE_BYTES {
                return Err(AppError::with_details(
                    ErrorCode::InvalidInput,
                    "Image attachment exceeds the 10 MB limit",
                    format!("{name} ({size_bytes} bytes)"),
                ));
            }
            let bytes = fs::read(path).map_err(|err| {
                AppError::with_details(
                    ErrorCode::InvalidInput,
                    "Failed to read image attachment",
                    format!("{raw_path}: {err}"),
                )
            })?;
            resolved.image_blocks.push(AcpImageBlock {
                data: encode_base64(&bytes),
                mime_type: mime_type.clone(),
            });
            resolved.history_attachments.push(HistoryAttachment {
                kind: MediaAttachmentKind::Image,
                name,
                mime_type,
                path: Some(raw_path.to_string()),
            });
        } else {
            if size_bytes > MAX_MEDIA_FILE_BYTES {
                return Err(AppError::with_details(
                    ErrorCode::InvalidInput,
                    "File attachment exceeds the 20 MB limit",
                    format!("{name} ({size_bytes} bytes)"),
                ));
            }
            resolved.resource_links.push(AcpResourceLinkBlock {
                uri: path_to_file_uri(raw_path),
                name: name.clone(),
                mime_type: Some(mime_type.clone()),
            });
            resolved.history_attachments.push(HistoryAttachment {
                kind: MediaAttachmentKind::Resource,
                name,
                mime_type,
                path: Some(raw_path.to_string()),
            });
        }
    }

    Ok(resolved)
}

pub fn is_supported_raster_image_mime(mime: &str) -> bool {
    matches!(
        mime.trim().to_ascii_lowercase().as_str(),
        "image/png" | "image/jpeg" | "image/webp" | "image/gif"
    )
}

pub fn normalize_mime(raw: &str) -> String {
    let lower = raw
        .split(';')
        .next()
        .unwrap_or(raw)
        .trim()
        .to_ascii_lowercase();
    if lower == "image/jpg" {
        "image/jpeg".to_string()
    } else {
        lower
    }
}

pub fn detect_mime_from_path(path: &Path) -> String {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());

    match ext.as_deref() {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        Some("pdf") => "application/pdf",
        Some("json" | "jsonc") => "application/json",
        Some("md" | "mdx" | "markdown") => "text/markdown",
        Some("txt" | "log") => "text/plain",
        Some("csv") => "text/csv",
        Some("html" | "htm") => "text/html",
        Some("css") => "text/css",
        Some("xml") => "application/xml",
        Some("yaml" | "yml") => "text/yaml",
        Some("toml") => "application/toml",
        Some("js" | "mjs" | "cjs" | "jsx") => "text/javascript",
        Some("ts" | "tsx") => "text/typescript",
        Some("rs" | "py" | "go" | "java" | "c" | "h" | "cpp" | "hpp" | "cs" | "sh" | "ps1" | "sql") => {
            "text/plain"
        }
        _ => "application/octet-stream",
    }
    .to_string()
}

pub fn path_to_file_uri(raw_path: &str) -> String {
    let normalized = raw_path.trim().replace('\\', "/");
    if normalized.starts_with('/') {
        format!("file://{normalized}")
    } else {
        format!("file:///{normalized}")
    }
}

fn strip_data_url_prefix(input: &str) -> (Option<&str>, &str) {
    if let Some(rest) = input.strip_prefix("data:") {
        if let Some((meta, payload)) = rest.split_once(',') {
            let mime = meta
                .split(';')
                .next()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            return (mime, payload);
        }
    }
    (None, input)
}

fn validate_and_measure_base64(cleaned: &str) -> Result<u64, AppError> {
    if cleaned.is_empty() || cleaned.len() % 4 != 0 {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "Invalid base64 payload for media attachment",
        ));
    }

    let bytes = cleaned.as_bytes();
    let mut padding = 0usize;
    for (idx, &b) in bytes.iter().enumerate() {
        if b == b'=' {
            if idx < bytes.len() - 2 {
                return Err(AppError::new(
                    ErrorCode::InvalidInput,
                    "Invalid base64 padding in media attachment",
                ));
            }
            padding += 1;
        } else if padding > 0 {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "Invalid base64 characters after padding",
            ));
        } else if !(b.is_ascii_alphanumeric() || b == b'+' || b == b'/') {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "Invalid base64 character in media attachment",
            ));
        }
    }

    let decoded = ((bytes.len() / 4) * 3).saturating_sub(padding) as u64;
    if decoded == 0 {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "Media attachment payload is empty",
        ));
    }
    Ok(decoded)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use uuid::Uuid;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("gemini-code-media-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn inspects_png_image_and_non_image_file_outside_workspace() {
        let dir = temp_dir();
        let png_path = dir.join("screenshot.png");
        fs::write(&png_path, [137u8, 80, 78, 71, 13, 10, 26, 10]).unwrap();

        let txt_path = dir.join("notes.md");
        fs::write(&txt_path, "# Hello\nWorld").unwrap();

        let img = inspect_media_attachment(png_path.to_str().unwrap()).unwrap();
        assert_eq!(img.kind, MediaAttachmentKind::Image);
        assert_eq!(img.mime_type, "image/png");
        assert_eq!(img.size_bytes, 8);
        assert_eq!(img.preview_base64.as_deref(), Some("iVBORw0KGgo="));

        let doc = inspect_media_attachment(txt_path.to_str().unwrap()).unwrap();
        assert_eq!(doc.kind, MediaAttachmentKind::Resource);
        assert_eq!(doc.mime_type, "text/markdown");
        assert!(doc.preview_base64.is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_directory_and_missing_file() {
        let dir = temp_dir();
        let dir_err = inspect_media_attachment(dir.to_str().unwrap()).unwrap_err();
        assert_eq!(dir_err.to_payload().code, ErrorCode::InvalidInput);

        let missing = dir.join("missing.png");
        let missing_err = inspect_media_attachment(missing.to_str().unwrap()).unwrap_err();
        assert_eq!(missing_err.to_payload().code, ErrorCode::InvalidInput);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolves_clipboard_data_url_and_disk_files_into_acp_blocks() {
        let dir = temp_dir();
        let jpg_path = dir.join("photo.jpg");
        fs::write(&jpg_path, [0xFFu8, 0xD8, 0xFF, 0xE0]).unwrap();
        let pdf_path = dir.join("spec.pdf");
        fs::write(&pdf_path, b"%PDF-1.4\n").unwrap();

        let media = vec![
            PromptMediaAttachment {
                name: "clipboard.png".to_string(),
                mime_type: None,
                path: None,
                data_base64: Some("data:image/png;base64,iVBORw0KGgo=".to_string()),
            },
            PromptMediaAttachment {
                name: "photo.jpg".to_string(),
                mime_type: None,
                path: Some(jpg_path.to_string_lossy().to_string()),
                data_base64: None,
            },
            PromptMediaAttachment {
                name: "spec.pdf".to_string(),
                mime_type: None,
                path: Some(pdf_path.to_string_lossy().to_string()),
                data_base64: None,
            },
        ];

        let resolved = resolve_prompt_media(&[], &media).unwrap();
        assert_eq!(resolved.image_blocks.len(), 2);
        assert_eq!(resolved.image_blocks[0].mime_type, "image/png");
        assert_eq!(resolved.image_blocks[0].data, "iVBORw0KGgo=");
        assert_eq!(resolved.image_blocks[1].mime_type, "image/jpeg");
        assert_eq!(resolved.resource_links.len(), 1);
        assert_eq!(resolved.resource_links[0].name, "spec.pdf");
        assert_eq!(
            resolved.resource_links[0].mime_type.as_deref(),
            Some("application/pdf")
        );
        assert!(resolved.resource_links[0].uri.starts_with("file:///"));
        assert_eq!(resolved.history_attachments.len(), 3);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn enforces_max_attachment_count_and_unsupported_mime() {
        let too_many: Vec<PromptMediaAttachment> = (0..11)
            .map(|i| PromptMediaAttachment {
                name: format!("img-{i}.png"),
                mime_type: Some("image/png".to_string()),
                path: None,
                data_base64: Some("iVBORw0KGgo=".to_string()),
            })
            .collect();
        let err = resolve_prompt_media(&[], &too_many).unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::InvalidInput);

        let bad_mime = vec![PromptMediaAttachment {
            name: "clip.mp3".to_string(),
            mime_type: Some("audio/mpeg".to_string()),
            path: None,
            data_base64: Some("iVBORw0KGgo=".to_string()),
        }];
        let err = resolve_prompt_media(&[], &bad_mime).unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn rejects_invalid_base64_and_oversized_image() {
        let invalid = vec![PromptMediaAttachment {
            name: "broken.png".to_string(),
            mime_type: Some("image/png".to_string()),
            path: None,
            data_base64: Some("not-valid-base64!!!".to_string()),
        }];
        assert_eq!(
            resolve_prompt_media(&[], &invalid).unwrap_err().to_payload().code,
            ErrorCode::InvalidInput
        );

        let oversized_b64 = "A".repeat(((MAX_MEDIA_IMAGE_BYTES as usize / 3) + 4) * 4);
        let huge = vec![PromptMediaAttachment {
            name: "huge.png".to_string(),
            mime_type: Some("image/png".to_string()),
            path: None,
            data_base64: Some(oversized_b64),
        }];
        assert_eq!(
            resolve_prompt_media(&[], &huge).unwrap_err().to_payload().code,
            ErrorCode::InvalidInput
        );
    }
}
