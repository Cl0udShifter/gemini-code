import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import {
  formatNumber,
  inspectMediaAttachment,
  searchMentions,
  type MentionCandidate,
  type MentionKind,
  type PromptMention,
  type SessionContextStatus,
  type SessionState,
  type SlashCommandInfo,
} from "../lib/ipc";
import {
  formatMediaSize,
  fromInspectedMedia,
  MAX_MEDIA_ATTACHMENTS,
  readBrowserFileAsMedia,
  type ComposerMediaItem,
} from "../lib/media";
import { normalizeUnknownError } from "../lib/errors";
import {
  findActiveMentionTrigger,
  MENTION_FILTER_TABS,
  MENTION_KIND_META,
  stripMentionTrigger,
} from "../lib/mentions";
import type { BtwCardState, ComposerDraftInsert } from "../state/useAppController";
import { copyToClipboard, isTauriRuntime, pickAttachmentFilesDialog } from "../lib/desktop";
import { MarkdownContent } from "./MarkdownContent";

export interface IncomingMediaDrop {
  id: number;
  paths?: string[];
  files?: File[];
}

interface ComposerBarProps {
  session: SessionState | null;
  workspacePath?: string | null;
  disabled: boolean;
  hasPendingPermission: boolean;
  hasPendingElicitation?: boolean;
  draftInsert: ComposerDraftInsert | null;
  incomingMediaDrop?: IncomingMediaDrop | null;
  contextStatus: SessionContextStatus | null;
  showContextAlert: boolean;
  compacting: boolean;
  slashCommands?: SlashCommandInfo[];
  btwState?: BtwCardState | null;
  onDismissBtw?: () => void;
  onCompactNow: () => void;
  onDismissContextAlert: () => void;
  onSend: (
    text: string,
    attachments: string[],
    mentions: PromptMention[],
    media?: ComposerMediaItem[]
  ) => Promise<void>;
  onCancel: () => void;
}

const FALLBACK_SLASH_COMMANDS: SlashCommandInfo[] = [
  { name: "compact", command: "/compact", description: "Compactar historico da conversa para liberar janela de contexto", shortcut: null, argumentHint: "[instructions]", source: "builtin", execution: "core_action" },
  { name: "diff", command: "/diff", description: "Abrir o painel Files Changed da sessao ativa", shortcut: null, argumentHint: null, source: "builtin", execution: "core_action" },
  { name: "context", command: "/context", description: "Inspecionar preenchimento e orcamento da janela de contexto", shortcut: null, argumentHint: null, source: "builtin", execution: "core_action" },
  { name: "effort", command: "/effort", description: "Alterar nivel de effort da sessao ativa", shortcut: null, argumentHint: "<low|medium|high|extra|max>", source: "builtin", execution: "core_action" },
  { name: "fork", command: "/fork", description: "Ramificar a conversa atual em uma nova sessao", shortcut: null, argumentHint: "[title]", source: "builtin", execution: "core_action" },
  { name: "clear", command: "/clear", description: "Limpar contexto local e iniciar sessao limpa", shortcut: null, argumentHint: null, source: "builtin", execution: "core_action" },
  { name: "btw", command: "/btw", description: "Pergunta lateral rapida sem interromper o turno ativo", shortcut: null, argumentHint: "<question>", source: "builtin", execution: "core_action" },
  { name: "codesearch", command: "/codesearch", description: "Buscar simbolos e padroes de codigo no workspace", shortcut: null, argumentHint: "<query>", source: "builtin", execution: "prompt_passthrough" },
  { name: "learn", command: "/learn", description: "Capturar regras ou skills reutilizaveis a partir de correcoes", shortcut: null, argumentHint: "[topic]", source: "builtin", execution: "prompt_passthrough" },
  { name: "grill-me", command: "/grill-me", description: "Alinhar requisitos e decisoes de design via perguntas diretas", shortcut: null, argumentHint: "[topic]", source: "builtin", execution: "prompt_passthrough" },
];

