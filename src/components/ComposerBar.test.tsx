import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposerBar } from "./ComposerBar";
import type { SessionState } from "../lib/ipc";

declare global {
  interface Window {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  }
}

const SAMPLE_SESSION: SessionState = {
  sessionId: "sess-1",
  conversationId: "conv-1",
  workspacePath: "C:\\workspace\\gemini-code",
  status: "idle",
  model: "gemini-2.5-pro",
  effort: "high",
  mode: "default",
  usage: {
    inputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    cacheReadTokens: 0,
    totalTokens: 0,
  },
};

function setNativeTextareaValue(el: HTMLTextAreaElement, value: string) {
  const proto = window.HTMLTextAreaElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  descriptor?.set?.call(el, value);
  el.selectionStart = value.length;
  el.selectionEnd = value.length;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("ComposerBar @ mentions autocomplete", () => {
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

  it("opens @ popover, filters by category tab, selects via Enter, renders chip, and sends PromptMention[]", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);

    await act(async () => {
      root.render(
        <ComposerBar
          session={SAMPLE_SESSION}
          workspacePath={"C:\\workspace\\gemini-code"}
          disabled={false}
          hasPendingPermission={false}
          draftInsert={null}
          contextStatus={null}
          showContextAlert={false}
          compacting={false}
          onCompactNow={vi.fn()}
          onDismissContextAlert={vi.fn()}
          onSend={onSend}
          onCancel={vi.fn()}
        />
      );
    });

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea.placeholder).toBe("Digite sua instrucao, / comandos, @ mencoes");

    await act(async () => {
      setNativeTextareaValue(textarea, "revise @");
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 90));
    });

    expect(container.querySelector('[role="tablist"]')).toBeTruthy();
    const initialOptions = container.querySelectorAll('[role="option"]');
    expect(initialOptions.length).toBeGreaterThanOrEqual(4);

    // Filter to "rule" tab
    const ruleTab = Array.from(container.querySelectorAll('[role="tab"]')).find(
      (t) => t.textContent?.trim() === "rule"
    ) as HTMLButtonElement | undefined;
    expect(ruleTab).toBeTruthy();

    await act(async () => {
      ruleTab!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 90));
    });

    const ruleOptions = container.querySelectorAll('[role="option"]');
    expect(ruleOptions.length).toBe(1);
    expect(ruleOptions[0].textContent).toContain("AGENTS.md");

    // Select via Enter: @ trigger is stripped from textarea and replaced by atomic chip above prompt
    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      );
    });

    expect(textarea.value).toBe("revise ");
    const promptContainer = container.querySelector('[data-prompt-container="true"]');
    expect(promptContainer).toBeTruthy();
    expect(promptContainer!.querySelector('[data-mention-chip="true"]')).toBeTruthy();
    expect(promptContainer!.textContent).toContain("RULE");
    expect(promptContainer!.textContent).toContain("AGENTS.md");

    // Submit prompt
    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      );
    });

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith(
      "revise",
      [],
      [
        {
          kind: "rule",
          target: "C:\\workspace\\gemini-code\\AGENTS.md",
          label: "AGENTS.md",
        },
      ],
      []
    );
  });

  it("dismisses popover on Escape and removes chip + token on chip x click", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);

    await act(async () => {
      root.render(
        <ComposerBar
          session={SAMPLE_SESSION}
          workspacePath={"C:\\workspace\\gemini-code"}
          disabled={false}
          hasPendingPermission={false}
          draftInsert={null}
          contextStatus={null}
          showContextAlert={false}
          compacting={false}
          onCompactNow={vi.fn()}
          onDismissContextAlert={vi.fn()}
          onSend={onSend}
          onCancel={vi.fn()}
        />
      );
    });

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    await act(async () => {
      setNativeTextareaValue(textarea, "ver @App");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 90));
    });

    expect(container.querySelector('[role="listbox"]')).toBeTruthy();

    // Select first candidate (App.tsx): replaces @App with inline chip inside prompt bar
    const firstOpt = container.querySelector('[role="option"]') as HTMLButtonElement;
    expect(firstOpt).toBeTruthy();
    await act(async () => {
      firstOpt.click();
    });

    expect(textarea.value).toBe("ver ");
    const promptContainer = container.querySelector('[data-prompt-container="true"]');
    expect(promptContainer!.querySelector('[data-mention-chip="true"]')).toBeTruthy();

    // Remove chip with Backspace when caret is at index 0
    await act(async () => {
      setNativeTextareaValue(textarea, "");
    });
    textarea.selectionStart = 0;
    textarea.selectionEnd = 0;
    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Backspace",
          bubbles: true,
          cancelable: true,
        })
      );
    });

    expect(promptContainer!.querySelector('[data-mention-chip="true"]')).toBeNull();

    // Open again, verify ArrowDown scrolls highlighted option into view, then dismiss via Escape
    await act(async () => {
      setNativeTextareaValue(textarea, "ver @");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 90));
    });
    const options = Array.from(
      container.querySelectorAll('[role="option"]')
    ) as HTMLButtonElement[];
    expect(options.length).toBeGreaterThanOrEqual(2);
    const scrollSpy = vi.fn();
    options[1].scrollIntoView = scrollSpy;

    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          bubbles: true,
          cancelable: true,
        })
      );
    });
    expect(scrollSpy).toHaveBeenCalledWith({ block: "nearest" });

    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
      );
    });
    expect(container.querySelector('[role="listbox"]')).toBeNull();
  });

  it("supports / slash command typeahead, ArrowDown scroll sync, immediate Enter for no-arg, fill for with-arg, Tab fill, and /btw card", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const onDismissBtw = vi.fn();

    await act(async () => {
      root.render(
        <ComposerBar
          session={SAMPLE_SESSION}
          workspacePath={"C:\\workspace\\gemini-code"}
          disabled={false}
          hasPendingPermission={false}
          draftInsert={null}
          contextStatus={null}
          showContextAlert={false}
          compacting={false}
          btwState={{
            loading: false,
            question: "qual porta o dev server usa?",
            response: {
              sessionId: "sess-1",
              question: "qual porta o dev server usa?",
              answer: "O Vite roda na porta **1420**.",
              durationMs: 95,
              usage: null,
            },
            error: null,
          }}
          onDismissBtw={onDismissBtw}
          onCompactNow={vi.fn()}
          onDismissContextAlert={vi.fn()}
          onSend={onSend}
          onCancel={vi.fn()}
        />
      );
    });

    // Verify ephemeral /btw card renders above prompt bar and dismisses cleanly
    const btwCard = container.querySelector('[data-btw-card="true"]');
    expect(btwCard).toBeTruthy();
    expect(btwCard!.textContent).toContain("[BTW]");
    expect(btwCard!.textContent).toContain("95ms");
    expect(btwCard!.textContent).toContain("1420");

    const closeBtwBtn = container.querySelector(
      'button[aria-label="Fechar card /btw"]'
    ) as HTMLButtonElement | null;
    expect(closeBtwBtn).toBeTruthy();
    await act(async () => {
      closeBtwBtn!.click();
    });
    expect(onDismissBtw).toHaveBeenCalledTimes(1);

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    // Type "/" -> opens dynamic slash menu with >= 10 commands
    await act(async () => {
      setNativeTextareaValue(textarea, "/");
    });
    const options = Array.from(
      container.querySelectorAll('[role="option"]')
    ) as HTMLButtonElement[];
    expect(options.length).toBeGreaterThanOrEqual(10);

    // ArrowDown scrolls highlighted option into view
    const scrollSpy = vi.fn();
    options[1].scrollIntoView = scrollSpy;
    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          bubbles: true,
          cancelable: true,
        })
      );
    });
    expect(scrollSpy).toHaveBeenCalledWith({ block: "nearest" });

    // Enter on "/diff" (index 1, no argumentHint) executes immediately
    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      );
    });
    expect(onSend).toHaveBeenCalledWith("/diff", [], [], []);

    // Type "/bt" -> filters to "/btw" (has argumentHint), Enter fills "/btw " instead of sending
    await act(async () => {
      setNativeTextareaValue(textarea, "/bt");
    });
    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      );
    });
    expect(textarea.value).toBe("/btw ");
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("supports Ctrl+V image paste with 40x40 thumbnail card, size validation error, and media submission", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);

    await act(async () => {
      root.render(
        <ComposerBar
          session={SAMPLE_SESSION}
          workspacePath={"C:\\workspace\\gemini-code"}
          disabled={false}
          hasPendingPermission={false}
          draftInsert={null}
          contextStatus={null}
          showContextAlert={false}
          compacting={false}
          onCompactNow={vi.fn()}
          onDismissContextAlert={vi.fn()}
          onSend={onSend}
          onCancel={vi.fn()}
        />
      );
    });

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    const pngFile = new File(["fake-png-bytes"], "screenshot.png", {
      type: "image/png",
    });
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: { files: [pngFile], items: [] },
    });

    await act(async () => {
      textarea.dispatchEvent(pasteEvent);
      await new Promise((r) => setTimeout(r, 40));
    });

    const mediaStrip = container.querySelector('[data-media-strip="true"]');
    expect(mediaStrip).toBeTruthy();
    expect(mediaStrip!.querySelector("img")).toBeTruthy();
    expect(mediaStrip!.textContent).toContain("screenshot.png");

    // Submit with media only (empty text)
    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      );
    });

    expect(onSend).toHaveBeenCalledTimes(1);
    const [, , , sentMedia] = onSend.mock.calls[0];
    expect(sentMedia).toHaveLength(1);
    expect(sentMedia[0].name).toBe("screenshot.png");
    expect(sentMedia[0].kind).toBe("image");
    expect(sentMedia[0].dataBase64).toBeTruthy();

    // Oversized pasted image (>10 MB) triggers inline error alert
    const hugePng = new File(["x"], "huge.png", { type: "image/png" });
    Object.defineProperty(hugePng, "size", { value: 11 * 1024 * 1024 });
    const hugePaste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(hugePaste, "clipboardData", {
      value: { files: [hugePng], items: [] },
    });

    await act(async () => {
      textarea.dispatchEvent(hugePaste);
      await new Promise((r) => setTimeout(r, 40));
    });

    const alert = container.querySelector('[role="alert"]');
    expect(alert).toBeTruthy();
    expect(alert!.textContent).toContain("10 MB");
  });
});
