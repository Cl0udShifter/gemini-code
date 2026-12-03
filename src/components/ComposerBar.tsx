import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  formatNumber,
  type SessionContextStatus,
  type SessionState,
} from "../lib/ipc";
import type { ComposerDraftInsert } from "../state/useAppController";
import { isTauriRuntime, pickAttachmentFilesDialog } from "../lib/desktop";

interface ComposerBarProps {
  session: SessionState | null;
  disabled: boolean;
  hasPendingPermission: boolean;
  draftInsert: ComposerDraftInsert | null;
  contextStatus: SessionContextStatus | null;
  showContextAlert: boolean;
  compacting: boolean;
  onCompactNow: () => void;
  onDismissContextAlert: () => void;
  onSend: (text: string, attachments: string[]) => Promise<void>;
  onCancel: () => void;
}

const SLASH_COMMANDS = [
  { cmd: "/context", desc: "Inspecionar preenchimento da janela de contexto" },
  { cmd: "/compact", desc: "Compactar historico da conversa no agy" },
  { cmd: "/clear", desc: "Limpar contexto local da sessao" },
  { cmd: "/plan", desc: "Pedir um plano detalhado antes de editar arquivos" },
  { cmd: "/review", desc: "Revisar mudancas recentes no workspace" },
  { cmd: "/help", desc: "Listar comandos suportados pela sessao ACP" },
];

