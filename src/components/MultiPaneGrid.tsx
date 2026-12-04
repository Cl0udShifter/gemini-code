import {
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type {
  ErrorPayload,
  FileDiff,
  MultiPaneLayout,
  PaneContent,
  PaneDescriptor,
  PermissionDecision,
  SessionContextStatus,
  SessionState,
  SessionSummary,
  Workspace,
} from "../lib/ipc";
import { findPendingPermission, type TranscriptEntry } from "../state/transcript";
import type { ComposerDraftInsert } from "../state/useAppController";
import { presetCols, presetRows, resizeSplitRatio } from "../state/paneLayout";
import { TranscriptView } from "./TranscriptView";
import { ComposerBar } from "./ComposerBar";
import { AuxPaneView } from "./AuxPaneView";

const PANE_KINDS: Array<PaneContent["kind"]> = ["chat", "file", "diff", "preview"];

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
  recentDiffs: Record<string, FileDiff>;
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
  onSendPromptInPane: (paneId: string, text: string, attachments: string[]) => Promise<void>;
  onCancelTurnInPane: (paneId: string) => void;
  onCompactSession: () => void;
  onDismissContextAlert: () => void;
  onOpenStderr: () => void;
  onDismissGlobalError: () => void;
  onOpenDiffInPane: (diff: FileDiff) => void;
  onDropSession: (conversationId: string) => void;
}

function defaultContentForKind(
  kind: PaneContent["kind"],
  workspacePath: string | null
): PaneContent {
  if (kind === "chat") {
    return { kind: "chat", workspacePath, conversationId: null };
  }
  if (kind === "file") {
    return { kind: "file", workspacePath, filePath: "", line: null };
  }
  if (kind === "diff") {
    return { kind: "diff", workspacePath, filePath: "", title: null };
  }
  return { kind: "preview", workspacePath, filePath: "", title: null };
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
  recentDiffs,
  onFocusPane,
  onClosePane,
  onChangePaneContent,
  onResizeSplit,
  onAddWorkspace,
  onRenameSession,
  onRestartSessionInPane,
  onRespondPermissionInPane,
  onSendPromptInPane,
  onCancelTurnInPane,
  onCompactSession,
  onDismissContextAlert,
  onOpenStderr,
  onDismissGlobalError,
  onOpenDiffInPane,
  onDropSession,
}: MultiPaneGridProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragOver, setDragOver] = useState(false);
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

  const dropOverlay = dragOver ? (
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
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="font-semibold shrink-0"
                style={{
                  color: isActive ? "var(--accent-amber)" : "var(--fg-subtle)",
                }}
              >
                [{index + 1}]
              </span>
              <div className="flex items-center gap-0.5 shrink-0">
                {PANE_KINDS.map((kind) => {
                  const selected = pane.content.kind === kind;
                  return (
                    <button
                      key={kind}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!selected) {
                          onChangePaneContent(
                            pane.id,
                            defaultContentForKind(kind, paneWorkspace?.path ?? null)
                          );
                        }
                      }}
                      className="px-1.5 py-0.5 rounded-[2px] text-[10.5px] cursor-pointer"
                      style={{
                        backgroundColor: selected
                          ? "var(--bg-input)"
                          : "transparent",
                        color: selected
                          ? "var(--fg-primary)"
                          : "var(--fg-subtle)",
                        border: "none",
                        fontFamily: "var(--font-tui)",
                      }}
                    >
                      {kind}
                    </button>
                  );
                })}
              </div>
              {paneWorkspace ? (
                <span
                  className="truncate hidden sm:inline"
                  style={{ color: "var(--fg-subtle)" }}
                  title={paneWorkspace.path}
                >
                  · {paneWorkspace.label}
                </span>
              ) : null}
            </div>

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
          <>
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
              onOpenStderr={onOpenStderr}
              onDismissGlobalError={onDismissGlobalError}
              onOpenDiffInPane={onOpenDiffInPane}
            />
            <ComposerBar
              session={paneSession}
              disabled={!paneWorkspace || (isActive && startingSession)}
              hasPendingPermission={Boolean(findPendingPermission(paneEntryList))}
              draftInsert={isActive ? composerInsert : null}
              contextStatus={isActive ? contextStatus : null}
              showContextAlert={isActive ? showContextAlert : false}
              compacting={isActive ? compacting : false}
              onCompactNow={onCompactSession}
              onDismissContextAlert={onDismissContextAlert}
              onSend={(text, attachments) =>
                onSendPromptInPane(pane.id, text, attachments)
              }
              onCancel={() => onCancelTurnInPane(pane.id)}
            />
          </>
        ) : (
          <AuxPaneView
            content={pane.content}
            recentDiffs={recentDiffs}
            onUpdateContent={(next) => onChangePaneContent(pane.id, next)}
          />
        )}
      </div>
    );
  };

  if (layout.preset === "1x1" || layout.panes.length === 1) {
    return (
      <div
        ref={containerRef}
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
