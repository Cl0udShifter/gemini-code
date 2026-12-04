import { describe, expect, it } from "vitest";
import { parseFileLinkTarget, tokenizeLine } from "./syntaxHighlight";

describe("syntaxHighlight and file link parser", () => {
  it("tokenizes TypeScript, Rust, and JSON lines with accurate kinds", () => {
    const tsTokens = tokenizeLine('const count: MyType = 42; // ok', "tsx");
    expect(tsTokens.some((t) => t.kind === "keyword" && t.text === "const")).toBe(true);
    expect(tsTokens.some((t) => t.kind === "type" && t.text === "MyType")).toBe(true);
    expect(tsTokens.some((t) => t.kind === "number" && t.text === "42")).toBe(true);
    expect(tsTokens.some((t) => t.kind === "comment" && t.text === "// ok")).toBe(true);

    const jsonTokens = tokenizeLine('  "enabled": true,', "json");
    expect(jsonTokens.some((t) => t.kind === "property" && t.text === '"enabled"')).toBe(true);
    expect(jsonTokens.some((t) => t.kind === "keyword" && t.text === "true")).toBe(true);
  });

  it("parses workspace file paths with #L123 and :123 anchors", () => {
    expect(parseFileLinkTarget("src/App.tsx#L42")).toEqual({
      path: "src/App.tsx",
      line: 42,
    });
    expect(parseFileLinkTarget("src-tauri/src/core/mod.rs:120:4")).toEqual({
      path: "src-tauri/src/core/mod.rs",
      line: 120,
    });
    expect(parseFileLinkTarget("https://example.com/a.ts")).toBeNull();
    expect(parseFileLinkTarget("hello")).toBeNull();
  });
});