export function ComposerBar({
  session,
  disabled,
  hasPendingPermission,
  draftInsert,
  contextStatus,
  showContextAlert,
  compacting,
  onCompactNow,
  onDismissContextAlert,
  onSend,
  onCancel,
}: ComposerBarProps) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const lastInsertIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!draftInsert || draftInsert.id === lastInsertIdRef.current) return;
    lastInsertIdRef.current = draftInsert.id;
    setText((prev) =>
      prev.trim().length === 0 ? draftInsert.text : `${draftInsert.text}${prev}`
    );
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [draftInsert]);

  const isRunning = session?.status === "running";
  const showSlashMenu = text.startsWith("/") && !text.includes(" ") && !text.includes("\n");
  const filteredSlash = showSlashMenu
    ? SLASH_COMMANDS.filter((item) => item.cmd.startsWith(text.toLowerCase()))
    : [];

  const submit = async () => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || disabled || sending) return;
    setSending(true);
    const toSend = trimmed;
    const filesToSend = [...attachments];
    setText("");
    setAttachments([]);
    try {
      await onSend(toSend, filesToSend);
    } finally {
      setSending(false);
      textareaRef.current?.focus();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter") {
      if (e.ctrlKey || e.metaKey || !e.shiftKey) {
        e.preventDefault();
        void submit();
      }
    }
  };

  const handleAttach = async () => {
    const picked = await pickAttachmentFilesDialog();
    if (picked.length > 0) {
      setAttachments((prev) => Array.from(new Set([...prev, ...picked])));
    }
  };

  const placeholder = disabled
    ? "Selecione um workspace para comecar..."
    : hasPendingPermission
      ? "Responda a permissao acima (Y/N) ou escreva uma mensagem..."
      : isRunning
        ? "Enviar steering message para o turno ativo..."
        : "Digite sua instrucao ou / para comandos (Enter envia, Shift+Enter quebra linha)...";

  return (
    <div
      className="px-6 py-3 shrink-0 relative"
      style={{
        backgroundColor: "var(--bg-composer-bar)",
        borderTop: "1px solid var(--border-default)",
      }}
    >
      <div className="mx-auto max-w-[960px] relative">
        {/* Context Compaction Alert Strip (>= 75% warning / >= 90% critical) */}
        {showContextAlert && contextStatus ? (
          <div
            className="tui-reveal mb-2 px-3 py-2 rounded-[3px] flex flex-wrap items-center justify-between gap-2 text-[12px]"
            style={{
              backgroundColor:
                contextStatus.level === "critical"
                  ? "#261A1A"
                  : "var(--accent-amber-tint)",
              border: `1px solid ${
                contextStatus.level === "critical"
                  ? "#5C2E2E"
                  : "var(--border-default)"
              }`,
              borderLeft: `3px solid ${
                contextStatus.level === "critical"
                  ? "var(--status-danger)"
                  : "var(--accent-amber)"
              }`,
            }}
            role="status"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="text-[11px] font-semibold shrink-0"
                style={{
                  color:
                    contextStatus.level === "critical"
                      ? "var(--status-danger)"
                      : "var(--accent-amber)",
                }}
              >
                {contextStatus.level === "critical" ? "[CTX CRITICO]" : "[CTX ALTO]"}
              </span>
              <span className="truncate" style={{ color: "var(--fg-primary)" }}>
                Contexto em {Math.round(contextStatus.fillRatio * 100)}% (
                {formatNumber(contextStatus.usedTokens)} /{" "}
                {formatNumber(contextStatus.maxTokens)}). Compacte antes do limite.
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={isRunning || compacting}
                onClick={onCompactNow}
                className="tui-btn tui-btn-primary !h-[24px] !px-2.5 !text-[11.5px]"
              >
                {compacting ? "Compactando..." : "Compactar agora"}
              </button>
              <button
                type="button"
                onClick={onDismissContextAlert}
                className="tui-btn tui-btn-ghost !h-[24px] !px-1.5 !text-[11px]"
                aria-label="Dispensar alerta de contexto"
              >
                [x]
              </button>
            </div>
          </div>
        ) : null}

        {/* Slash Command Autocomplete Popover */}
        {filteredSlash.length > 0 ? (
          <div
            className="tui-reveal absolute bottom-full left-0 right-0 mb-2 rounded-[4px] p-1.5 z-30"
            style={{
              backgroundColor: "var(--bg-composer-bar)",
              border: "1px solid var(--border-strong)",
              boxShadow: "0 12px 32px rgba(0, 0, 0, 0.52)",
            }}
            role="listbox"
            aria-label="Comandos slash"
          >
            {filteredSlash.map((item) => (
              <button
                key={item.cmd}
                type="button"
                onClick={() => {
                  setText(`${item.cmd} `);
                  textareaRef.current?.focus();
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-[3px] flex items-center justify-between gap-4 text-[12.5px] cursor-pointer hover:bg-[#2E2A28]"
                style={{
                  backgroundColor: "transparent",
                  border: "none",
                  fontFamily: "var(--font-tui)",
                }}
              >
                <span className="font-semibold" style={{ color: "var(--accent-amber)" }}>
                  {item.cmd}
                </span>
                <span className="truncate" style={{ color: "var(--fg-muted)" }}>
                  {item.desc}
                </span>
              </button>
            ))}
          </div>
        ) : null}

        {/* Attached Files */}
        {attachments.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 mb-2">
            {attachments.map((file) => (
              <span
                key={file}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[2px] text-[11.5px]"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  border: "1px solid var(--border-default)",
                  color: "var(--fg-secondary)",
                }}
              >
                <span className="truncate max-w-[220px]" title={file}>
                  @{file.split(/[\\/]/).pop()}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((item) => item !== file))
                  }
                  className="bg-transparent border-0 p-0 cursor-pointer text-[11px]"
                  style={{ color: "var(--fg-muted)" }}
                  aria-label={`Remover anexo ${file}`}
                >
                  x
                </button>
              </span>
            ))}
          </div>
        ) : null}

        {/* Prompt Container */}
        <div
          className="flex items-end gap-2.5 px-3 py-2 rounded-[3px] transition-colors focus-within:border-[#E59A63]"
          style={{
            backgroundColor: "var(--bg-input)",
            border: "1px solid var(--border-strong)",
          }}
        >
          <span
            className="text-[14px] font-bold leading-[1.58] select-none shrink-0"
            style={{ color: "var(--accent-amber)" }}
            aria-hidden="true"
          >
            &gt;
          </span>

          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            disabled={disabled}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            aria-label="Prompt para o agy"
            className="tui-composer-input tui-scroll flex-1 bg-transparent border-0 outline-none text-[13.5px] leading-[1.55] p-0 m-0"
            style={{
              color: "var(--fg-primary)",
              fontFamily: "var(--font-tui)",
            }}
          />

          <div className="flex items-center gap-1.5 shrink-0">
            {isTauriRuntime() ? (
              <button
                type="button"
                onClick={() => void handleAttach()}
                disabled={disabled}
                className="tui-btn tui-btn-ghost !h-[26px] !px-2 !text-[12px]"
                title="Anexar arquivos"
                aria-label="Anexar arquivos"
              >
                +file
              </button>
            ) : null}

            {isRunning ? (
              <button
                type="button"
                onClick={onCancel}
                className="tui-btn tui-btn-danger !h-[26px] !px-2.5 !text-[12px]"
              >
                <span>Cancel</span>
                <span className="tui-kbd">Esc</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => void submit()}
              disabled={disabled || sending || (!text.trim() && attachments.length === 0)}
              className="tui-btn tui-btn-primary !h-[26px] !px-2.5 !text-[12px]"
            >
              <span>{isRunning ? "Steer" : "Send"}</span>
              <span className="tui-kbd tui-kbd-on-primary">Enter</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
