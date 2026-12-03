import { useCallback, useEffect, useRef, useState } from "react";
import {
  addWorkspace,
  cancelTurn,
  checkAgyHealth,
  closeSession,
  deleteSession,
  EXECUTION_MODES,
  getUiPreference,
  listModels,
  listSessions,
  listWorkspaces,
  PREF_KEYS,
  removeWorkspace,
  renameSession,
  respondPermission,
  sendPrompt,
  setUiPreference,
  startSession,
  subscribeCoreEvents,
  updateSessionOptions,
  type AgyHealthStatus,
  type EffortLevel,
  type ErrorPayload,
  type ExecutionMode,
  type ModelOption,
  type PermissionDecision,
  type SessionState,
  type SessionSummary,
  type StderrLineEvent,
  type UpdateStatus,
  type Workspace,
} from "../lib/ipc";
import { checkForAppUpdate, installAvailableUpdate } from "../lib/desktop";
import { normalizeUnknownError } from "../lib/errors";
import {
  appendUserEntry,
  applyPermissionRequest,
  applySessionError,
  applyTextDelta,
  applyToolUpdate,
  applyTurnComplete,
  findPendingPermission,
  resolvePermissionEntry,
  setPermissionSubmitting,
  type TranscriptEntry,
} from "./transcript";

export interface StderrEntry extends StderrLineEvent {
  id: string;
  level: "INFO" | "WARN" | "ERR";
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

  const [session, setSession] = useState<SessionState | null>(null);
  const [startingSession, setStartingSession] = useState(false);
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  const [stderrLines, setStderrLines] = useState<StderrEntry[]>([]);
  const [unreadStderrWarnings, setUnreadStderrWarnings] = useState(0);

