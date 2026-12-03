import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "./diff";

describe("parseUnifiedDiff", () => {
  it("parses hunks, additions, deletions, and line numbers", () => {
    const raw = [
      "--- a/src/foo.rs",
      "+++ b/src/foo.rs",
      "@@ -10,4 +10,5 @@",
      " fn main() {",
      "-    println!(\"old\");",
      "+    println!(\"new\");",
      "+    println!(\"extra\");",
      " }",
    ].join("\r\n");

    const lines = parseUnifiedDiff(raw);
    expect(lines).toHaveLength(6);
    expect(lines[0]).toMatchObject({ kind: "hunk", sign: "@@" });
    expect(lines[1]).toMatchObject({ kind: "ctx", oldLine: "10", newLine: "10", content: "fn main() {" });
    expect(lines[2]).toMatchObject({ kind: "del", oldLine: "11", newLine: "", sign: "-" });
    expect(lines[3]).toMatchObject({ kind: "add", oldLine: "", newLine: "11", sign: "+" });
    expect(lines[4]).toMatchObject({ kind: "add", oldLine: "", newLine: "12", sign: "+" });
    expect(lines[5]).toMatchObject({ kind: "ctx", oldLine: "12", newLine: "13", content: "}" });
  });

  it("handles empty input cleanly", () => {
    expect(parseUnifiedDiff("")).toEqual([]);
  });
});
