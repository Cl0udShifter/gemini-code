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

  it("allows renaming and deleting a session from the sidebar", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    const renameBtn = container.querySelector(
      'button[aria-label="Renomear sessao Fix SQLite token cache migration"]'
    ) as HTMLButtonElement | null;
    expect(renameBtn).toBeTruthy();

    await act(async () => {
      renameBtn?.click();
    });

    const input = container.querySelector(
      'input[aria-label="Novo nome da sessao"]'
    ) as HTMLInputElement | null;
    expect(input).toBeTruthy();

    await act(async () => {
      if (input) {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value"
        )?.set;
        setter?.call(input, "Sessao renomeada");
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      }
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(container.textContent).toContain("Sessao renomeada");

    const deleteBtn = container.querySelector(
      'button[aria-label="Deletar sessao Sessao renomeada"]'
    ) as HTMLButtonElement | null;
    expect(deleteBtn).toBeTruthy();

    await act(async () => {
      deleteBtn?.click();
    });

    const confirmBtn = container.querySelector(
      'button[aria-label="Confirmar exclusao de Sessao renomeada"]'
    ) as HTMLButtonElement | null;
    expect(confirmBtn).toBeTruthy();

    await act(async () => {
      confirmBtn?.click();
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(container.textContent).not.toContain("Sessao renomeada");
  });

  it("navigates MCP, Plugins, Agents (insert into composer), CLI Settings, and Pin session", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    const pinBtn = container.querySelector(
      'button[aria-label*="Desafixar sessao"], button[aria-label*="Fixar sessao"]'
    ) as HTMLButtonElement | null;
    expect(pinBtn).toBeTruthy();
    await act(async () => {
      pinBtn?.click();
      await new Promise((r) => setTimeout(r, 40));
    });

    const mcpBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("MCP Servers")
    );
    expect(mcpBtn).toBeTruthy();
    await act(async () => {
      mcpBtn?.click();
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(container.textContent).toContain("MCP Servers · agy mcp");
    expect(container.textContent).toContain("context7");

    const disableBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Disable"
    );
    await act(async () => {
      disableBtn?.click();
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(container.textContent).toContain("Alteracao salva no agy");

    const pluginsBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Plugins")
    );
    await act(async () => {
      pluginsBtn?.click();
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(container.textContent).toContain("web-design-craft");

    const agentsBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Custom Agents")
    );
    await act(async () => {
      agentsBtn?.click();
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(container.textContent).toContain("Rust Core Auditor");

    const insertBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Inserir no composer")
    );
    await act(async () => {
      insertBtn?.click();
      await new Promise((r) => setTimeout(r, 60));
    });
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(textarea?.value).toContain("@rust-auditor ");

    const cfgBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "[cfg]"
    );
    await act(async () => {
      cfgBtn?.click();
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(container.textContent).toContain("CLI Settings");
    expect(container.textContent).not.toContain("CLI Settings (agy)");
    const cliLabels = Array.from(container.querySelectorAll("label"));
    expect(cliLabels.some((l) => l.textContent?.includes("defaultEffort"))).toBe(false);
    const defaultModelLabel = cliLabels.find((l) =>
      l.textContent?.includes("defaultModel")
    );
    expect(defaultModelLabel?.querySelector("select")).toBeTruthy();
    expect(container.textContent).toContain("trustedWorkspaces");
  });

  it("clears focus from Extensions sidebar button when exiting with Escape", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    const pluginsBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Plugins")
    ) as HTMLButtonElement | undefined;
    expect(pluginsBtn).toBeTruthy();

    await act(async () => {
      pluginsBtn?.focus();
      pluginsBtn?.click();
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(document.activeElement).toBe(pluginsBtn);
    expect(container.textContent).toContain("Plugins · agy plugin");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(document.activeElement).not.toBe(pluginsBtn);
    expect(container.textContent).not.toContain("Plugins · agy plugin");
  });

  it("never renders default-model and persists user-selected model across app restarts", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    expect(container.textContent).not.toContain("default-model");

    const modelTrigger = container.querySelector(
      'button[aria-label="Selecionar modelo e effort"]'
    ) as HTMLButtonElement | null;
    expect(modelTrigger).toBeTruthy();

    await act(async () => {
      modelTrigger?.click();
    });

    const flashOption = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Gemini 2.5 Flash")
    );
    expect(flashOption).toBeTruthy();

    await act(async () => {
      flashOption?.click();
      await new Promise((r) => setTimeout(r, 60));
    });

    expect(modelTrigger?.textContent).toContain("Gemini 2.5 Flash");

    // Simulate closing and reopening the app
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    const reopenedTrigger = container.querySelector(
      'button[aria-label="Selecionar modelo e effort"]'
    );
    expect(reopenedTrigger?.textContent).toContain("Gemini 2.5 Flash");
    expect(container.textContent).not.toContain("default-model");
  });

  it("opens Model Usage panel from Statusline and displays 5h/weekly quotas and local ledger", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    const usageTrigger = container.querySelector(
      'button[aria-label="Abrir painel de Model Usage"]'
    ) as HTMLButtonElement | null;
    expect(usageTrigger).toBeTruthy();

    await act(async () => {
      usageTrigger?.click();
      await new Promise((r) => setTimeout(r, 80));
    });

    expect(container.textContent).toContain("Model Usage · agy usage");
    expect(container.textContent).toContain("Gemini Models");
    expect(container.textContent).toContain("66%");
    expect(container.textContent).toContain("22%");
    expect(container.textContent).toContain("Claude and GPT models");
    expect(container.textContent).toContain("20,320");

    const weeklyTab = Array.from(container.querySelectorAll('button[role="tab"]')).find(
      (b) => b.textContent?.includes("Semanal")
    ) as HTMLButtonElement | undefined;
    expect(weeklyTab).toBeTruthy();

    await act(async () => {
      weeklyTab?.click();
    });

    expect(container.textContent).toContain("95,700");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(container.textContent).not.toContain("Model Usage · agy usage");
  });

  it("persists restart notice across navigation and clears it when toggle is reverted", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    const openMcp = () =>
      Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("MCP Servers")
      ) as HTMLButtonElement | undefined;

    await act(async () => {
      openMcp()?.click();
      await new Promise((r) => setTimeout(r, 80));
    });
    expect(container.textContent).toContain("MCP Servers · agy mcp");
    expect(container.textContent).not.toContain("Alteracao salva no agy.");

    // 1. Toggle first MCP server -> notice appears
    const toggleBtn = () =>
      Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent === "Enable" || b.textContent === "Disable"
      ) as HTMLButtonElement | undefined;
    expect(toggleBtn()).toBeTruthy();

    await act(async () => {
      toggleBtn()?.click();
      await new Promise((r) => setTimeout(r, 180));
    });
    expect(container.textContent).toContain("Alteracao salva no agy.");

    // 2. Navigate away to session view and come back -> notice MUST persist
    const backBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Voltar")
    ) as HTMLButtonElement | undefined;
    await act(async () => {
      backBtn?.click();
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(container.textContent).not.toContain("MCP Servers · agy mcp");

    await act(async () => {
      openMcp()?.click();
      await new Promise((r) => setTimeout(r, 120));
    });
    expect(container.textContent).toContain("Alteracao salva no agy.");

    // 3. Toggle the same MCP server back to original state -> notice disappears
    await act(async () => {
      toggleBtn()?.click();
      await new Promise((r) => setTimeout(r, 180));
    });
    expect(container.textContent).not.toContain("Alteracao salva no agy.");
  });

  it("renders context indicator in Statusline, opens Context Popover on click and via /context", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    const ctxTrigger = container.querySelector(
      'button[aria-label="Abrir detalhes da janela de contexto"]'
    ) as HTMLButtonElement | null;
    expect(ctxTrigger).toBeTruthy();
    expect(ctxTrigger?.textContent).toContain("ctx");

    await act(async () => {
      ctxTrigger?.click();
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(container.textContent).toContain("CONTEXT WINDOW");
    expect(container.textContent).toContain("Compactar (/compact)");

    // Pressing Escape closes the popover
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(container.textContent).not.toContain("CONTEXT WINDOW");

    // Typing /context and submitting opens the popover again
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(textarea).toBeTruthy();

    await act(async () => {
      if (textarea) {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value"
        )?.set;
        setter?.call(textarea, "/context");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });

    const sendBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Send")
    ) as HTMLButtonElement | undefined;
    expect(sendBtn).toBeTruthy();

    await act(async () => {
      sendBtn?.click();
      await new Promise((r) => setTimeout(r, 60));
    });

    expect(container.textContent).toContain("CONTEXT WINDOW");
  });

  it("shows compaction alert strip on warning context, supports dismiss and 1-click Compactar agora", async () => {
    window.history.replaceState(null, "", "/?preview=context-warning");

    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 140));
    });

    expect(container.textContent).toContain("[CTX ALTO]");
    expect(container.textContent).toContain("82%");
    expect(container.textContent).toContain("Compactar agora");

    // Clicking Compactar agora triggers /compact and appends entry
    const compactBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Compactar agora")
    ) as HTMLButtonElement | undefined;
    expect(compactBtn).toBeTruthy();

    await act(async () => {
      compactBtn?.click();
      await new Promise((r) => setTimeout(r, 120));
    });

    expect(container.textContent).toContain("/compact");

    // Reload warning preview to verify dismiss button [x]
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    window.history.replaceState(null, "", "/?preview=context-warning");
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 140));
    });

    expect(container.textContent).toContain("[CTX ALTO]");
    const dismissBtn = container.querySelector(
      'button[aria-label="Dispensar alerta de contexto"]'
    ) as HTMLButtonElement | null;
    expect(dismissBtn).toBeTruthy();

    await act(async () => {
      dismissBtn?.click();
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(container.textContent).not.toContain("[CTX ALTO]");
  });

  it("restores past session history with collapsed tools/divider and shows empty-history note when none", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    // Switch to existing session with replayable history
    const permSessionBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Wire permission")
    ) as HTMLButtonElement | undefined;
    expect(permSessionBtn).toBeTruthy();

    await act(async () => {
      permSessionBtn?.click();
      await new Promise((r) => setTimeout(r, 140));
    });

    expect(container.textContent).toContain("Conecte o evento agy://permission-request");
    expect(container.textContent).toContain("historico restaurado");
    // Restored tool call starts collapsed (call id only appears when expanded)
    expect(container.textContent).toContain("edit_file");
    expect(container.textContent).not.toContain("call:hist-call-ipc-1");

    const toolToggle = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("TOOL") && b.textContent?.includes("edit_file")
    ) as HTMLButtonElement | undefined;
    expect(toolToggle).toBeTruthy();

    await act(async () => {
      toolToggle?.click();
    });
    expect(container.textContent).toContain("call:hist-call-ipc-1");

    // Remount in history-empty scenario -> READY + muted note
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    window.history.replaceState(null, "", "/?preview=history-empty");
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 140));
    });

    expect(container.textContent).toContain("Sessao retomada sem historico reproduzivel no agy.");
  });

  it("configures Windows notification preferences without turn threshold and sends test toast in Settings", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    const cfgBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "[cfg]"
    ) as HTMLButtonElement | undefined;
    expect(cfgBtn).toBeTruthy();

    await act(async () => {
      cfgBtn?.click();
      await new Promise((r) => setTimeout(r, 80));
    });

    expect(container.textContent).toContain("Notificacoes");
    expect(container.textContent).not.toContain("Notificacoes (Windows)");
    expect(container.textContent).not.toContain("Testar notificacao");
    expect(container.textContent).toContain("Aguardando aprovacao");
    expect(container.textContent).toContain("Tarefa concluida");
    expect(container.textContent).not.toContain("TEMPO MINIMO DO TURNO");

    const taskSwitch = container.querySelector(
      'button[role="switch"][aria-label="Notificar ao concluir tarefa"]'
    ) as HTMLButtonElement | null;
    expect(taskSwitch?.getAttribute("aria-checked")).toBe("true");

    await act(async () => {
      taskSwitch?.click();
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(taskSwitch?.getAttribute("aria-checked")).toBe("false");

    const masterSwitch = container.querySelector(
      'button[role="switch"][aria-label="Ativar notificacoes"]'
    ) as HTMLButtonElement | null;
    expect(masterSwitch?.getAttribute("aria-checked")).toBe("true");

    await act(async () => {
      masterSwitch?.click();
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(masterSwitch?.getAttribute("aria-checked")).toBe("false");
  });

  it("shows Nova sessao for new sessions, auto-updates title on first prompt, and supports header double-click rename", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    const newBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "+ new"
    ) as HTMLButtonElement | undefined;
    expect(newBtn).toBeTruthy();

    await act(async () => {
      newBtn?.click();
      await new Promise((r) => setTimeout(r, 80));
    });

    const headerBefore = container.querySelector("h1");
    expect(headerBefore?.textContent).toBe("Nova sessao");

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(textarea).toBeTruthy();
    await act(async () => {
      if (textarea) {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value"
        )?.set;
        setter?.call(textarea, "Corrigir timeout no worker ACP");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });

    const sendBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Send")
    ) as HTMLButtonElement | undefined;
    expect(sendBtn).toBeTruthy();

    await act(async () => {
      sendBtn?.click();
      await new Promise((r) => setTimeout(r, 80));
    });

    const headerAfter = container.querySelector("h1");
    expect(headerAfter?.textContent).toBe("Corrigir timeout no worker ACP");

    // Double-click header title to rename manually
    await act(async () => {
      headerAfter?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });

    const renameInput = container.querySelector(
      'input[aria-label="Renomear titulo da sessao"]'
    ) as HTMLInputElement | null;
    expect(renameInput).toBeTruthy();

    await act(async () => {
      if (renameInput) {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value"
        )?.set;
        setter?.call(renameInput, "Timeout ACP corrigido");
        renameInput.dispatchEvent(new Event("input", { bubbles: true }));
        renameInput.form?.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true })
        );
      }
      await new Promise((r) => setTimeout(r, 60));
    });

    expect(container.querySelector("h1")?.textContent).toBe("Timeout ACP corrigido");
  });

  it("supports drag-and-drop session split, aux pane buttons (file/diff/preview), duplicate guard, and clean chrome", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    // Only one sidebar toggle button exists (in topbar) and composer has clean placeholder
    const sidebarToggles = container.querySelectorAll(
      'button[aria-label="Recolher sidebar"], button[aria-label="Abrir sidebar"]'
    );
    expect(sidebarToggles.length).toBe(1);
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(textarea?.placeholder).toBe("Digite sua instrucao, / comandos, @ mencoes");

    // Topbar has file / diff / preview buttons (and no 1x1 / 2x1 / [+split] buttons)
    const topbarGroup = container.querySelector(
      'div[aria-label="Abrir painel auxiliar dividido"]'
    );
    expect(topbarGroup?.textContent).toContain("file");
    expect(topbarGroup?.textContent).toContain("diff");
    expect(topbarGroup?.textContent).toContain("preview");
    expect(container.textContent).not.toContain("[+split]");

    // Clicking "file" in topbar automatically splits to 2x1
    const fileBtn = Array.from(topbarGroup?.querySelectorAll("button") ?? []).find(
      (b) => b.textContent?.trim() === "file"
    ) as HTMLButtonElement | undefined;
    expect(fileBtn).toBeTruthy();

    await act(async () => {
      fileBtn?.click();
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(container.querySelectorAll("[data-pane-id]").length).toBe(2);
    // Split pane headers do not duplicate chat/file/diff/preview buttons
    const firstPaneButtons = Array.from(
      container.querySelector('[data-pane-id]')?.querySelectorAll("button") ?? []
    ).map((b) => b.textContent?.trim());
    expect(firstPaneButtons).not.toContain("chat");
    expect(firstPaneButtons).not.toContain("preview");

    // Dragging an unopened session via pointer events into the grid opens it as pane 3
    // and marks it non-draggable
    const unopenedSessionRow = Array.from(
      container.querySelectorAll('[data-session-open="false"]')
    )[0] as HTMLElement | undefined;
    expect(unopenedSessionRow).toBeTruthy();
    const draggedConvId = unopenedSessionRow?.getAttribute("data-session-id") ?? "";
    expect(draggedConvId).toBeTruthy();
    expect(unopenedSessionRow?.getAttribute("data-session-draggable")).toBe("true");

    const gridDropZone = container.querySelector(
      '[data-pane-dropzone="true"]'
    ) as HTMLElement | null;
    expect(gridDropZone).toBeTruthy();
    if (gridDropZone) {
      gridDropZone.getBoundingClientRect = () =>
        ({
          left: 250,
          top: 32,
          right: 1200,
          bottom: 800,
          width: 950,
          height: 768,
          x: 250,
          y: 32,
          toJSON: () => ({}),
        }) as DOMRect;
    }

    const simulatePointerDrag = async (target: HTMLElement) => {
      await act(async () => {
        target.dispatchEvent(
          new MouseEvent("pointerdown", {
            bubbles: true,
            button: 0,
            clientX: 80,
            clientY: 200,
          })
        );
      });
      await act(async () => {
        window.dispatchEvent(
          new MouseEvent("pointermove", {
            bubbles: true,
            clientX: 520,
            clientY: 320,
          })
        );
      });
      await act(async () => {
        window.dispatchEvent(
          new MouseEvent("pointerup", {
            bubbles: true,
            clientX: 520,
            clientY: 320,
          })
        );
        await new Promise((r) => setTimeout(r, 80));
      });
    };

    if (unopenedSessionRow) {
      await simulatePointerDrag(unopenedSessionRow);
    }

    expect(container.querySelectorAll("[data-pane-id]").length).toBe(3);
    const nowOpenRow = container.querySelector(
      `[data-session-id="${draggedConvId}"]`
    ) as HTMLElement | null;
    expect(nowOpenRow?.getAttribute("data-session-open")).toBe("true");
    expect(nowOpenRow?.getAttribute("data-session-draggable")).toBe("false");

    // Trying to pointer-drag the already-open session must NOT create a duplicate pane
    if (nowOpenRow) {
      await simulatePointerDrag(nowOpenRow);
    }
    expect(container.querySelectorAll("[data-pane-id]").length).toBe(3);

    // Focus pane 1 via Ctrl+1
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "1", ctrlKey: true, bubbles: true })
      );
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(
      container.querySelectorAll("[data-pane-id]")[0]?.getAttribute("data-pane-active")
    ).toBe("true");
  });

  it("browses workspace files in Sidebar Files tab, opens code/MD with Ctrl+F and Quick Open (Ctrl+P)", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });

    // Switch Sidebar to Files tab
    const filesTab = Array.from(container.querySelectorAll('button[role="tab"]')).find(
      (b) => b.textContent?.trim() === "Files"
    ) as HTMLButtonElement | undefined;
    expect(filesTab).toBeTruthy();

    await act(async () => {
      filesTab?.click();
      await new Promise((r) => setTimeout(r, 60));
    });

    expect(container.textContent).toContain("package.json");
    expect(container.textContent).toContain("README.md");

    // Expand src folder and click App.tsx -> opens file viewer pane
    const srcFolder = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("[+]") && b.textContent?.includes("src")
    ) as HTMLButtonElement | undefined;
    expect(srcFolder).toBeTruthy();

    await act(async () => {
      srcFolder?.click();
      await new Promise((r) => setTimeout(r, 60));
    });

    const appFileBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("App.tsx")
    ) as HTMLButtonElement | undefined;
    expect(appFileBtn).toBeTruthy();

    await act(async () => {
      appFileBtn?.click();
      await new Promise((r) => setTimeout(r, 80));
    });

    expect(container.textContent).toContain("src/App.tsx");
    expect(container.textContent).toContain("classify_stderr");

    // Open inline find bar inside file viewer
    const findBtn = container.querySelector(
      'button[aria-label="Buscar no arquivo"]'
    ) as HTMLButtonElement | null;
    expect(findBtn).toBeTruthy();
    await act(async () => {
      findBtn?.click();
    });
    const findInput = container.querySelector(
      'input[aria-label="Buscar texto no arquivo"]'
    ) as HTMLInputElement | null;
    expect(findInput).toBeTruthy();

    // Open Quick Open via Ctrl+P and open README.md (reusing the file pane)
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "p", ctrlKey: true, bubbles: true })
      );
      await new Promise((r) => setTimeout(r, 120));
    });
    expect(container.textContent).toContain("QUICK OPEN");

    const readmeQuickBtn = Array.from(container.querySelectorAll("dialog button")).find(
      (b) => b.textContent?.includes("README.md")
    ) as HTMLButtonElement | undefined;
    expect(readmeQuickBtn).toBeTruthy();

    await act(async () => {
      readmeQuickBtn?.click();
      await new Promise((r) => setTimeout(r, 80));
    });

    expect(container.textContent).toContain("Preview: README.md");
    expect(container.textContent).toContain("[raw]");
  });
});
