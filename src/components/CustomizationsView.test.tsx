import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CustomizationsView } from "./CustomizationsView";

declare global {
  interface Window {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  }
}

describe("CustomizationsView", () => {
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

  it("loads skills, rules, and hooks, supports tab/scope switching, raw/render toggle, and opens workspace file", async () => {
    const onClose = vi.fn();
    const onOpenWorkspaceFile = vi.fn();

    await act(async () => {
      root.render(
        <CustomizationsView
          workspacePath={"C:\\workspace\\gemini-code"}
          onClose={onClose}
          onOpenWorkspaceFile={onOpenWorkspaceFile}
        />
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(container.textContent).toContain("Skills, Rules & Hooks");
    const tabs = Array.from(container.querySelectorAll('[role="tab"]')) as HTMLButtonElement[];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      expect.stringMatching(/^Skills \(\d+\)$/),
      expect.stringMatching(/^Rules \(\d+\)$/),
      expect.stringMatching(/^Hooks \(\d+\)$/),
    ]);

    // Toggle raw mode on selected Markdown skill
    const rawBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "raw"
    );
    expect(rawBtn).toBeTruthy();
    await act(async () => {
      rawBtn!.click();
    });
    expect(container.querySelector("table.tui-literal-code")).toBeTruthy();

    // Switch to Rules tab and open workspace rule in file pane
    await act(async () => {
      tabs[1].click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(container.textContent).toContain("AGENTS.md");

    const openFileBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Abrir no painel file"
    );
    expect(openFileBtn).toBeTruthy();
    await act(async () => {
      openFileBtn!.click();
    });
    expect(onOpenWorkspaceFile).toHaveBeenCalledWith("AGENTS.md");

    // Switch to Hooks tab and inspect structured event/handler summary
    await act(async () => {
      tabs[2].click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(container.querySelectorAll('[role="option"]').length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector("table.tui-literal-code")).toBeTruthy();
  });
});
