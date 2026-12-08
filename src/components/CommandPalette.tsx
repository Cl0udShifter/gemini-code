import { useEffect, useMemo, useRef, useState } from "react";
import {
  EFFORT_LEVELS,
  EXECUTION_MODES,
  type DiffViewMode,
  type EffortLevel,
  type ExecutionMode,
  type LayoutPreset,
  type ModelOption,
  type SessionSummary,
  type Workspace,
} from "../lib/ipc";

import type { MainView } from "../state/useAppController";

export interface PaletteCommand {
  id: string;
  group: string;
  label: string;
  detail?: string;
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  workspaces: Workspace[];
  sessions: SessionSummary[];
  activeSessionSummary: SessionSummary | null;
  models: ModelOption[];
  notificationsEnabled: boolean;
  paneCount: number;
  changedFilesCount: number;
  diffViewMode: DiffViewMode;
  onClose: () => void;
  onNewSession: () => void;
  onSelectSession: (summary: SessionSummary) => void;
  onPinActiveSession: () => void;
  onOpenContext: () => void;
  onOpenQuickOpen: () => void;
  onOpenFilesChanged: () => void;
  onToggleDiffViewMode: () => void;
  onForkSession: () => void;
  onCompactSession: () => void;
  onSetLayoutPreset: (preset: LayoutPreset) => void;
  onSplitPane: () => void;
  onClosePane: () => void;
  onToggleNotifications: () => void;
  onSendTestNotification: () => void;
  onSelectWorkspace: (workspace: Workspace) => void;
  onSelectModel: (modelId: string) => void;
  onSelectEffort: (effort: EffortLevel) => void;
  onSelectMode: (mode: ExecutionMode) => void;
  onToggleSidebar: () => void;
  onToggleStderr: () => void;
  onSelectView: (view: MainView) => void;
}

