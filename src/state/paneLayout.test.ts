import { describe, expect, it } from "vitest";
import {
  applyLayoutPreset,
  closePaneById,
  createDefaultLayout,
  resizeSplitRatio,
  splitPaneWithContent,
} from "./paneLayout";

describe("paneLayout pure state helpers", () => {
  it("expands and shrinks presets while preserving active pane", () => {
    let layout = createDefaultLayout("C:\\ws");
    expect(layout.preset).toBe("1x1");
    expect(layout.panes).toHaveLength(1);

    layout = applyLayoutPreset(layout, "3x1", "C:\\ws");
    expect(layout.preset).toBe("3x1");
    expect(layout.panes).toHaveLength(3);
    expect(layout.colRatios).toHaveLength(3);

    layout = { ...layout, activePaneId: layout.panes[2].id };
    layout = applyLayoutPreset(layout, "2x1", "C:\\ws");
    expect(layout.panes).toHaveLength(2);
    expect(layout.panes.some((p) => p.id === layout.activePaneId)).toBe(true);
  });

  it("splits panes up to 2x2 and collapses cleanly on close", () => {
    let layout = createDefaultLayout("C:\\ws");
    const s1 = splitPaneWithContent(layout, {
      kind: "diff",
      workspacePath: "C:\\ws",
      filePath: "src/App.tsx",
      title: "App diff",
    });
    layout = s1.layout;
    expect(layout.preset).toBe("2x1");
    expect(layout.activePaneId).toBe(s1.targetPaneId);
    expect(layout.panes[1].content.kind).toBe("diff");

    layout = splitPaneWithContent(layout, {
      kind: "file",
      workspacePath: "C:\\ws",
      filePath: "README.md",
      line: null,
    }).layout;
    expect(layout.preset).toBe("3x1");

    layout = splitPaneWithContent(layout, {
      kind: "preview",
      workspacePath: "C:\\ws",
      filePath: "DESIGN.md",
      title: "Design",
    }).layout;
    expect(layout.preset).toBe("2x2");
    expect(layout.panes).toHaveLength(4);

    layout = closePaneById(layout, layout.activePaneId);
    expect(layout.preset).toBe("3x1");
    expect(layout.panes).toHaveLength(3);
  });

  it("clamps divider resize ratios to min 15% and preserves sum 1.0", () => {
    const resized = resizeSplitRatio([0.5, 0.5], 0, 0.45, 0.15);
    expect(resized[0]).toBeCloseTo(0.85, 5);
    expect(resized[1]).toBeCloseTo(0.15, 5);
    expect(resized[0] + resized[1]).toBeCloseTo(1.0, 5);
  });
});
