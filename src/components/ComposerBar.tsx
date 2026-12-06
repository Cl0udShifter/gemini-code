import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  formatNumber,
  searchMentions,
  type MentionCandidate,
  type MentionKind,
  type PromptMention,
  type SessionContextStatus,
  type SessionState,
} from "../lib/ipc";
import {
  findActiveMentionTrigger,
  MENTION_FILTER_TABS,
  MENTION_KIND_META,
  stripMentionTrigger,
} from "../lib/mentions";
import type { ComposerDraftInsert } from "../state/useAppController";
import { isTauriRuntime, pickAttachmentFilesDialog } from "../lib/desktop";

interface ComposerBarProps {
  session: SessionState | null;
  workspacePath?: string | null;
  disabled: boolean;
  hasPendingPermission: boolean;
  draftInsert: ComposerDraftInsert | null;
  contextStatus: SessionContextStatus | null;
  showContextAlert: boolean;
  compacting: boolean;
  onCompactNow: () => void;
  onDismissContextAlert: () => void;
  onSend: (
    text: string,
    attachments: string[],
    mentions: PromptMention[]
  ) => Promise<void>;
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
  workspacePath = null,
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
  const [caretPos, setCaretPos] = useState(0);
  const [attachments, setAttachments] = useState<string[]>([]);
  const [selectedMentions, setSelectedMentions] = useState<PromptMention[]>([]);
  const [sending, setSending] = useState(false);

  const [mentionKindFilter, setMentionKindFilter] = useState<"all" | MentionKind>("all");
  const [mentionCandidates, setMentionCandidates] = useState<MentionCandidate[]>([]);
  const [loadingMentions, setLoadingMentions] = useState(false);
  const [highlightedMentionIdx, setHighlightedMentionIdx] = useState(0);
  const [dismissedTriggerStart, setDismissedTriggerStart] = useState<number | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const lastInsertIdRef = useRef<number | null>(null);
  const mentionReqSeqRef = useRef(0);
  const mentionOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const effectiveWorkspace = workspacePath ?? session?.workspacePath ?? null;

  useEffect(() => {
    if (!draftInsert || draftInsert.id === lastInsertIdRef.current) return;
    lastInsertIdRef.current = draftInsert.id;
    setText((prev) => {
      const next =
        prev.trim().length === 0 ? draftInsert.text : `${draftInsert.text}${prev}`;
      setCaretPos(next.length);
      return next;
    });
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [draftInsert]);

  const isRunning = session?.status === "running";
  const showSlashMenu = text.startsWith("/") && !text.includes(" ") && !text.includes("\n");
  const filteredSlash = showSlashMenu
    ? SLASH_COMMANDS.filter((item) => item.cmd.startsWith(text.toLowerCase()))
    : [];

  const activeTrigger = useMemo(() => {
    if (!effectiveWorkspace || disabled || showSlashMenu) return null;
    return findActiveMentionTrigger(text, caretPos);
  }, [caretPos, disabled, effectiveWorkspace, showSlashMenu, text]);

  const mentionMenuOpen = Boolean(
    activeTrigger && dismissedTriggerStart !== activeTrigger.start
  );

  useEffect(() => {
    if (!activeTrigger) {
      setDismissedTriggerStart(null);
      setMentionCandidates([]);
      setLoadingMentions(false);
      setHighlightedMentionIdx(0);
      return;
    }
    if (dismissedTriggerStart !== null && dismissedTriggerStart !== activeTrigger.start) {
      setDismissedTriggerStart(null);
    }
  }, [activeTrigger, dismissedTriggerStart]);

  useEffect(() => {
    if (!mentionMenuOpen || !activeTrigger || !effectiveWorkspace) return;
    const reqSeq = ++mentionReqSeqRef.current;
    setLoadingMentions(true);

    const timer = setTimeout(() => {
      void searchMentions({
        workspacePath: effectiveWorkspace,
        query: activeTrigger.query,
        kinds: mentionKindFilter === "all" ? undefined : [mentionKindFilter],
        limit: 20,
      })
        .then((results) => {
          if (mentionReqSeqRef.current !== reqSeq) return;
          setMentionCandidates(results);
          setHighlightedMentionIdx(0);
          setLoadingMentions(false);
        })
        .catch(() => {
          if (mentionReqSeqRef.current !== reqSeq) return;
          setMentionCandidates([]);
          setLoadingMentions(false);
        });
    }, 50);

    return () => clearTimeout(timer);
  }, [activeTrigger, effectiveWorkspace, mentionKindFilter, mentionMenuOpen]);

  useEffect(() => {
    if (!mentionMenuOpen || mentionCandidates.length === 0) return;
    const optionEl = mentionOptionRefs.current[highlightedMentionIdx];
    if (optionEl && typeof optionEl.scrollIntoView === "function") {
      optionEl.scrollIntoView({ block: "nearest" });
    }
  }, [highlightedMentionIdx, mentionCandidates.length, mentionMenuOpen]);

  const selectMentionCandidate = (candidate: MentionCandidate) => {
    if (!activeTrigger) return;
    const { nextText, nextCaret } = stripMentionTrigger(text, activeTrigger);
    setText(nextText);
    setCaretPos(nextCaret);
    setMentionKindFilter("all");
    setMentionCandidates([]);
    setDismissedTriggerStart(null);

    setSelectedMentions((prev) => {
      const exists = prev.some(
        (item) => item.kind === candidate.kind && item.target === candidate.id
      );
      if (exists) return prev;
      return [
        ...prev,
        {
          kind: candidate.kind,
          target: candidate.id,
          label: candidate.label,
        },
      ];
    });

    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el && el.value === nextText) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const handleRemoveMention = (targetItem: PromptMention) => {
    setSelectedMentions((prev) =>
      prev.filter(
        (item) =>
          !(item.kind === targetItem.kind && item.target === targetItem.target)
      )
    );
  };

  const submit = async () => {
    const trimmed = text.trim();
    if (
      (!trimmed && attachments.length === 0 && selectedMentions.length === 0) ||
      disabled ||
      sending
    ) {
      return;
    }
    setSending(true);
    const toSend = trimmed;
    const filesToSend = [...attachments];
    const mentionsToSend = [...selectedMentions];
    setText("");
    setCaretPos(0);
    setAttachments([]);
    setSelectedMentions([]);
    setMentionCandidates([]);
    setDismissedTriggerStart(null);
    try {
      await onSend(toSend, filesToSend, mentionsToSend);
    } finally {
      setSending(false);
      textareaRef.current?.focus();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionMenuOpen && activeTrigger) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (mentionCandidates.length > 0) {
          setHighlightedMentionIdx((idx) => (idx + 1) % mentionCandidates.length);
        }
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (mentionCandidates.length > 0) {
          setHighlightedMentionIdx(
            (idx) => (idx - 1 + mentionCandidates.length) % mentionCandidates.length
          );
        }
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
        if (mentionCandidates.length > 0) {
          e.preventDefault();
          const chosen =
            mentionCandidates[highlightedMentionIdx % mentionCandidates.length];
          if (chosen) selectMentionCandidate(chosen);
          return;
        }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setDismissedTriggerStart(activeTrigger.start);
        return;
      }
    }