export function CommandPalette({
  open,
  workspaces,
  sessions,
  activeSessionSummary,
  models,
  notificationsEnabled,
  paneCount,
  changedFilesCount,
  diffViewMode,
  onClose,
  onNewSession,
  onSelectSession,
  onPinActiveSession,
  onOpenContext,
  onOpenQuickOpen,
  onOpenFilesChanged,
  onToggleDiffViewMode,
  onForkSession,
  onCompactSession,
  onSetLayoutPreset,
  onSplitPane,
  onClosePane,
  onToggleNotifications,
  onSendTestNotification,
  onSelectWorkspace,
  onSelectModel,
  onSelectEffort,
  onSelectMode,
  onToggleSidebar,
  onToggleStderr,
  onSelectView,
}: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  const commands = useMemo<PaletteCommand[]>(() => {
    const base: PaletteCommand[] = [
      {
        id: "action-new-session",
        group: "Acoes",
        label: "Nova sessao",
        shortcut: "Ctrl+N",
        run: onNewSession,
      },
      ...(activeSessionSummary
        ? [
            {
              id: "action-pin-session",
              group: "Acoes",
              label: activeSessionSummary.pinned
                ? "Desafixar sessao ativa"
                : "Fixar sessao ativa",
              detail: activeSessionSummary.title,
              run: onPinActiveSession,
            },
            {
              id: "action-context",
              group: "Acoes",
              label: "Ver janela de contexto (/context)",
              run: onOpenContext,
            },
            {
              id: "action-compact",
              group: "Acoes",
              label: "Compactar sessao ativa (/compact)",
              run: onCompactSession,
            },
          ]
        : []),
      {
        id: "action-quick-open",
        group: "Acoes",
        label: "Quick Open: buscar arquivo no workspace",
        shortcut: "Ctrl+P",
        run: onOpenQuickOpen,
      },
      {
        id: "action-split-pane",
        group: "Layout",
        label: "Dividir painel (abrir novo painel ao lado)",
        shortcut: "Ctrl+\\",
        run: onSplitPane,
      },
      ...(paneCount > 1
        ? [
            {
              id: "action-close-pane",
              group: "Layout",
              label: "Fechar painel ativo",
              shortcut: "Ctrl+Shift+W",
              run: onClosePane,
            },
          ]
        : []),
      {
        id: "layout-1x1",
        group: "Layout",
        label: "Layout: 1x1 (painel unico)",
        run: () => onSetLayoutPreset("1x1"),
      },
      {
        id: "layout-2x1",
        group: "Layout",
        label: "Layout: 2x1 (duplo lado a lado)",
        run: () => onSetLayoutPreset("2x1"),
      },
      {
        id: "layout-3x1",
        group: "Layout",
        label: "Layout: 3 colunas (triplo)",
        run: () => onSetLayoutPreset("3x1"),
      },
      {
        id: "layout-2x2",
        group: "Layout",
        label: "Layout: 2x2 (quadruplo)",
        run: () => onSetLayoutPreset("2x2"),
      },
      {
        id: "action-fork-session",
        group: "Sessoes",
        label: "Ramificar sessao atual (/fork)",
        detail: "Cria nova sessao preservando o historico atual",
        run: onForkSession,
      },
      {
        id: "action-files-changed",
        group: "Acoes",
        label:
          changedFilesCount > 0
            ? `Abrir Files Changed (${changedFilesCount} arquivos)`
            : "Abrir Files Changed",
        detail: "Lista consolidada de arquivos alterados na sessao",
        run: onOpenFilesChanged,
      },
      {
        id: "action-toggle-diff-view",
        group: "Acoes",
        label:
          diffViewMode === "unified"
            ? "Alternar diff para side-by-side (split)"
            : "Alternar diff para unified",
        run: onToggleDiffViewMode,
      },
      {
        id: "action-toggle-sidebar",
        group: "Acoes",
        label: "Alternar sidebar de workspaces/sessoes",
        shortcut: "Ctrl+B",
        run: onToggleSidebar,
      },
      {
        id: "action-toggle-stderr",
        group: "Acoes",
        label: "Abrir/fechar painel stderr",
        shortcut: "Ctrl+J",
        run: onToggleStderr,
      },
      {
        id: "view-usage",
        group: "Extensoes",
        label: "Abrir Model Usage (5h e semanal)",
        detail: "agy usage --json + ledger local",
        run: () => onSelectView("usage"),
      },
      {
        id: "view-mcp",
        group: "Extensoes",
        label: "Abrir MCP Servers",
        detail: "agy mcp list|enable|disable",
        run: () => onSelectView("mcp"),
      },
      {
        id: "view-plugins",
        group: "Extensoes",
        label: "Abrir Plugins",
        detail: "agy plugin list|enable|disable",
        run: () => onSelectView("plugins"),
      },
      {
        id: "view-agents",
        group: "Extensoes",
        label: "Abrir Custom Agents",
        detail: "agy agents",
        run: () => onSelectView("agents"),
      },
      {
        id: "view-customizations",
        group: "Extensoes",
        label: "Abrir Skills, Rules & Hooks",
        detail: "workspace + ~/.gemini/ (somente leitura)",
        run: () => onSelectView("customizations"),
      },
      {
        id: "action-toggle-notifications",
        group: "Acoes",
        label: notificationsEnabled
          ? "Silenciar notificacoes do Windows"
          : "Ativar notificacoes do Windows",
        run: onToggleNotifications,
      },
      {
        id: "action-test-notification",
        group: "Acoes",
        label: "Enviar notificacao de teste (Windows)",
        run: onSendTestNotification,
      },
      {
        id: "action-settings",
        group: "Acoes",
        label: "Abrir Settings, CLI Settings e Updater",
        run: () => onSelectView("settings"),
      },
      {
        id: "action-permissions-sandbox",
        group: "Acoes",
        label: "Configurar Permissoes e Sandbox (Global / Workspace)",
        detail: "toolPermission, sandbox e listas allow/ask/deny",
        run: () => onSelectView("settings"),
      },
    ];

    for (const mode of EXECUTION_MODES) {
      base.push({
        id: `mode-${mode}`,
        group: "Modo",
        label: `Modo: ${mode}`,
        shortcut: "Shift+Tab",
        run: () => onSelectMode(mode),
      });
    }

    for (const model of models) {
      base.push({
        id: `model-${model.id}`,
        group: "Modelo",
        label: `Modelo: ${model.label}`,
        detail: model.id,
        run: () => onSelectModel(model.id),
      });
    }

    if (models.some((m) => m.supportsEffort)) {
      for (const effort of EFFORT_LEVELS) {
        base.push({
          id: `effort-${effort}`,
          group: "Effort",
          label: `Effort: ${effort}`,
          run: () => onSelectEffort(effort),
        });
      }
    }

    for (const ws of workspaces) {
      base.push({
        id: `ws-${ws.id}`,
        group: "Workspaces",
        label: ws.label,
        detail: ws.path,
        run: () => onSelectWorkspace(ws),
      });
    }

    for (const s of sessions) {
      base.push({
        id: `sess-${s.conversationId}`,
        group: "Sessoes",
        label: s.title,
        detail: s.conversationId,
        run: () => onSelectSession(s),
      });
    }

    return base;
  }, [
    activeSessionSummary,
    changedFilesCount,
    diffViewMode,
    models,
    notificationsEnabled,
    onClosePane,
    onCompactSession,
    onNewSession,
    onOpenContext,
    onOpenFilesChanged,
    onForkSession,
    onToggleDiffViewMode,
    onOpenQuickOpen,
    onPinActiveSession,
    onSelectEffort,
    onSelectMode,
    onSelectModel,
    onSelectSession,
    onSelectView,
    onSelectWorkspace,
    onSendTestNotification,
    onSetLayoutPreset,
    onSplitPane,
    onToggleNotifications,
    onToggleSidebar,
    onToggleStderr,
    paneCount,
    sessions,
    workspaces,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(q) ||
        cmd.group.toLowerCase().includes(q) ||
        (cmd.detail?.toLowerCase().includes(q) ?? false)
    );
  }, [commands, query]);

  const clampedIndex =
    filtered.length === 0 ? 0 : Math.min(selectedIndex, filtered.length - 1);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setQuery("");
      setSelectedIndex(0);
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      }
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Light-dismiss fallback for browsers without native HTMLDialogElement.prototype.closedBy
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };

    dialog.addEventListener("close", handleClose);

    if (
      typeof HTMLDialogElement !== "undefined" &&
      !("closedBy" in HTMLDialogElement.prototype)
    ) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };
      const onDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e) && dialog.open) {
          dialog.close();
        }
      };
      dialog.addEventListener("pointerdown", onDown);
      dialog.addEventListener("pointerup", onUp);
      return () => {
        dialog.removeEventListener("close", handleClose);
        dialog.removeEventListener("pointerdown", onDown);
        dialog.removeEventListener("pointerup", onUp);
      };
    }

    return () => {
      dialog.removeEventListener("close", handleClose);
    };
  }, [onClose]);

  const execute = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return;
    dialogRef.current?.close();
    cmd.run();
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby="command-palette-title"
      className="tui-dialog fixed left-1/2 -translate-x-1/2 top-[14vh] w-[540px]"
    >
      <div
        className="px-3.5 py-2.5 flex items-center justify-between gap-3"
        style={{ borderBottom: "1px solid var(--border-default)" }}
      >
        <h1
          id="command-palette-title"
          className="m-0 text-[11px] font-semibold tracking-[0.04em]"
          style={{ color: "var(--fg-muted)" }}
        >
          COMMAND PALETTE
        </h1>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          className="tui-btn tui-btn-ghost !h-[22px] !px-2 !text-[11px]"
          aria-label="Fechar Command Palette"
        >
          Esc
        </button>
      </div>

      <div
        className="px-3.5 py-2"
        style={{ borderBottom: "1px solid var(--border-subtle)" }}
      >
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelectedIndex((i) =>
                filtered.length === 0 ? 0 : (i + 1) % filtered.length
              );
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelectedIndex((i) =>
                filtered.length === 0
                  ? 0
                  : (i - 1 + filtered.length) % filtered.length
              );
            } else if (e.key === "Enter") {
              e.preventDefault();
              execute(filtered[clampedIndex]);
            }
          }}
          placeholder="Filtrar acoes, sessoes, workspaces, modelos..."
          aria-label="Buscar comando"
          className="tui-field w-full h-[32px] px-2.5"
        />
      </div>

      <div
        className="tui-scroll overflow-y-auto max-h-[340px] p-1.5"
        role="listbox"
        aria-label="Resultados da Command Palette"
      >
        {filtered.length === 0 ? (
          <div className="px-3 py-4 text-[12.5px]" style={{ color: "var(--fg-muted)" }}>
            Nenhum comando encontrado para "{query}".
          </div>
        ) : (
          filtered.map((cmd, idx) => {
            const active = idx === clampedIndex;
            return (
              <button
                key={cmd.id}
                type="button"
                role="option"
                aria-selected={active}
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => execute(cmd)}
                className="w-full text-left px-2.5 py-2 rounded-[3px] flex items-center justify-between gap-3 cursor-pointer"
                style={{
                  backgroundColor: active ? "var(--bg-input)" : "transparent",
                  border: "none",
                  borderLeft: active
                    ? "2px solid var(--accent-amber)"
                    : "2px solid transparent",
                  color: active ? "var(--fg-primary)" : "var(--fg-secondary)",
                  fontFamily: "var(--font-tui)",
                }}
              >
                <div className="min-w-0 flex items-center gap-2.5">
                  <span
                    className="text-[11px] shrink-0 w-[76px]"
                    style={{ color: "var(--fg-subtle)" }}
                  >
                    {cmd.group}
                  </span>
                  <span className="text-[13px] truncate">{cmd.label}</span>
                  {cmd.detail ? (
                    <span
                      className="text-[11.5px] truncate"
                      style={{ color: "var(--fg-subtle)" }}
                    >
                      {cmd.detail}
                    </span>
                  ) : null}
                </div>
                {cmd.shortcut ? (
                  <span className="tui-kbd shrink-0">{cmd.shortcut}</span>
                ) : null}
              </button>
            );
          })
        )}
      </div>
    </dialog>
  );
}
