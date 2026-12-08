import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  formatNumber,
  type AgyHealthStatus,
  type SessionState,
  type SessionSummary,
  type Workspace,
} from "../lib/ipc";
import { APP_VERSION, isTauriRuntime, pickFolderDialog } from "../lib/desktop";
import type { MainView } from "../state/useAppController";
import { FileExplorer } from "./FileExplorer";

interface SidebarProps {
  open: boolean;
  health: AgyHealthStatus | null;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  sessions: SessionSummary[];
  activeSession: SessionState | null;
  openConversationIds: ReadonlySet<string>;
  activeFilePath: string | null;
  hasPendingPermission: boolean;
  activeView: MainView;
  onSelectWorkspace: (ws: Workspace) => void;
  onAddWorkspace: (path: string, label?: string) => Promise<Workspace | null>;
  onRemoveWorkspace: (workspaceId: string) => void;
  onSelectSession: (summary: SessionSummary) => void;
  onStartSessionDrag?: (
    summary: SessionSummary,
    clientX: number,
    clientY: number
  ) => void;
  onNewSession: () => void;
  onOpenFile: (relativePath: string) => void;
  onOpenQuickOpen: () => void;
  onPinSession: (conversationId: string, pinned: boolean) => void;
  onRenameSession: (conversationId: string, title: string) => void;
  onDeleteSession: (conversationId: string) => void;
  onSelectView: (view: MainView) => void;
  onCloseMobile: () => void;
}

