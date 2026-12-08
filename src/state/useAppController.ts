import { useCallback, useEffect, useRef, useState } from "react";
import {
  addWorkspace,
  askBtw,
  cancelTurn,
  checkAgyHealth,
  closeSession,
  compactSession,
  deleteSession,
  EFFORT_LEVELS,
  EXECUTION_MODES,
  forkSession,
  getModelUsageOverview,
  getNotificationPreferences,
  getPaneLayout,
  getPendingElicitations,
  getSessionChangedFiles,
  getSessionContext,
  getSessionHistory,
  getUiPreference,
  listModels,
  listSessions,
  listSlashCommands,
  listWorkspaces,
  pinSession,
  PREF_KEYS,
  removeWorkspace,
  renameSession,
  respondElicitation,
  respondPermission,
  savePaneLayout,
  sendPrompt,
  sendTestNotification,
  setNotificationPreferences,
  setUiPreference,
  startSession,
  subscribeCoreEvents,
  updateSessionOptions,
  type AgyHealthStatus,
  type BtwResponse,
  type ContextAlertLevel,
  type DiffViewMode,
  type EffortLevel,
  type ElicitationAction,
  type ErrorPayload,
  type ExecutionMode,
  type FileDiff,
  type LayoutPreset,
  type ModelOption,
  type ModelUsageOverview,
  type MultiPaneLayout,
  type NotificationPreferences,
  type PaneContent,
  type PermissionDecision,
  type PromptMention,
  type SessionContextStatus,
  type SessionFilesChangedEvent,
  type SessionState,
  type SessionSummary,
  type SlashCommandInfo,
  type StderrLineEvent,
  type UpdateStatus,
  type Workspace,
} from "../lib/ipc";
import { checkForAppUpdate, installAvailableUpdate } from "../lib/desktop";
import { normalizeUnknownError } from "../lib/errors";
import {
  toPromptMediaAttachment,
  toTranscriptMediaItem,
  type ComposerMediaItem,
} from "../lib/media";
import { parseFileLinkTarget } from "../lib/syntaxHighlight";
import {
  applyLayoutPreset,
  closePaneById,
  createDefaultLayout,
  splitPaneWithContent,
  updatePaneContentById,
} from "./paneLayout";
import {
  appendUserEntry,
  applyElicitationRequest,
  applyPermissionRequest,
  applySessionError,
  applyTextDelta,
  applyToolUpdate,
  applyTurnComplete,
  findPendingPermission,
  hydrateHistoryItems,
  resolveElicitationEntry,
  resolvePermissionEntry,
  setElicitationSubmitting,
  setPermissionSubmitting,
  type TranscriptEntry,
} from "./transcript";

export type MainView =
  | "session"
  | "settings"
  | "mcp"
  | "plugins"
  | "agents"
  | "customizations"
  | "usage";

export interface StderrEntry extends StderrLineEvent {
  id: string;
  level: "INFO" | "WARN" | "ERR";
}

export interface ComposerDraftInsert {
  id: number;
  text: string;
}

export interface BtwCardState {
  loading: boolean;
  question: string;
  response: BtwResponse | null;
  error: ErrorPayload | null;
}

function sortSessions(list: SessionSummary[]): SessionSummary[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    return a.conversationId.localeCompare(b.conversationId);
  });
}

function classifyStderrLevel(line: string): "INFO" | "WARN" | "ERR" {
  const lower = line.toLowerCase();
  if (lower.includes("error") || lower.includes("panic") || lower.includes("fatal")) {
    return "ERR";
  }
  if (lower.includes("warn") || lower.includes("awaiting") || lower.includes("timeout")) {
    return "WARN";
  }
  return "INFO";
}

let stderrSeq = 0;