export function ComposerBar({
  session,
  workspacePath = null,
  disabled,
  hasPendingPermission,
  hasPendingElicitation = false,
  draftInsert,
  incomingMediaDrop = null,
  contextStatus,
  showContextAlert,
  compacting,
  slashCommands,
  btwState = null,
  onDismissBtw,
  onCompactNow,
  onDismissContextAlert,
  onSend,
  onCancel,
}: ComposerBarProps) {
  const [text, setText] = useState("");
  const [caretPos, setCaretPos] = useState(0);
  const [attachments, setAttachments] = useState<string[]>([]);
  const [mediaItems, setMediaItems] = useState<ComposerMediaItem[]>([]);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [inspectingMedia, setInspectingMedia] = useState(false);
  const [selectedMentions, setSelectedMentions] = useState<PromptMention[]>([]);
  const [sending, setSending] = useState(false);
  const [btwCopied, setBtwCopied] = useState(false);

  const [highlightedSlashIdx, setHighlightedSlashIdx] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);

  const [mentionKindFilter, setMentionKindFilter] = useState<"all" | MentionKind>("all");
  const [mentionCandidates, setMentionCandidates] = useState<MentionCandidate[]>([]);
  const [loadingMentions, setLoadingMentions] = useState(false);
  const [highlightedMentionIdx, setHighlightedMentionIdx] = useState(0);
  const [dismissedTriggerStart, setDismissedTriggerStart] = useState<number | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const lastInsertIdRef = useRef<number | null>(null);
  const lastDropIdRef = useRef<number | null>(null);
  const mediaCountRef = useRef(0);
  const mentionReqSeqRef = useRef(0);
  const mentionOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const slashOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    mediaCountRef.current = mediaItems.length;
  }, [mediaItems.length]);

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
  const catalogSlashCommands =
    slashCommands && slashCommands.length > 0 ? slashCommands : FALLBACK_SLASH_COMMANDS;
  const isSlashTrigger =
    !disabled &&
    text.startsWith("/") &&
    !text.includes(" ") &&
    !text.includes("\n");
  const filteredSlash = useMemo(() => {
    if (!isSlashTrigger || slashDismissed) return [];
    const q = text.slice(1).toLowerCase();
    if (!q) return catalogSlashCommands;
    const prefixMatches: SlashCommandInfo[] = [];
    const otherMatches: SlashCommandInfo[] = [];
    for (const item of catalogSlashCommands) {
      const nameLower = item.name.toLowerCase();
      const cmdLower = item.command.toLowerCase();
      if (nameLower.startsWith(q) || cmdLower.startsWith(`/${q}`)) {
        prefixMatches.push(item);
      } else if (
        nameLower.includes(q) ||
        item.description.toLowerCase().includes(q)
      ) {
        otherMatches.push(item);
      }
    }
    return [...prefixMatches, ...otherMatches];
  }, [catalogSlashCommands, isSlashTrigger, slashDismissed, text]);

  const slashMenuOpen = isSlashTrigger && !slashDismissed && filteredSlash.length > 0;

  useEffect(() => {
    setHighlightedSlashIdx(0);
    if (!isSlashTrigger) {
      setSlashDismissed(false);
    }
  }, [isSlashTrigger, text]);

  useEffect(() => {
    if (!slashMenuOpen || filteredSlash.length === 0) return;
    const optionEl = slashOptionRefs.current[highlightedSlashIdx];
    if (optionEl && typeof optionEl.scrollIntoView === "function") {
      optionEl.scrollIntoView({ block: "nearest" });
    }
  }, [filteredSlash.length, highlightedSlashIdx, slashMenuOpen]);

  const activeTrigger = useMemo(() => {
    if (!effectiveWorkspace || disabled || isSlashTrigger) return null;
    return findActiveMentionTrigger(text, caretPos);
  }, [caretPos, disabled, effectiveWorkspace, isSlashTrigger, text]);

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

  const addLocalPaths = useCallback(async (paths: string[]) => {
    const cleanPaths = paths.map((p) => p.trim()).filter(Boolean);
    if (cleanPaths.length === 0) return;

    setInspectingMedia(true);
    const errors: string[] = [];
    const added: ComposerMediaItem[] = [];
    let remaining = Math.max(0, MAX_MEDIA_ATTACHMENTS - mediaCountRef.current);

    if (remaining === 0) {
      setMediaError(`Limite maximo de ${MAX_MEDIA_ATTACHMENTS} anexos por prompt atingido.`);
      setInspectingMedia(false);
      return;
    }

    for (const filePath of cleanPaths) {
      if (remaining <= 0) {
        errors.push(`Limite maximo de ${MAX_MEDIA_ATTACHMENTS} anexos por prompt.`);
        break;
      }
      try {
        const inspected = await inspectMediaAttachment(filePath);
        added.push(fromInspectedMedia(inspected));
        remaining -= 1;
      } catch (err) {
        const normalized = normalizeUnknownError(err);
        errors.push(normalized.message);
      }
    }

    if (added.length > 0) {
      setMediaItems((prev) => {
        const existingPaths = new Set(prev.map((m) => m.path).filter(Boolean));
        const unique = added.filter((item) => !item.path || !existingPaths.has(item.path));
        return [...prev, ...unique].slice(0, MAX_MEDIA_ATTACHMENTS);
      });
    }
    setMediaError(errors.length > 0 ? errors[0] : null);
    setInspectingMedia(false);
  }, []);

  const addBrowserFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return;

    setInspectingMedia(true);
    const errors: string[] = [];
    const added: ComposerMediaItem[] = [];
    let remaining = Math.max(0, MAX_MEDIA_ATTACHMENTS - mediaCountRef.current);

    if (remaining === 0) {
      setMediaError(`Limite maximo de ${MAX_MEDIA_ATTACHMENTS} anexos por prompt atingido.`);
      setInspectingMedia(false);
      return;
    }

    for (const file of files) {
      if (remaining <= 0) {
        errors.push(`Limite maximo de ${MAX_MEDIA_ATTACHMENTS} anexos por prompt.`);
        break;
      }
      try {
        const item = await readBrowserFileAsMedia(file);
        added.push(item);
        remaining -= 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Falha ao processar arquivo.";
        errors.push(msg);
      }
    }

    if (added.length > 0) {
      setMediaItems((prev) => [...prev, ...added].slice(0, MAX_MEDIA_ATTACHMENTS));
    }
    setMediaError(errors.length > 0 ? errors[0] : null);
    setInspectingMedia(false);
  }, []);

  useEffect(() => {
    if (!incomingMediaDrop || incomingMediaDrop.id === lastDropIdRef.current) return;
    lastDropIdRef.current = incomingMediaDrop.id;
    if (incomingMediaDrop.paths && incomingMediaDrop.paths.length > 0) {
      void addLocalPaths(incomingMediaDrop.paths);
    } else if (incomingMediaDrop.files && incomingMediaDrop.files.length > 0) {
      void addBrowserFiles(incomingMediaDrop.files);
    }
  }, [addBrowserFiles, addLocalPaths, incomingMediaDrop]);

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (disabled) return;
    const clipboard = e.clipboardData;
    if (!clipboard) return;

    const pastedFiles: File[] = [];
    if (clipboard.files && clipboard.files.length > 0) {
      for (const f of Array.from(clipboard.files)) {
        pastedFiles.push(f);
      }
    } else if (clipboard.items && clipboard.items.length > 0) {
      for (const item of Array.from(clipboard.items)) {
        if (item.kind === "file") {
          const f = item.getAsFile();
          if (f) pastedFiles.push(f);
        }
      }
    }

    if (pastedFiles.length > 0) {
      e.preventDefault();
      void addBrowserFiles(pastedFiles);
    }
  };

  const submit = async (overrideText?: string) => {
    const trimmed = (overrideText ?? text).trim();
    if (
      (!trimmed &&
        attachments.length === 0 &&
        selectedMentions.length === 0 &&
        mediaItems.length === 0) ||
      disabled ||
      sending
    ) {
      return;
    }
    setSending(true);
    const toSend = trimmed;
    const filesToSend = overrideText !== undefined ? [] : [...attachments];
    const mentionsToSend = overrideText !== undefined ? [] : [...selectedMentions];
    const mediaToSend = overrideText !== undefined ? [] : [...mediaItems];
    setText("");
    setCaretPos(0);
    if (overrideText === undefined) {
      setAttachments([]);
      setSelectedMentions([]);
      setMediaItems([]);
      setMediaError(null);
    }
    setMentionCandidates([]);
    setDismissedTriggerStart(null);
    setSlashDismissed(false);
    try {
      await onSend(toSend, filesToSend, mentionsToSend, mediaToSend);
    } finally {
      setSending(false);
      textareaRef.current?.focus();
    }
  };

  const applySlashCommand = (
    cmd: SlashCommandInfo,
    mode: "execute" | "fill"
  ) => {
    if (mode === "execute" && !cmd.argumentHint) {
      void submit(cmd.command);
      return;
    }
    const next = `${cmd.command} `;
    setText(next);
    setCaretPos(next.length);
    setSlashDismissed(false);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(next.length, next.length);
      }
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashMenuOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlightedSlashIdx((idx) => (idx + 1) % filteredSlash.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlightedSlashIdx(
          (idx) => (idx - 1 + filteredSlash.length) % filteredSlash.length
        );
        return;
      }
      if (e.key === "Tab" && !e.shiftKey) {
        e.preventDefault();
        const chosen = filteredSlash[highlightedSlashIdx % filteredSlash.length];
        if (chosen) applySlashCommand(chosen, "fill");
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        const chosen = filteredSlash[highlightedSlashIdx % filteredSlash.length];
        if (chosen) applySlashCommand(chosen, "execute");
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSlashDismissed(true);
        return;
      }
    }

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
      await addLocalPaths(picked);
    }
  };

  const placeholder = disabled
    ? "Selecione um workspace para comecar..."
    : hasPendingPermission
      ? "Responda a permissao acima (Y/N) ou escreva uma mensagem..."
      : hasPendingElicitation
        ? "Responda a pergunta interativa acima ou escreva uma mensagem..."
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

        {/* Ephemeral /btw Side Question Card */}
        {btwState ? (
          <div
            data-btw-card="true"
            className="tui-reveal mb-2 rounded-[3px] overflow-hidden text-[12.5px]"
            style={{
              backgroundColor: "var(--bg-canvas)",
              border: "1px solid var(--border-strong)",
              borderLeft: "3px solid var(--status-info)",
            }}
            role="region"
            aria-label="Resposta rapida /btw"
          >
            <div
              className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11.5px]"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="text-[10.5px] font-semibold tracking-[0.04em] shrink-0"
                  style={{ color: "var(--status-info)" }}
                >
                  [BTW]
                </span>
                <span
                  className="truncate font-medium"
                  style={{ color: "var(--fg-primary)" }}
                  title={btwState.question}
                >
                  {btwState.question || "Pergunta lateral"}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {btwState.response ? (
                  <>
                    <span
                      className="text-[11px]"
                      style={{ color: "var(--fg-subtle)" }}
                    >
                      {btwState.response.durationMs}ms
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!btwState.response) return;
                        void copyToClipboard(btwState.response.answer).then((ok) => {
                          if (ok) {
                            setBtwCopied(true);
                            setTimeout(() => setBtwCopied(false), 1400);
                          }
                        });
                      }}
                      className="tui-btn tui-btn-ghost !h-[20px] !px-1.5 !text-[11px]"
                      aria-label="Copiar resposta /btw"
                    >
                      {btwCopied ? "copied" : "copy"}
                    </button>
                  </>
                ) : null}
                {onDismissBtw ? (
                  <button
                    type="button"
                    onClick={onDismissBtw}
                    className="tui-btn tui-btn-ghost !h-[20px] !px-1.5 !text-[11px]"
                    aria-label="Fechar card /btw"
                  >
                    [x]
                  </button>
                ) : null}
              </div>
            </div>

            <div className="tui-scroll px-3 py-2 max-h-[220px] overflow-y-auto">
              {btwState.loading ? (
                <div
                  className="tui-pulse text-[12px]"
                  style={{ color: "var(--fg-muted)" }}
                >
                  Consultando pergunta lateral sem interromper o turno...
                </div>
              ) : btwState.error ? (
                <div className="text-[12px]" style={{ color: "var(--status-danger)" }}>
                  {btwState.error.message}
                </div>
              ) : btwState.response ? (
                <MarkdownContent text={btwState.response.answer} />
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Slash Command Autocomplete Popover */}
        {slashMenuOpen ? (
          <div
            className="tui-reveal absolute bottom-full left-0 right-0 mb-2 rounded-[4px] overflow-hidden z-30"
            style={{
              backgroundColor: "var(--bg-composer-bar)",
              border: "1px solid var(--border-strong)",
              boxShadow: "0 12px 32px rgba(0, 0, 0, 0.52)",
            }}
          >
            <div
              className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <span
                className="font-semibold tracking-[0.04em] uppercase"
                style={{ color: "var(--fg-secondary)" }}
              >
                SLASH COMMANDS ({filteredSlash.length})
              </span>
              <span
                className="hidden sm:inline"
                style={{ color: "var(--fg-subtle)" }}
              >
                Enter executar · Tab completar · Esc fechar
              </span>
            </div>

            <div
              className="tui-scroll max-h-[260px] overflow-y-auto p-1"
              role="listbox"
              aria-label="Comandos slash"
            >
              {filteredSlash.map((item, idx) => {
                const isHighlighted = idx === highlightedSlashIdx;
                return (
                  <button
                    key={item.command}
                    ref={(el) => {
                      slashOptionRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isHighlighted}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setHighlightedSlashIdx(idx)}
                    onClick={() => applySlashCommand(item, "execute")}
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
                    <div className="flex items-center gap-2 min-w-0 shrink-0">
                      <span
                        className="font-semibold"
                        style={{ color: "var(--accent-amber)" }}
                      >
                        {item.command}
                      </span>
                      {item.argumentHint ? (
                        <span
                          className="text-[11.5px]"
                          style={{ color: "var(--fg-subtle)" }}
                        >
                          {item.argumentHint}
                        </span>
                      ) : null}
                      {item.source === "acp" ? (
                        <span
                          className="text-[10px] font-semibold tracking-[0.04em] px-1 rounded-[2px]"
                          style={{
                            backgroundColor: "var(--bg-elevated)",
                            color: "var(--status-info)",
                            border: "1px solid var(--border-default)",
                          }}
                        >
                          ACP
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="truncate text-[12px]"
                        style={{ color: "var(--fg-muted)" }}
                        title={item.description}
                      >
                        {item.description}
                      </span>
                      {item.shortcut ? (
                        <span className="tui-kbd shrink-0">{item.shortcut}</span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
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

        {/* Inline Media Validation Error Strip */}
        {mediaError ? (
          <div
            role="alert"
            className="tui-reveal mb-2 px-3 py-1.5 rounded-[3px] flex items-center justify-between gap-2 text-[12px]"
            style={{
              backgroundColor: "#261A1A",
              border: "1px solid #5C2E2E",
              borderLeft: "3px solid var(--status-danger)",
              color: "var(--fg-primary)",
            }}
          >
            <span className="truncate">{mediaError}</span>
            <button
              type="button"
              onClick={() => setMediaError(null)}
              className="tui-btn tui-btn-ghost !h-[20px] !px-1.5 !text-[11px] shrink-0"
              aria-label="Fechar aviso de midia"
            >
              [x]
            </button>
          </div>
        ) : null}

        {/* Attached Media Cards & Files */}
        {mediaItems.length > 0 || attachments.length > 0 || inspectingMedia ? (
          <div
            data-media-strip="true"
            className="flex flex-wrap items-center gap-2 mb-2"
          >
            {mediaItems.map((item) => (
              <div
                key={item.id}
                data-media-card="true"
                className="inline-flex items-center gap-2 rounded-[3px] overflow-hidden pr-2"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  border: "1px solid var(--border-default)",
                  color: "var(--fg-secondary)",
                }}
              >
                {item.kind === "image" && item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt={item.name}
                    className="w-[40px] h-[40px] object-cover shrink-0"
                    style={{ borderRight: "1px solid var(--border-subtle)" }}
                  />
                ) : (
                  <span
                    className="w-[40px] h-[40px] flex items-center justify-center text-[10px] font-semibold tracking-[0.04em] shrink-0"
                    style={{
                      backgroundColor: "var(--bg-composer-bar)",
                      borderRight: "1px solid var(--border-subtle)",
                      color:
                        item.kind === "image"
                          ? "var(--status-info)"
                          : "var(--fg-muted)",
                    }}
                  >
                    {item.kind === "image" ? "IMG" : "FILE"}
                  </span>
                )}
                <div className="min-w-0 py-0.5">
                  <div
                    className="text-[11.5px] truncate max-w-[160px]"
                    style={{ color: "var(--fg-primary)" }}
                    title={item.path ?? item.name}
                  >
                    {item.name}
                  </div>
                  <div
                    className="text-[10.5px]"
                    style={{ color: "var(--fg-subtle)" }}
                  >
                    {formatMediaSize(item.sizeBytes)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setMediaItems((prev) => prev.filter((m) => m.id !== item.id))
                  }
                  className="bg-transparent border-0 p-0 cursor-pointer text-[11px] hover:text-[#EB6F6F]"
                  style={{ color: "var(--fg-muted)" }}
                  aria-label={`Remover midia ${item.name}`}
                >
                  x
                </button>
              </div>
            ))}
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
            {inspectingMedia ? (
              <span
                className="tui-pulse text-[11.5px]"
                style={{ color: "var(--fg-muted)" }}
              >
                Processando anexo...
              </span>
            ) : null}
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
              onPaste={handlePaste}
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
                  selectedMentions.length === 0 &&
                  mediaItems.length === 0)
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