function formatRelativeTime(epochMs: number): string {
  if (!epochMs) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - epochMs) / 1000));
  if (diffSec < 90) return "agora";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export function Sidebar({
  open,
  health,
  workspaces,
  activeWorkspace,
  sessions,
  activeSession,
  openConversationIds,
  activeFilePath,
  hasPendingPermission,
  activeView,
  onSelectWorkspace,
  onAddWorkspace,
  onRemoveWorkspace,
  onSelectSession,
  onStartSessionDrag,
  onNewSession,
  onOpenFile,
  onOpenQuickOpen,
  onPinSession,
  onRenameSession,
  onDeleteSession,
  onSelectView,
  onCloseMobile,
}: SidebarProps) {
  const [sidebarTab, setSidebarTab] = useState<"sessions" | "files">("sessions");
  const [wsPopoverOpen, setWsPopoverOpen] = useState(false);
  const [addingManual, setAddingManual] = useState(false);
  const [manualPath, setManualPath] = useState("");
  const [manualLabel, setManualLabel] = useState("");
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const wsPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!wsPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wsPopoverRef.current && !wsPopoverRef.current.contains(e.target as Node)) {
        setWsPopoverOpen(false);
        setAddingManual(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setWsPopoverOpen(false);
        setAddingManual(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [wsPopoverOpen]);

  if (!open) return null;

  const pinned = sessions.filter((s) => s.pinned);
  const recent = sessions.filter((s) => !s.pinned);

  const handleBrowseFolder = async () => {
    const picked = await pickFolderDialog("Adicionar pasta de workspace");
    if (picked) {
      await onAddWorkspace(picked);
      setWsPopoverOpen(false);
    }
  };

  const handleManualAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!manualPath.trim()) return;
    const created = await onAddWorkspace(manualPath, manualLabel || undefined);
    if (created) {
      setManualPath("");
      setManualLabel("");
      setAddingManual(false);
      setWsPopoverOpen(false);
    }
  };

  const startEditingSession = (summary: SessionSummary) => {
    setConfirmDeleteId(null);
    setEditingSessionId(summary.conversationId);
    setEditingTitle(summary.title);
  };

  const commitRenameSession = (conversationId: string) => {
    const trimmed = editingTitle.trim();
    if (trimmed) {
      onRenameSession(conversationId, trimmed);
    }
    setEditingSessionId(null);
    setEditingTitle("");
  };

  const renderSessionRow = (summary: SessionSummary) => {
    const isOpenInPane = openConversationIds.has(summary.conversationId);
    const isActive =
      activeView === "session" &&
      (activeSession?.conversationId === summary.conversationId || isOpenInPane);
    const isEditing = editingSessionId === summary.conversationId;
    const isConfirmingDelete = confirmDeleteId === summary.conversationId;
    const canDrag = !isOpenInPane && !isEditing && !isConfirmingDelete;
    const statusTag =
      isActive &&
      activeSession?.conversationId === summary.conversationId &&
      hasPendingPermission
        ? { text: "perm", color: "var(--accent-amber)" }
        : isActive &&
            activeSession?.conversationId === summary.conversationId &&
            activeSession?.status === "running"
          ? { text: "run", color: "var(--accent-amber)" }
          : isActive &&
              activeSession?.conversationId === summary.conversationId &&
              activeSession?.status === "error"
            ? { text: "err", color: "var(--status-danger)" }
            : null;

    if (isEditing) {
      return (
        <form
          key={summary.conversationId}
          onSubmit={(e) => {
            e.preventDefault();
            commitRenameSession(summary.conversationId);
          }}
          className="px-2 py-1.5 rounded-[3px] space-y-1"
          style={{
            backgroundColor: "var(--bg-input)",
            borderLeft: "2px solid var(--accent-amber)",
          }}
        >
          <input
            type="text"
            value={editingTitle}
            onChange={(e) => setEditingTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setEditingSessionId(null);
                setEditingTitle("");
              }
            }}
            onBlur={() => commitRenameSession(summary.conversationId)}
            aria-label="Novo nome da sessao"
            className="tui-field w-full h-[24px] px-1.5 text-[12px]"
            autoFocus
          />
        </form>
      );
    }

    return (
      <div
        key={summary.conversationId}
        draggable={false}
        data-session-id={summary.conversationId}
        data-session-open={isOpenInPane ? "true" : "false"}
        data-session-draggable={canDrag ? "true" : "false"}
        onPointerDown={(e) => {
          if (!canDrag || e.button !== 0 || !onStartSessionDrag) return;
          if ((e.target as HTMLElement).closest("[data-no-drag]")) return;
          onStartSessionDrag(summary, e.clientX, e.clientY);
        }}
        className="group w-full px-2 py-2 rounded-[3px] transition-colors select-none"
        style={{
          backgroundColor: isActive ? "var(--bg-input)" : "transparent",
          borderLeft: isActive
            ? "2px solid var(--accent-amber)"
            : "2px solid transparent",
          color: isActive ? "var(--fg-primary)" : "var(--fg-muted)",
          cursor: canDrag ? "grab" : undefined,
          fontFamily: "var(--font-tui)",
        }}
        title={
          isOpenInPane
            ? `${summary.title} (aberta na tela principal)`
            : `${summary.title} (arraste para dividir a tela ou duplo clique para renomear)`
        }
      >
        <div className="flex items-center justify-between gap-1.5 text-[12.5px]">
          <button
            type="button"
            onClick={() => {
              setConfirmDeleteId(null);
              onSelectSession(summary);
              onCloseMobile();
            }}
            onDoubleClick={() => startEditingSession(summary)}
            className="flex-1 min-w-0 text-left bg-transparent border-0 p-0 cursor-pointer truncate"
            style={{
              color: isActive ? "var(--fg-primary)" : "var(--fg-muted)",
              fontFamily: "var(--font-tui)",
            }}
            title={`${summary.title} (duplo clique para renomear)`}
          >
            {summary.pinned ? "* " : ""}
            {summary.title}
          </button>

          {isConfirmingDelete ? (
            <div className="flex items-center gap-1 shrink-0 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteId(null);
                  onDeleteSession(summary.conversationId);
                }}
                className="bg-transparent border-0 p-0 cursor-pointer font-semibold"
                style={{ color: "var(--status-danger)", fontFamily: "var(--font-tui)" }}
                aria-label={`Confirmar exclusao de ${summary.title}`}
              >
                [del]
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="bg-transparent border-0 p-0 cursor-pointer"
                style={{ color: "var(--fg-subtle)", fontFamily: "var(--font-tui)" }}
                aria-label="Cancelar exclusao"
              >
                [n]
              </button>
            </div>
          ) : (
            <div
              data-no-drag="true"
              className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity text-[11px]"
            >
              <button
                type="button"
                onClick={() => onPinSession(summary.conversationId, !summary.pinned)}
                className="bg-transparent border-0 p-0 cursor-pointer"
                style={{
                  color: summary.pinned ? "var(--accent-amber)" : "var(--fg-subtle)",
                  fontFamily: "var(--font-tui)",
                }}
                title={summary.pinned ? "Desafixar sessao" : "Fixar sessao"}
                aria-label={`${summary.pinned ? "Desafixar" : "Fixar"} sessao ${summary.title}`}
                aria-pressed={summary.pinned}
              >
                [*]
              </button>
              <button
                type="button"
                onClick={() => startEditingSession(summary)}
                className="bg-transparent border-0 p-0 cursor-pointer"
                style={{ color: "var(--fg-subtle)", fontFamily: "var(--font-tui)" }}
                title="Renomear sessao"
                aria-label={`Renomear sessao ${summary.title}`}
              >
                [r]
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(summary.conversationId)}
                className="bg-transparent border-0 p-0 cursor-pointer"
                style={{ color: "var(--fg-subtle)", fontFamily: "var(--font-tui)" }}
                title="Deletar sessao"
                aria-label={`Deletar sessao ${summary.title}`}
              >
                [x]
              </button>
            </div>
          )}
        </div>

        <div
          className="flex items-center justify-between text-[11px] mt-0.5"
          style={{ color: "var(--fg-subtle)" }}
        >
          <span>{formatNumber(summary.usage.totalTokens)} tok</span>
          {statusTag ? (
            <span
              className={statusTag.text === "run" ? "tui-pulse font-semibold" : "font-semibold"}
              style={{ color: statusTag.color }}
            >
              {statusTag.text}
            </span>
          ) : (
            <span>{formatRelativeTime(summary.updatedAt)}</span>
          )}
        </div>
      </div>
    );
  };

  return (
    <aside
      aria-label="Workspaces e sessoes"
      className="flex flex-col shrink-0 w-[240px] h-full select-none"
      style={{
        backgroundColor: "var(--bg-sidebar)",
        borderRight: "1px solid var(--border-default)",
      }}
    >
      {/* Brand Header */}
      <div
        className="px-3.5 py-3 flex items-center justify-between shrink-0"
        style={{ borderBottom: "1px solid var(--border-default)" }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="inline-block w-2 h-2 shrink-0"
            style={{ backgroundColor: "var(--accent-amber)" }}
            aria-hidden="true"
          />
          <span className="text-[13.5px] font-semibold tracking-tight truncate">
            gemini-code
          </span>
        </div>
        <span className="text-[11px]" style={{ color: "var(--fg-muted)" }}>
          v{APP_VERSION}
        </span>
      </div>

      {/* Workspace Switcher */}
      <div
        className="px-3 py-2.5 shrink-0 relative"
        style={{ borderBottom: "1px solid var(--border-subtle)" }}
        ref={wsPopoverRef}
      >
        <div
          className="text-[11px] font-semibold tracking-[0.04em] mb-1.5"
          style={{ color: "var(--fg-subtle)" }}
        >
          WORKSPACE
        </div>
        <button
          type="button"
          onClick={() => setWsPopoverOpen((v) => !v)}
          className="w-full px-2.5 py-1.5 rounded-[3px] flex items-center justify-between gap-2 text-[12.5px] cursor-pointer"
          style={{
            backgroundColor: "var(--bg-elevated)",
            border: `1px solid ${wsPopoverOpen ? "var(--border-focus)" : "var(--border-default)"}`,
            color: "var(--fg-primary)",
            fontFamily: "var(--font-tui)",
          }}
          aria-expanded={wsPopoverOpen}
          aria-label="Selecionar ou adicionar workspace"
        >
          <span className="truncate">
            {activeWorkspace ? activeWorkspace.label : "Adicionar pasta..."}
          </span>
          <span className="text-[11px] shrink-0" style={{ color: "var(--fg-muted)" }}>
            [w]
          </span>
        </button>

        {wsPopoverOpen ? (
          <div
            className="tui-reveal absolute left-3 right-3 top-[66px] z-30 rounded-[4px] p-2 space-y-2"
            style={{
              backgroundColor: "var(--bg-composer-bar)",
              border: "1px solid var(--border-strong)",
              boxShadow: "0 12px 32px rgba(0, 0, 0, 0.52)",
            }}
          >
            <div className="space-y-1 max-h-[180px] overflow-y-auto tui-scroll">
              {workspaces.length === 0 ? (
                <div className="px-2 py-1.5 text-[12px]" style={{ color: "var(--fg-muted)" }}>
                  Nenhum workspace salvo.
                </div>
              ) : (
                workspaces.map((ws) => {
                  const selected = ws.id === activeWorkspace?.id;
                  return (
                    <div
                      key={ws.id}
                      className="flex items-center justify-between gap-1 rounded-[3px] px-2 py-1"
                      style={{
                        backgroundColor: selected ? "var(--bg-input)" : "transparent",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectWorkspace(ws);
                          setWsPopoverOpen(false);
                        }}
                        className="flex-1 text-left bg-transparent border-0 p-0 cursor-pointer min-w-0"
                        style={{
                          color: selected ? "var(--accent-amber)" : "var(--fg-primary)",
                          fontFamily: "var(--font-tui)",
                        }}
                        title={ws.path}
                      >
                        <div className="text-[12.5px] truncate">{ws.label}</div>
                        <div
                          className="text-[11px] truncate"
                          style={{ color: "var(--fg-subtle)" }}
                        >
                          {ws.path}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveWorkspace(ws.id)}
                        className="tui-btn tui-btn-ghost !h-[22px] !px-1.5 !text-[11px] shrink-0"
                        style={{ color: "var(--fg-subtle)" }}
                        title="Remover da lista (nao apaga arquivos do disco)"
                        aria-label={`Remover workspace ${ws.label}`}
                      >
                        x
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div
              className="pt-2 space-y-1.5"
              style={{ borderTop: "1px solid var(--border-subtle)" }}
            >
              {isTauriRuntime() ? (
                <button
                  type="button"
                  onClick={() => void handleBrowseFolder()}
                  className="tui-btn tui-btn-secondary w-full !h-[28px] !text-[12px]"
                >
                  + Add folder...
                </button>
              ) : null}

              {addingManual ? (
                <form onSubmit={(e) => void handleManualAdd(e)} className="space-y-1.5">
                  <input
                    type="text"
                    value={manualPath}
                    onChange={(e) => setManualPath(e.target.value)}
                    placeholder="C:\caminho\do\projeto"
                    className="tui-field w-full h-[28px] px-2 text-[12px]"
                    autoFocus
                  />
                  <input
                    type="text"
                    value={manualLabel}
                    onChange={(e) => setManualLabel(e.target.value)}
                    placeholder="Rotulo opcional"
                    className="tui-field w-full h-[28px] px-2 text-[12px]"
                  />
                  <div className="flex gap-1.5">
                    <button
                      type="submit"
                      className="tui-btn tui-btn-primary flex-1 !h-[26px] !text-[12px]"
                    >
                      Adicionar
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddingManual(false)}
                      className="tui-btn tui-btn-secondary !h-[26px] !px-2 !text-[12px]"
                    >
                      x
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingManual(true)}
                  className="tui-btn tui-btn-ghost w-full !h-[26px] !text-[12px] !justify-start"
                >
                  + Informar caminho manual
                </button>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {/* Sidebar Mode Tabs: Sessions | Files */}
      <div
        className="px-2.5 py-1.5 flex items-center gap-1 shrink-0"
        style={{ borderBottom: "1px solid var(--border-subtle)" }}
        role="tablist"
        aria-label="Modo da barra lateral"
      >
        {(["sessions", "files"] as const).map((tab) => {
          const active = sidebarTab === tab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSidebarTab(tab)}
              className="flex-1 py-1 rounded-[2px] text-[11.5px] cursor-pointer"
              style={{
                backgroundColor: active ? "var(--bg-input)" : "transparent",
                color: active ? "var(--accent-amber)" : "var(--fg-muted)",
                border: active
                  ? "1px solid var(--border-default)"
                  : "1px solid transparent",
                fontFamily: "var(--font-tui)",
                fontWeight: active ? 600 : 400,
              }}
            >
              {tab === "sessions" ? "Sessions" : "Files"}
            </button>
          );
        })}
      </div>

      {/* Sessions List or File Explorer */}
      <div className="flex-1 overflow-y-auto tui-scroll p-2 space-y-3">
        {sidebarTab === "files" ? (
          <FileExplorer
            workspacePath={activeWorkspace?.path ?? null}
            activeFilePath={activeFilePath}
            onOpenFile={(relPath) => {
              onOpenFile(relPath);
              onCloseMobile();
            }}
            onOpenQuickOpen={onOpenQuickOpen}
          />
        ) : (
        <>
        {pinned.length > 0 ? (
          <div className="space-y-0.5">
            <div
              className="px-2 py-1 text-[11px] font-semibold tracking-[0.04em]"
              style={{ color: "var(--fg-subtle)" }}
            >
              PINNED
            </div>
            {pinned.map(renderSessionRow)}
          </div>
        ) : null}

        <div className="space-y-0.5">
          <div className="px-2 py-1 flex items-center justify-between">
            <span
              className="text-[11px] font-semibold tracking-[0.04em]"
              style={{ color: "var(--fg-subtle)" }}
            >
              SESSIONS
            </span>
            <button
              type="button"
              onClick={() => {
                onNewSession();
                onCloseMobile();
              }}
              disabled={!activeWorkspace}
              className="bg-transparent border-0 p-0 text-[11.5px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ color: "var(--accent-amber)", fontFamily: "var(--font-tui)" }}
              title="Nova sessao (Ctrl+N)"
            >
              + new
            </button>
          </div>

          {sessions.length === 0 ? (
            <div className="px-2 py-2 text-[12px]" style={{ color: "var(--fg-subtle)" }}>
              {activeWorkspace
                ? "Sem sessoes anteriores neste workspace."
                : "Selecione um workspace para listar sessoes."}
            </div>
          ) : recent.length === 0 ? (
            <div className="px-2 py-1 text-[11.5px]" style={{ color: "var(--fg-subtle)" }}>
              Todas as sessoes estao fixadas acima.
            </div>
          ) : (
            recent.map(renderSessionRow)
          )}
        </div>
        </>
        )}

        {/* Extensions Navigation (Phase 2) */}
        <div
          className="pt-2 space-y-0.5"
          style={{ borderTop: "1px solid var(--border-subtle)" }}
        >
          <div
            className="px-2 py-1 text-[11px] font-semibold tracking-[0.04em]"
            style={{ color: "var(--fg-subtle)" }}
          >
            EXTENSIONS
          </div>
          {(
            [
              ["usage", "Model Usage", "usg"],
              ["mcp", "MCP Servers", "mcp"],
              ["plugins", "Plugins", "plg"],
              ["agents", "Custom Agents", "agt"],
              ["customizations", "Skills, Rules & Hooks", "cst"],
            ] as const
          ).map(([viewKey, label, tag]) => {
            const active = activeView === viewKey;
            return (
              <button
                key={viewKey}
                type="button"
                onClick={() => {
                  onSelectView(active ? "session" : viewKey);
                  onCloseMobile();
                }}
                className="w-full text-left px-2 py-1.5 rounded-[3px] flex items-center justify-between text-[12.5px] cursor-pointer transition-colors outline-none focus-visible:outline-1 focus-visible:outline-[#E59A63] focus-visible:-outline-offset-1"
                style={{
                  backgroundColor: active ? "var(--bg-input)" : "transparent",
                  border: "none",
                  borderLeft: active
                    ? "2px solid var(--accent-amber)"
                    : "2px solid transparent",
                  color: active ? "var(--fg-primary)" : "var(--fg-muted)",
                  fontFamily: "var(--font-tui)",
                }}
              >
                <span>{label}</span>
                <span className="text-[11px]" style={{ color: "var(--fg-subtle)" }}>
                  [{tag}]
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Footer: agy Health + Settings */}
      <div
        className="px-3 py-2 flex items-center justify-between gap-2 text-[11.5px] shrink-0"
        style={{
          borderTop: "1px solid var(--border-default)",
          color: "var(--fg-muted)",
        }}
      >
        <div className="truncate">
          <span>agy {health?.version ?? "?"}</span>
          <span
            className="ml-2"
            style={{
              color: health?.authenticated
                ? "var(--status-success)"
                : "var(--accent-amber)",
            }}
          >
            {health?.authenticated ? "auth:ok" : "auth:!"}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            onSelectView(activeView === "settings" ? "session" : "settings");
            onCloseMobile();
          }}
          className="bg-transparent border-0 p-0 text-[11.5px] cursor-pointer shrink-0 outline-none focus-visible:outline-1 focus-visible:outline-[#E59A63] focus-visible:outline-offset-2"
          style={{
            color: activeView === "settings" ? "var(--accent-amber)" : "var(--fg-secondary)",
            fontFamily: "var(--font-tui)",
          }}
        >
          [cfg]
        </button>
      </div>
    </aside>
  );
}