  const [globalError, setGlobalError] = useState<ErrorPayload | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [stderrOpen, setStderrOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const activeSessionIdRef = useRef<string | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  const activeWorkspaceIdRef = useRef<string | null>(null);
  const stderrOpenRef = useRef<boolean>(false);
  const bootStartedRef = useRef<boolean>(false);
  const warmWorkspacesRef = useRef<Set<string>>(new Set());
  const sessionCacheRef = useRef<Map<string, SessionState>>(new Map());
  const transcriptCacheRef = useRef<Map<string, TranscriptEntry[]>>(new Map());
  const entriesRef = useRef<TranscriptEntry[]>([]);

  useEffect(() => {
    activeSessionIdRef.current = session?.sessionId ?? null;
    activeConversationIdRef.current = session?.conversationId ?? null;
    if (session) {
      sessionCacheRef.current.set(session.conversationId, session);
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
        conversationId?: string;
        model?: string;
        effort?: EffortLevel;
        mode?: ExecutionMode;
        forceRestart?: boolean;
      }
    ) => {
      const normalizedWs = workspacePath.trim().toLowerCase();
      const targetConvId = opts?.conversationId?.trim() || undefined;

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
          setEntries(transcriptCacheRef.current.get(targetConvId) ?? []);
          setSession(cachedSession);
          activeSessionIdRef.current = cachedSession.sessionId;
          activeConversationIdRef.current = cachedSession.conversationId;
          return;
        }
      }

      const isWarm = warmWorkspacesRef.current.has(normalizedWs);
      if (!isWarm) {
        setStartingSession(true);
      }
      setEntries(targetConvId ? (transcriptCacheRef.current.get(targetConvId) ?? []) : []);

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
          model: opts?.model,
          effort: opts?.effort,
          mode: opts?.mode,
        });
        warmWorkspacesRef.current.add(normalizedWs);
        sessionCacheRef.current.set(started.conversationId, started);
        setSession(started);
        activeSessionIdRef.current = started.sessionId;
        activeConversationIdRef.current = started.conversationId;
      } catch (err) {
        const normalized = normalizeUnknownError(err);
        setGlobalError(normalized);
        if (
          normalized.code === "AGY_NOT_FOUND" ||
          normalized.code === "AGY_NOT_AUTHENTICATED" ||
          normalized.code === "AGY_VERSION_UNSUPPORTED"
        ) {
          const recheck = await checkAgyHealth();
          setHealth(recheck);
        }
      } finally {
        setStartingSession(false);
      }
    },
    []
  );

  const bootstrap = useCallback(
    async (explicitOverride?: string | null) => {
      setCheckingHealth(true);
      setGlobalError(null);
      try {
        const savedBinaryRaw = await getUiPreference(PREF_KEYS.AGY_BINARY_PATH);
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

        const sidebarPref = await getUiPreference(PREF_KEYS.SIDEBAR_OPEN);
        if (sidebarPref !== null) {
          try {
            const open = JSON.parse(sidebarPref) as unknown;
            if (typeof open === "boolean") setSidebarOpen(open);
          } catch {
            // Ignore malformed preference
          }
        }

        const healthResult = await checkAgyHealth(explicitOverride);
        setHealth(healthResult);

        if (
          healthResult.found &&
          healthResult.acpSupported &&
          healthResult.authenticated
        ) {
          const [wsList, modelList] = await Promise.all([
            listWorkspaces(),
            listModels().catch(() => []),
          ]);
          setWorkspaces(wsList);
          setModels(modelList);

          const primaryWs = wsList[0] ?? null;
          setActiveWorkspaceId(primaryWs?.id ?? null);

          const sessList = await refreshSessions(primaryWs?.id ?? null);
          if (primaryWs) {
            await openSessionForWorkspace(primaryWs.path, {
              conversationId: sessList[0]?.conversationId,
              model: modelList[0]?.id,
            });
          }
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

    void subscribeCoreEvents({
      onSessionState: (next) => {
        if (!active) return;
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
        if (
          activeSessionIdRef.current &&
          req.sessionId !== activeSessionIdRef.current
        ) {
          return;
        }
        setEntries((prev) => applyPermissionRequest(prev, req));
      },
      onUsageUpdate: (ev) => {
        if (!active) return;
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
        await bootstrap(trimmed || null);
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
        await refreshSessions(created.id);
        await openSessionForWorkspace(created.path, {
          model: session?.model ?? models[0]?.id,
          effort: session?.effort,
          mode: session?.mode,
        });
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
      setSettingsOpen(false);
      const sessList = await refreshSessions(workspace.id);
      await openSessionForWorkspace(workspace.path, {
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
    setSettingsOpen(false);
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
      setSettingsOpen(false);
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

  const handleRestartSession = useCallback(async () => {
    if (!activeWorkspace) return;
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

  const handleSendPrompt = useCallback(
    async (text: string, attachments: string[] = []) => {
      const trimmed = text.trim();
      if (!trimmed && attachments.length === 0) return;

      let targetSession = session;
      if (!targetSession && activeWorkspace) {
        setStartingSession(true);
        try {
          targetSession = await startSession({
            workspacePath: activeWorkspace.path,
            model: models[0]?.id,
          });
          setSession(targetSession);
          activeSessionIdRef.current = targetSession.sessionId;
        } catch (err) {
          setGlobalError(normalizeUnknownError(err));
          setStartingSession(false);
          return;
        }
        setStartingSession(false);
      }

      if (!targetSession) return;

      setGlobalError(null);
      setEntries((prev) => appendUserEntry(prev, trimmed, attachments));
      try {
        await sendPrompt({
          sessionId: targetSession.sessionId,
          text: trimmed,
          attachments: attachments.length > 0 ? attachments : undefined,
        });
      } catch (err) {
        const normalized = normalizeUnknownError(err);
        setEntries((prev) => applySessionError(prev, normalized));
      }
    },
    [activeWorkspace, models, session]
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

  const handleUpdateOptions = useCallback(
    async (patch: {
      model?: string;
      effort?: EffortLevel;
      mode?: ExecutionMode;
    }) => {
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
    session,
    startingSession,
    entries,
    pendingPermission,
    stderrLines,
    unreadStderrWarnings,
    globalError,
    updateStatus,
    checkingUpdate,
    installingUpdate,
    sidebarOpen,
    stderrOpen,
    settingsOpen,
    paletteOpen,
    setStderrOpen,
    setSettingsOpen,
    setPaletteOpen,
    setGlobalError,
    toggleSidebar,
    recheckHealth: () => bootstrap(binaryOverride || null),
    saveBinaryOverride,
    handleAddWorkspace,
    handleSelectWorkspace,
    handleRemoveWorkspace,
    handleNewSession,
    handleSelectSession,
    handleRenameSession,
    handleDeleteSession,
    handleRestartSession,
    handleSendPrompt,
    handleCancelTurn,
    handleRespondPermission,
    handleUpdateOptions,
    handleCycleMode,
    handleCheckUpdate,
    handleInstallUpdate,
    clearStderr,
  };
}
