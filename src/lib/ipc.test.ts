import { describe, expect, it } from "vitest";
import { formatAgySummary, type AgyHealthStatus } from "./ipc";

describe("formatAgySummary", () => {
  it("reports missing binary", () => {
    const status: AgyHealthStatus = {
      found: false,
      binaryPath: null,
      version: null,
      acpSupported: false,
      authenticated: false,
      errorCode: "AGY_NOT_FOUND",
      errorMessage: "agy not found on PATH",
    };
    expect(formatAgySummary(status)).toBe("agy binary not found");
  });

  it("reports ready binary with version", () => {
    const status: AgyHealthStatus = {
      found: true,
      binaryPath: "C:\\Program Files\\Antigravity\\agy.exe",
      version: "1.5.14",
      acpSupported: true,
      authenticated: true,
      errorCode: null,
      errorMessage: null,
    };
    expect(formatAgySummary(status)).toBe("agy 1.5.14 (ready)");
  });
});
