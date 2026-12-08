import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PermissionSandboxSection } from "./PermissionSandboxSection";

declare global {
  interface Window {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  }
}

function setInputValue(el: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value"
  );
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("PermissionSandboxSection", () => {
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

  it("loads global and workspace overview, edits mode/sandbox/rules, and updates effective summary on save", async () => {
    await act(async () => {
      root.render(
        <PermissionSandboxSection workspacePath={"C:\\workspace\\gemini-code"} />
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(container.textContent).toContain("Permissoes e Sandbox");
    const effective = container.querySelector('[data-effective-summary="true"]');
    expect(effective).toBeTruthy();
    expect(effective!.textContent).toContain("Deny > Ask > Allow");

    // Switch to Workspace tab
    const tabs = Array.from(container.querySelectorAll('[role="tab"]')) as HTMLButtonElement[];
    expect(tabs).toHaveLength(2);
    expect(tabs[1].disabled).toBe(false);
    await act(async () => {
      tabs[1].click();
    });

    // Change toolPermission to strict on workspace
    const modeSelect = container.querySelector("#perm-tool-mode") as HTMLSelectElement;
    expect(modeSelect).toBeTruthy();
    await act(async () => {
      modeSelect.value = "strict";
      modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // Add a new DENY rule
    const denyInput = container.querySelector(
      'input[aria-label="Adicionar regra em DENY"]'
    ) as HTMLInputElement;
    const denyAddBtn = container.querySelector(
      'button[aria-label="Confirmar regra em DENY"]'
    ) as HTMLButtonElement;

    await act(async () => {
      setInputValue(denyInput, "command(rm -rf)");
    });
    await act(async () => {
      denyAddBtn.click();
    });
    expect(container.textContent).toContain("command(rm -rf)");

    // Save workspace settings
    const saveBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Salvar Workspace"
    ) as HTMLButtonElement;
    expect(saveBtn).toBeTruthy();
    await act(async () => {
      saveBtn.click();
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(container.textContent).toContain("Permissoes do workspace gravadas.");
    expect(effective!.textContent).toContain("strict");
  });
});
