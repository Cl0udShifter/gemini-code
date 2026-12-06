import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilesChangedPanel } from "./FilesChangedPanel";
import type { SessionFilesChangedEvent } from "../lib/ipc";

declare global {
  interface Window {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  }
}

const SAMPLE_EVENT: SessionFilesChangedEvent = {
  sessionId: "sess-1",
  totalAdditions: 12,
  totalDeletions: 3,
  files: [
    {
      path: "src/App.tsx",
      status: "modified",
      additions: 8,
      deletions: 3,
      hunks: [
        "@@ -1,3 +1,4 @@",
        " const a = 1;",
        "-const b = 2;",
        "+const b = 20;",
        "+const c = 30;",
      ].join("\n"),
      originalText: "const a = 1;\nconst b = 2;\n",
      modifiedText: "const a = 1;\nconst b = 20;\nconst c = 30;\n",
      editCount: 3,
      lastCallId: "call-3",
    },
    {
      path: "src/newFile.ts",
      status: "created",
      additions: 4,
      deletions: 0,
      hunks: "",
      originalText: null,
      modifiedText: "export const ok = true;\n",
      editCount: 1,
      lastCallId: "call-4",
    },
  ],
};

describe("FilesChangedPanel", () => {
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

  it("renders consolidated changed files, totals, edit count, and switches between unified and split", async () => {
    const onSelectPath = vi.fn();
    const onChangeDiffViewMode = vi.fn();
    const onOpenFile = vi.fn();

    await act(async () => {
      root.render(
        <FilesChangedPanel
          selectedPath="src/App.tsx"
          sessionFilesChanged={SAMPLE_EVENT}
          recentDiffs={{}}
          diffViewMode="unified"
          onSelectPath={onSelectPath}
          onChangeDiffViewMode={onChangeDiffViewMode}
          onOpenFile={onOpenFile}
        />
      );
    });

    expect(container.textContent).toContain("FILES CHANGED");
    expect(container.textContent).toContain("(2)");
    expect(container.textContent).toContain("+12");
    expect(container.textContent).toContain("-3");
    expect(container.textContent).toContain("3x");
    expect(container.querySelector('table[data-diff-mode="unified"]')).toBeTruthy();

    const splitBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "split"
    );
    expect(splitBtn).toBeTruthy();
    await act(async () => {
      splitBtn!.click();
    });
    expect(onChangeDiffViewMode).toHaveBeenCalledWith("side_by_side");

    await act(async () => {
      root.render(
        <FilesChangedPanel
          selectedPath="src/App.tsx"
          sessionFilesChanged={SAMPLE_EVENT}
          recentDiffs={{}}
          diffViewMode="side_by_side"
          onSelectPath={onSelectPath}
          onChangeDiffViewMode={onChangeDiffViewMode}
          onOpenFile={onOpenFile}
        />
      );
    });

    expect(container.querySelector('table[data-diff-mode="side_by_side"]')).toBeTruthy();

    const secondOption = Array.from(
      container.querySelectorAll('[role="option"]')
    ).find((el) => el.textContent?.includes("src/newFile.ts")) as
      | HTMLButtonElement
      | undefined;
    expect(secondOption).toBeTruthy();
    await act(async () => {
      secondOption!.click();
    });
    expect(onSelectPath).toHaveBeenCalledWith("src/newFile.ts");

    const openFileBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Abrir arquivo"
    );
    expect(openFileBtn).toBeTruthy();
    await act(async () => {
      openFileBtn!.click();
    });
    expect(onOpenFile).toHaveBeenCalledWith("src/App.tsx");
  });

  it("collapses and expands the changed-files list", async () => {
    await act(async () => {
      root.render(
        <FilesChangedPanel
          selectedPath="src/App.tsx"
          sessionFilesChanged={SAMPLE_EVENT}
          recentDiffs={{}}
          diffViewMode="unified"
          onSelectPath={vi.fn()}
          onChangeDiffViewMode={vi.fn()}
        />
      );
    });

    expect(container.querySelector('[role="listbox"]')).toBeTruthy();
    const toggleBtn = container.querySelector(
      'button[aria-label="Recolher lista de arquivos alterados"]'
    ) as HTMLButtonElement | null;
    expect(toggleBtn).toBeTruthy();
    await act(async () => {
      toggleBtn!.click();
    });
    expect(container.querySelector('[role="listbox"]')).toBeNull();

    const expandBtn = container.querySelector(
      'button[aria-label="Expandir lista de arquivos alterados"]'
    ) as HTMLButtonElement | null;
    expect(expandBtn).toBeTruthy();
    await act(async () => {
      expandBtn!.click();
    });
    expect(container.querySelector('[role="listbox"]')).toBeTruthy();
  });

  it("renders empty state when no files were changed", async () => {
    await act(async () => {
      root.render(
        <FilesChangedPanel
          selectedPath=""
          sessionFilesChanged={{
            sessionId: "sess-empty",
            files: [],
            totalAdditions: 0,
            totalDeletions: 0,
          }}
          recentDiffs={{}}
          diffViewMode="unified"
          onSelectPath={vi.fn()}
          onChangeDiffViewMode={vi.fn()}
        />
      );
    });

    expect(container.textContent).toContain("Nenhum arquivo alterado nesta sessao.");
  });
});
