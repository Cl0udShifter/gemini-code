import { describe, expect, it } from "vitest";
import {
  appendUserEntry,
  applyPermissionRequest,
  applySessionError,
  applyTextDelta,
  applyToolUpdate,
  applyTurnComplete,
  findPendingPermission,
  hydrateHistoryItems,
  resolvePermissionEntry,
  type TranscriptEntry,
} from "./transcript";

describe("transcript state reducer", () => {
  it("accumulates streaming thinking and assistant deltas per turn", () => {
    let entries: TranscriptEntry[] = [];
    entries = appendUserEntry(entries, "Fix parser", ["src/a.rs"]);
    entries = applyTextDelta(entries, {
      sessionId: "s1",
      turnId: "t1",
      delta: "Step 1. ",
      isThinking: true,
    });
    entries = applyTextDelta(entries, {
      sessionId: "s1",
      turnId: "t1",
      delta: "Step 2.",
      isThinking: true,
    });
    entries = applyTextDelta(entries, {
      sessionId: "s1",
      turnId: "t1",
      delta: "Done",
      isThinking: false,
    });

    expect(entries).toHaveLength(3);
    expect(entries[1]).toMatchObject({ kind: "thinking", text: "Step 1. Step 2.", streaming: true });
    expect(entries[2]).toMatchObject({ kind: "assistant", text: "Done", streaming: true });

    entries = applyTurnComplete(entries, {
      sessionId: "s1",
      turnId: "t1",
      status: "success",
      durationMs: 300,
    });
    expect(entries[1]).toMatchObject({ kind: "thinking", streaming: false });
    expect(entries[2]).toMatchObject({ kind: "assistant", streaming: false });
  });

  it("upserts tool calls and tracks inline permission requests", () => {
    let entries: TranscriptEntry[] = [];
    entries = applyToolUpdate(entries, {
      sessionId: "s1",
      turnId: "t1",
      tool: {
        callId: "c1",
        name: "read_file",
        status: "running",
        parameters: { path: "a.rs" },
        output: null,
        diff: null,
        error: null,
        durationMs: null,
      },
    });
    entries = applyToolUpdate(entries, {
      sessionId: "s1",
      turnId: "t1",
      tool: {
        callId: "c1",
        name: "read_file",
        status: "done",
        parameters: { path: "a.rs" },
        output: "ok",
        diff: null,
        error: null,
        durationMs: 25,
      },
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: "tool",
      tool: { callId: "c1", status: "done", durationMs: 25 },
    });

    entries = applyPermissionRequest(entries, {
      requestId: "req-1",
      sessionId: "s1",
      toolName: "edit_file",
      summary: "Edit a.rs",
      parameters: {},
      diff: null,
    });
    expect(findPendingPermission(entries)?.requestId).toBe("req-1");

    entries = resolvePermissionEntry(entries, "req-1", "allow_once");
    expect(findPendingPermission(entries)).toBeNull();
  });

  it("marks running tools failed when AGY_PROCESS_CRASHED occurs and records cancelled turns", () => {
    let entries: TranscriptEntry[] = [];
    entries = applyToolUpdate(entries, {
      sessionId: "s1",
      turnId: "t1",
      tool: {
        callId: "c2",
        name: "run_command",
        status: "running",
        parameters: { command: "cargo test" },
        output: null,
        diff: null,
        error: null,
        durationMs: null,
      },
    });

    entries = applySessionError(entries, {
      code: "AGY_PROCESS_CRASHED",
      message: "process exited",
      details: "exit 1",
    });

    expect(entries[0]).toMatchObject({
      kind: "tool",
      tool: { callId: "c2", status: "error" },
    });
    expect(entries[1]).toMatchObject({
      kind: "error",
      error: { code: "AGY_PROCESS_CRASHED" },
    });

    entries = applyTurnComplete(entries, {
      sessionId: "s1",
      turnId: "t2",
      status: "cancelled",
      durationMs: 50,
    });
    expect(entries[entries.length - 1]).toMatchObject({
      kind: "notice",
      tone: "warning",
    });
  });

  it("hydrates HistoryItem[] with collapsed restored tool flag and trailing divider", () => {
    expect(hydrateHistoryItems([])).toEqual([]);

    const entries = hydrateHistoryItems([
      { kind: "user", text: "Revise o parser" },
      { kind: "thinking", text: "Lendo protocol.rs" },
      {
        kind: "tool",
        tool: {
          callId: "hist-call-1",
          name: "edit_file",
          status: "done",
          parameters: { path: "src-tauri/src/agy/protocol.rs" },
          output: "updated",
          diff: { path: "src-tauri/src/agy/protocol.rs", hunks: "+ok", additions: 1, deletions: 0 },
          error: null,
          durationMs: 42,
        },
      },
      { kind: "assistant", text: "Parser atualizado." },
    ]);

    expect(entries).toHaveLength(5);
    expect(entries[0]).toMatchObject({ kind: "user", text: "Revise o parser" });
    expect(entries[1]).toMatchObject({ kind: "thinking", text: "Lendo protocol.rs", streaming: false });
    expect(entries[2]).toMatchObject({ kind: "tool", restored: true, tool: { callId: "hist-call-1" } });
    expect(entries[3]).toMatchObject({ kind: "assistant", text: "Parser atualizado.", streaming: false });
    expect(entries[4]).toMatchObject({ kind: "divider", label: "historico restaurado · 4 itens" });
  });
});
