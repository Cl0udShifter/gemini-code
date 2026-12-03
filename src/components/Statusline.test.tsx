import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Statusline } from "./Statusline";
import type { ModelOption, SessionState } from "../lib/ipc";

declare global {
  interface Window {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  }
}

const SAMPLE_SESSION: SessionState = {
  sessionId: "sess-1",
  conversationId: "conv-1",
  workspacePath: "C:\\workspace",
  status: "idle",
  model: "gemini-4-neon-medium",
  effort: "medium",
  mode: "default",
  usage: {
    inputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    cacheReadTokens: 0,
    totalTokens: 0,
  },
};

describe("Statusline model and effort selector", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("hides duplicate effort suffix and EFFORT picker when models embed effort in label", async () => {
    const models: ModelOption[] = [
      { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)", supportsEffort: false },
      { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)", supportsEffort: false },
      { id: "gemini-4-neon-low", label: "Gemini 4 Neon (Low)", supportsEffort: false },
    ];

    await act(async () => {
      root.render(
        <Statusline
          session={SAMPLE_SESSION}
          models={models}
          preferredModel="gemini-4-neon-medium"
          lowestQuotaBucket={null}
          usageOpen={false}
          contextStatus={null}
          contextPopoverOpen={false}
          compacting={false}
          stderrCount={0}
          unreadStderrWarnings={0}
          stderrOpen={false}
          updateStatus={null}
          onCycleMode={vi.fn()}
          onUpdateModel={vi.fn()}
          onUpdateEffort={vi.fn()}
          onToggleUsage={vi.fn()}
          onToggleContextPopover={vi.fn()}
          onCompactSession={vi.fn()}
          onToggleStderr={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      );
    });

    const trigger = container.querySelector(
      'button[aria-label="Selecionar modelo e effort"]'
    ) as HTMLButtonElement | null;
    expect(trigger).toBeTruthy();
    expect(trigger?.textContent).toBe("Gemini 4 Neon (Medium)");
    expect(trigger?.textContent).not.toContain("(medium)");

    await act(async () => {
      trigger?.click();
    });

    expect(container.textContent).toContain("MODELO");
    expect(container.textContent).toContain("Gemini 4 Neon (High)");
    expect(container.textContent).not.toContain("EFFORT");
  });
});
