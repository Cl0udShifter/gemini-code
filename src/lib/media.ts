import type {
  InspectedMediaAttachment,
  MediaAttachmentKind,
  PromptMediaAttachment,
} from "./ipc";

export const MAX_MEDIA_ATTACHMENTS = 10;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

export interface ComposerMediaItem {
  id: string;
  kind: MediaAttachmentKind;
  name: string;
  mimeType: string;
  sizeBytes: number;
  path: string | null;
  dataBase64: string | null;
  previewUrl: string | null;
}

export interface TranscriptMediaItem {
  kind: MediaAttachmentKind;
  name: string;
  mimeType: string;
  path: string | null;
  previewUrl: string | null;
}

let mediaSeq = 0;
function nextMediaId(): string {
  mediaSeq += 1;
  return `media-${Date.now()}-${mediaSeq}`;
}

export function formatMediaSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${bytes} B`;
}

export function isRasterImageMime(mimeType: string): boolean {
  const normalized = mimeType.trim().toLowerCase();
  return (
    normalized === "image/png" ||
    normalized === "image/jpeg" ||
    normalized === "image/jpg" ||
    normalized === "image/webp" ||
    normalized === "image/gif" ||
    normalized === "image/bmp"
  );
}

export function fromInspectedMedia(
  inspected: InspectedMediaAttachment
): ComposerMediaItem {
  const previewUrl =
    inspected.kind === "image" && inspected.previewBase64
      ? `data:${inspected.mimeType};base64,${inspected.previewBase64}`
      : null;

  return {
    id: nextMediaId(),
    kind: inspected.kind,
    name: inspected.name,
    mimeType: inspected.mimeType,
    sizeBytes: inspected.sizeBytes,
    path: inspected.path,
    dataBase64: null,
    previewUrl,
  };
}

export function toPromptMediaAttachment(
  item: ComposerMediaItem
): PromptMediaAttachment {
  if (item.path) {
    return {
      name: item.name,
      mimeType: item.mimeType,
      path: item.path,
      dataBase64: null,
    };
  }
  return {
    name: item.name,
    mimeType: item.mimeType,
    path: null,
    dataBase64: item.dataBase64,
  };
}

export function toTranscriptMediaItem(
  item: ComposerMediaItem
): TranscriptMediaItem {
  return {
    kind: item.kind,
    name: item.name,
    mimeType: item.mimeType,
    path: item.path,
    previewUrl: item.previewUrl,
  };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Falha ao ler arquivo como base64."));
      }
    };
    reader.onerror = () => {
      reject(new Error("Nao foi possivel ler o arquivo selecionado."));
    };
    reader.readAsDataURL(file);
  });
}

function extensionFromMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower === "image/png") return "png";
  if (lower === "image/jpeg" || lower === "image/jpg") return "jpg";
  if (lower === "image/webp") return "webp";
  if (lower === "image/gif") return "gif";
  if (lower === "image/bmp") return "bmp";
  return "bin";
}

export async function readBrowserFileAsMedia(
  file: File
): Promise<ComposerMediaItem> {
  const mimeType = file.type || "application/octet-stream";
  const isImage = isRasterImageMime(mimeType);
  const limit = isImage ? MAX_IMAGE_BYTES : MAX_FILE_BYTES;
  const label = file.name?.trim() || `clipboard-${nextMediaId()}.${extensionFromMime(mimeType)}`;

  if (file.size > limit) {
    const maxMb = isImage ? 10 : 20;
    throw new Error(
      `${label} excede o limite de ${maxMb} MB (${formatMediaSize(file.size)}).`
    );
  }

  const dataUrl = await readFileAsDataUrl(file);
  const commaIdx = dataUrl.indexOf(",");
  const rawBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

  return {
    id: nextMediaId(),
    kind: isImage ? "image" : "resource",
    name: label,
    mimeType,
    sizeBytes: file.size,
    path: null,
    dataBase64: rawBase64,
    previewUrl: isImage ? `data:${mimeType};base64,${rawBase64}` : null,
  };
}
