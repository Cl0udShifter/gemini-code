import { useCallback, useEffect, useRef, useState } from "react";
import type { SessionSummary } from "./lib/ipc";
import { subscribeNativeFileDrop } from "./lib/desktop";
import { useAppController } from "./state/useAppController";
import { HealthGate } from "./components/HealthGate";
import { Sidebar } from "./components/Sidebar";
import { PaneLayoutBar } from "./components/PaneLayoutBar";
import { MultiPaneGrid } from "./components/MultiPaneGrid";
import type { IncomingMediaDrop } from "./components/ComposerBar";
import { StderrDrawer } from "./components/StderrDrawer";
import { Statusline } from "./components/Statusline";
import { CommandPalette } from "./components/CommandPalette";
import { QuickOpenDialog } from "./components/QuickOpenDialog";
import { SettingsPanel } from "./components/SettingsPanel";
import { McpServersView } from "./components/McpServersView";
import { PluginsView } from "./components/PluginsView";
import { AgentsView } from "./components/AgentsView";
import { CustomizationsView } from "./components/CustomizationsView";
import { findLowestQuotaBucket, ModelUsageView } from "./components/ModelUsageView";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export function App() {
  const ctrl = useAppController();
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [nativeFileDragOver, setNativeFileDragOver] = useState(false);
  const [nativeDroppedMedia, setNativeDroppedMedia] =
    useState<IncomingMediaDrop | null>(null);
  const [draggingSession, setDraggingSession] = useState<{
    conversationId: string;
    title: string;
    x: number;
    y: number;
    overDropZone: boolean;
  } | null>(null);
  const suppressNextSessionClickRef = useRef(false);

  const isPointInDropZone = useCallback((x: number, y: number): boolean => {
    const zone = document.querySelector('[data-pane-dropzone="true"]');
    if (!zone) return false;
    const rect = zone.getBoundingClientRect();
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }, []);

  useEffect(() => {
    let cleanup: (() => void) | null = null;
    let active = true;
    void subscribeNativeFileDrop({
      onEnter: () => {
        if (active) setNativeFileDragOver(true);
      },
      onLeave: () => {
        if (active) setNativeFileDragOver(false);
      },
      onDrop: (paths) => {
        if (!active) return;
        setNativeFileDragOver(false);
        if (paths.length > 0) {
          ctrl.setActiveView("session");
          setNativeDroppedMedia({ id: Date.now(), paths });
        }
      },
    }).then((unlisten) => {
      if (active) {
        cleanup = unlisten;
      } else {
        unlisten();
      }
    });
    return () => {
      active = false;
      cleanup?.();
    };
  }, [ctrl]);

  const handleStartSessionDrag = useCallback(
    (summary: SessionSummary, startX: number, startY: number) => {
      let activeDrag = false;

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!activeDrag && Math.hypot(dx, dy) < 6) return;
        activeDrag = true;
        setDraggingSession({
          conversationId: summary.conversationId,
          title: summary.title,
          x: ev.clientX,
          y: ev.clientY,
          overDropZone: isPointInDropZone(ev.clientX, ev.clientY),
        });
      };

      const finish = (ev?: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKey);
        if (activeDrag) {
          suppressNextSessionClickRef.current = true;
          setTimeout(() => {
            suppressNextSessionClickRef.current = false;
          }, 0);
          if (ev && isPointInDropZone(ev.clientX, ev.clientY)) {
            ctrl.handleDropSessionToPane(summary.conversationId);
          }
        }
        setDraggingSession(null);
      };

      const onUp = (ev: PointerEvent) => finish(ev);
      const onCancel = () => finish();
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") finish();
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKey);
    },
    [ctrl, isPointInDropZone]
  );

  // Global keyboard contract (DESIGN.md section 8)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;

      if (mod && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        ctrl.setPaletteOpen((v) => !v);
        return;
      }

      if (mod && !e.altKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setQuickOpenOpen((v) => !v);
        return;
      }

      if (mod && !e.altKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        ctrl.toggleSidebar();
        return;
      }

      if (mod && !e.altKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        ctrl.setStderrOpen((v) => !v);
        return;
      }

      if (mod && !e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        void ctrl.handleNewSession();
        return;
      }

      if (mod && !e.altKey && (e.key === "\\" || e.code === "Backslash")) {
        e.preventDefault();
        ctrl.handleSplitPane();
        return;
      }

      if (
        mod &&
        !e.altKey &&
        e.key.toLowerCase() === "w" &&
        (e.shiftKey || ctrl.paneLayout.panes.length > 1)
      ) {
        e.preventDefault();
        ctrl.handleClosePane();
        return;
      }

      if (mod && !e.altKey && !e.shiftKey && ["1", "2", "3", "4"].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < ctrl.paneLayout.panes.length) {
          e.preventDefault();
          ctrl.handleFocusPaneByIndex(idx);
          return;
        }
      }

      if (e.shiftKey && e.key === "Tab" && !mod && !e.altKey) {
        if (ctrl.isHealthReady && ctrl.session && !ctrl.paletteOpen) {
          e.preventDefault();
          ctrl.handleCycleMode();
        }
        return;
      }

      if (e.key === "Escape") {
        if (ctrl.paletteOpen || quickOpenOpen) return; // native <dialog> closes itself
        if (ctrl.contextPopoverOpen) {
          ctrl.setContextPopoverOpen(false);
          return;
        }
        if (ctrl.btwState) {
          ctrl.handleDismissBtw();
          return;
        }
        if (ctrl.activeView !== "session") {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          ctrl.setActiveView("session");
          return;
        }
        if (ctrl.session?.status === "running") {
          e.preventDefault();
          void ctrl.handleCancelTurn();
          return;
        }
        if (ctrl.stderrOpen) {
          ctrl.setStderrOpen(false);
        }
        return;
      }

      // Guarded Y / N shortcuts for active human-in-the-loop PermissionRequest
      if (
        !mod &&
        !e.altKey &&
        !ctrl.paletteOpen &&
        ctrl.activeView === "session" &&
        !isEditableTarget(e.target) &&
        ctrl.pendingPermission
      ) {
        const lower = e.key.toLowerCase();
        if (lower === "y") {
          e.preventDefault();
          void ctrl.handleRespondPermission(
            ctrl.pendingPermission.requestId,
            "allow_once"
          );
        } else if (lower === "n") {
          e.preventDefault();
          void ctrl.handleRespondPermission(
            ctrl.pendingPermission.requestId,
            "deny"
          );
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ctrl, quickOpenOpen]);

  if (ctrl.booting) {
    return (
      <main
        className="h-full w-full flex items-center justify-center text-[13px]"
        style={{ backgroundColor: "var(--bg-canvas)", color: "var(--fg-muted)" }}
      >
        <div className="flex items-center gap-2.5">
          <span
            className="inline-block w-2 h-2 tui-pulse"
            style={{ backgroundColor: "var(--accent-amber)" }}
          />
          <span>Verificando binario local agy...</span>
        </div>
      </main>
    );
  }

  if (!ctrl.isHealthReady) {
    return (
      <HealthGate
        health={ctrl.health}
        checking={ctrl.checkingHealth}
        binaryOverride={ctrl.binaryOverride}
        globalError={ctrl.globalError}
        onRecheck={() => void ctrl.recheckHealth()}
        onSaveBinaryPath={(path) => void ctrl.saveBinaryOverride(path)}
      />
    );
  }

  const activeSessionSummary =
    ctrl.sessions.find((s) => s.conversationId === ctrl.session?.conversationId) ??
    null;

  const lowestQuotaBucket = findLowestQuotaBucket(ctrl.usageOverview);
  const showContextAlert = Boolean(
    ctrl.contextStatus &&
      ctrl.contextStatus.shouldCompact &&
      ctrl.dismissedAlertLevel !== ctrl.contextStatus.level
  );

  const openConversationIds = new Set<string>();
  if (ctrl.session?.conversationId) {
    openConversationIds.add(ctrl.session.conversationId);
  }
  for (const pane of ctrl.paneLayout.panes) {
    if (pane.content.kind === "chat") {
      const convId =
        ctrl.paneSessions[pane.id]?.conversationId ?? pane.content.conversationId;
      if (convId) openConversationIds.add(convId);
    }
  }

  const activeFilePane = ctrl.paneLayout.panes.find(
    (p) => p.content.kind === "file"
  );
  const activeFilePath =
    activeFilePane && activeFilePane.content.kind === "file"
      ? activeFilePane.content.filePath || null
      : null;

  const changedFilesCount = (() => {
    const paths = new Set<string>();
    if (ctrl.sessionFilesChanged) {
      for (const f of ctrl.sessionFilesChanged.files) {
        paths.add(f.path);
      }
    }
    for (const p of Object.keys(ctrl.recentDiffs)) {
      paths.add(p);
    }
    return paths.size;
  })();

  const openView = (view: typeof ctrl.activeView) => {
    ctrl.setActiveView(view);
    if (view === "usage") {
      void ctrl.loadUsageOverview(false);
    }
  };

  return (
    <div
      className="h-full w-full flex flex-col overflow-hidden"
      style={{ backgroundColor: "var(--bg-canvas)", color: "var(--fg-primary)" }}
    >
      <div className="flex flex-1 min-h-0 relative">
        {/* Mobile/narrow backdrop when sidebar overlays below 900px */}
        {ctrl.sidebarOpen ? (
          <div
            onClick={ctrl.toggleSidebar}
            className="fixed inset-0 z-20 md:hidden"
            style={{ backgroundColor: "rgba(0, 0, 0, 0.55)" }}
            aria-hidden="true"
          />
        ) : null}

        <div
          className={
            ctrl.sidebarOpen
              ? "fixed inset-y-0 left-0 z-30 md:static md:z-auto h-full"
              : "hidden"
          }
        >
          <Sidebar
            open={ctrl.sidebarOpen}
            health={ctrl.health}
            workspaces={ctrl.workspaces}
            activeWorkspace={ctrl.activeWorkspace}
            sessions={ctrl.sessions}
            activeSession={ctrl.session}
            openConversationIds={openConversationIds}
            activeFilePath={activeFilePath}
            hasPendingPermission={Boolean(ctrl.pendingPermission)}
            activeView={ctrl.activeView}
            onSelectWorkspace={(ws) => void ctrl.handleSelectWorkspace(ws)}
            onAddWorkspace={(path, label) => ctrl.handleAddWorkspace(path, label)}
            onRemoveWorkspace={(id) => void ctrl.handleRemoveWorkspace(id)}
            onSelectSession={(s) => {
              if (suppressNextSessionClickRef.current) return;
              void ctrl.handleSelectSession(s);
            }}
            onStartSessionDrag={handleStartSessionDrag}
            onNewSession={() => void ctrl.handleNewSession()}
            onOpenFile={(relPath) => ctrl.handleOpenFileInPane(relPath)}
            onOpenQuickOpen={() => setQuickOpenOpen(true)}
            onPinSession={(id, pinned) => void ctrl.handlePinSession(id, pinned)}
            onRenameSession={(id, title) => void ctrl.handleRenameSession(id, title)}
            onDeleteSession={(id) => void ctrl.handleDeleteSession(id)}
            onSelectView={openView}
            onCloseMobile={() => {
              if (window.innerWidth < 768 && ctrl.sidebarOpen) {
                ctrl.toggleSidebar();
              }
            }}
          />
        </div>

        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          {ctrl.activeView === "settings" ? (
            <SettingsPanel
              health={ctrl.health}
              models={ctrl.models}
              workspacePath={ctrl.activeWorkspace?.path ?? null}
              binaryOverride={ctrl.binaryOverride}
              checkingHealth={ctrl.checkingHealth}
              updateStatus={ctrl.updateStatus}
              checkingUpdate={ctrl.checkingUpdate}
              installingUpdate={ctrl.installingUpdate}
              notificationPrefs={ctrl.notificationPrefs}
              savingNotificationPrefs={ctrl.savingNotificationPrefs}
              onClose={() => ctrl.setActiveView("session")}
              onSaveBinaryPath={(path) => void ctrl.saveBinaryOverride(path)}
              onRecheckHealth={() => void ctrl.recheckHealth()}
              onCheckUpdate={() => void ctrl.handleCheckUpdate()}
              onInstallUpdate={() => void ctrl.handleInstallUpdate()}
              onUpdateNotificationPrefs={ctrl.handleUpdateNotificationPrefs}
            />
          ) : ctrl.activeView === "usage" ? (
            <ModelUsageView
              overview={ctrl.usageOverview}
              loading={ctrl.loadingUsage}
              onRefresh={(force) => void ctrl.loadUsageOverview(force)}
              onClose={() => ctrl.setActiveView("session")}
            />
          ) : ctrl.activeView === "mcp" ? (
            <McpServersView
              hasActiveSession={Boolean(ctrl.session)}
              needsRestartNotice={ctrl.needsSessionRestart}
              onConfigToggled={(name) => ctrl.recordConfigToggle(`mcp:${name}`)}
              onDismissRestartNotice={ctrl.dismissRestartNotice}
              onClose={() => ctrl.setActiveView("session")}
              onRestartSession={() => void ctrl.handleRestartSession()}
            />
          ) : ctrl.activeView === "plugins" ? (
            <PluginsView
              hasActiveSession={Boolean(ctrl.session)}
              needsRestartNotice={ctrl.needsSessionRestart}
              onConfigToggled={(name) => ctrl.recordConfigToggle(`plugin:${name}`)}
              onDismissRestartNotice={ctrl.dismissRestartNotice}
              onClose={() => ctrl.setActiveView("session")}
              onRestartSession={() => void ctrl.handleRestartSession()}
            />
          ) : ctrl.activeView === "agents" ? (
            <AgentsView
              onClose={() => ctrl.setActiveView("session")}
              onInsertAgent={ctrl.handleInsertIntoComposer}
            />
          ) : ctrl.activeView === "customizations" ? (
            <CustomizationsView
              workspacePath={ctrl.activeWorkspace?.path ?? null}
              onClose={() => ctrl.setActiveView("session")}
              onOpenWorkspaceFile={(relPath) => {
                ctrl.setActiveView("session");
                ctrl.handleOpenFileInPane(relPath);
              }}
            />
          ) : (
            <>
              <PaneLayoutBar
                paneCount={ctrl.paneLayout.panes.length}
                activePaneIndex={Math.max(
                  0,
                  ctrl.paneLayout.panes.findIndex(
                    (p) => p.id === ctrl.paneLayout.activePaneId
                  )
                )}
                sidebarOpen={ctrl.sidebarOpen}
                changedFilesCount={changedFilesCount}
                onToggleSidebar={ctrl.toggleSidebar}
                onOpenAuxPane={ctrl.handleOpenAuxPane}
                onOpenPalette={() => ctrl.setPaletteOpen(true)}
              />

              <MultiPaneGrid
                layout={ctrl.paneLayout}
                workspaces={ctrl.workspaces}
                activeWorkspace={ctrl.activeWorkspace}
                sessions={ctrl.sessions}
                paneSessions={ctrl.paneSessions}
                paneEntries={ctrl.paneEntries}
                activeSession={ctrl.session}
                activeEntries={ctrl.entries}
                startingSession={ctrl.startingSession}
                loadingHistory={ctrl.loadingHistory}
                resumedWithoutHistory={ctrl.resumedWithoutHistory}
                globalError={ctrl.globalError}
                contextStatus={ctrl.contextStatus}
                showContextAlert={showContextAlert}
                compacting={ctrl.compacting}
                composerInsert={ctrl.composerInsert}
                slashCommands={ctrl.slashCommands}
                btwState={ctrl.btwState}
                onDismissBtw={ctrl.handleDismissBtw}
                recentDiffs={ctrl.recentDiffs}
                sessionFilesChanged={ctrl.sessionFilesChanged}
                diffViewMode={ctrl.diffViewMode}
                onChangeDiffViewMode={ctrl.handleSetDiffViewMode}
                onFocusPane={ctrl.handleFocusPane}
                onClosePane={ctrl.handleClosePane}
                onChangePaneContent={ctrl.handleChangePaneContent}
                onResizeSplit={ctrl.handleResizePaneSplit}
                onAddWorkspace={(path) => void ctrl.handleAddWorkspace(path)}
                onRenameSession={(id, title) => void ctrl.handleRenameSession(id, title)}
                onRestartSessionInPane={(paneId) =>
                  void ctrl.handleRestartSessionInPane(paneId)
                }
                onRespondPermissionInPane={(paneId, reqId, decision) =>
                  void ctrl.handleRespondPermissionInPane(paneId, reqId, decision)
                }
                onRespondElicitationInPane={(paneId, reqId, action, content) =>
                  void ctrl.handleRespondElicitationInPane(
                    paneId,
                    reqId,
                    action,
                    content
                  )
                }
                onSendPromptInPane={ctrl.handleSendPromptInPane}
                onCancelTurnInPane={(paneId) => void ctrl.handleCancelTurnInPane(paneId)}
                onCompactSession={() => void ctrl.handleCompactSession()}
                onDismissContextAlert={() => {
                  if (ctrl.contextStatus) {
                    ctrl.setDismissedAlertLevel(ctrl.contextStatus.level);
                  }
                }}
                onOpenStderr={() => ctrl.setStderrOpen(true)}
                onDismissGlobalError={() => ctrl.setGlobalError(null)}
                onOpenDiffInPane={ctrl.handleOpenDiffInPane}
                onOpenFile={ctrl.handleOpenFileInPane}
                onDropSession={ctrl.handleDropSessionToPane}
                externalDragOver={Boolean(draggingSession?.overDropZone)}
                nativeFileDragOver={nativeFileDragOver}
                nativeDroppedMedia={nativeDroppedMedia}
              />

              <StderrDrawer
                open={ctrl.stderrOpen}
                lines={ctrl.stderrLines}
                onClose={() => ctrl.setStderrOpen(false)}
                onClear={ctrl.clearStderr}
              />
            </>
          )}
        </main>
      </div>

      <Statusline
        session={ctrl.session}
        models={ctrl.models}
        preferredModel={ctrl.preferredModel}
        lowestQuotaBucket={lowestQuotaBucket}
        usageOpen={ctrl.activeView === "usage"}
        contextStatus={ctrl.contextStatus}
        contextPopoverOpen={ctrl.contextPopoverOpen}
        compacting={ctrl.compacting}
        stderrCount={ctrl.stderrLines.length}
        unreadStderrWarnings={ctrl.unreadStderrWarnings}
        stderrOpen={ctrl.stderrOpen}
        updateStatus={ctrl.updateStatus}
        onCycleMode={ctrl.handleCycleMode}
        onUpdateModel={(model) => void ctrl.handleUpdateOptions({ model })}
        onUpdateEffort={(effort) => void ctrl.handleUpdateOptions({ effort })}
        onToggleUsage={() => openView(ctrl.activeView === "usage" ? "session" : "usage")}
        onToggleContextPopover={ctrl.setContextPopoverOpen}
        onCompactSession={(instructions) => void ctrl.handleCompactSession(instructions)}
        onToggleStderr={() => ctrl.setStderrOpen((v) => !v)}
        onOpenSettings={() =>
          openView(ctrl.activeView === "settings" ? "session" : "settings")
        }
      />

      <CommandPalette
        open={ctrl.paletteOpen}
        workspaces={ctrl.workspaces}
        sessions={ctrl.sessions}
        activeSessionSummary={activeSessionSummary}
        models={ctrl.models}
        notificationsEnabled={ctrl.notificationPrefs?.enabled ?? true}
        paneCount={ctrl.paneLayout.panes.length}
        changedFilesCount={changedFilesCount}
        diffViewMode={ctrl.diffViewMode}
        onClose={() => ctrl.setPaletteOpen(false)}
        onNewSession={() => void ctrl.handleNewSession()}
        onSelectSession={(s) => void ctrl.handleSelectSession(s)}
        onPinActiveSession={() => {
          if (activeSessionSummary) {
            void ctrl.handlePinSession(
              activeSessionSummary.conversationId,
              !activeSessionSummary.pinned
            );
          }
        }}
        onOpenContext={() => {
          ctrl.setActiveView("session");
          ctrl.setContextPopoverOpen(true);
        }}
        onOpenQuickOpen={() => setQuickOpenOpen(true)}
        onOpenFilesChanged={() => {
          ctrl.setActiveView("session");
          ctrl.handleOpenAuxPane("diff");
        }}
        onToggleDiffViewMode={() =>
          ctrl.handleSetDiffViewMode(
            ctrl.diffViewMode === "unified" ? "side_by_side" : "unified"
          )
        }
        onForkSession={() => {
          ctrl.setActiveView("session");
          void ctrl.handleForkSession();
        }}
        onCompactSession={() => {
          ctrl.setActiveView("session");
          void ctrl.handleCompactSession();
        }}
        onSetLayoutPreset={ctrl.handleSetLayoutPreset}
        onSplitPane={() => ctrl.handleSplitPane()}
        onClosePane={() => ctrl.handleClosePane()}
        onToggleNotifications={() => void ctrl.handleToggleNotifications()}
        onSendTestNotification={() => void ctrl.handleSendTestNotification()}
        onSelectWorkspace={(ws) => void ctrl.handleSelectWorkspace(ws)}
        onSelectModel={(model) => void ctrl.handleUpdateOptions({ model })}
        onSelectEffort={(effort) => void ctrl.handleUpdateOptions({ effort })}
        onSelectMode={(mode) => void ctrl.handleUpdateOptions({ mode })}
        onToggleSidebar={ctrl.toggleSidebar}
        onToggleStderr={() => ctrl.setStderrOpen((v) => !v)}
        onSelectView={openView}
      />

      <QuickOpenDialog
        open={quickOpenOpen}
        workspacePath={ctrl.activeWorkspace?.path ?? null}
        onClose={() => setQuickOpenOpen(false)}
        onSelectFile={(relPath, line) => ctrl.handleOpenFileInPane(relPath, line)}
      />

      {draggingSession ? (
        <div
          className="pointer-events-none fixed z-50 px-2.5 py-1 rounded-[3px] text-[12px] font-medium truncate max-w-[240px]"
          style={{
            left: draggingSession.x + 12,
            top: draggingSession.y + 12,
            backgroundColor: "var(--bg-elevated)",
            border: `1px solid ${
              draggingSession.overDropZone
                ? "var(--accent-amber)"
                : "var(--border-strong)"
            }`,
            color: draggingSession.overDropZone
              ? "var(--accent-amber)"
              : "var(--fg-primary)",
            fontFamily: "var(--font-tui)",
            boxShadow: "0 8px 24px rgba(0, 0, 0, 0.45)",
          }}
        >
          [+] {draggingSession.title}
        </div>
      ) : null}
    </div>
  );
}
