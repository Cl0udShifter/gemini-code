import { useEffect, useRef, useState } from "react";
import type {
  ElicitationAction,
  ErrorPayload,
  FileDiff,
  PermissionDecision,
  SessionState,
  SessionSummary,
  ToolCallState,
  Workspace,
} from "../lib/ipc";
import type { TranscriptEntry } from "../state/transcript";
import { describeError } from "../lib/errors";
import { copyToClipboard, isTauriRuntime, pickFolderDialog } from "../lib/desktop";
import { DiffViewer } from "./DiffViewer";
import { ElicitationCard } from "./ElicitationCard";
import { MarkdownContent } from "./MarkdownContent";
import { MENTION_KIND_META } from "../lib/mentions";

interface TranscriptViewProps {
  workspace: Workspace | null;
  session: SessionState | null;
  sessionSummary: SessionSummary | null;
  startingSession: boolean;
  loadingHistory: boolean;
  resumedWithoutHistory: boolean;
  entries: TranscriptEntry[];
  globalError: ErrorPayload | null;
  onAddWorkspace: (path: string) => void;
  onRenameSession: (conversationId: string, title: string) => void;
  onRestartSession: () => void;
  onRespondPermission: (requestId: string, decision: PermissionDecision) => void;
  onRespondElicitation: (
    requestId: string,
    action: ElicitationAction,
    content?: Record<string, unknown> | null
  ) => void;
  onOpenStderr: () => void;
  onDismissGlobalError: () => void;
  onOpenDiffInPane?: (diff: FileDiff) => void;
  onOpenFile?: (filePath: string, line?: number | null) => void;
}

function statusBadge(status: SessionState["status"] | undefined) {
  switch (status) {
    case "running":
      return { text: "[RUNNING]", color: "var(--accent-amber)", pulse: true };
    case "awaiting_permission":
      return { text: "[AWAITING PERMISSION]", color: "var(--accent-amber)", pulse: false };
    case "awaiting_question":
      return { text: "[AWAITING QUESTION]", color: "var(--status-info)", pulse: false };
    case "error":
      return { text: "[ERROR]", color: "var(--status-danger)", pulse: false };
    default:
      return { text: "[IDLE]", color: "var(--fg-muted)", pulse: false };
  }
}

function summarizeToolParams(params: Record<string, unknown>): string {
  for (const key of ["path", "file", "command", "query", "pattern", "url"]) {
    const val = params[key];
    if (typeof val === "string" && val.trim()) {
      return val;
    }
  }
  const keys = Object.keys(params);
  if (keys.length === 0) return "";
  return `${keys.length} param${keys.length > 1 ? "s" : ""}`;
}

