import { describe, expect, it } from "vitest";
import { buildSideBySideRows, parseUnifiedDiff } from "./diff";

describe("diff parser and side-by-side builder", () => {
  it("pairs contiguous deletions and additions side by side", () => {
    const hunks = [
      "@@ -10,4 +10,5 @@",
      " const a = 1;",
      "-const b = 2;",
      "+const b = 20;",
      "+const c = 30;",
      " return a + b;",
    ].join("\n");

    const parsed = parseUnifiedDiff(hunks);
    expect(parsed).toHaveLength(6);

    const rows = buildSideBySideRows(hunks);
    expect(rows).toEqual([
      { kind: "hunk", content: "@@ -10,4 +10,5 @@" },
      {
        kind: "pair",
        left: { kind: "ctx", lineNumber: "10", sign: " ", content: "const a = 1;" },
        right: { kind: "ctx", lineNumber: "10", sign: " ", content: "const a = 1;" },
      },
      {
        kind: "pair",
        left: { kind: "del", lineNumber: "11", sign: "-", content: "const b = 2;" },
        right: { kind: "add", lineNumber: "11", sign: "+", content: "const b = 20;" },
      },
      {
        kind: "pair",
        left: { kind: "empty", lineNumber: "", sign: "", content: "" },
        right: { kind: "add", lineNumber: "12", sign: "+", content: "const c = 30;" },
      },
      {
        kind: "pair",
        left: { kind: "ctx", lineNumber: "12", sign: " ", content: "return a + b;" },
        right: { kind: "ctx", lineNumber: "13", sign: " ", content: "return a + b;" },
      },
    ]);
  });

  it("falls back to modifiedText for newly created files without hunks", () => {
    const rows = buildSideBySideRows("", null, "line 1\nline 2\n");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      kind: "pair",
      left: { kind: "empty", lineNumber: "", sign: "", content: "" },
      right: { kind: "add", lineNumber: "1", sign: "+", content: "line 1" },
    });
    expect(rows[1]).toEqual({
      kind: "pair",
      left: { kind: "empty", lineNumber: "", sign: "", content: "" },
      right: { kind: "add", lineNumber: "2", sign: "+", content: "line 2" },
    });
  });

  it("falls back to originalText for deleted files without hunks", () => {
    const rows = buildSideBySideRows("", "old 1\nold 2\n", null);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      kind: "pair",
      left: { kind: "del", lineNumber: "1", sign: "-", content: "old 1" },
      right: { kind: "empty", lineNumber: "", sign: "", content: "" },
    });
  });
});
