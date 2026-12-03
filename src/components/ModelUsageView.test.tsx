import { describe, expect, it } from "vitest";
import { cleanGroupDescription, formatBucketReset } from "./ModelUsageView";

describe("ModelUsageView formatting helpers", () => {
  it("strips verbose Models within this group prefix", () => {
    expect(
      cleanGroupDescription("Models within this group: Gemini 4 Neon, Gemini 4 Carbon")
    ).toBe("Gemini 4 Neon, Gemini 4 Carbon");
  });

  it("ignores Unix epoch sentinel resetTime and formats future resets concisely", () => {
    expect(formatBucketReset("1970-01-01T00:00:00Z")).toBeNull();
    expect(formatBucketReset(null)).toBeNull();

    const now = Date.parse("2026-12-03T15:00:00Z");
    const fourHoursFortyFive = new Date(now + (4 * 60 + 45) * 60_000).toISOString();
    expect(formatBucketReset(fourHoursFortyFive, now)?.relative).toBe("em 4h 45m");

    const fourDaysNineteen = new Date(now + (4 * 24 + 19) * 3_600_000).toISOString();
    expect(formatBucketReset(fourDaysNineteen, now)?.relative).toBe("em 4d 19h");
  });
});