function ToolRow({
  tool,
  restored,
  onOpenDiffInPane,
  onOpenFile,
}: {
  tool: ToolCallState;
  restored?: boolean;
  onOpenDiffInPane?: (diff: FileDiff) => void;
  onOpenFile?: (filePath: string, line?: number | null) => void;
}) {
  const [expanded, setExpanded] = useState(
    restored ? false : Boolean(tool.error || tool.diff)
  );
  const [copied, setCopied] = useState(false);

  const statusColor =
    tool.status === "done"
      ? "var(--status-success)"
      : tool.status === "awaiting_permission"
        ? "var(--accent-amber)"
        : tool.status === "denied" || tool.status === "error"
          ? "var(--status-danger)"
          : "var(--fg-muted)";

  const summary = summarizeToolParams(tool.parameters);
  const paramsJson = JSON.stringify(tool.parameters, null, 2);

  const handleCopyOutput = async () => {
    const payload = tool.output ?? tool.error ?? paramsJson;
    const ok = await copyToClipboard(payload);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <div
      className="py-2.5"
      style={{ borderBottom: "1px solid var(--border-subtle)" }}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full text-left flex items-center justify-between gap-3 bg-transparent border-0 p-0 cursor-pointer text-[12.5px]"
        style={{ fontFamily: "var(--font-tui)", color: "var(--fg-secondary)" }}
        aria-expanded={expanded}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`text-[11px] font-semibold tracking-[0.04em] shrink-0 w-[56px] ${
              tool.status === "running" ? "tui-pulse" : ""
            }`}
            style={{ color: statusColor }}
          >
            TOOL
          </span>
          <span className="font-medium shrink-0" style={{ color: "var(--fg-secondary)" }}>
            {tool.name}
          </span>
          {summary ? (
            <span className="truncate" style={{ color: "var(--fg-subtle)" }}>
              {summary}
            </span>
          ) : null}
        </div>
        <span className="shrink-0 text-[12px]" style={{ color: "var(--fg-subtle)" }}>
          {tool.status}
          {tool.durationMs !== null ? ` · ${tool.durationMs}ms` : ""}{" "}
          {expanded ? "[-]" : "[+]"}
        </span>
      </button>

      {expanded ? (
        <div
          className="mt-2.5 ml-[68px] rounded-[3px] overflow-hidden"
          style={{
            backgroundColor: "var(--bg-elevated)",
            border: "1px solid var(--border-default)",
          }}
        >
          <div
            className="px-3 py-1.5 flex items-center justify-between text-[11.5px]"
            style={{
              backgroundColor: "var(--bg-composer-bar)",
              borderBottom: "1px solid var(--border-subtle)",
              color: "var(--fg-muted)",
            }}
          >
            <span>call:{tool.callId}</span>
            <div className="flex items-center gap-1.5">
              {onOpenFile &&
              typeof (tool.parameters.path ?? tool.parameters.file) === "string" &&
              String(tool.parameters.path ?? tool.parameters.file).trim() ? (
                <button
                  type="button"
                  onClick={() =>
                    onOpenFile(String(tool.parameters.path ?? tool.parameters.file).trim())
                  }
                  className="tui-btn tui-btn-ghost !h-[20px] !px-1.5 !text-[11px]"
                >
                  Abrir arquivo
                </button>
              ) : null}
              {tool.diff && onOpenDiffInPane ? (
                <button
                  type="button"
                  onClick={() => onOpenDiffInPane(tool.diff!)}
                  className="tui-btn tui-btn-ghost !h-[20px] !px-1.5 !text-[11px]"
                >
                  Abrir no painel
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleCopyOutput()}
                className="tui-btn tui-btn-ghost !h-[20px] !px-1.5 !text-[11px]"
              >
                {copied ? "copied" : "copy"}
              </button>
            </div>
          </div>

          {Object.keys(tool.parameters).length > 0 ? (
            <pre
              className="tui-literal-code tui-scroll m-0 px-3 py-2 text-[12px] overflow-x-auto max-h-[160px]"
              style={{
                color: "var(--fg-muted)",
                borderBottom:
                  tool.output || tool.error || tool.diff
                    ? "1px solid var(--border-subtle)"
                    : "none",
              }}
            >
              {paramsJson}
            </pre>
          ) : null}

          {tool.output ? (
            <pre
              className="tui-literal-code tui-scroll m-0 px-3 py-2 text-[12.5px] overflow-x-auto max-h-[260px]"
              style={{ color: "var(--fg-secondary)" }}
            >
              {tool.output}
            </pre>
          ) : null}

          {tool.error ? (
            <div
              className="px-3 py-2 text-[12.5px]"
              style={{
                backgroundColor: "var(--status-danger-tint)",
                color: "var(--diff-del-fg)",
              }}
            >
              {tool.error}
            </div>
          ) : null}

          {tool.diff ? <DiffViewer diff={tool.diff} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function ThinkingRow({ text, streaming }: { text: string; streaming: boolean }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      className="py-2.5"
      style={{ borderBottom: "1px solid var(--border-subtle)" }}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full text-left flex items-center gap-3 bg-transparent border-0 p-0 cursor-pointer text-[12.5px]"
        style={{ fontFamily: "var(--font-tui)", color: "var(--fg-muted)" }}
        aria-expanded={expanded}
      >
        <span
          className={`text-[11px] font-semibold tracking-[0.04em] shrink-0 w-[56px] ${
            streaming ? "tui-pulse" : ""
          }`}
          style={{ color: "var(--fg-subtle)" }}
        >
          THINK
        </span>
        <span>
          {expanded ? "[-]" : "[+]"} Raciocinio interno
          {streaming ? " (em andamento...)" : ""}
        </span>
      </button>

      {expanded ? (
        <div
          className="mt-2 ml-[68px] pl-3 text-[12.5px] leading-[1.55] whitespace-pre-wrap"
          style={{
            borderLeft: "1px solid var(--border-default)",
            color: "var(--fg-muted)",
          }}
        >
          {text}
          {streaming ? <span className="tui-cursor" aria-hidden="true" /> : null}
        </div>
      ) : null}
    </div>
  );
}

function ErrorBlock({
  error,
  onRestart,
  onOpenStderr,
}: {
  error: ErrorPayload;
  onRestart: () => void;
  onOpenStderr: () => void;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const info = describeError(error);

  return (
    <div
      className="my-3 rounded-[3px] p-3.5 space-y-2"
      style={{
        backgroundColor: "#261A1A",
        border: "1px solid #5C2E2E",
        borderLeft: "3px solid var(--status-danger)",
      }}
      role="alert"
    >
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <div className="flex items-center gap-2.5">
          <span
            className="text-[11px] font-semibold tracking-[0.04em]"
            style={{ color: "var(--status-danger)" }}
          >
            ERR
          </span>
          <span className="font-semibold">{info.title}</span>
        </div>
        <span className="text-[11px]" style={{ color: "var(--fg-muted)" }}>
          {info.code}
        </span>
      </div>

      <p className="m-0 text-[13px]" style={{ color: "var(--fg-secondary)" }}>
        {info.description}
      </p>
      <p className="m-0 text-[12px]" style={{ color: "var(--fg-muted)" }}>
        {info.recoveryHint}
      </p>

      {error.details ? (
        <div>
          <button
            type="button"
            onClick={() => setDetailsOpen((v) => !v)}
            className="bg-transparent border-0 p-0 text-[12px] cursor-pointer"
            style={{ color: "var(--fg-muted)", fontFamily: "var(--font-tui)" }}
          >
            {detailsOpen ? "[-] Ocultar detalhes" : "[+] Ver detalhes tecnicos"}
          </button>
          {detailsOpen ? (
            <pre
              className="tui-literal-code tui-scroll mt-1.5 m-0 p-2 rounded-[2px] text-[12px] overflow-x-auto"
              style={{
                backgroundColor: "var(--bg-canvas)",
                color: "var(--diff-del-fg)",
              }}
            >
              {error.details}
            </pre>
          ) : null}
        </div>
      ) : null}

      <div className="pt-1 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onRestart}
          className="tui-btn tui-btn-primary !h-[28px] !text-[12.5px]"
        >
          Restart session
        </button>
        <button
          type="button"
          onClick={onOpenStderr}
          className="tui-btn tui-btn-secondary !h-[28px] !text-[12.5px]"
        >
          Open stderr
        </button>
      </div>
    </div>
  );
}

export function TranscriptView({
  workspace,
  session,
  sessionSummary,
  startingSession,
  loadingHistory,
  resumedWithoutHistory,
  entries,
  globalError,
  onAddWorkspace,
  onRenameSession,
  onRestartSession,
  onRespondPermission,
  onRespondElicitation,
  onOpenStderr,
  onDismissGlobalError,
  onOpenDiffInPane,
  onOpenFile,
}: TranscriptViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [manualWsPath, setManualWsPath] = useState("");
  const [editingHeaderTitle, setEditingHeaderTitle] = useState(false);
  const [headerTitleDraft, setHeaderTitleDraft] = useState("");

  const lastEntry = entries[entries.length - 1];
  const lastTextLen =
    lastEntry && (lastEntry.kind === "assistant" || lastEntry.kind === "thinking")
      ? lastEntry.text.length
      : 0;
  const endsWithHistoryDivider = lastEntry?.kind === "divider";

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (endsWithHistoryDivider || distanceFromBottom < 140 || entries.length <= 2) {
      el.scrollTop = el.scrollHeight;
    }
  }, [entries.length, lastTextLen, endsWithHistoryDivider, session?.sessionId]);

  const badge = statusBadge(session?.status);
  const sessionTitle = sessionSummary?.title ?? "Nova sessao";

  useEffect(() => {
    setEditingHeaderTitle(false);
    setHeaderTitleDraft("");
  }, [session?.conversationId]);

  const startHeaderRename = () => {
    if (!workspace || !session) return;
    setEditingHeaderTitle(true);
    setHeaderTitleDraft(sessionTitle);
  };

  const commitHeaderRename = () => {
    if (!session) {
      setEditingHeaderTitle(false);
      return;
    }
    const clean = headerTitleDraft.trim();
    setEditingHeaderTitle(false);
    setHeaderTitleDraft("");
    if (clean && clean !== sessionTitle) {
      onRenameSession(session.conversationId, clean);
    }
  };

  const handleBrowseWorkspace = async () => {
    const picked = await pickFolderDialog("Selecionar pasta de projeto");
    if (picked) {
      onAddWorkspace(picked);
    }
  };

  const [lightboxImage, setLightboxImage] = useState<{
    name: string;
    src: string;
  } | null>(null);

  useEffect(() => {
    if (!lightboxImage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setLightboxImage(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [lightboxImage]);

  return (
    <div
      ref={scrollRef}
      role="log"
      aria-live="polite"
      aria-label="Historico da sessao"
      className="tui-scroll flex-1 overflow-y-auto px-6 py-5 min-h-0"
      style={{ backgroundColor: "var(--bg-canvas)" }}
    >
      <div className="mx-auto max-w-[960px]">
        {/* Session Header Rule */}
        <header
          className="pb-3 mb-4 flex items-start justify-between gap-4"
          style={{ borderBottom: "1px solid var(--border-default)" }}
        >
          <div className="min-w-0 flex items-start gap-2.5">
            <div className="min-w-0">
              {workspace && session && editingHeaderTitle ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    commitHeaderRename();
                  }}
                >
                  <input
                    type="text"
                    value={headerTitleDraft}
                    onChange={(e) => setHeaderTitleDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        setEditingHeaderTitle(false);
                        setHeaderTitleDraft("");
                      }
                    }}
                    onBlur={commitHeaderRename}
                    aria-label="Renomear titulo da sessao"
                    className="tui-field h-[26px] px-2 text-[14px] font-semibold w-[280px] max-w-full"
                    autoFocus
                  />
                </form>
              ) : (
                <h1
                  key={workspace ? sessionTitle : "no-ws"}
                  onDoubleClick={startHeaderRename}
                  className="tui-reveal m-0 text-[15px] font-semibold leading-[1.4] truncate cursor-text"
                  title={
                    workspace && session
                      ? `${sessionTitle} (duplo clique para renomear)`
                      : undefined
                  }
                >
                  {workspace ? sessionTitle : "Nenhum workspace ativo"}
                </h1>
              )}
              <div
                className="text-[12px] truncate"
                style={{ color: "var(--fg-muted)" }}
                title={workspace?.path}
              >
                {workspace
                  ? workspace.path
                  : "Adicione uma pasta local para iniciar o agy acp."}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span
              className={`text-[12px] font-medium ${badge.pulse ? "tui-pulse" : ""}`}
              style={{ color: badge.color }}
            >
              {badge.text}
            </span>
          </div>
        </header>

        {/* Global recoverable error banner */}
        {globalError ? (
          <div
            className="mb-4 p-3 rounded-[3px] flex items-start justify-between gap-3 text-[12.5px]"
            style={{
              backgroundColor: "#261A1A",
              border: "1px solid #5C2E2E",
              borderLeft: "3px solid var(--status-danger)",
            }}
            role="alert"
          >
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold">
                {describeError(globalError).title}{" "}
                <span className="text-[11px] font-normal" style={{ color: "var(--fg-muted)" }}>
                  ({globalError.code})
                </span>
              </div>
              <div style={{ color: "var(--fg-secondary)" }}>{globalError.message}</div>
            </div>
            <button
              type="button"
              onClick={onDismissGlobalError}
              className="tui-btn tui-btn-ghost !h-[22px] !px-2 !text-[11px] shrink-0"
              aria-label="Dispensar erro"
            >
              [x]
            </button>
          </div>
        ) : null}

        {/* Empty State 1: No Workspace Configured */}
        {!workspace ? (
          <section
            className="my-8 p-5 rounded-[3px] space-y-4 max-w-[620px]"
            style={{
              backgroundColor: "var(--bg-elevated)",
              border: "1px solid var(--border-default)",
            }}
          >
            <div className="space-y-1">
              <div className="text-[14px] font-semibold">
                Abra um diretorio de projeto para iniciar uma sessao
              </div>
              <p className="m-0 text-[13px]" style={{ color: "var(--fg-muted)" }}>
                O processo oculto `agy acp` executa diretamente na pasta do workspace escolhido,
                preservando seu historico local e permissoes interativas.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isTauriRuntime() ? (
                <button
                  type="button"
                  onClick={() => void handleBrowseWorkspace()}
                  className="tui-btn tui-btn-primary"
                >
                  Selecionar pasta...
                </button>
              ) : null}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (manualWsPath.trim()) {
                    onAddWorkspace(manualWsPath);
                    setManualWsPath("");
                  }
                }}
                className="flex items-center gap-2 flex-1 min-w-[260px]"
              >
                <input
                  type="text"
                  value={manualWsPath}
                  onChange={(e) => setManualWsPath(e.target.value)}
                  placeholder="C:\Users\...\meu-projeto"
                  className="tui-field flex-1 h-[30px] px-2.5 min-w-0"
                />
                <button type="submit" className="tui-btn tui-btn-secondary">
                  Abrir
                </button>
              </form>
            </div>
          </section>
        ) : startingSession ? (
          <div className="py-6 flex items-center gap-3 text-[13px]" style={{ color: "var(--fg-muted)" }}>
            <span
              className="text-[11px] font-semibold w-[56px] tui-pulse"
              style={{ color: "var(--accent-amber)" }}
            >
              INIT
            </span>
            <span>Iniciando processo oculto agy acp no workspace {workspace.label}...</span>
          </div>
        ) : loadingHistory && entries.length === 0 ? (
          <div
            className="py-6 flex items-center gap-3 text-[13px]"
            style={{ color: "var(--fg-muted)" }}
            role="status"
          >
            <span
              className="text-[11px] font-semibold tracking-[0.04em] shrink-0 w-[56px] tui-pulse"
              style={{ color: "var(--accent-amber)" }}
            >
              LOAD
            </span>
            <span>Carregando historico da sessao...</span>
          </div>
        ) : entries.length === 0 ? (
          /* Empty State 2: Clean Ready Session (Zero Boilerplate Cards) */
          <section className="py-6 space-y-4">
            <div className="flex items-baseline gap-3">
              <span
                className="text-[11px] font-semibold tracking-[0.04em] shrink-0 w-[56px]"
                style={{ color: "var(--accent-amber)" }}
              >
                READY
              </span>
              <div className="space-y-1.5 text-[13.5px]">
                <div style={{ color: "var(--fg-primary)" }}>
                  Sessao pronta em <strong>{workspace.label}</strong> com{" "}
                  <span style={{ color: "var(--accent-amber)" }}>
                    {session?.model ?? "modelo padrao"}
                  </span>{" "}
                  ({session?.mode ?? "default"}).
                </div>
                <div className="text-[12.5px]" style={{ color: "var(--fg-muted)" }}>
                  Todas as edicoes de arquivo e comandos exigem aprovacao explicita conforme o modo
                  ativo.
                </div>
                {resumedWithoutHistory ? (
                  <div className="text-[12px]" style={{ color: "var(--fg-subtle)" }}>
                    Sessao retomada sem historico reproduzivel no agy.
                  </div>
                ) : null}
              </div>
            </div>

            <div
              className="ml-[68px] pt-3 flex flex-wrap gap-x-6 gap-y-2 text-[12px]"
              style={{
                borderTop: "1px solid var(--border-subtle)",
                color: "var(--fg-muted)",
              }}
            >
              <span>
                <span className="tui-kbd mr-1.5">Ctrl+K</span> Command Palette
              </span>
              <span>
                <span className="tui-kbd mr-1.5">Shift+Tab</span> Alternar modo
              </span>
              <span>
                <span className="tui-kbd mr-1.5">/</span> Comandos slash
              </span>
              <span>
                <span className="tui-kbd mr-1.5">Ctrl+J</span> Painel stderr
              </span>
            </div>
          </section>
        ) : (
          /* Populated Transcript Stream */
          <div>
            {entries.map((entry) => {
              if (entry.kind === "user") {
                return (
                  <div
                    key={entry.id}
                    className="py-3"
                    style={{ borderBottom: "1px solid var(--border-subtle)" }}
                  >
                    <div className="flex items-baseline gap-3">
                      <span
                        className="text-[11px] font-semibold tracking-[0.04em] shrink-0 w-[56px]"
                        style={{ color: "var(--accent-amber)" }}
                      >
                        YOU
                      </span>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="text-[14px] whitespace-pre-wrap break-words">
                          {entry.text}
                        </div>
                        {entry.media && entry.media.length > 0 ? (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {entry.media.map((item, idx) => {
                              if (item.kind === "image" && item.previewUrl) {
                                return (
                                  <button
                                    key={`media-${idx}-${item.name}`}
                                    type="button"
                                    onClick={() =>
                                      setLightboxImage({
                                        name: item.name,
                                        src: item.previewUrl!,
                                      })
                                    }
                                    title={`Ampliar ${item.name}`}
                                    className="group inline-flex items-center gap-2 pr-2.5 rounded-[3px] overflow-hidden cursor-pointer text-left"
                                    style={{
                                      backgroundColor: "var(--bg-elevated)",
                                      border: "1px solid var(--border-default)",
                                      color: "var(--fg-secondary)",
                                      fontFamily: "var(--font-tui)",
                                    }}
                                  >
                                    <img
                                      src={item.previewUrl}
                                      alt={item.name}
                                      className="w-[48px] h-[48px] object-cover shrink-0"
                                      style={{
                                        borderRight: "1px solid var(--border-subtle)",
                                      }}
                                    />
                                    <div className="min-w-0 py-1">
                                      <div className="text-[11.5px] truncate max-w-[180px]">
                                        {item.name}
                                      </div>
                                      <div
                                        className="text-[10.5px]"
                                        style={{ color: "var(--fg-subtle)" }}
                                      >
                                        {item.mimeType}
                                      </div>
                                    </div>
                                  </button>
                                );
                              }

                              const clickablePath = Boolean(item.path && onOpenFile);
                              const badgeLabel = item.kind === "image" ? "IMG" : "FILE";
                              const badgeColor =
                                item.kind === "image"
                                  ? "var(--status-info)"
                                  : "var(--fg-secondary)";

                              if (clickablePath && item.path) {
                                return (
                                  <button
                                    key={`media-${idx}-${item.name}`}
                                    type="button"
                                    onClick={() => onOpenFile?.(item.path!)}
                                    title={item.path}
                                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[2px] text-[11.5px] cursor-pointer hover:bg-[#2E2A28]"
                                    style={{
                                      backgroundColor: "var(--bg-elevated)",
                                      border: "1px solid var(--border-default)",
                                      color: "var(--fg-secondary)",
                                      fontFamily: "var(--font-tui)",
                                    }}
                                  >
                                    <span
                                      className="text-[10px] font-semibold tracking-[0.04em]"
                                      style={{ color: badgeColor }}
                                    >
                                      {badgeLabel}
                                    </span>
                                    <span className="truncate max-w-[220px]">
                                      {item.name}
                                    </span>
                                  </button>
                                );
                              }

                              return (
                                <span
                                  key={`media-${idx}-${item.name}`}
                                  title={item.path ?? item.mimeType}
                                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[2px] text-[11.5px]"
                                  style={{
                                    backgroundColor: "var(--bg-elevated)",
                                    border: "1px solid var(--border-default)",
                                    color: "var(--fg-muted)",
                                  }}
                                >
                                  <span
                                    className="text-[10px] font-semibold tracking-[0.04em]"
                                    style={{ color: badgeColor }}
                                  >
                                    {badgeLabel}
                                  </span>
                                  <span className="truncate max-w-[220px]">
                                    {item.name}
                                  </span>
                                </span>
                              );
                            })}
                          </div>
                        ) : null}
                        {entry.attachments.length > 0 ||
                        (entry.mentions && entry.mentions.length > 0) ? (
                          <div className="flex flex-wrap gap-1.5">
                            {entry.mentions?.map((mention) => {
                              const meta = MENTION_KIND_META[mention.kind];
                              const label = mention.label || mention.target;
                              const clickableFile =
                                mention.kind === "file" && Boolean(onOpenFile);
                              if (clickableFile) {
                                return (
                                  <button
                                    key={`${mention.kind}:${mention.target}`}
                                    type="button"
                                    onClick={() => onOpenFile?.(mention.target)}
                                    title={mention.target}
                                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[2px] text-[11.5px] cursor-pointer hover:bg-[#2E2A28]"
                                    style={{
                                      backgroundColor: "var(--bg-elevated)",
                                      border: "1px solid var(--border-default)",
                                      color: "var(--fg-secondary)",
                                      fontFamily: "var(--font-tui)",
                                    }}
                                  >
                                    <span
                                      className="text-[10px] font-semibold tracking-[0.04em]"
                                      style={{ color: meta.color }}
                                    >
                                      {meta.badge}
                                    </span>
                                    <span className="truncate max-w-[220px]">{label}</span>
                                  </button>
                                );
                              }
                              return (
                                <span
                                  key={`${mention.kind}:${mention.target}`}
                                  title={mention.target}
                                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[2px] text-[11.5px]"
                                  style={{
                                    backgroundColor: "var(--bg-elevated)",
                                    border: "1px solid var(--border-default)",
                                    color: "var(--fg-muted)",
                                  }}
                                >
                                  <span
                                    className="text-[10px] font-semibold tracking-[0.04em]"
                                    style={{ color: meta.color }}
                                  >
                                    {meta.badge}
                                  </span>
                                  <span className="truncate max-w-[220px]">{label}</span>
                                </span>
                              );
                            })}
                            {entry.attachments.map((file) => (
                              <span
                                key={file}
                                className="px-2 py-0.5 rounded-[2px] text-[11.5px]"
                                style={{
                                  backgroundColor: "var(--bg-elevated)",
                                  border: "1px solid var(--border-default)",
                                  color: "var(--fg-muted)",
                                }}
                              >
                                @{file.split(/[\\/]/).pop()}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              }

              if (entry.kind === "thinking") {
                return (
                  <ThinkingRow
                    key={entry.id}
                    text={entry.text}
                    streaming={entry.streaming}
                  />
                );
              }

              if (entry.kind === "tool") {
                return (
                  <ToolRow
                    key={entry.id}
                    tool={entry.tool}
                    restored={entry.restored}
                    onOpenDiffInPane={onOpenDiffInPane}
                    onOpenFile={onOpenFile}
                  />
                );
              }

              if (entry.kind === "assistant") {
                return (
                  <div
                    key={entry.id}
                    className="py-3.5"
                    style={{ borderBottom: "1px solid var(--border-subtle)" }}
                  >
                    <div className="flex items-baseline gap-3">
                      <span
                        className="text-[11px] font-semibold tracking-[0.04em] shrink-0 w-[56px]"
                        style={{ color: "var(--fg-muted)" }}
                      >
                        AGY
                      </span>
                      <div className="flex-1 min-w-0">
                        <MarkdownContent
                          text={entry.text}
                          streaming={entry.streaming}
                          onOpenFile={onOpenFile}
                        />
                      </div>
                    </div>
                  </div>
                );
              }

              if (entry.kind === "permission") {
                const { request, decision, submitting } = entry;
                const resolved = decision !== null;
                const accent =
                  decision === "allow_once"
                    ? "var(--status-success)"
                    : decision === "deny"
                      ? "var(--status-danger)"
                      : "var(--accent-amber)";

                return (
                  <section
                    key={entry.id}
                    role="region"
                    aria-live="assertive"
                    aria-label={`Permissao pendente para ${request.toolName}`}
                    className="tui-reveal my-4 rounded-[3px] overflow-hidden"
                    style={{
                      backgroundColor: "var(--bg-elevated)",
                      border: "1px solid var(--border-default)",
                      borderLeft: `3px solid ${accent}`,
                    }}
                  >
                    {/* Inline Ledger Header */}
                    <div
                      className="px-3.5 py-2.5 flex items-center justify-between gap-4 text-[12.5px]"
                      style={{ borderBottom: "1px solid var(--border-default)" }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="text-[11px] font-semibold tracking-[0.04em] shrink-0"
                          style={{ color: accent }}
                        >
                          PERM
                        </span>
                        <span className="font-semibold shrink-0" style={{ color: accent }}>
                          {request.toolName}
                        </span>
                        <span className="truncate" style={{ color: "var(--fg-primary)" }}>
                          {request.diff?.path ?? request.summary}
                        </span>
                        {request.diff ? (
                          <span className="shrink-0">
                            <span style={{ color: "var(--diff-add-sign)" }}>
                              +{request.diff.additions}
                            </span>{" "}
                            <span style={{ color: "var(--diff-del-sign)" }}>
                              -{request.diff.deletions}
                            </span>
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {request.diff && onOpenDiffInPane ? (
                          <button
                            type="button"
                            onClick={() => onOpenDiffInPane(request.diff!)}
                            className="tui-btn tui-btn-ghost !h-[20px] !px-1.5 !text-[11px]"
                          >
                            Abrir no painel
                          </button>
                        ) : null}
                        <span
                          className="text-[11.5px] shrink-0"
                          style={{ color: "var(--fg-muted)" }}
                        >
                          {request.requestId}
                        </span>
                      </div>
                    </div>

                    {/* Inline Unified Diff OR Parameters JSON */}
                    {request.diff ? (
                      <DiffViewer diff={request.diff} compact />
                    ) : (
                      <div className="px-3.5 py-2.5 space-y-1.5">
                        <div className="text-[13px]" style={{ color: "var(--fg-primary)" }}>
                          {request.summary}
                        </div>
                        {Object.keys(request.parameters).length > 0 ? (
                          <pre
                            className="tui-literal-code tui-scroll m-0 p-2.5 rounded-[2px] text-[12px] overflow-x-auto max-h-[220px]"
                            style={{
                              backgroundColor: "var(--bg-canvas)",
                              color: "var(--fg-secondary)",
                            }}
                          >
                            {JSON.stringify(request.parameters, null, 2)}
                          </pre>
                        ) : null}
                      </div>
                    )}

                    {/* Inline Ledger Decision Footer */}
                    <div
                      className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                      style={{
                        backgroundColor: "var(--bg-composer-bar)",
                        borderTop: "1px solid var(--border-default)",
                      }}
                    >
                      <span className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
                        {decision === "allow_once"
                          ? "Aprovado uma vez (allow_once)"
                          : decision === "deny"
                            ? "Negado pelo usuario (deny)"
                            : submitting
                              ? "Enviando decisao ao agy acp..."
                              : "Confirmacao humana obrigatoria antes da execucao"}
                      </span>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={resolved || submitting}
                          onClick={() =>
                            onRespondPermission(request.requestId, "allow_once")
                          }
                          className="tui-btn tui-btn-primary"
                        >
                          <span>Allow once</span>
                          <span className="tui-kbd tui-kbd-on-primary">Y</span>
                        </button>
                        <button
                          type="button"
                          disabled={resolved || submitting}
                          onClick={() => onRespondPermission(request.requestId, "deny")}
                          className="tui-btn tui-btn-secondary"
                        >
                          <span>Deny</span>
                          <span className="tui-kbd">N</span>
                        </button>
                      </div>
                    </div>
                  </section>
                );
              }

              if (entry.kind === "elicitation") {
                return (
                  <ElicitationCard
                    key={entry.id}
                    request={entry.request}
                    action={entry.action}
                    answers={entry.answers}
                    submitting={entry.submitting}
                    onRespond={(action, content) =>
                      onRespondElicitation(entry.request.requestId, action, content)
                    }
                  />
                );
              }

              if (entry.kind === "error") {
                return (
                  <ErrorBlock
                    key={entry.id}
                    error={entry.error}
                    onRestart={onRestartSession}
                    onOpenStderr={onOpenStderr}
                  />
                );
              }

              if (entry.kind === "divider") {
                return (
                  <div
                    key={entry.id}
                    className="my-4 flex items-center gap-3 text-[11px] tracking-[0.04em] select-none"
                    style={{ color: "var(--fg-subtle)" }}
                    role="separator"
                  >
                    <span
                      className="flex-1 h-px"
                      style={{ backgroundColor: "var(--border-default)" }}
                    />
                    <span className="shrink-0 uppercase">{entry.label}</span>
                    <span
                      className="flex-1 h-px"
                      style={{ backgroundColor: "var(--border-default)" }}
                    />
                  </div>
                );
              }

              return (
                <div
                  key={entry.id}
                  className="py-2 text-[12px] ml-[68px]"
                  style={{
                    color:
                      entry.tone === "warning"
                        ? "var(--accent-amber)"
                        : "var(--fg-muted)",
                  }}
                >
                  {entry.text}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {lightboxImage ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview de ${lightboxImage.name}`}
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-6"
          style={{ backgroundColor: "rgba(0, 0, 0, 0.72)" }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-[90vw] max-h-[85vh] flex flex-col rounded-[4px] overflow-hidden"
            style={{
              backgroundColor: "var(--bg-composer-bar)",
              border: "1px solid var(--border-strong)",
              boxShadow: "0 12px 32px rgba(0, 0, 0, 0.52)",
            }}
          >
            <div
              className="px-3 py-2 flex items-center justify-between gap-4 text-[12px]"
              style={{
                backgroundColor: "var(--bg-elevated)",
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <span
                className="truncate font-medium"
                style={{ color: "var(--fg-primary)" }}
              >
                {lightboxImage.name}
              </span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="tui-btn tui-btn-ghost !h-[22px] !px-2 !text-[11px]"
                aria-label="Fechar preview de imagem"
              >
                [x] Esc
              </button>
            </div>
            <div className="p-3 overflow-auto flex items-center justify-center">
              <img
                src={lightboxImage.src}
                alt={lightboxImage.name}
                className="max-w-[82vw] max-h-[72vh] object-contain"
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
