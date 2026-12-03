import { describe, expect, it } from "vitest";
import { describeError, normalizeUnknownError } from "./errors";
import type { ErrorCode } from "./ipc";

const ALL_ERROR_CODES: ErrorCode[] = [
  "AGY_NOT_FOUND",
  "AGY_NOT_AUTHENTICATED",
  "AGY_VERSION_UNSUPPORTED",
  "AGY_PROCESS_CRASHED",
  "AGY_TIMEOUT",
  "AGY_PROTOCOL_ERROR",
  "WORKSPACE_NOT_FOUND",
  "SESSION_NOT_FOUND",
  "TURN_ALREADY_RUNNING",
  "STORAGE_ERROR",
  "INVALID_INPUT",
];

describe("error contract helpers", () => {
  it("provides recovery guidance for every ErrorCode in docs/core-contract.md", () => {
    for (const code of ALL_ERROR_CODES) {
      const info = describeError({ code, message: "sample", details: null });
      expect(info.code).toBe(code);
      expect(info.title.length).toBeGreaterThan(3);
      expect(info.recoveryHint.length).toBeGreaterThan(5);
    }
  });

  it("normalizes ErrorPayload objects, JSON strings, and plain errors", () => {
    const direct = normalizeUnknownError({
      code: "WORKSPACE_NOT_FOUND",
      message: "Missing folder",
      details: "C:\\missing",
    });
    expect(direct.code).toBe("WORKSPACE_NOT_FOUND");
    expect(direct.details).toBe("C:\\missing");

    const fromJson = normalizeUnknownError(
      JSON.stringify({
        code: "AGY_TIMEOUT",
        message: "Timed out",
        details: null,
      })
    );
    expect(fromJson.code).toBe("AGY_TIMEOUT");

    const fromError = normalizeUnknownError(new Error("boom"));
    expect(fromError.code).toBe("AGY_PROTOCOL_ERROR");
    expect(fromError.message).toBe("boom");
  });
});
