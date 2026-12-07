import pkg from "../../package.json";
import type { UpdateStatus } from "./ipc";

export const APP_VERSION: string = pkg.version;

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ !== "undefined"
  );
}

export async function pickFolderDialog(title: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    directory: true,
    multiple: false,
    title,
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickBinaryDialog(title: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    directory: false,
    multiple: false,
    title,
    filters: [
      { name: "Executables", extensions: ["exe", "cmd", "bat"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickAttachmentFilesDialog(): Promise<string[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    directory: false,
    multiple: true,
    title: "Anexar arquivos ao prompt",
  });
  if (Array.isArray(selected)) {
    return selected.filter((item): item is string => typeof item === "string");
  }
  return typeof selected === "string" ? [selected] : [];
}

export async function pickTextFileDialog(title: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    directory: false,
    multiple: false,
    title,
  });
  return typeof selected === "string" ? selected : null;
}

export async function checkForAppUpdate(): Promise<UpdateStatus> {
  if (!isTauriRuntime()) {
    return {
      available: false,
      currentVersion: APP_VERSION,
      latestVersion: null,
      releaseNotes: null,
      publishedAt: null,
    };
  }

  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      return {
        available: false,
        currentVersion: APP_VERSION,
        latestVersion: null,
        releaseNotes: null,
        publishedAt: null,
      };
    }
    return {
      available: true,
      currentVersion: update.currentVersion || APP_VERSION,
      latestVersion: update.version,
      releaseNotes: update.body ?? null,
      publishedAt: update.date ?? null,
    };
  } catch {
    return {
      available: false,
      currentVersion: APP_VERSION,
      latestVersion: null,
      releaseNotes: null,
      publishedAt: null,
    };
  }
}

export async function installAvailableUpdate(): Promise<boolean> {
  if (!isTauriRuntime()) {
    return false;
  }
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) return false;
  await update.downloadAndInstall();
  return true;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export async function subscribeNativeFileDrop(handlers: {
  onEnter?: () => void;
  onLeave?: () => void;
  onDrop: (paths: string[]) => void;
}): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => undefined;
  }
  try {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    const unlisten = await getCurrentWebview().onDragDropEvent((event) => {
      const payload = event.payload;
      if (payload.type === "enter" || payload.type === "over") {
        handlers.onEnter?.();
      } else if (payload.type === "leave") {
        handlers.onLeave?.();
      } else if (payload.type === "drop") {
        handlers.onLeave?.();
        if (payload.paths && payload.paths.length > 0) {
          handlers.onDrop(payload.paths);
        }
      }
    });
    return unlisten;
  } catch {
    return () => undefined;
  }
}
