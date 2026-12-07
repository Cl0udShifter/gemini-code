import {
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type {
  DiffViewMode,
  ElicitationAction,
  ErrorPayload,
  FileDiff,
  MultiPaneLayout,
  PaneContent,
  PaneDescriptor,
  PermissionDecision,
  PromptMention,
  SessionContextStatus,
  SessionFilesChangedEvent,
  SessionState,
  SessionSummary,
  SlashCommandInfo,
  Workspace,
} from "../lib/ipc";
import {
  findPendingElicitation,
  findPendingPermission,
  type TranscriptEntry,
} from "../state/transcript";
import type { BtwCardState, ComposerDraftInsert } from "../state/useAppController";
import type { ComposerMediaItem } from "../lib/media";
import { presetCols, presetRows, resizeSplitRatio } from "../state/paneLayout";
import { TranscriptView } from "./TranscriptView";
import { ComposerBar, type IncomingMediaDrop } from "./ComposerBar";
import { AuxPaneView } from "./AuxPaneView";

interface MultiPaneGridProps {
  layout: MultiPaneLayout;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  sessions: SessionSummary[];
  paneSessions: Record<string, SessionState>;
  paneEntries: Record<string, TranscriptEntry[]>;
  activeSession: SessionState | null;
  activeEntries: TranscriptEntry[];
  startingSession: boolean;
  loadingHistory: boolean;
  resumedWithoutHistory: boolean;
  globalError: ErrorPayload | null;
  contextStatus: SessionContextStatus | null;
  showContextAlert: boolean;
  compacting: boolean;
  composerInsert: ComposerDraftInsert | null;
  slashCommands: SlashCommandInfo[];
  btwState: BtwCardState | null;
  onDismissBtw: () => void;
  recentDiffs: Record<string, FileDiff>;
  sessionFilesChanged: SessionFilesChangedEvent | null;
  diffViewMode: DiffViewMode;
  onChangeDiffViewMode: (mode: DiffViewMode) => void;
  onFocusPane: (paneId: string) => void;
  onClosePane: (paneId: string) => void;
  onChangePaneContent: (paneId: string, content: PaneContent) => void;
  onResizeSplit: (axis: "col" | "row", ratios: number[]) => void;
  onAddWorkspace: (path: string) => void;
  onRenameSession: (conversationId: string, title: string) => void;
  onRestartSessionInPane: (paneId: string) => void;
  onRespondPermissionInPane: (
    paneId: string,
    requestId: string,
    decision: PermissionDecision
  ) => void;
  onRespondElicitationInPane: (
    paneId: string,
    requestId: string,
    action: ElicitationAction,
    content?: Record<string, unknown> | null
  ) => void;
  onSendPromptInPane: (
    paneId: string,
    text: string,
    attachments: string[],
    mentions?: PromptMention[],
    media?: ComposerMediaItem[]
  ) => Promise<void>;
  onCancelTurnInPane: (paneId: string) => void;
  onCompactSession: () => void;
  onDismissContextAlert: () => void;
  onOpenStderr: () => void;
  onDismissGlobalError: () => void;
  onOpenDiffInPane: (diff: FileDiff) => void;
  onOpenFile: (filePath: string, line?: number | null) => void;
  onDropSession: (conversationId: string) => void;
  externalDragOver?: boolean;
  nativeFileDragOver?: boolean;
  nativeDroppedMedia?: IncomingMediaDrop | null;
}

export function MultiPaneGrid({
  layout,
  workspaces,
  activeWorkspace,
  sessions,
  paneSessions,
  paneEntries,
  activeSession,
  activeEntries,
  startingSession,
  loadingHistory,
  resumedWithoutHistory,
  globalError,
  contextStatus,
  showContextAlert,
  compacting,
  composerInsert,
  slashCommands,
  btwState,
  onDismissBtw,
  recentDiffs,
  sessionFilesChanged,
  diffViewMode,
  onChangeDiffViewMode,
  onFocusPane,
  onClosePane,
  onChangePaneContent,
  onResizeSplit,
  onAddWorkspace,
  onRenameSession,
  onRestartSessionInPane,
  onRespondPermissionInPane,
  onRespondElicitationInPane,
  onSendPromptInPane,
  onCancelTurnInPane,
  onCompactSession,
  onDismissContextAlert,
  onOpenStderr,
  onDismissGlobalError,
  onOpenDiffInPane,
  onOpenFile,
  onDropSession,
  externalDragOver = false,
  nativeFileDragOver = false,
  nativeDroppedMedia = null,
}: MultiPaneGridProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [fileDragOverPaneId, setFileDragOverPaneId] = useState<string | null>(null);
  const [paneDroppedFiles, setPaneDroppedFiles] = useState<
    Record<string, IncomingMediaDrop>
  >({});
  const cols = presetCols(layout.preset);
  const rows = presetRows(layout.preset);
  const isMulti = layout.panes.length > 1;

  const handleDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
    const types = Array.from(e.dataTransfer.types);
    if (
      types.includes("application/x-gemini-session") ||
      types.includes("text/plain")
    ) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (!dragOver) setDragOver(true);
    }
  };

  const handleDragLeave = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setDragOver(false);
    }
  };

  const handleDrop = (e: ReactDragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const convId =
      e.dataTransfer.getData("application/x-gemini-session") ||
      e.dataTransfer.getData("text/plain");
    if (convId.trim()) {
      onDropSession(convId.trim());
    }
  };

  const dropOverlay = dragOver || externalDragOver ? (
    <div
      className="pointer-events-none absolute inset-2 z-30 rounded-[3px] flex items-center justify-center"
      style={{
        backgroundColor: "rgba(27, 25, 24, 0.72)",
        border: "1px dashed var(--accent-amber)",
      }}
    >
      <span
        className="px-3 py-1.5 rounded-[2px] text-[12px] font-semibold"
        style={{
          backgroundColor: "var(--bg-elevated)",
          border: "1px solid var(--accent-amber)",
          color: "var(--accent-amber)",
        }}
      >
        Solte para abrir sessao em painel dividido
      </span>
    </div>
  ) : null;

  const startDrag = (
    axis: "col" | "row",
    dividerIndex: number,
    e: ReactPointerEvent<HTMLDivElement>
  ) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const totalSize = axis === "col" ? rect.width : rect.height;
    if (totalSize <= 0) return;

    const startPos = axis === "col" ? e.clientX : e.clientY;
    const initialRatios = axis === "col" ? [...layout.colRatios] : [...layout.rowRatios];
    let latestRatios = initialRatios;

    const onMove = (ev: PointerEvent) => {
      const currentPos = axis === "col" ? ev.clientX : ev.clientY;
      const deltaFraction = (currentPos - startPos) / totalSize;
      latestRatios = resizeSplitRatio(initialRatios, dividerIndex, deltaFraction, 0.15);
      onResizeSplit(axis, latestRatios);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      onResizeSplit(axis, latestRatios);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const renderPane = (pane: PaneDescriptor, index: number) => {
    const isActive = pane.id === layout.activePaneId;
    const paneSession = isActive
      ? activeSession
      : (paneSessions[pane.id] ?? null);
    const paneEntryList = isActive
      ? activeEntries
      : (paneEntries[pane.id] ?? []);
    const paneWorkspace =
      workspaces.find(
        (w) =>
          w.path.trim().toLowerCase() ===
          (paneSession?.workspacePath ?? pane.content.workspacePath ?? "")
            .trim()
            .toLowerCase()
      ) ?? activeWorkspace;
    const paneSummary = paneSession
      ? (sessions.find((s) => s.conversationId === paneSession.conversationId) ?? null)
      : null;

    const showPaneChrome = isMulti || pane.content.kind !== "chat";

    return (
      <div
        key={pane.id}
        data-pane-id={pane.id}
        data-pane-active={isActive ? "true" : "false"}
        onMouseDown={() => {
          if (!isActive) onFocusPane(pane.id);
        }}
        className="flex-1 flex flex-col min-w-0 min-h-0 relative overflow-hidden"
        style={{
          backgroundColor: "var(--bg-canvas)",
          boxShadow:
            isMulti && isActive
              ? "inset 0 2px 0 0 var(--accent-amber)"
              : "none",
        }}
      >
        {showPaneChrome ? (
          <div
            className="h-[28px] px-2.5 flex items-center justify-between gap-2 shrink-0 select-none text-[11px]"
            style={{
              backgroundColor: "var(--bg-elevated)",
              borderBottom: "1px solid var(--border-subtle)",
              color: "var(--fg-muted)",
            }}
          >
            <span
              className="font-semibold shrink-0"
              style={{
                color: isActive ? "var(--accent-amber)" : "var(--fg-subtle)",
              }}
            >
              [{index + 1}]
            </span>

            {isMulti ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClosePane(pane.id);
                }}
                className="bg-transparent border-0 p-0 cursor-pointer text-[11px] hover:text-[#EB6F6F]"
                style={{ color: "var(--fg-subtle)", fontFamily: "var(--font-tui)" }}
                aria-label={`Fechar painel ${index + 1}`}
                title="Fechar painel"
              >
                [x]
              </button>
            ) : null}
          </div>
        ) : null}

        {pane.content.kind === "chat" ? (
          <div
            className="flex-1 flex flex-col min-w-0 min-h-0 relative"
            onDragOver={(e) => {
              const types = Array.from(e.dataTransfer.types);
              if (types.includes("Files")) {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "copy";
                if (fileDragOverPaneId !== pane.id) {
                  setFileDragOverPaneId(pane.id);
                }
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setFileDragOverPaneId((curr) => (curr === pane.id ? null : curr));
              }
            }}
            onDrop={(e) => {
              const files = Array.from(e.dataTransfer.files ?? []);
              if (files.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                setFileDragOverPaneId(null);
                setPaneDroppedFiles((prev) => ({
                  ...prev,
                  [pane.id]: { id: Date.now(), files },
                }));
              }
            }}
          >
            {fileDragOverPaneId === pane.id || (isActive && nativeFileDragOver) ? (
              <div
                data-media-drop-overlay="true"
                className="pointer-events-none absolute inset-2 z-30 rounded-[3px] flex items-center justify-center"
                style={{
                  backgroundColor: "rgba(27, 25, 24, 0.76)",
                  border: "1px dashed var(--accent-amber)",
                }}
              >
                <span
                  className="px-3 py-1.5 rounded-[2px] text-[12px] font-semibold"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    border: "1px solid var(--accent-amber)",
                    color: "var(--accent-amber)",
                  }}
                >
                  Solte imagens ou arquivos para anexar ao prompt
                </span>
              </div>
            ) : null}
            <TranscriptView
              workspace={paneWorkspace}
              session={paneSession}
              sessionSummary={paneSummary}
              startingSession={isActive ? startingSession : false}
              loadingHistory={isActive ? loadingHistory : false}
              resumedWithoutHistory={isActive ? resumedWithoutHistory : false}
              entries={paneEntryList}
              globalError={isActive ? globalError : null}
              onAddWorkspace={onAddWorkspace}
              onRenameSession={onRenameSession}
              onRestartSession={() => onRestartSessionInPane(pane.id)}
              onRespondPermission={(reqId, decision) =>
                onRespondPermissionInPane(pane.id, reqId, decision)
              }
              onRespondElicitation={(reqId, action, content) =>
                onRespondElicitationInPane(pane.id, reqId, action, content)
              }
              onOpenStderr={onOpenStderr}
              onDismissGlobalError={onDismissGlobalError}
              onOpenDiffInPane={onOpenDiffInPane}
              onOpenFile={onOpenFile}
            />
            <ComposerBar
              session={paneSession}
              workspacePath={paneWorkspace?.path ?? paneSession?.workspacePath ?? null}
              disabled={!paneWorkspace || (isActive && startingSession)}
              hasPendingPermission={Boolean(findPendingPermission(paneEntryList))}
              hasPendingElicitation={Boolean(findPendingElicitation(paneEntryList))}
              draftInsert={isActive ? composerInsert : null}
              incomingMediaDrop={
                paneDroppedFiles[pane.id] ?? (isActive ? nativeDroppedMedia : null)
              }
              contextStatus={isActive ? contextStatus : null}
              showContextAlert={isActive ? showContextAlert : false}
              compacting={isActive ? compacting : false}
              slashCommands={slashCommands}
              btwState={isActive ? btwState : null}
              onDismissBtw={onDismissBtw}
              onCompactNow={onCompactSession}
              onDismissContextAlert={onDismissContextAlert}
              onSend={(text, attachments, mentions, media) =>
                onSendPromptInPane(pane.id, text, attachments, mentions, media)
              }
              onCancel={() => onCancelTurnInPane(pane.id)}
            />
          </div>
        ) : (
          <AuxPaneView
            content={pane.content}
            workspacePath={paneWorkspace?.path ?? null}
            recentDiffs={recentDiffs}
            sessionFilesChanged={sessionFilesChanged}
            diffViewMode={diffViewMode}
            onChangeDiffViewMode={onChangeDiffViewMode}
            onUpdateContent={(next) => onChangePaneContent(pane.id, next)}
            onOpenFile={onOpenFile}
          />
        )}
      </div>
    );
  };

  if (layout.preset === "1x1" || layout.panes.length === 1) {
    return (
      <div
        ref={containerRef}
        data-pane-dropzone="true"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="relative flex-1 flex flex-col min-w-0 min-h-0"
      >
        {renderPane(layout.panes[0], 0)}
        {dropOverlay}
      </div>
    );
  }

  if (rows === 1) {
    // 2x1 or 3x1 horizontal columns with vertical resizable dividers
    return (
      <div
        ref={containerRef}
        data-pane-dropzone="true"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="relative flex-1 flex min-w-0 min-h-0"
      >
        {layout.panes.slice(0, cols).map((pane, colIdx) => {
          const ratio = layout.colRatios[colIdx] ?? 1 / cols;
          return (
            <div
              key={pane.id}
              className="flex min-w-0 min-h-0"
              style={{ flex: `${ratio} 1 0%` }}
            >
              {renderPane(pane, colIdx)}
              {colIdx < cols - 1 ? (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={`Redimensionar coluna ${colIdx + 1}`}
                  onPointerDown={(e) => startDrag("col", colIdx, e)}
                  className="w-[4px] shrink-0 cursor-col-resize group flex items-center justify-center"
                  style={{ backgroundColor: "var(--bg-canvas)" }}
                >
                  <span
                    className="w-[1px] h-full group-hover:w-[2px] transition-all"
                    style={{ backgroundColor: "var(--border-default)" }}
                  />
                </div>
              ) : null}
            </div>
          );
        })}
        {dropOverlay}
      </div>
    );
  }

  // 2x2 grid with 1 horizontal + 1 vertical resizable divider
  const topRow = layout.panes.slice(0, 2);
  const bottomRow = layout.panes.slice(2, 4);
  const row0Ratio = layout.rowRatios[0] ?? 0.5;
  const row1Ratio = layout.rowRatios[1] ?? 0.5;
  const col0Ratio = layout.colRatios[0] ?? 0.5;
  const col1Ratio = layout.colRatios[1] ?? 0.5;

  const renderGridRow = (rowPanes: PaneDescriptor[], offset: number, ratio: number) => (
    <div className="flex min-w-0 min-h-0" style={{ flex: `${ratio} 1 0%` }}>
      {rowPanes[0] ? (
        <div className="flex min-w-0 min-h-0" style={{ flex: `${col0Ratio} 1 0%` }}>
          {renderPane(rowPanes[0], offset)}
        </div>
      ) : null}
      {rowPanes[1] ? (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Redimensionar colunas"
            onPointerDown={(e) => startDrag("col", 0, e)}
            className="w-[4px] shrink-0 cursor-col-resize group flex items-center justify-center"
            style={{ backgroundColor: "var(--bg-canvas)" }}
          >
            <span
              className="w-[1px] h-full group-hover:w-[2px] transition-all"
              style={{ backgroundColor: "var(--border-default)" }}
            />
          </div>
          <div className="flex min-w-0 min-h-0" style={{ flex: `${col1Ratio} 1 0%` }}>
            {renderPane(rowPanes[1], offset + 1)}
          </div>
        </>
      ) : null}
    </div>
  );

  return (
    <div
      ref={containerRef}
      data-pane-dropzone="true"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 flex flex-col min-w-0 min-h-0"
    >
      {renderGridRow(topRow, 0, row0Ratio)}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Redimensionar linhas"
        onPointerDown={(e) => startDrag("row", 0, e)}
        className="h-[4px] shrink-0 cursor-row-resize group flex items-center justify-center"
        style={{ backgroundColor: "var(--bg-canvas)" }}
      >
        <span
          className="h-[1px] w-full group-hover:h-[2px] transition-all"
          style={{ backgroundColor: "var(--border-default)" }}
        />
      </div>
      {renderGridRow(bottomRow, 2, row1Ratio)}
      {dropOverlay}
    </div>
  );
}