    if (
      e.key === "Backspace" &&
      selectedMentions.length > 0 &&
      (e.currentTarget.selectionStart ?? 0) === 0 &&
      (e.currentTarget.selectionEnd ?? 0) === 0
    ) {
      e.preventDefault();
      setSelectedMentions((prev) => prev.slice(0, -1));
      return;
    }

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
        : "Digite sua instrucao, / comandos, @ mencoes";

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
                  const next = `${item.cmd} `;
                  setText(next);
                  setCaretPos(next.length);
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

        {/* @ Mentions Autocomplete Popover */}
        {mentionMenuOpen && activeTrigger ? (
          <div
            className="tui-reveal absolute bottom-full left-0 right-0 mb-2 rounded-[4px] overflow-hidden z-30"
            style={{
              backgroundColor: "var(--bg-composer-bar)",
              border: "1px solid var(--border-strong)",
              boxShadow: "0 12px 32px rgba(0, 0, 0, 0.52)",
            }}
          >
            {/* Category filter tabs */}
            <div
              className="px-2 py-1.5 flex items-center justify-between gap-2 text-[11px]"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <div
                className="flex items-center gap-0.5 flex-wrap"
                role="tablist"
                aria-label="Filtrar tipo de mencao"
              >
                {MENTION_FILTER_TABS.map((tab) => {
                  const active = mentionKindFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setMentionKindFilter(tab.id);
                        setHighlightedMentionIdx(0);
                      }}
                      className="px-2 py-0.5 rounded-[2px] text-[11px] leading-none cursor-pointer"
                      style={{
                        backgroundColor: active ? "var(--bg-active)" : "transparent",
                        color: active ? "var(--accent-amber)" : "var(--fg-muted)",
                        border: "none",
                        fontFamily: "var(--font-tui)",
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
              <span
                className="text-[11px] shrink-0 hidden sm:inline"
                style={{ color: "var(--fg-subtle)" }}
              >
                Enter/Tab selecionar · Esc fechar
              </span>
            </div>

            {/* Candidates list */}
            <div
              className="tui-scroll max-h-[240px] overflow-y-auto p-1"
              role="listbox"
              aria-label="Sugestoes de mencao"
            >
              {loadingMentions && mentionCandidates.length === 0 ? (
                <div
                  className="px-2.5 py-2 text-[12px]"
                  style={{ color: "var(--fg-muted)" }}
                >
                  Buscando mencoes...
                </div>
              ) : mentionCandidates.length === 0 ? (
                <div
                  className="px-2.5 py-2 text-[12px]"
                  style={{ color: "var(--fg-muted)" }}
                >
                  Nenhuma mencao encontrada para &quot;@{activeTrigger.query}&quot;.
                </div>
              ) : (
                mentionCandidates.map((candidate, idx) => {
                  const meta = MENTION_KIND_META[candidate.kind];
                  const isHighlighted = idx === highlightedMentionIdx;
                  return (
                    <button
                      key={`${candidate.kind}:${candidate.id}`}
                      ref={(el) => {
                        mentionOptionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isHighlighted}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setHighlightedMentionIdx(idx)}
                      onClick={() => selectMentionCandidate(candidate)}
                      className="w-full text-left px-2.5 py-1.5 rounded-[3px] flex items-center justify-between gap-3 text-[12.5px] cursor-pointer"
                      style={{
                        backgroundColor: isHighlighted
                          ? "var(--bg-hover)"
                          : "transparent",
                        borderTop: "none",
                        borderRight: "none",
                        borderBottom: "none",
                        borderLeft: isHighlighted
                          ? "2px solid var(--accent-amber)"
                          : "2px solid transparent",
                        fontFamily: "var(--font-tui)",
                      }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-[38px] text-[10.5px] font-semibold tracking-[0.04em] shrink-0"
                          style={{ color: meta.color }}
                        >
                          {meta.badge}
                        </span>
                        <span
                          className="truncate font-medium"
                          style={{ color: "var(--fg-primary)" }}
                        >
                          {candidate.label}
                        </span>
                      </div>
                      {candidate.detail ? (
                        <span
                          className="truncate text-[11.5px] max-w-[45%]"
                          style={{ color: "var(--fg-muted)" }}
                          title={candidate.detail}
                        >
                          {candidate.detail}
                        </span>
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>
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
          data-prompt-container="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              textareaRef.current?.focus();
            }
          }}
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

          <div
            className="flex-1 min-w-0 flex flex-wrap items-center gap-1.5"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                textareaRef.current?.focus();
              }
            }}
          >
            {selectedMentions.map((item) => {
              const meta = MENTION_KIND_META[item.kind];
              const chipLabel = item.label || item.target;
              return (
                <span
                  key={`${item.kind}:${item.target}`}
                  data-mention-chip="true"
                  className="inline-flex items-center gap-1.5 px-1.5 h-[22px] rounded-[2px] text-[11.5px] leading-none select-none shrink-0"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    border: "1px solid var(--border-strong)",
                    borderLeft: `2px solid ${meta.color}`,
                    color: "var(--fg-primary)",
                  }}
                >
                  <span
                    className="text-[10px] font-semibold tracking-[0.04em]"
                    style={{ color: meta.color }}
                  >
                    {meta.badge}
                  </span>
                  <span className="truncate max-w-[200px]" title={item.target}>
                    {chipLabel}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveMention(item);
                      textareaRef.current?.focus();
                    }}
                    className="bg-transparent border-0 p-0 cursor-pointer text-[11px] hover:text-[#EB6F6F]"
                    style={{ color: "var(--fg-muted)" }}
                    aria-label={`Remover mencao ${chipLabel}`}
                  >
                    x
                  </button>
                </span>
              );
            })}

            <textarea
              ref={textareaRef}
              rows={1}
              value={text}
              disabled={disabled}
              onChange={(e) => {
                setText(e.target.value);
                setCaretPos(e.target.selectionStart ?? e.target.value.length);
              }}
              onSelect={(e) => {
                const target = e.currentTarget;
                setCaretPos(target.selectionStart ?? target.value.length);
              }}
              onKeyUp={(e) => {
                const target = e.currentTarget;
                setCaretPos(target.selectionStart ?? target.value.length);
              }}
              onClick={(e) => {
                const target = e.currentTarget;
                setCaretPos(target.selectionStart ?? target.value.length);
              }}
              onKeyDown={handleKeyDown}
              placeholder={selectedMentions.length > 0 ? "" : placeholder}
              aria-label="Prompt para o agy"
              className="tui-composer-input tui-scroll flex-1 min-w-[140px] bg-transparent border-0 outline-none text-[13.5px] leading-[1.55] p-0 m-0"
              style={{
                color: "var(--fg-primary)",
                fontFamily: "var(--font-tui)",
              }}
            />
          </div>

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
              disabled={
                disabled ||
                sending ||
                (!text.trim() &&
                  attachments.length === 0 &&
                  selectedMentions.length === 0)
              }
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
