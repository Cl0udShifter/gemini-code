import type {
  LayoutPreset,
  MultiPaneLayout,
  PaneContent,
  PaneDescriptor,
} from "../lib/ipc";

export const LAYOUT_PRESETS: LayoutPreset[] = ["1x1", "2x1", "3x1", "2x2"];

export function presetCapacity(preset: LayoutPreset): number {
  switch (preset) {
    case "1x1":
      return 1;
    case "2x1":
      return 2;
    case "3x1":
      return 3;
    case "2x2":
      return 4;
  }
}

export function presetCols(preset: LayoutPreset): number {
  switch (preset) {
    case "1x1":
      return 1;
    case "2x1":
      return 2;
    case "3x1":
      return 3;
    case "2x2":
      return 2;
  }
}

export function presetRows(preset: LayoutPreset): number {
  return preset === "2x2" ? 2 : 1;
}

export function defaultRatios(count: number): number[] {
  if (count <= 1) return [1];
  const each = 1 / count;
  return Array.from({ length: count }, () => each);
}

export function presetForCount(count: number): LayoutPreset {
  if (count <= 1) return "1x1";
  if (count === 2) return "2x1";
  if (count === 3) return "3x1";
  return "2x2";
}

function nextUniquePaneId(panes: PaneDescriptor[]): string {
  const used = new Set(panes.map((p) => p.id));
  for (let i = 1; i <= 16; i += 1) {
    const candidate = `pane-${i}`;
    if (!used.has(candidate)) return candidate;
  }
  return `pane-${Date.now()}`;
}

export function createDefaultLayout(workspacePath: string | null = null): MultiPaneLayout {
  return {
    preset: "1x1",
    activePaneId: "pane-1",
    panes: [
      {
        id: "pane-1",
        content: {
          kind: "chat",
          workspacePath,
          conversationId: null,
        },
      },
    ],
    colRatios: [1],
    rowRatios: [1],
  };
}

export function applyLayoutPreset(
  layout: MultiPaneLayout,
  preset: LayoutPreset,
  defaultWorkspacePath: string | null
): MultiPaneLayout {
  const cap = presetCapacity(preset);
  let nextPanes = [...layout.panes];

  if (nextPanes.length > cap) {
    // Keep active pane first if it would be truncated
    const activeIdx = nextPanes.findIndex((p) => p.id === layout.activePaneId);
    if (activeIdx >= cap) {
      const [active] = nextPanes.splice(activeIdx, 1);
      nextPanes = [active, ...nextPanes.slice(0, cap - 1)];
    } else {
      nextPanes = nextPanes.slice(0, cap);
    }
  } else {
    while (nextPanes.length < cap) {
      nextPanes.push({
        id: nextUniquePaneId(nextPanes),
        content: {
          kind: "chat",
          workspacePath: defaultWorkspacePath,
          conversationId: null,
        },
      });
    }
  }

  const cols = presetCols(preset);
  const rows = presetRows(preset);
  const colRatios =
    layout.colRatios.length === cols ? [...layout.colRatios] : defaultRatios(cols);
  const rowRatios =
    layout.rowRatios.length === rows ? [...layout.rowRatios] : defaultRatios(rows);

  const activePaneId = nextPanes.some((p) => p.id === layout.activePaneId)
    ? layout.activePaneId
    : nextPanes[0].id;

  return {
    preset,
    activePaneId,
    panes: nextPanes,
    colRatios,
    rowRatios,
  };
}

export function splitPaneWithContent(
  layout: MultiPaneLayout,
  content: PaneContent
): { layout: MultiPaneLayout; targetPaneId: string } {
  if (layout.panes.length < 4) {
    const newId = nextUniquePaneId(layout.panes);
    const nextPanes = [...layout.panes, { id: newId, content }];
    const nextPreset = presetForCount(nextPanes.length);
    const cols = presetCols(nextPreset);
    const rows = presetRows(nextPreset);
    return {
      targetPaneId: newId,
      layout: {
        preset: nextPreset,
        activePaneId: newId,
        panes: nextPanes,
        colRatios:
          layout.colRatios.length === cols
            ? [...layout.colRatios]
            : defaultRatios(cols),
        rowRatios:
          layout.rowRatios.length === rows
            ? [...layout.rowRatios]
            : defaultRatios(rows),
      },
    };
  }

  // Already at max capacity (2x2): reuse the last non-active pane
  const reuseIdx =
    layout.panes[layout.panes.length - 1].id === layout.activePaneId
      ? layout.panes.length - 2
      : layout.panes.length - 1;
  const targetPaneId = layout.panes[reuseIdx].id;
  const nextPanes = layout.panes.map((p, idx) =>
    idx === reuseIdx ? { ...p, content } : p
  );
  return {
    targetPaneId,
    layout: {
      ...layout,
      activePaneId: targetPaneId,
      panes: nextPanes,
    },
  };
}

export function closePaneById(
  layout: MultiPaneLayout,
  paneId: string
): MultiPaneLayout {
  if (layout.panes.length <= 1) return layout;
  const remaining = layout.panes.filter((p) => p.id !== paneId);
  if (remaining.length === layout.panes.length || remaining.length === 0) {
    return layout;
  }
  const nextPreset = presetForCount(remaining.length);
  const cols = presetCols(nextPreset);
  const rows = presetRows(nextPreset);
  const activePaneId = remaining.some((p) => p.id === layout.activePaneId)
    ? layout.activePaneId
    : remaining[0].id;
  return {
    preset: nextPreset,
    activePaneId,
    panes: remaining,
    colRatios:
      layout.colRatios.length === cols ? [...layout.colRatios] : defaultRatios(cols),
    rowRatios:
      layout.rowRatios.length === rows ? [...layout.rowRatios] : defaultRatios(rows),
  };
}

export function updatePaneContentById(
  layout: MultiPaneLayout,
  paneId: string,
  content: PaneContent
): MultiPaneLayout {
  return {
    ...layout,
    panes: layout.panes.map((p) => (p.id === paneId ? { ...p, content } : p)),
  };
}

export function resizeSplitRatio(
  ratios: number[],
  dividerIndex: number,
  deltaFraction: number,
  minRatio = 0.15
): number[] {
  if (dividerIndex < 0 || dividerIndex + 1 >= ratios.length) return ratios;
  const next = [...ratios];
  const pairTotal = next[dividerIndex] + next[dividerIndex + 1];
  const maxLeft = Math.max(minRatio, pairTotal - minRatio);
  const clampedLeft = Math.min(maxLeft, Math.max(minRatio, next[dividerIndex] + deltaFraction));
  next[dividerIndex] = clampedLeft;
  next[dividerIndex + 1] = pairTotal - clampedLeft;
  const sum = next.reduce((acc, v) => acc + v, 0);
  return sum > 0 ? next.map((v) => v / sum) : defaultRatios(ratios.length);
}