export function useAppController() {
  const [booting, setBooting] = useState(true);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [health, setHealth] = useState<AgyHealthStatus | null>(null);
  const [binaryOverride, setBinaryOverride] = useState<string>("");

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [preferredModel, setPreferredModel] = useState<string | null>(null);

  const [session, setSession] = useState<SessionState | null>(null);
  const [startingSession, setStartingSession] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [resumedWithoutHistory, setResumedWithoutHistory] = useState(false);
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  const [stderrLines, setStderrLines] = useState<StderrEntry[]>([]);
  const [unreadStderrWarnings, setUnreadStderrWarnings] = useState(0);

  const [globalError, setGlobalError] = useState<ErrorPayload | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);

  const [usageOverview, setUsageOverview] = useState<ModelUsageOverview | null>(null);
  const [loadingUsage, setLoadingUsage] = useState(false);

  const [notificationPrefs, setNotificationPrefs] =
    useState<NotificationPreferences | null>(null);
  const [savingNotificationPrefs, setSavingNotificationPrefs] = useState(false);

  const [paneLayout, setPaneLayout] = useState<MultiPaneLayout>(() =>
    createDefaultLayout(null)
  );
  const [paneSessions, setPaneSessions] = useState<Record<string, SessionState>>({});
  const [paneEntries, setPaneEntries] = useState<Record<string, TranscriptEntry[]>>({});
  const [recentDiffs, setRecentDiffs] = useState<Record<string, FileDiff>>({});
  const [sessionFilesChanged, setSessionFilesChanged] =
    useState<SessionFilesChangedEvent | null>(null);
  const [diffViewMode, setDiffViewMode] = useState<DiffViewMode>("unified");
  const [slashCommands, setSlashCommands] = useState<SlashCommandInfo[]>([]);
  const [btwState, setBtwState] = useState<BtwCardState | null>(null);

  const [contextStatus, setContextStatus] = useState<SessionContextStatus | null>(null);
  const [contextPopoverOpen, setContextPopoverOpen] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [dismissedAlertLevel, setDismissedAlertLevel] =
    useState<ContextAlertLevel | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [stderrOpen, setStderrOpen] = useState(false);
  const [activeView, setActiveView] = useState<MainView>("session");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [composerInsert, setComposerInsert] = useState<ComposerDraftInsert | null>(null);
  const [pendingRestartKeys, setPendingRestartKeys] = useState<string[]>([]);
  const [restartNoticeDismissed, setRestartNoticeDismissed] = useState(false);

  const settingsOpen = activeView === "settings";
  const setSettingsOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setActiveView((curr) => {
      const target = typeof next === "function" ? next(curr === "settings") : next;
      return target ? "settings" : "session";
    });
  }, []);

  const activeSessionIdRef = useRef<string | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  const activeWorkspaceIdRef = useRef<string | null>(null);
  const preferredModelRef = useRef<string | null>(null);
  const preferredEffortRef = useRef<EffortLevel | null>(null);
  const preferredModeRef = useRef<ExecutionMode | null>(null);
  const stderrOpenRef = useRef<boolean>(false);
  const bootStartedRef = useRef<boolean>(false);
  const warmWorkspacesRef = useRef<Set<string>>(new Set());
  const sessionCacheRef = useRef<Map<string, SessionState>>(new Map());
  const transcriptCacheRef = useRef<Map<string, TranscriptEntry[]>>(new Map());
  const entriesRef = useRef<TranscriptEntry[]>([]);
  const pendingStartRef = useRef<Promise<SessionState | null> | null>(null);
  const openSeqRef = useRef<number>(0);
  const resumingConvIdRef = useRef<string | null>(null);
  const resumedEmptyConvsRef = useRef<Set<string>>(new Set());
  const paneLayoutRef = useRef<MultiPaneLayout>(paneLayout);
  const paneSessionsRef = useRef<Record<string, SessionState>>(paneSessions);
  const paneEntriesRef = useRef<Record<string, TranscriptEntry[]>>(paneEntries);
  const openAuxPaneRef = useRef<(kind: "file" | "diff" | "preview") => void>(() => undefined);
  const updateOptionsRef = useRef<
    (patch: { model?: string; effort?: EffortLevel; mode?: ExecutionMode }) => Promise<void>
  >(async () => undefined);

  useEffect(() => {
    paneLayoutRef.current = paneLayout;
  }, [paneLayout]);

  useEffect(() => {
    paneSessionsRef.current = paneSessions;
  }, [paneSessions]);

  useEffect(() => {
    paneEntriesRef.current = paneEntries;
  }, [paneEntries]);

  // Keep active pane's session & entries mirrored into multi-pane maps
  useEffect(() => {
    const activeId = paneLayoutRef.current.activePaneId;
    if (session) {
      setPaneSessions((prev) =>
        prev[activeId] === session ? prev : { ...prev, [activeId]: session }
      );
    }
  }, [session]);

  useEffect(() => {
    const activeId = paneLayoutRef.current.activePaneId;
    setPaneEntries((prev) =>
      prev[activeId] === entries ? prev : { ...prev, [activeId]: entries }
    );
  }, [entries]);

  useEffect(() => {
    activeSessionIdRef.current = session?.sessionId ?? null;
    activeConversationIdRef.current = session?.conversationId ?? null;
    if (session) {
      sessionCacheRef.current.set(session.conversationId, session);
      void getSessionContext(session.sessionId)
        .then((ctx) => {
          if (activeSessionIdRef.current === ctx.sessionId) {
            setContextStatus(ctx);
          }
        })
        .catch(() => undefined);
      void getSessionChangedFiles(session.sessionId)
        .then((changed) => {
          if (activeSessionIdRef.current === changed.sessionId) {
            setSessionFilesChanged(changed);
          }
        })
        .catch(() => undefined);
      void listSlashCommands(session.sessionId)
        .then((cmds) => {
          if (activeSessionIdRef.current === session.sessionId && cmds.length > 0) {
            setSlashCommands(cmds);
          }
        })
        .catch(() => undefined);
      void getPendingElicitations(session.sessionId)
        .then((pending) => {
          if (activeSessionIdRef.current !== session.sessionId || pending.length === 0) {
            return;
          }
          setEntries((prev) =>
            pending.reduce((acc, req) => applyElicitationRequest(acc, req), prev)
          );
        })
        .catch(() => undefined);
    } else {
      setContextStatus(null);
      setDismissedAlertLevel(null);
      setSessionFilesChanged(null);
      void listSlashCommands(null)
        .then((cmds) => {
          if (cmds.length > 0) setSlashCommands(cmds);
        })
        .catch(() => undefined);
    }
  }, [session]);

  useEffect(() => {
    entriesRef.current = entries;
    if (activeConversationIdRef.current) {
      transcriptCacheRef.current.set(activeConversationIdRef.current, entries);
    }
  }, [entries]);

  useEffect(() => {
    activeWorkspaceIdRef.current = activeWorkspaceId;
  }, [activeWorkspaceId]);

  useEffect(() => {
    stderrOpenRef.current = stderrOpen;
    if (stderrOpen) {
      setUnreadStderrWarnings(0);
    }
  }, [stderrOpen]);

  const activeWorkspace =
    workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  const isHealthReady = Boolean(
    health && health.found && health.acpSupported && health.authenticated
  );

  const pendingPermission = findPendingPermission(entries);

  const loadUsageOverview = useCallback(async (forceRefresh = false) => {
    setLoadingUsage(true);
    try {
      const data = await getModelUsageOverview(forceRefresh);
      setUsageOverview(data);
    } catch (err) {
      setGlobalError(normalizeUnknownError(err));
    } finally {
      setLoadingUsage(false);
    }
  }, []);

  const refreshSessions = useCallback(async (workspaceId?: string | null) => {
    try {
      const list = await listSessions(workspaceId ?? undefined);
      setSessions(list);
      return list;
    } catch (err) {
      setGlobalError(normalizeUnknownError(err));
      return [];
    }
  }, []);

  const openSessionForWorkspace = useCallback(
    async (
      workspacePath: string,
      opts?: {
        workspaceId?: string | null;
        conversationId?: string;
        model?: string;
        effort?: EffortLevel;
        mode?: ExecutionMode;
        forceRestart?: boolean;
      }
    ): Promise<SessionState | null> => {
      const normalizedWs = workspacePath.trim().toLowerCase();
      const targetConvId = opts?.conversationId?.trim() || undefined;
      const reqSeq = ++openSeqRef.current;

      // Save current transcript before switching away
      if (activeConversationIdRef.current) {
        transcriptCacheRef.current.set(
          activeConversationIdRef.current,
          entriesRef.current
        );
      }

      setGlobalError(null);

      // Instant 0ms switch when the target conversation is already live in this workspace
      if (targetConvId && !opts?.forceRestart) {
        const cachedSession = sessionCacheRef.current.get(targetConvId);
        if (
          cachedSession &&
          cachedSession.workspacePath.trim().toLowerCase() === normalizedWs
        ) {
          const cachedEntries = transcriptCacheRef.current.get(targetConvId) ?? [];
          setEntries(cachedEntries);
          setSession(cachedSession);
          setLoadingHistory(false);
          setResumedWithoutHistory(
            cachedEntries.length === 0 && resumedEmptyConvsRef.current.has(targetConvId)
          );
          resumingConvIdRef.current = null;
          activeSessionIdRef.current = cachedSession.sessionId;
          activeConversationIdRef.current = cachedSession.conversationId;
          return cachedSession;
        }
      }

      // Immediately update UI without blocking on "Iniciando processo oculto..."
      setStartingSession(false);
      const cachedForTarget = targetConvId
        ? (transcriptCacheRef.current.get(targetConvId) ?? [])
        : [];
      const isResumingUncached = Boolean(
        targetConvId && (opts?.forceRestart || cachedForTarget.length === 0)
      );
      setEntries(opts?.forceRestart ? [] : cachedForTarget);
      setLoadingHistory(isResumingUncached);
      setResumedWithoutHistory(false);
      resumingConvIdRef.current = isResumingUncached ? (targetConvId ?? null) : null;
      if (targetConvId) {
        activeConversationIdRef.current = targetConvId;
      }

      const startPromise = (async (): Promise<SessionState | null> => {
        try {
          if (opts?.forceRestart && activeSessionIdRef.current) {
            try {
              await closeSession(activeSessionIdRef.current);
            } catch {
              // Previous logical session may already have exited
            }
          }
          const started = await startSession({
            workspacePath,
            conversationId: targetConvId,
            model: opts?.model ?? preferredModelRef.current ?? undefined,
            effort: opts?.effort ?? preferredEffortRef.current ?? undefined,
            mode: opts?.mode ?? preferredModeRef.current ?? undefined,
          });
          warmWorkspacesRef.current.add(normalizedWs);
          sessionCacheRef.current.set(started.conversationId, started);

          // Ignore stale resolution if the user already switched to another session/workspace
          if (openSeqRef.current === reqSeq) {
            setSession(started);
            activeSessionIdRef.current = started.sessionId;
            activeConversationIdRef.current = started.conversationId;

            if (isResumingUncached && entriesRef.current.length === 0) {
              try {
                const historyItems = await getSessionHistory(started.sessionId);
                if (openSeqRef.current === reqSeq && entriesRef.current.length === 0) {
                  if (historyItems.length > 0) {
                    const hydrated = hydrateHistoryItems(historyItems);
                    transcriptCacheRef.current.set(started.conversationId, hydrated);
                    resumedEmptyConvsRef.current.delete(started.conversationId);
                    setEntries(hydrated);
                    setResumedWithoutHistory(false);
                  } else {
                    resumedEmptyConvsRef.current.add(started.conversationId);
                    setResumedWithoutHistory(true);
                  }
                }
              } catch {
                // Non-fatal: history event or empty READY state still works
              }
            }
            setLoadingHistory(false);
            if (resumingConvIdRef.current === targetConvId) {
              resumingConvIdRef.current = null;
            }
          }

          // Immediately reflect the session in the sidebar so newly created sessions are visible right away
          const targetWsId = opts?.workspaceId ?? activeWorkspaceIdRef.current;
          setSessions((prev) => {
            if (prev.some((s) => s.conversationId === started.conversationId)) {
              return prev;
            }
            return [
              {
                conversationId: started.conversationId,
                workspaceId: targetWsId,
                title: "Nova sessao",
                pinned: false,
                updatedAt: Date.now(),
                usage: started.usage,
              },
              ...prev,
            ];
          });

          return started;
        } catch (err) {
          if (openSeqRef.current === reqSeq) {
            const normalized = normalizeUnknownError(err);
            setGlobalError(normalized);
            if (
              normalized.code === "AGY_NOT_FOUND" ||
              normalized.code === "AGY_NOT_AUTHENTICATED" ||
              normalized.code === "AGY_VERSION_UNSUPPORTED"
            ) {
              const recheck = await checkAgyHealth(null, true);
              setHealth(recheck);
            }
          }
          return null;
        } finally {
          if (openSeqRef.current === reqSeq) {
            pendingStartRef.current = null;
            setLoadingHistory(false);
          }
        }
      })();

      pendingStartRef.current = startPromise;
      return startPromise;
    },
    []
  );

  const bootstrap = useCallback(
    async (explicitOverride?: string | null, forceRefresh = false) => {
      setCheckingHealth(true);
      setGlobalError(null);
      try {
        const [
          savedBinaryRaw,
          sidebarPref,
          savedModelRaw,
          savedEffortRaw,
          savedModeRaw,
          savedDiffModeRaw,
          healthResult,
        ] = await Promise.all([
          getUiPreference(PREF_KEYS.AGY_BINARY_PATH),
          getUiPreference(PREF_KEYS.SIDEBAR_OPEN),
          getUiPreference(PREF_KEYS.DEFAULT_MODEL),
          getUiPreference(PREF_KEYS.DEFAULT_EFFORT),
          getUiPreference(PREF_KEYS.DEFAULT_MODE),
          getUiPreference(PREF_KEYS.DIFF_VIEW_MODE),
          checkAgyHealth(explicitOverride, forceRefresh),
        ]);

        let parsedBinary = "";
        if (savedBinaryRaw) {
          try {
            const parsed = JSON.parse(savedBinaryRaw) as unknown;
            if (typeof parsed === "string") parsedBinary = parsed;
          } catch {
            // Ignore malformed preference
          }
        }
        setBinaryOverride(explicitOverride ?? parsedBinary);

        if (sidebarPref !== null) {
          try {
            const open = JSON.parse(sidebarPref) as unknown;
            if (typeof open === "boolean") setSidebarOpen(open);
          } catch {
            // Ignore malformed preference
          }
        }

        let parsedModel: string | null = null;
        if (savedModelRaw) {
          try {
            const parsed = JSON.parse(savedModelRaw) as unknown;
            if (typeof parsed === "string" && parsed.trim()) parsedModel = parsed.trim();
          } catch {
            // Ignore malformed preference
          }
        }
        preferredModelRef.current = parsedModel;
        setPreferredModel(parsedModel);

        let parsedEffort: EffortLevel | null = null;
        if (savedEffortRaw) {
          try {
            const parsed = JSON.parse(savedEffortRaw) as unknown;
            if (
              parsed === "low" ||
              parsed === "medium" ||
              parsed === "high" ||
              parsed === "extra" ||
              parsed === "max"
            ) {
              parsedEffort = parsed;
            }
          } catch {
            // Ignore malformed preference
          }
        }
        preferredEffortRef.current = parsedEffort;

        let parsedMode: ExecutionMode | null = null;
        if (savedModeRaw) {
          try {
            const parsed = JSON.parse(savedModeRaw) as unknown;
            if (
              parsed === "default" ||
              parsed === "accept-edits" ||
              parsed === "auto" ||
              parsed === "plan"
            ) {
              parsedMode = parsed;
            }
          } catch {
            // Ignore malformed preference
          }
        }
        preferredModeRef.current = parsedMode;

        if (savedDiffModeRaw) {
          try {
            const parsed = JSON.parse(savedDiffModeRaw) as unknown;
            if (parsed === "unified" || parsed === "side_by_side") {
              setDiffViewMode(parsed);
            }
          } catch {
            // Ignore malformed preference
          }
        }

        setHealth(healthResult);

        if (
          healthResult.found &&
          healthResult.acpSupported &&
          healthResult.authenticated
        ) {
          const wsList = await listWorkspaces();
          setWorkspaces(wsList);

          const primaryWs = wsList[0] ?? null;
          setActiveWorkspaceId(primaryWs?.id ?? null);
          activeWorkspaceIdRef.current = primaryWs?.id ?? null;

          const sessList = await refreshSessions(primaryWs?.id ?? null);

          // Render main UI immediately from local SQLite; warm models & ACP worker in background
          setCheckingHealth(false);
          setBooting(false);

          void listModels()
            .then((modelList) => {
              setModels(modelList);
              if (!preferredModelRef.current && modelList.length > 0) {
                const firstModelId = modelList[0].id;
                preferredModelRef.current = firstModelId;
                setPreferredModel(firstModelId);
                setSession((prev) =>
                  prev && !prev.model ? { ...prev, model: firstModelId } : prev
                );
              }
            })
            .catch(() => undefined);

          // Passive cached quota read (5-min SQLite cache; zero background polling)
          void getModelUsageOverview(false)
            .then(setUsageOverview)
            .catch(() => undefined);

          void getNotificationPreferences()
            .then(setNotificationPrefs)
            .catch(() => undefined);

          void getPaneLayout()
            .then((savedLayout) => {
              setPaneLayout(savedLayout);
              paneLayoutRef.current = savedLayout;
            })
            .catch(() => undefined);

          if (primaryWs) {
            void openSessionForWorkspace(primaryWs.path, {
              workspaceId: primaryWs.id,
              conversationId: sessList[0]?.conversationId,
              model: parsedModel ?? undefined,
              effort: parsedEffort ?? undefined,
              mode: parsedMode ?? undefined,
            });
          }
          return;
        }
      } catch (err) {
        setGlobalError(normalizeUnknownError(err));
      } finally {
        setCheckingHealth(false);
        setBooting(false);
      }
    },
    [openSessionForWorkspace, refreshSessions]
  );

  useEffect(() => {
    if (bootStartedRef.current) return;
    bootStartedRef.current = true;
    void bootstrap();
    void checkForAppUpdate().then(setUpdateStatus);
  }, [bootstrap]);

  useEffect(() => {
    let cleanup: (() => void) | null = null;
    let active = true;

    const findSecondaryPaneIds = (sessionId: string): string[] => {
      const activeId = paneLayoutRef.current.activePaneId;
      const matches: string[] = [];
      for (const [paneId, sess] of Object.entries(paneSessionsRef.current)) {
        if (paneId !== activeId && sess.sessionId === sessionId) {
          matches.push(paneId);
        }
      }
      return matches;
    };

    const updateSecondaryPaneEntries = (
      sessionId: string,
      updater: (prev: TranscriptEntry[]) => TranscriptEntry[]
    ) => {
      const ids = findSecondaryPaneIds(sessionId);
      if (ids.length === 0) return;
      setPaneEntries((prev) => {
        const next = { ...prev };
        for (const id of ids) {
          next[id] = updater(prev[id] ?? []);
        }
        return next;
      });
    };

    void subscribeCoreEvents({
      onSessionState: (next) => {
        if (!active) return;
        const secondaryIds = findSecondaryPaneIds(next.sessionId);
        if (secondaryIds.length > 0) {
          setPaneSessions((prev) => {
            const copy = { ...prev };
            for (const id of secondaryIds) copy[id] = next;
            return copy;
          });
        }
        if (
          activeSessionIdRef.current &&
          next.sessionId !== activeSessionIdRef.current
        ) {
          return;
        }
        setSession(next);
      },
      onTextDelta: (ev) => {
        if (!active) return;
        updateSecondaryPaneEntries(ev.sessionId, (prev) => applyTextDelta(prev, ev));
        if (
          activeSessionIdRef.current &&
          ev.sessionId !== activeSessionIdRef.current
        ) {
          return;
        }
        setEntries((prev) => applyTextDelta(prev, ev));
      },
      onToolUpdate: (ev) => {
        if (!active) return;
        const toolDiff = ev.tool.diff;
        if (toolDiff) {
          setRecentDiffs((prev) => ({ ...prev, [toolDiff.path]: toolDiff }));
        }
        updateSecondaryPaneEntries(ev.sessionId, (prev) => applyToolUpdate(prev, ev));
        if (
          activeSessionIdRef.current &&
          ev.sessionId !== activeSessionIdRef.current
        ) {
          return;
        }
        setEntries((prev) => applyToolUpdate(prev, ev));
      },
      onPermissionRequest: (req) => {
        if (!active) return;
        const reqDiff = req.diff;
        if (reqDiff) {
          setRecentDiffs((prev) => ({ ...prev, [reqDiff.path]: reqDiff }));
        }
        updateSecondaryPaneEntries(req.sessionId, (prev) =>
          applyPermissionRequest(prev, req)
        );
        if (
          activeSessionIdRef.current &&
          req.sessionId !== activeSessionIdRef.current
        ) {
          return;
        }
        setEntries((prev) => applyPermissionRequest(prev, req));
      },
      onElicitationRequest: (req) => {
        if (!active) return;
        updateSecondaryPaneEntries(req.sessionId, (prev) =>
          applyElicitationRequest(prev, req)
        );
        if (
          activeSessionIdRef.current &&
          req.sessionId !== activeSessionIdRef.current
        ) {
          return;
        }
        setEntries((prev) => applyElicitationRequest(prev, req));
      },
      onUsageUpdate: (ev) => {
        if (!active) return;
        const secondaryIds = findSecondaryPaneIds(ev.sessionId);
        if (secondaryIds.length > 0) {
          setPaneSessions((prev) => {
            const copy = { ...prev };
            for (const id of secondaryIds) {
              if (copy[id]) copy[id] = { ...copy[id], usage: ev.usage };
            }
            return copy;
          });
        }
        if (
          activeSessionIdRef.current &&
          ev.sessionId !== activeSessionIdRef.current
        ) {
          return;
        }
        setSession((prev) => (prev ? { ...prev, usage: ev.usage } : prev));
      },
      onTurnComplete: (ev) => {
        if (!active) return;
        updateSecondaryPaneEntries(ev.sessionId, (prev) => applyTurnComplete(prev, ev));
        if (
          activeSessionIdRef.current &&
          ev.sessionId !== activeSessionIdRef.current
        ) {
          return;
        }
        setEntries((prev) => applyTurnComplete(prev, ev));
        void refreshSessions(activeWorkspaceIdRef.current);
      },
      onStderrLine: (ev) => {
        if (!active) return;
        stderrSeq += 1;
        const entryId = `stderr-${stderrSeq}`;
        const level = classifyStderrLevel(ev.line);
        setStderrLines((prev) => [
          ...prev.slice(-299),
          {
            ...ev,
            id: entryId,
            level,
          },
        ]);
        if (!stderrOpenRef.current && (level === "WARN" || level === "ERR")) {
          setUnreadStderrWarnings((c) => c + 1);
        }
      },
      onSessionError: (ev) => {
        if (!active) return;
        if (
          activeSessionIdRef.current &&
          ev.sessionId !== activeSessionIdRef.current
        ) {
          return;
        }
        setEntries((prev) => applySessionError(prev, ev.error));
        if (ev.error.code === "AGY_NOT_AUTHENTICATED") {
          void checkAgyHealth().then(setHealth);
        }
      },
      onContextUpdate: (ctx) => {
        if (!active) return;
        if (
          activeSessionIdRef.current &&
          ctx.sessionId !== activeSessionIdRef.current
        ) {
          return;
        }
        setContextStatus(ctx);
        if (ctx.level === "normal") {
          setDismissedAlertLevel(null);
        } else if (ctx.level === "critical") {
          setDismissedAlertLevel((prev) => (prev === "warning" ? null : prev));
        }
      },
      onSessionHistory: (ev) => {
        if (!active) return;
        const hydrated = hydrateHistoryItems(ev.items);
        if (hydrated.length > 0) {
          const existingCached = transcriptCacheRef.current.get(ev.conversationId);
          if (!existingCached || existingCached.length === 0) {
            transcriptCacheRef.current.set(ev.conversationId, hydrated);
          }
          resumedEmptyConvsRef.current.delete(ev.conversationId);
        } else if (resumingConvIdRef.current === ev.conversationId) {
          resumedEmptyConvsRef.current.add(ev.conversationId);
        }

        const matchesActive =
          (activeSessionIdRef.current && ev.sessionId === activeSessionIdRef.current) ||
          (activeConversationIdRef.current &&
            ev.conversationId === activeConversationIdRef.current);
        if (!matchesActive) return;

        if (hydrated.length > 0 && entriesRef.current.length === 0) {
          setEntries(hydrated);
          setResumedWithoutHistory(false);
        } else if (
          hydrated.length === 0 &&
          entriesRef.current.length === 0 &&
          resumingConvIdRef.current === ev.conversationId
        ) {
          setResumedWithoutHistory(true);
        }
        setLoadingHistory(false);
        if (resumingConvIdRef.current === ev.conversationId) {
          resumingConvIdRef.current = null;
        }
      },
      onSessionTitleUpdated: (ev) => {
        if (!active) return;
        const cleanTitle = ev.title.trim();
        if (!cleanTitle) return;
        setSessions((prev) => {
          const exists = prev.some((s) => s.conversationId === ev.conversationId);
          if (exists) {
            return prev.map((s) =>
              s.conversationId === ev.conversationId ? { ...s, title: cleanTitle } : s
            );
          }
          return [
            {
              conversationId: ev.conversationId,
              workspaceId: activeWorkspaceIdRef.current,
              title: cleanTitle,
              pinned: false,
              updatedAt: Date.now(),
              usage: {
                inputTokens: 0,
                outputTokens: 0,
                thinkingTokens: 0,
                cacheReadTokens: 0,
                totalTokens: 0,
              },
            },
            ...prev,
          ];
        });
      },
      onFilesChanged: (ev) => {
        if (!active) return;
        if (
          activeSessionIdRef.current &&
          ev.sessionId !== activeSessionIdRef.current
        ) {
          return;
        }
        setSessionFilesChanged(ev);
      },
      onAvailableCommands: (ev) => {
        if (!active) return;
        if (
          activeSessionIdRef.current &&
          ev.sessionId !== activeSessionIdRef.current
        ) {
          return;
        }
        if (ev.commands.length > 0) {
          setSlashCommands(ev.commands);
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
  }, [refreshSessions]);

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => {
      const next = !prev;
      void setUiPreference(PREF_KEYS.SIDEBAR_OPEN, JSON.stringify(next)).catch(
        () => undefined
      );
      return next;
    });
  }, []);

  const saveBinaryOverride = useCallback(
    async (path: string) => {
      const trimmed = path.trim();
      setBinaryOverride(trimmed);
      try {
        await setUiPreference(
          PREF_KEYS.AGY_BINARY_PATH,
          JSON.stringify(trimmed || null)
        );
        await bootstrap(trimmed || null, true);
      } catch (err) {
        setGlobalError(normalizeUnknownError(err));
      }
    },
    [bootstrap]
  );

  const handleAddWorkspace = useCallback(
    async (path: string, label?: string) => {
      setGlobalError(null);
      try {
        const created = await addWorkspace(path, label);
        const wsList = await listWorkspaces();
        setWorkspaces(wsList);
        setActiveWorkspaceId(created.id);
        activeWorkspaceIdRef.current = created.id;
        setSessions([]);
        setSession(null);
        activeSessionIdRef.current = null;
        activeConversationIdRef.current = null;

        // Warm initial session in background and surface it immediately in the sidebar once ready
        void openSessionForWorkspace(created.path, {
          workspaceId: created.id,
          model: session?.model ?? models[0]?.id,
          effort: session?.effort,
          mode: session?.mode,
        }).then(() => refreshSessions(created.id));
        return created;
      } catch (err) {
        setGlobalError(normalizeUnknownError(err));
        return null;
      }
    },
    [
      models,
      openSessionForWorkspace,
      refreshSessions,
      session?.effort,
      session?.mode,
      session?.model,
    ]
  );

  const handleSelectWorkspace = useCallback(
    async (workspace: Workspace) => {
      setActiveWorkspaceId(workspace.id);
      activeWorkspaceIdRef.current = workspace.id;
      setActiveView("session");
      const sessList = await refreshSessions(workspace.id);
      void openSessionForWorkspace(workspace.path, {
        workspaceId: workspace.id,
        conversationId: sessList[0]?.conversationId,
        model: session?.model ?? models[0]?.id,
        effort: session?.effort,
        mode: session?.mode,
      });
    },
    [
      models,
      openSessionForWorkspace,
      refreshSessions,
      session?.effort,
      session?.mode,
      session?.model,
    ]
  );

  const handleRemoveWorkspace = useCallback(
    async (workspaceId: string) => {
      setGlobalError(null);
      try {
        await removeWorkspace(workspaceId);
        const wsList = await listWorkspaces();
        setWorkspaces(wsList);
        if (activeWorkspaceId === workspaceId) {
          const fallback = wsList[0] ?? null;
          setActiveWorkspaceId(fallback?.id ?? null);
          if (fallback) {
            const sessList = await refreshSessions(fallback.id);
            await openSessionForWorkspace(fallback.path, {
              conversationId: sessList[0]?.conversationId,
            });
          } else {
            if (activeSessionIdRef.current) {
              await closeSession(activeSessionIdRef.current).catch(() => undefined);
            }
            setSession(null);
            setSessions([]);
            setEntries([]);
          }
        }
      } catch (err) {
        setGlobalError(normalizeUnknownError(err));
      }
    },
    [activeWorkspaceId, openSessionForWorkspace, refreshSessions]
  );

  const handleNewSession = useCallback(async () => {
    if (!activeWorkspace) return;
    setActiveView("session");
    await openSessionForWorkspace(activeWorkspace.path, {
      model: session?.model ?? models[0]?.id,
      effort: session?.effort ?? "medium",
      mode: session?.mode ?? "default",
    });
    await refreshSessions(activeWorkspace.id);
  }, [
    activeWorkspace,
    models,
    openSessionForWorkspace,
    refreshSessions,
    session?.effort,
    session?.mode,
    session?.model,
  ]);

  const handleSelectSession = useCallback(
    async (summary: SessionSummary) => {
      if (!activeWorkspace) return;
      setActiveView("session");
      await openSessionForWorkspace(activeWorkspace.path, {
        conversationId: summary.conversationId,
        model: session?.model ?? models[0]?.id,
        effort: session?.effort ?? "medium",
        mode: session?.mode ?? "default",
      });
    },
    [
      activeWorkspace,
      models,
      openSessionForWorkspace,
      session?.effort,
      session?.mode,
      session?.model,
    ]
  );

  const recordConfigToggle = useCallback((changeKey: string) => {
    setPendingRestartKeys((prev) => {
      const exists = prev.includes(changeKey);
      const next = exists
        ? prev.filter((k) => k !== changeKey)
        : [...prev, changeKey];
      if (!exists) {
        setRestartNoticeDismissed(false);
      } else if (next.length === 0) {
        setRestartNoticeDismissed(false);
      }
      return next;
    });
  }, []);

  const dismissRestartNotice = useCallback(() => {
    setRestartNoticeDismissed(true);
  }, []);

  const needsSessionRestart =
    pendingRestartKeys.length > 0 && !restartNoticeDismissed;

  const handleRestartSession = useCallback(async () => {
    if (!activeWorkspace) return;
    setPendingRestartKeys([]);
    setRestartNoticeDismissed(false);
    await openSessionForWorkspace(activeWorkspace.path, {
      conversationId: session?.conversationId,
      model: session?.model ?? models[0]?.id,
      effort: session?.effort,
      mode: session?.mode,
      forceRestart: true,
    });
  }, [
    activeWorkspace,
    models,
    openSessionForWorkspace,
    session?.conversationId,
    session?.effort,
    session?.mode,
    session?.model,
  ]);

  const handlePinSession = useCallback(
    async (conversationId: string, pinned: boolean) => {
      setGlobalError(null);
      try {
        const updated = await pinSession(conversationId, pinned);
        setSessions((prev) =>
          sortSessions(
            prev.map((s) =>
              s.conversationId === conversationId
                ? { ...s, pinned: updated.pinned }
                : s
            )
          )
        );
      } catch (err) {
        setGlobalError(normalizeUnknownError(err));
      }
    },
    []
  );

  const handleInsertIntoComposer = useCallback((snippet: string) => {
    setActiveView("session");
    setComposerInsert({ id: Date.now(), text: snippet });
  }, []);

  const handleRenameSession = useCallback(
    async (conversationId: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      setGlobalError(null);
      try {
        const updated = await renameSession(conversationId, trimmed);
        setSessions((prev) =>
          prev.map((s) =>
            s.conversationId === conversationId ? { ...s, title: updated.title } : s
          )
        );
      } catch (err) {
        setGlobalError(normalizeUnknownError(err));
      }
    },
    []
  );

  const handleDeleteSession = useCallback(
    async (conversationId: string) => {
      setGlobalError(null);
      try {
        await deleteSession(conversationId);
        sessionCacheRef.current.delete(conversationId);
        transcriptCacheRef.current.delete(conversationId);
        const remaining = sessions.filter((s) => s.conversationId !== conversationId);
        setSessions(remaining);

        if (session?.conversationId === conversationId) {
          if (activeWorkspace) {
            const nextSummary = remaining[0];
            await openSessionForWorkspace(activeWorkspace.path, {
              conversationId: nextSummary?.conversationId,
              model: session.model ?? models[0]?.id,
              effort: session.effort,
              mode: session.mode,
            });
            await refreshSessions(activeWorkspace.id);
          } else {
            setSession(null);
            setEntries([]);
          }
        }
      } catch (err) {
        setGlobalError(normalizeUnknownError(err));
      }
    },
    [
      activeWorkspace,
      models,
      openSessionForWorkspace,
      refreshSessions,
      session,
      sessions,
    ]
  );

  const handleCompactSession = useCallback(
    async (instructions?: string) => {
      if (!session || compacting) return;
      const trimmed = instructions?.trim();
      setCompacting(true);
      setContextPopoverOpen(false);
      setDismissedAlertLevel(null);
      setGlobalError(null);
      setEntries((prev) =>
        appendUserEntry(
          prev,
          trimmed ? `/compact ${trimmed}` : "/compact",
          []
        )
      );
      try {
        await compactSession({
          sessionId: session.sessionId,
          instructions: trimmed || undefined,
        });
      } catch (err) {
        const normalized = normalizeUnknownError(err);
        setEntries((prev) => applySessionError(prev, normalized));
      } finally {
        setCompacting(false);
      }
    },
    [compacting, session]
  );

  const handleForkSession = useCallback(
    async (title?: string) => {
      if (!session) return;
      setGlobalError(null);
      try {
        const forked = await forkSession({
          sessionId: session.sessionId,
          title: title?.trim() || undefined,
        });
        sessionCacheRef.current.set(forked.conversationId, forked);
        setSession(forked);
        activeSessionIdRef.current = forked.sessionId;
        activeConversationIdRef.current = forked.conversationId;

        const currLayout = paneLayoutRef.current;
        const activePane = currLayout.panes.find(
          (p) => p.id === currLayout.activePaneId
        );
        if (activePane && activePane.content.kind === "chat") {
          const nextLayout = updatePaneContentById(currLayout, activePane.id, {
            kind: "chat",
            workspacePath: forked.workspacePath,
            conversationId: forked.conversationId,
          });
          setPaneLayout(nextLayout);
          paneLayoutRef.current = nextLayout;
          void savePaneLayout(nextLayout).catch(() => undefined);
        }

        let forkedEntries: TranscriptEntry[] = [];
        try {
          const history = await getSessionHistory(forked.sessionId);
          if (history.length > 0) {
            forkedEntries = hydrateHistoryItems(history);
          }
        } catch {
          // Fall back to cloning current entries below
        }

        const baseEntries =
          forkedEntries.length > 0 ? forkedEntries : [...entriesRef.current];
        const nextEntries: TranscriptEntry[] = [
          ...baseEntries,
          {
            kind: "notice",
            id: `fork-${Date.now()}`,
            text: title?.trim()
              ? `Sessao ramificada via /fork (${title.trim()}).`
              : "Sessao ramificada via /fork. A conversa original permanece intacta na sidebar.",
            tone: "muted",
            timestamp: Date.now(),
          },
        ];
        transcriptCacheRef.current.set(forked.conversationId, nextEntries);
        setEntries(nextEntries);
        setResumedWithoutHistory(false);
        void refreshSessions(activeWorkspaceIdRef.current);
      } catch (err) {
        const normalized = normalizeUnknownError(err);
        setEntries((prev) => applySessionError(prev, normalized));
      }
    },
    [refreshSessions, session]
  );

  const handleAskBtw = useCallback(
    async (question: string) => {
      const clean = question.trim();
      if (!clean) {
        setBtwState({
          loading: false,
          question: "",
          response: null,
          error: {
            code: "INVALID_INPUT",
            message: "Informe uma pergunta apos /btw (ex: /btw qual porta o server usa?).",
            details: null,
          },
        });
        return;
      }
      if (!session) return;
      setBtwState({
        loading: true,
        question: clean,
        response: null,
        error: null,
      });
      try {
        const res = await askBtw({
          sessionId: session.sessionId,
          question: clean,
        });
        setBtwState({
          loading: false,
          question: clean,
          response: res,
          error: null,
        });
      } catch (err) {
        setBtwState({
          loading: false,
          question: clean,
          response: null,
          error: normalizeUnknownError(err),
        });
      }
    },
    [session]
  );

  const handleDismissBtw = useCallback(() => {
    setBtwState(null);
  }, []);

  const handleSendPrompt = useCallback(
    async (
      text: string,
      attachments: string[] = [],
      mentions: PromptMention[] = [],
      media: ComposerMediaItem[] = []
    ) => {
      const trimmed = text.trim();
      if (
        !trimmed &&
        attachments.length === 0 &&
        mentions.length === 0 &&
        media.length === 0
      ) {
        return;
      }

      if (trimmed === "/context" && attachments.length === 0 && mentions.length === 0) {
        setContextPopoverOpen(true);
        if (session) {
          void getSessionContext(session.sessionId)
            .then(setContextStatus)
            .catch(() => undefined);
        }
        return;
      }

      if (trimmed === "/diff" && attachments.length === 0 && mentions.length === 0) {
        openAuxPaneRef.current("diff");
        return;
      }

      if (trimmed === "/clear" && attachments.length === 0 && mentions.length === 0) {
        await handleNewSession();
        return;
      }

      if (
        (trimmed === "/compact" || trimmed.startsWith("/compact ")) &&
        attachments.length === 0 &&
        mentions.length === 0
      ) {
        const extra = trimmed.slice("/compact".length).trim();
        await handleCompactSession(extra || undefined);
        return;
      }

      if (
        (trimmed === "/fork" || trimmed.startsWith("/fork ")) &&
        attachments.length === 0 &&
        mentions.length === 0
      ) {
        const title = trimmed.slice("/fork".length).trim();
        await handleForkSession(title || undefined);
        return;
      }

      if (
        (trimmed === "/btw" || trimmed.startsWith("/btw ")) &&
        attachments.length === 0 &&
        mentions.length === 0
      ) {
        const question = trimmed.slice("/btw".length).trim();
        await handleAskBtw(question);
        return;
      }

      if (
        (trimmed === "/effort" || trimmed.startsWith("/effort ")) &&
        attachments.length === 0 &&
        mentions.length === 0
      ) {
        const rawLevel = trimmed.slice("/effort".length).trim().toLowerCase();
        if (EFFORT_LEVELS.includes(rawLevel as EffortLevel)) {
          await updateOptionsRef.current({ effort: rawLevel as EffortLevel });
          setEntries((prev) => [
            ...prev,
            {
              kind: "notice",
              id: `effort-${Date.now()}`,
              text: `Effort alterado para ${rawLevel}.`,
              tone: "muted",
              timestamp: Date.now(),
            },
          ]);
        } else {
          setEntries((prev) => [
            ...prev,
            {
              kind: "notice",
              id: `effort-err-${Date.now()}`,
              text: `Uso: /effort <${EFFORT_LEVELS.join("|")}>`,
              tone: "warning",
              timestamp: Date.now(),
            },
          ]);
        }
        return;
      }

      let targetSession = session;
      if (!targetSession && pendingStartRef.current) {
        targetSession = await pendingStartRef.current;
      }
      if (!targetSession && activeWorkspace) {
        targetSession = await openSessionForWorkspace(activeWorkspace.path, {
          workspaceId: activeWorkspace.id,
          model: models[0]?.id,
        });
      }

      if (!targetSession) return;

      setGlobalError(null);
      const transcriptMedia = media.map(toTranscriptMediaItem);
      const promptMedia = media.map(toPromptMediaAttachment);
      setEntries((prev) =>
        appendUserEntry(prev, trimmed, attachments, mentions, transcriptMedia)
      );
      try {
        await sendPrompt({
          sessionId: targetSession.sessionId,
          text: trimmed,
          attachments: attachments.length > 0 ? attachments : undefined,
          mentions: mentions.length > 0 ? mentions : undefined,
          media: promptMedia.length > 0 ? promptMedia : undefined,
        });
      } catch (err) {
        const normalized = normalizeUnknownError(err);
        setEntries((prev) => applySessionError(prev, normalized));
      }
    },
    [
      activeWorkspace,
      handleAskBtw,
      handleCompactSession,
      handleForkSession,
      handleNewSession,
      models,
      openSessionForWorkspace,
      session,
    ]
  );

  const handleCancelTurn = useCallback(async () => {
    if (!session) return;
    try {
      await cancelTurn(session.sessionId);
    } catch (err) {
      setGlobalError(normalizeUnknownError(err));
    }
  }, [session]);

  const handleRespondPermission = useCallback(
    async (requestId: string, decision: PermissionDecision) => {
      if (!session) return;
      setEntries((prev) => setPermissionSubmitting(prev, requestId, true));
      try {
        await respondPermission({
          sessionId: session.sessionId,
          requestId,
          decision,
        });
        setEntries((prev) => resolvePermissionEntry(prev, requestId, decision));
      } catch (err) {
        setEntries((prev) => setPermissionSubmitting(prev, requestId, false));
        setGlobalError(normalizeUnknownError(err));
      }
    },
    [session]
  );

  const handleRespondElicitation = useCallback(
    async (
      requestId: string,
      action: ElicitationAction,
      content?: Record<string, unknown> | null
    ) => {
      if (!session) return;
      setEntries((prev) => setElicitationSubmitting(prev, requestId, true));
      try {
        await respondElicitation({
          sessionId: session.sessionId,
          requestId,
          action,
          content: action === "accept" ? (content ?? {}) : null,
        });
        setEntries((prev) =>
          resolveElicitationEntry(
            prev,
            requestId,
            action,
            action === "accept" ? (content ?? {}) : null
          )
        );
      } catch (err) {
        setEntries((prev) => setElicitationSubmitting(prev, requestId, false));
        setGlobalError(normalizeUnknownError(err));
      }
    },
    [session]
  );

  const handleUpdateOptions = useCallback(
    async (patch: {
      model?: string;
      effort?: EffortLevel;
      mode?: ExecutionMode;
    }) => {
      if (patch.model !== undefined) {
        preferredModelRef.current = patch.model;
        setPreferredModel(patch.model);
        void setUiPreference(
          PREF_KEYS.DEFAULT_MODEL,
          JSON.stringify(patch.model)
        ).catch(() => undefined);
      }
      if (patch.effort !== undefined) {
        preferredEffortRef.current = patch.effort;
        void setUiPreference(
          PREF_KEYS.DEFAULT_EFFORT,
          JSON.stringify(patch.effort)
        ).catch(() => undefined);
      }
      if (patch.mode !== undefined) {
        preferredModeRef.current = patch.mode;
        void setUiPreference(
          PREF_KEYS.DEFAULT_MODE,
          JSON.stringify(patch.mode)
        ).catch(() => undefined);
      }

      if (!session) return;
      setGlobalError(null);
      try {
        const updated = await updateSessionOptions({
          sessionId: session.sessionId,
          ...patch,
        });
        setSession(updated);
      } catch (err) {
        setGlobalError(normalizeUnknownError(err));
      }
    },
    [session]
  );

  useEffect(() => {
    updateOptionsRef.current = handleUpdateOptions;
  }, [handleUpdateOptions]);

  const handleCycleMode = useCallback(() => {
    if (!session) return;
    const idx = EXECUTION_MODES.indexOf(session.mode);
    const nextMode = EXECUTION_MODES[(idx + 1) % EXECUTION_MODES.length];
    void handleUpdateOptions({ mode: nextMode });
  }, [handleUpdateOptions, session]);

  const handleCheckUpdate = useCallback(async () => {
    setCheckingUpdate(true);
    try {
      const status = await checkForAppUpdate();
      setUpdateStatus(status);
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

  const handleInstallUpdate = useCallback(async () => {
    setInstallingUpdate(true);
    try {
      await installAvailableUpdate();
    } catch (err) {
      setGlobalError(normalizeUnknownError(err));
    } finally {
      setInstallingUpdate(false);
    }
  }, []);

  const clearStderr = useCallback(() => {
    setStderrLines([]);
    setUnreadStderrWarnings(0);
  }, []);

  const handleUpdateNotificationPrefs = useCallback(
    async (next: NotificationPreferences) => {
      setSavingNotificationPrefs(true);
      try {
        const saved = await setNotificationPreferences(next);
        setNotificationPrefs(saved);
      } finally {
        setSavingNotificationPrefs(false);
      }
    },
    []
  );

  const handleToggleNotifications = useCallback(async () => {
    const base: NotificationPreferences = notificationPrefs ?? {
      enabled: true,
      notifyOnPermission: true,
      notifyOnLongTurn: true,
      longTurnThresholdMs: 0,
    };
    try {
      await handleUpdateNotificationPrefs({ ...base, enabled: !base.enabled });
    } catch (err) {
      setGlobalError(normalizeUnknownError(err));
    }
  }, [handleUpdateNotificationPrefs, notificationPrefs]);

  const handleSendTestNotification = useCallback(async () => {
    await sendTestNotification();
  }, []);

  const persistPaneLayout = useCallback((next: MultiPaneLayout) => {
    setPaneLayout(next);
    paneLayoutRef.current = next;
    void savePaneLayout(next).catch(() => undefined);
  }, []);

  const startChatInSecondaryPane = useCallback(
    async (
      paneId: string,
      workspacePath: string,
      conversationId?: string | null
    ) => {
      try {
        const started = await startSession({
          workspacePath,
          conversationId: conversationId ?? undefined,
          model: preferredModelRef.current ?? undefined,
          effort: preferredEffortRef.current ?? undefined,
          mode: preferredModeRef.current ?? undefined,
        });
        sessionCacheRef.current.set(started.conversationId, started);
        setPaneSessions((prev) => ({ ...prev, [paneId]: started }));
        if (conversationId) {
          try {
            const hist = await getSessionHistory(started.sessionId);
            if (hist.length > 0) {
              const hydrated = hydrateHistoryItems(hist);
              transcriptCacheRef.current.set(started.conversationId, hydrated);
              setPaneEntries((prev) => ({ ...prev, [paneId]: hydrated }));
            }
          } catch {
            // Non-fatal
          }
        } else {
          setPaneEntries((prev) => ({ ...prev, [paneId]: [] }));
        }
        const updatedLayout = updatePaneContentById(paneLayoutRef.current, paneId, {
          kind: "chat",
          workspacePath,
          conversationId: started.conversationId,
        });
        persistPaneLayout(updatedLayout);
      } catch (err) {
        setGlobalError(normalizeUnknownError(err));
      }
    },
    [persistPaneLayout]
  );

  const handleFocusPane = useCallback(
    (targetPaneId: string) => {
      const curr = paneLayoutRef.current;
      if (curr.activePaneId === targetPaneId) return;
      const targetPane = curr.panes.find((p) => p.id === targetPaneId);
      if (!targetPane) return;

      // Snapshot current active pane before switching focus
      const prevId = curr.activePaneId;
      if (session) {
        setPaneSessions((prev) => ({ ...prev, [prevId]: session }));
      }
      setPaneEntries((prev) => ({ ...prev, [prevId]: entriesRef.current }));

      const nextLayout: MultiPaneLayout = { ...curr, activePaneId: targetPaneId };
      persistPaneLayout(nextLayout);

      if (targetPane.content.kind === "chat") {
        const existingSess = paneSessionsRef.current[targetPaneId];
        if (existingSess) {
          setSession(existingSess);
          activeSessionIdRef.current = existingSess.sessionId;
          activeConversationIdRef.current = existingSess.conversationId;
          setEntries(paneEntriesRef.current[targetPaneId] ?? []);
          setLoadingHistory(false);
          setResumedWithoutHistory(false);
        } else {
          const targetWs = targetPane.content.workspacePath ?? activeWorkspace?.path;
          if (targetWs) {
            void openSessionForWorkspace(targetWs, {
              conversationId: targetPane.content.conversationId ?? undefined,
            });
          }
        }
      }
    },
    [activeWorkspace?.path, openSessionForWorkspace, persistPaneLayout, session]
  );

  const handleFocusPaneByIndex = useCallback(
    (index: number) => {
      const target = paneLayoutRef.current.panes[index];
      if (target) {
        setActiveView("session");
        handleFocusPane(target.id);
      }
    },
    [handleFocusPane]
  );

  const handleSetLayoutPreset = useCallback(
    (preset: LayoutPreset) => {
      setActiveView("session");
      const curr = paneLayoutRef.current;
      const wsPath = activeWorkspace?.path ?? null;
      const prevIds = new Set(curr.panes.map((p) => p.id));
      const next = applyLayoutPreset(curr, preset, wsPath);
      persistPaneLayout(next);

      if (wsPath) {
        for (const pane of next.panes) {
          if (
            !prevIds.has(pane.id) &&
            pane.content.kind === "chat" &&
            !paneSessionsRef.current[pane.id]
          ) {
            void startChatInSecondaryPane(pane.id, wsPath, null);
          }
        }
      }
    },
    [activeWorkspace?.path, persistPaneLayout, startChatInSecondaryPane]
  );

  const handleSplitPane = useCallback(
    (content?: PaneContent) => {
      setActiveView("session");
      const wsPath = activeWorkspace?.path ?? null;
      const nextContent: PaneContent = content ?? {
        kind: "chat",
        workspacePath: wsPath,
        conversationId: null,
      };
      const { layout: nextLayout, targetPaneId } = splitPaneWithContent(
        paneLayoutRef.current,
        nextContent
      );
      persistPaneLayout(nextLayout);
      if (nextContent.kind === "chat") {
        const targetWs = nextContent.workspacePath ?? wsPath;
        if (targetWs) {
          void openSessionForWorkspace(targetWs, {
            conversationId: nextContent.conversationId ?? undefined,
          });
        }
      }
      return targetPaneId;
    },
    [activeWorkspace?.path, openSessionForWorkspace, persistPaneLayout]
  );

  const handleClosePane = useCallback(
    (paneId?: string) => {
      const curr = paneLayoutRef.current;
      const targetId = paneId ?? curr.activePaneId;
      if (curr.panes.length <= 1) return;
      const next = closePaneById(curr, targetId);
      persistPaneLayout(next);
      if (next.activePaneId !== curr.activePaneId) {
        const nextActive = paneSessionsRef.current[next.activePaneId];
        if (nextActive) {
          setSession(nextActive);
          activeSessionIdRef.current = nextActive.sessionId;
          activeConversationIdRef.current = nextActive.conversationId;
          setEntries(paneEntriesRef.current[next.activePaneId] ?? []);
        }
      }
    },
    [persistPaneLayout]
  );

  const handleChangePaneContent = useCallback(
    (paneId: string, content: PaneContent) => {
      const next = updatePaneContentById(paneLayoutRef.current, paneId, content);
      persistPaneLayout(next);
      if (content.kind === "chat" && !paneSessionsRef.current[paneId]) {
        const wsPath = content.workspacePath ?? activeWorkspace?.path;
        if (wsPath) {
          if (paneId === paneLayoutRef.current.activePaneId) {
            void openSessionForWorkspace(wsPath, {
              conversationId: content.conversationId ?? undefined,
            });
          } else {
            void startChatInSecondaryPane(paneId, wsPath, content.conversationId);
          }
        }
      }
    },
    [
      activeWorkspace?.path,
      openSessionForWorkspace,
      persistPaneLayout,
      startChatInSecondaryPane,
    ]
  );

  const handleResizePaneSplit = useCallback(
    (axis: "col" | "row", ratios: number[]) => {
      const curr = paneLayoutRef.current;
      const next: MultiPaneLayout =
        axis === "col" ? { ...curr, colRatios: ratios } : { ...curr, rowRatios: ratios };
      persistPaneLayout(next);
    },
    [persistPaneLayout]
  );

  const handleSplitSessionToPane = useCallback(
    (summary: SessionSummary) => {
      // Prevent opening the same conversation in more than one pane
      const curr = paneLayoutRef.current;
      const existingPane = curr.panes.find((p) => {
        if (p.content.kind !== "chat") return false;
        const paneConv =
          p.id === curr.activePaneId
            ? (session?.conversationId ?? p.content.conversationId)
            : (paneSessionsRef.current[p.id]?.conversationId ??
              p.content.conversationId);
        return paneConv === summary.conversationId;
      });
      if (existingPane) {
        handleFocusPane(existingPane.id);
        return;
      }

      const ws =
        workspaces.find((w) => w.id === summary.workspaceId) ?? activeWorkspace;
      if (!ws) return;
      handleSplitPane({
        kind: "chat",
        workspacePath: ws.path,
        conversationId: summary.conversationId,
      });
    },
    [activeWorkspace, handleFocusPane, handleSplitPane, session?.conversationId, workspaces]
  );

  const handleDropSessionToPane = useCallback(
    (conversationId: string) => {
      const summary = sessions.find((s) => s.conversationId === conversationId);
      if (summary) {
        handleSplitSessionToPane(summary);
      }
    },
    [handleSplitSessionToPane, sessions]
  );

  const handleOpenAuxPane = useCallback(
    (kind: "file" | "diff" | "preview") => {
      const wsPath = activeWorkspace?.path ?? null;
      if (kind === "file") {
        handleSplitPane({ kind: "file", workspacePath: wsPath, filePath: "", line: null });
      } else if (kind === "diff") {
        handleSplitPane({ kind: "diff", workspacePath: wsPath, filePath: "", title: null });
      } else {
        handleSplitPane({ kind: "preview", workspacePath: wsPath, filePath: "", title: null });
      }
    },
    [activeWorkspace?.path, handleSplitPane]
  );

  useEffect(() => {
    openAuxPaneRef.current = handleOpenAuxPane;
  }, [handleOpenAuxPane]);

  const handleOpenFileInPane = useCallback(
    (rawFilePath: string, explicitLine?: number | null) => {
      const parsed = parseFileLinkTarget(rawFilePath);
      const filePath = parsed ? parsed.path : rawFilePath.trim();
      const line = explicitLine ?? parsed?.line ?? null;
      if (!filePath) return;

      setActiveView("session");
      const wsPath = activeWorkspace?.path ?? null;
      const curr = paneLayoutRef.current;
      const existingFilePane = curr.panes.find((p) => p.content.kind === "file");

      if (existingFilePane) {
        const nextLayout = updatePaneContentById(
          { ...curr, activePaneId: existingFilePane.id },
          existingFilePane.id,
          {
            kind: "file",
            workspacePath: wsPath,
            filePath,
            line,
          }
        );
        persistPaneLayout(nextLayout);
        return;
      }

      handleSplitPane({
        kind: "file",
        workspacePath: wsPath,
        filePath,
        line,
      });
    },
    [activeWorkspace?.path, handleSplitPane, persistPaneLayout]
  );

  const handleOpenDiffInPane = useCallback(
    (diff: FileDiff) => {
      setRecentDiffs((prev) => ({ ...prev, [diff.path]: diff }));
      handleSplitPane({
        kind: "diff",
        workspacePath: activeWorkspace?.path ?? null,
        filePath: diff.path,
        title: diff.path.split(/[\\/]/).pop() ?? diff.path,
      });
    },
    [activeWorkspace?.path, handleSplitPane]
  );

  const handleSendPromptInPane = useCallback(
    async (
      paneId: string,
      text: string,
      attachments: string[],
      mentions: PromptMention[] = [],
      media: ComposerMediaItem[] = []
    ) => {
      if (paneId === paneLayoutRef.current.activePaneId) {
        await handleSendPrompt(text, attachments, mentions, media);
        return;
      }
      const targetSess = paneSessionsRef.current[paneId];
      if (!targetSess) return;
      const clean = text.trim();
      if (
        !clean &&
        attachments.length === 0 &&
        mentions.length === 0 &&
        media.length === 0
      ) {
        return;
      }
      const transcriptMedia = media.map(toTranscriptMediaItem);
      const promptMedia = media.map(toPromptMediaAttachment);
      setPaneEntries((prev) => ({
        ...prev,
        [paneId]: appendUserEntry(
          prev[paneId] ?? [],
          clean,
          attachments,
          mentions,
          transcriptMedia
        ),
      }));
      try {
        await sendPrompt({
          sessionId: targetSess.sessionId,
          text: clean,
          attachments: attachments.length > 0 ? attachments : undefined,
          mentions: mentions.length > 0 ? mentions : undefined,
          media: promptMedia.length > 0 ? promptMedia : undefined,
        });
      } catch (err) {
        const normalized = normalizeUnknownError(err);
        setPaneEntries((prev) => ({
          ...prev,
          [paneId]: applySessionError(prev[paneId] ?? [], normalized),
        }));
      }
    },
    [handleSendPrompt]
  );

  const handleCancelTurnInPane = useCallback(
    async (paneId: string) => {
      if (paneId === paneLayoutRef.current.activePaneId) {
        await handleCancelTurn();
        return;
      }
      const targetSess = paneSessionsRef.current[paneId];
      if (!targetSess) return;
      try {
        await cancelTurn(targetSess.sessionId);
      } catch (err) {
        setGlobalError(normalizeUnknownError(err));
      }
    },
    [handleCancelTurn]
  );

  const handleRespondPermissionInPane = useCallback(
    async (paneId: string, requestId: string, decision: PermissionDecision) => {
      if (paneId === paneLayoutRef.current.activePaneId) {
        await handleRespondPermission(requestId, decision);
        return;
      }
      const targetSess = paneSessionsRef.current[paneId];
      if (!targetSess) return;
      setPaneEntries((prev) => ({
        ...prev,
        [paneId]: setPermissionSubmitting(prev[paneId] ?? [], requestId, true),
      }));
      try {
        await respondPermission({
          sessionId: targetSess.sessionId,
          requestId,
          decision,
        });
        setPaneEntries((prev) => ({
          ...prev,
          [paneId]: resolvePermissionEntry(prev[paneId] ?? [], requestId, decision),
        }));
      } catch (err) {
        setPaneEntries((prev) => ({
          ...prev,
          [paneId]: setPermissionSubmitting(prev[paneId] ?? [], requestId, false),
        }));
        setGlobalError(normalizeUnknownError(err));
      }
    },
    [handleRespondPermission]
  );

  const handleRespondElicitationInPane = useCallback(
    async (
      paneId: string,
      requestId: string,
      action: ElicitationAction,
      content?: Record<string, unknown> | null
    ) => {
      if (paneId === paneLayoutRef.current.activePaneId) {
        await handleRespondElicitation(requestId, action, content);
        return;
      }
      const targetSess = paneSessionsRef.current[paneId];
      if (!targetSess) return;
      setPaneEntries((prev) => ({
        ...prev,
        [paneId]: setElicitationSubmitting(prev[paneId] ?? [], requestId, true),
      }));
      try {
        await respondElicitation({
          sessionId: targetSess.sessionId,
          requestId,
          action,
          content: action === "accept" ? (content ?? {}) : null,
        });
        setPaneEntries((prev) => ({
          ...prev,
          [paneId]: resolveElicitationEntry(
            prev[paneId] ?? [],
            requestId,
            action,
            action === "accept" ? (content ?? {}) : null
          ),
        }));
      } catch (err) {
        setPaneEntries((prev) => ({
          ...prev,
          [paneId]: setElicitationSubmitting(prev[paneId] ?? [], requestId, false),
        }));
        setGlobalError(normalizeUnknownError(err));
      }
    },
    [handleRespondElicitation]
  );

  const handleRestartSessionInPane = useCallback(
    async (paneId: string) => {
      if (paneId === paneLayoutRef.current.activePaneId) {
        await handleRestartSession();
        return;
      }
      const targetSess = paneSessionsRef.current[paneId];
      const wsPath = targetSess?.workspacePath ?? activeWorkspace?.path;
      if (!wsPath) return;
      await startChatInSecondaryPane(paneId, wsPath, targetSess?.conversationId ?? null);
    },
    [activeWorkspace?.path, handleRestartSession, startChatInSecondaryPane]
  );

  const handleSetDiffViewMode = useCallback((mode: DiffViewMode) => {
    setDiffViewMode(mode);
    void setUiPreference(PREF_KEYS.DIFF_VIEW_MODE, JSON.stringify(mode)).catch(
      () => undefined
    );
  }, []);

  return {
    booting,
    checkingHealth,
    health,
    isHealthReady,
    binaryOverride,
    workspaces,
    activeWorkspace,
    sessions,
    models,
    preferredModel,
    session,
    startingSession,
    loadingHistory,
    resumedWithoutHistory,
    entries,
    pendingPermission,
    paneLayout,
    paneSessions,
    paneEntries,
    recentDiffs,
    sessionFilesChanged,
    diffViewMode,
    slashCommands,
    btwState,
    stderrLines,
    unreadStderrWarnings,
    globalError,
    updateStatus,
    checkingUpdate,
    installingUpdate,
    usageOverview,
    loadingUsage,
    notificationPrefs,
    savingNotificationPrefs,
    contextStatus,
    contextPopoverOpen,
    compacting,
    dismissedAlertLevel,
    sidebarOpen,
    stderrOpen,
    activeView,
    settingsOpen,
    paletteOpen,
    composerInsert,
    needsSessionRestart,
    recordConfigToggle,
    dismissRestartNotice,
    setStderrOpen,
    setActiveView,
    setSettingsOpen,
    setPaletteOpen,
    setContextPopoverOpen,
    setDismissedAlertLevel,
    setGlobalError,
    toggleSidebar,
    recheckHealth: () => bootstrap(binaryOverride || null, true),
    saveBinaryOverride,
    handleAddWorkspace,
    handleSelectWorkspace,
    handleRemoveWorkspace,
    handleNewSession,
    handleSelectSession,
    handlePinSession,
    handleInsertIntoComposer,
    handleRenameSession,
    handleDeleteSession,
    handleRestartSession,
    handleCompactSession,
    handleForkSession,
    handleAskBtw,
    handleDismissBtw,
    handleSendPrompt,
    handleCancelTurn,
    handleRespondPermission,
    handleRespondElicitation,
    handleUpdateOptions,
    handleCycleMode,
    handleCheckUpdate,
    handleInstallUpdate,
    handleUpdateNotificationPrefs,
    handleToggleNotifications,
    handleSendTestNotification,
    handleFocusPane,
    handleFocusPaneByIndex,
    handleSetLayoutPreset,
    handleSplitPane,
    handleClosePane,
    handleChangePaneContent,
    handleResizePaneSplit,
    handleSplitSessionToPane,
    handleDropSessionToPane,
    handleOpenAuxPane,
    handleOpenFileInPane,
    handleOpenDiffInPane,
    handleSetDiffViewMode,
    handleSendPromptInPane,
    handleCancelTurnInPane,
    handleRespondPermissionInPane,
    handleRespondElicitationInPane,
    handleRestartSessionInPane,
    loadUsageOverview,
    clearStderr,
  };
}
