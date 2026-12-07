import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ElicitationCard } from "./ElicitationCard";
import type { ElicitationRequest } from "../lib/ipc";

declare global {
  interface Window {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  }
}

const SAMPLE_REQUEST: ElicitationRequest = {
  requestId: "req-ask-1",
  sessionId: "sess-1",
  toolCallId: "call-ask-1",
  mode: "form",
  message: "Escolha a arquitetura de autenticacao",
  fields: [
    {
      name: "q1",
      label: "Qual provedor usar?",
      description: "Define o fluxo de login principal",
      kind: "single_select",
      required: true,
      options: [
        { value: "1", label: "OAuth2 + PKCE", description: "Recomendado para desktop" },
        { value: "2", label: "API Key local", description: "Configuracao manual" },
      ],
      otherFieldName: "q1_other",
      otherLabel: "Outro provedor",
      defaultValue: null,
    },
    {
      name: "q2",
      label: "Recursos extras",
      description: null,
      kind: "multi_select",
      required: false,
      options: [
        { value: "a", label: "Refresh automatico", description: null },
        { value: "b", label: "Auditoria de sessoes", description: null },
      ],
      otherFieldName: null,
      otherLabel: null,
      defaultValue: null,
    },
  ],
  rawSchema: {},
};

function setInputValue(el: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value"
  );
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("ElicitationCard", () => {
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

  it("enforces required fields, collects single/multi/other selections, and submits on explicit click", async () => {
    const onRespond = vi.fn();

    await act(async () => {
      root.render(
        <ElicitationCard
          request={SAMPLE_REQUEST}
          action={null}
          answers={null}
          submitting={false}
          onRespond={onRespond}
        />
      );
    });

    const submitBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Enviar resposta"
    ) as HTMLButtonElement;
    expect(submitBtn).toBeTruthy();
    expect(submitBtn.disabled).toBe(true);

    // Select single_select option 1
    const radio1 = container.querySelectorAll('[role="radio"]')[0] as HTMLButtonElement;
    await act(async () => {
      radio1.click();
    });
    expect(submitBtn.disabled).toBe(false);

    // Toggle both multi_select checkboxes
    const checkboxes = container.querySelectorAll('[role="checkbox"]');
    await act(async () => {
      (checkboxes[0] as HTMLButtonElement).click();
      (checkboxes[1] as HTMLButtonElement).click();
    });

    // Type optional paired other field
    const otherInput = container.querySelector(
      'input[aria-label="Outro provedor"]'
    ) as HTMLInputElement;
    await act(async () => {
      setInputValue(otherInput, "SSO corporativo");
    });

    await act(async () => {
      submitBtn.click();
    });

    expect(onRespond).toHaveBeenCalledWith("accept", {
      q1: "1",
      q1_other: "SSO corporativo",
      q2: ["a", "b"],
    });
  });

  it("supports decline and cancel actions", async () => {
    const onRespond = vi.fn();

    await act(async () => {
      root.render(
        <ElicitationCard
          request={SAMPLE_REQUEST}
          action={null}
          answers={null}
          submitting={false}
          onRespond={onRespond}
        />
      );
    });

    const declineBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Recusar"
    ) as HTMLButtonElement;
    const cancelBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Cancelar"
    ) as HTMLButtonElement;

    await act(async () => {
      declineBtn.click();
      cancelBtn.click();
    });

    expect(onRespond).toHaveBeenNthCalledWith(1, "decline", null);
    expect(onRespond).toHaveBeenNthCalledWith(2, "cancel", null);
  });

  it("renders a compact read-only summary once resolved", async () => {
    await act(async () => {
      root.render(
        <ElicitationCard
          request={SAMPLE_REQUEST}
          action="accept"
          answers={{ q1: "1", q2: ["a"] }}
          submitting={false}
          onRespond={vi.fn()}
        />
      );
    });

    const card = container.querySelector('[data-elicitation-card="resolved"]');
    expect(card).toBeTruthy();
    expect(card!.textContent).toContain("Respondido");
    expect(card!.textContent).toContain("OAuth2 + PKCE");
    expect(card!.textContent).toContain("Refresh automatico");
    expect(container.querySelector('[role="radio"]')).toBeNull();
  });
});
