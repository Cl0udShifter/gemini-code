import { describe, expect, it } from "vitest";
import {
  applyMentionInsertion,
  findActiveMentionTrigger,
  removeMentionToken,
  stripMentionTrigger,
} from "./mentions";

describe("mentions parser helpers", () => {
  it("detects @ at start of text and after whitespace or opening punctuation", () => {
    expect(findActiveMentionTrigger("@", 1)).toEqual({
      start: 0,
      end: 1,
      query: "",
    });
    expect(findActiveMentionTrigger("revise @src/App", 15)).toEqual({
      start: 7,
      end: 15,
      query: "src/App",
    });
    expect(findActiveMentionTrigger("(@mcp:context", 13)).toEqual({
      start: 1,
      end: 13,
      query: "mcp:context",
    });
  });

  it("ignores email addresses and closed tokens after whitespace", () => {
    expect(findActiveMentionTrigger("user@example.com", 16)).toBeNull();
    expect(findActiveMentionTrigger("revise @src/App.tsx agora", 25)).toBeNull();
  });

  it("inserts candidate token with trailing space and computes caret position", () => {
    const res = applyMentionInsertion(
      "revise @src/Ap por favor",
      { start: 7, end: 14 },
      "@src/App.tsx"
    );
    expect(res).toEqual({
      nextText: "revise @src/App.tsx por favor",
      nextCaret: 19,
    });

    const atEnd = applyMentionInsertion(
      "revise @src",
      { start: 7, end: 11 },
      "@src/App.tsx"
    );
    expect(atEnd).toEqual({
      nextText: "revise @src/App.tsx ",
      nextCaret: 20,
    });
  });

  it("strips @query trigger cleanly when replaced by an atomic chip", () => {
    expect(stripMentionTrigger("@mcp:shadcn", { start: 0, end: 11 })).toEqual({
      nextText: "",
      nextCaret: 0,
    });
    expect(stripMentionTrigger("revise @mcp:sha", { start: 7, end: 15 })).toEqual({
      nextText: "revise ",
      nextCaret: 7,
    });
    expect(
      stripMentionTrigger("revise @mcp:sha agora", { start: 7, end: 15 })
    ).toEqual({
      nextText: "revise agora",
      nextCaret: 7,
    });
  });

  it("removes mention token cleanly when chip is dismissed", () => {
    expect(removeMentionToken("revise @src/App.tsx agora", "@src/App.tsx")).toBe(
      "revise agora"
    );
    expect(removeMentionToken("revise @src/App.tsx", "@src/App.tsx")).toBe("revise");
  });
});
