import { invoke } from "@tauri-apps/api/core";

export interface AgyHealthStatus {
  found: boolean;
  binaryPath: string | null;
  version: string | null;
  acpSupported: boolean;
  authenticated: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}

export async function checkAgyHealth(
  overridePath?: string | null
): Promise<AgyHealthStatus> {
  return invoke<AgyHealthStatus>("check_agy_health", {
    overridePath: overridePath ?? null,
  });
}

export function formatAgySummary(status: AgyHealthStatus): string {
  if (!status.found) {
    return "agy binary not found";
  }
  const version = status.version ?? "unknown version";
  return status.authenticated
    ? `agy ${version} (ready)`
    : `agy ${version} (auth required)`;
}
