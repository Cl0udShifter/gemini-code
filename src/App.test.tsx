import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "./App";

declare global {
  interface Window {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  }
}

describe("App UI integration (Warm Charcoal TUI)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    window.history.replaceState(null, "", "/");
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("renders active session with Inline Ledger permission diff and resolves Allow once", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    expect(container.textContent).toContain("Refactor stderr auth classifier");
    expect(container.textContent).toContain("Allow once");
    expect(container.textContent).toContain("Deny");
    expect(container.textContent).toContain("src-tauri/src/agy/mod.rs");

    const allowBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Allow once")
    );
    expect(allowBtn).toBeTruthy();

    await act(async () => {
      allowBtn?.click();
      await new Promise((r) => setTimeout(r, 240));
    });

    expect(container.textContent).toContain("Aprovado uma vez (allow_once)");
  });

  it("renders HealthGate with recovery commands when AGY_NOT_AUTHENTICATED", async () => {
    window.history.replaceState(null, "", "/?preview=health-auth");

    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });

    expect(container.textContent).toContain("AGY_NOT_AUTHENTICATED");
    expect(container.textContent).toContain("agy acp --login");
    expect(container.textContent).toContain("Re-check health");
  });

  it("renders crash recovery error block when AGY_PROCESS_CRASHED occurs", async () => {
    window.history.replaceState(null, "", "/?preview=error-crash");

    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    expect(container.textContent).toContain("AGY_PROCESS_CRASHED");
    expect(container.textContent).toContain("Restart session");
    expect(container.textContent).toContain("Open stderr");
  });
});
