import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  getPermissionSandboxOverview,
  updatePermissionSandboxSettings,
  type ErrorPayload,
  type PermissionRuleLists,
  type PermissionSandboxOverview,
  type PermissionSandboxScope,
  type PermissionSandboxSettings,
  type ToolPermissionMode,
} from "../lib/ipc";
import { describeError, normalizeUnknownError } from "../lib/errors";

interface PermissionSandboxSectionProps {
  workspacePath: string | null;
}

type RuleListKey = keyof PermissionRuleLists;

const TOOL_PERMISSION_MODES: readonly ToolPermissionMode[] = [
  "request-review",
  "proceed-in-sandbox",
  "strict",
  "always-proceed",
];

const MODE_LABELS: Record<ToolPermissionMode, string> = {
  "request-review": "request-review (revisar acoes antes de executar)",
  "proceed-in-sandbox": "proceed-in-sandbox (executar automaticamente dentro do sandbox)",
  strict: "strict (exigir aprovacao explicita para qualquer acao)",
  "always-proceed": "always-proceed (executar sem confirmacao)",
};

const RULE_COLUMNS: Array<{
  key: RuleListKey;
  title: string;
  color: string;
  placeholder: string;
}> = [
  {
    key: "allow",
    title: "ALLOW",
    color: "var(--status-success)",
    placeholder: "ex: command(git status)",
  },
  {
    key: "ask",
    title: "ASK",
    color: "var(--accent-amber)",
    placeholder: "ex: write_file(src/)",
  },
  {
    key: "deny",
    title: "DENY",
    color: "var(--status-danger)",
    placeholder: "ex: command(rm -rf)",
  },
];

function cloneSettings(s: PermissionSandboxSettings): PermissionSandboxSettings {
  return {
    toolPermission: s.toolPermission,
    enableTerminalSandbox: s.enableTerminalSandbox,
    allowNonWorkspaceAccess: s.allowNonWorkspaceAccess,
    permissions: {
      allow: [...s.permissions.allow],
      ask: [...s.permissions.ask],
      deny: [...s.permissions.deny],
    },
  };
}

function emptySettings(): PermissionSandboxSettings {
  return {
    toolPermission: null,
    enableTerminalSandbox: null,
    allowNonWorkspaceAccess: null,
    permissions: { allow: [], ask: [], deny: [] },
  };
}

export function PermissionSandboxSection({
  workspacePath,
}: PermissionSandboxSectionProps) {
  const [overview, setOverview] = useState<PermissionSandboxOverview | null>(null);
  const [scope, setScope] = useState<PermissionSandboxScope>("global");
  const [draft, setDraft] = useState<PermissionSandboxSettings>(emptySettings);
  const [ruleInputs, setRuleInputs] = useState<Record<RuleListKey, string>>({
    allow: "",
    ask: "",
    deny: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<ErrorPayload | null>(null);

  const syncDraftFromOverview = useCallback(
    (data: PermissionSandboxOverview, targetScope: PermissionSandboxScope) => {
      const doc =
        targetScope === "workspace" && data.workspace ? data.workspace : data.global;
      setDraft(cloneSettings(doc.settings));
    },
    []
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSavedNotice(null);
    try {
      const data = await getPermissionSandboxOverview(workspacePath);
      setOverview(data);
      const nextScope: PermissionSandboxScope =
        scope === "workspace" && !data.workspace ? "global" : scope;
      if (nextScope !== scope) {
        setScope(nextScope);
      }
      syncDraftFromOverview(data, nextScope);
    } catch (err) {
      setError(normalizeUnknownError(err));
    } finally {
      setLoading(false);
    }
  }, [scope, syncDraftFromOverview, workspacePath]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSwitchScope = (nextScope: PermissionSandboxScope) => {
    if (nextScope === "workspace" && !overview?.workspace) return;
    setScope(nextScope);
    setSavedNotice(null);
    setError(null);
    if (overview) {
      syncDraftFromOverview(overview, nextScope);
    }
  };

  const handleAddRule = (key: RuleListKey, e: FormEvent) => {
    e.preventDefault();
    const clean = ruleInputs[key].trim();
    if (!clean) return;
    setDraft((prev) => {
      if (prev.permissions[key].includes(clean)) return prev;
      return {
        ...prev,
        permissions: {
          ...prev.permissions,
          [key]: [...prev.permissions[key], clean],
        },
      };
    });
    setRuleInputs((prev) => ({ ...prev, [key]: "" }));
    setSavedNotice(null);
  };

  const handleRemoveRule = (key: RuleListKey, rule: string) => {
    setDraft((prev) => ({
      ...prev,
      permissions: {
        ...prev.permissions,
        [key]: prev.permissions[key].filter((item) => item !== rule),
      },
    }));
    setSavedNotice(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const updated = await updatePermissionSandboxSettings({
        scope,
        workspacePath,
        settings: draft,
      });
      setOverview(updated);
      syncDraftFromOverview(updated, scope);
      setSavedNotice(
        scope === "workspace"
          ? "Permissoes do workspace gravadas."
          : "Permissoes globais gravadas."
      );
    } catch (err) {
      setError(normalizeUnknownError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRevert = () => {
    if (!overview) return;
    syncDraftFromOverview(overview, scope);
    setSavedNotice(null);
    setError(null);
  };

  const activeDoc =
    overview && scope === "workspace" && overview.workspace
      ? overview.workspace
      : overview?.global ?? null;
  const globalSettings = overview?.global.settings ?? null;
  const effective = overview?.effective ?? null;
  const workspaceAvailable = Boolean(overview?.workspace);

  const renderTriStateToggle = (
    label: string,
    desc: string,
    value: boolean | null,
    globalInheritedValue: boolean | null,
    onChange: (next: boolean | null) => void
  ) => {
    if (scope === "global") {
      const enabled = value === true;
      return (
        <div
          className="p-2.5 rounded-[2px] flex items-center justify-between gap-3"
          style={{
            backgroundColor: "var(--bg-canvas)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div className="min-w-0">
            <div className="text-[12.5px] font-medium">{label}</div>
            <div className="text-[11.5px]" style={{ color: "var(--fg-muted)" }}>
              {desc}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={label}
            disabled={loading || saving}
            onClick={() => {
              onChange(!enabled);
              setSavedNotice(null);
            }}
            className="tui-btn !h-[26px] !px-2.5 !text-[11.5px] shrink-0"
            style={{
              backgroundColor: enabled
                ? "var(--status-success-tint)"
                : "var(--bg-elevated)",
              border: `1px solid ${
                enabled ? "var(--status-success)" : "var(--border-default)"
              }`,
              color: enabled ? "var(--status-success)" : "var(--fg-muted)",
            }}
          >
            {enabled ? "Ativado" : "Desativado"}
          </button>
        </div>
      );
    }

    const inheritedText = globalInheritedValue === true ? "Sim" : "Nao";
    return (
      <div
        className="p-2.5 rounded-[2px] flex flex-wrap items-center justify-between gap-3"
        style={{
          backgroundColor: "var(--bg-canvas)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <div className="min-w-0">
          <div className="text-[12.5px] font-medium">{label}</div>
          <div className="text-[11.5px]" style={{ color: "var(--fg-muted)" }}>
            {desc}
          </div>
        </div>
        <div
          className="flex items-center rounded-[2px] p-0.5 gap-0.5 shrink-0"
          style={{
            backgroundColor: "var(--bg-elevated)",
            border: "1px solid var(--border-default)",
          }}
          role="group"
          aria-label={label}
        >
          {(
            [
              [null, `Herdar (${inheritedText})`],
              [true, "Sim"],
              [false, "Nao"],
            ] as const
          ).map(([optVal, optLabel]) => {
            const active = value === optVal;
            return (
              <button
                key={String(optVal)}
                type="button"
                aria-pressed={active}
                disabled={loading || saving}
                onClick={() => {
                  onChange(optVal);
                  setSavedNotice(null);
                }}
                className="px-2 py-0.5 rounded-[2px] text-[11px] leading-none cursor-pointer"
                style={{
                  backgroundColor: active ? "var(--bg-active)" : "transparent",
                  color: active ? "var(--accent-amber)" : "var(--fg-muted)",
                  border: "none",
                  fontFamily: "var(--font-tui)",
                }}
              >
                {optLabel}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <section
      className="p-4 rounded-[3px] space-y-3"
      style={{
        backgroundColor: "var(--bg-elevated)",
        border: "1px solid var(--border-default)",
      }}
      data-permission-sandbox-section="true"
    >
      {/* Header + Scope Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="m-0 text-[13.5px] font-semibold">Permissoes e Sandbox</h2>
          <div
            className="text-[11.5px] truncate mt-0.5"
            style={{ color: "var(--fg-muted)" }}
            title={activeDoc?.path ?? ""}
          >
            {activeDoc
              ? `${activeDoc.path}${activeDoc.exists ? "" : " (sera criado ao salvar)"}`
              : "Carregando configuracoes..."}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            className="flex items-center rounded-[2px] p-0.5 gap-0.5"
            style={{
              backgroundColor: "var(--bg-canvas)",
              border: "1px solid var(--border-default)",
            }}
            role="tablist"
            aria-label="Escopo de permissoes e sandbox"
          >
            <button
              type="button"
              role="tab"
              aria-selected={scope === "global"}
              onClick={() => handleSwitchScope("global")}
              className="px-2.5 py-1 rounded-[2px] text-[11.5px] leading-none cursor-pointer"
              style={{
                backgroundColor:
                  scope === "global" ? "var(--bg-active)" : "transparent",
                color:
                  scope === "global" ? "var(--accent-amber)" : "var(--fg-muted)",
                border: "none",
                fontFamily: "var(--font-tui)",
              }}
            >
              Global
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === "workspace"}
              disabled={!workspaceAvailable}
              title={
                workspaceAvailable
                  ? `Configurar overrides em ${overview?.workspace?.path}`
                  : "Selecione um workspace ativo para configurar overrides por projeto"
              }
              onClick={() => handleSwitchScope("workspace")}
              className="px-2.5 py-1 rounded-[2px] text-[11.5px] leading-none cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              style={{
                backgroundColor:
                  scope === "workspace" ? "var(--bg-active)" : "transparent",
                color:
                  scope === "workspace" ? "var(--accent-amber)" : "var(--fg-muted)",
                border: "none",
                fontFamily: "var(--font-tui)",
              }}
            >
              Workspace
            </button>
          </div>

          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || saving}
            className="tui-btn tui-btn-secondary !h-[26px] !text-[12px]"
          >
            {loading ? "Lendo..." : "Reload"}
          </button>
        </div>
      </div>

      {/* Effective Configuration Summary */}
      {effective ? (
        <div
          data-effective-summary="true"
          className="px-3 py-2 rounded-[2px] flex flex-wrap items-center justify-between gap-2 text-[11.5px]"
          style={{
            backgroundColor: "var(--bg-canvas)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <span
              className="text-[10.5px] font-semibold tracking-[0.04em]"
              style={{ color: "var(--fg-subtle)" }}
            >
              EFETIVO
            </span>
            <span>
              modo:{" "}
              <strong style={{ color: "var(--accent-amber)" }}>
                {effective.toolPermission}
              </strong>
            </span>
            <span>
              sandbox:{" "}
              <strong
                style={{
                  color: effective.enableTerminalSandbox
                    ? "var(--status-success)"
                    : "var(--fg-muted)",
                }}
              >
                {effective.enableTerminalSandbox ? "ON" : "OFF"}
              </strong>
            </span>
            <span>
              externo:{" "}
              <strong
                style={{
                  color: effective.allowNonWorkspaceAccess
                    ? "var(--accent-amber)"
                    : "var(--fg-muted)",
                }}
              >
                {effective.allowNonWorkspaceAccess ? "ON" : "OFF"}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-2 text-[11px]">
            <span style={{ color: "var(--status-success)" }}>
              allow({effective.permissions.allow.length})
            </span>
            <span style={{ color: "var(--accent-amber)" }}>
              ask({effective.permissions.ask.length})
            </span>
            <span style={{ color: "var(--status-danger)" }}>
              deny({effective.permissions.deny.length})
            </span>
            <span style={{ color: "var(--fg-subtle)" }}>· Deny &gt; Ask &gt; Allow</span>
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          className="p-2.5 rounded-[2px] text-[12px]"
          style={{
            backgroundColor: "#261A1A",
            border: "1px solid #5C2E2E",
            borderLeft: "3px solid var(--status-danger)",
          }}
          role="alert"
        >
          <strong>{describeError(error).title}:</strong> {error.message}
        </div>
      ) : null}

      {/* toolPermission selector */}
      <div className="space-y-1.5">
        <label
          htmlFor="perm-tool-mode"
          className="block text-[11.5px]"
          style={{ color: "var(--fg-muted)" }}
        >
          TOOL PERMISSION ({scope === "workspace" ? "override do workspace" : "padrao global"})
        </label>
        <select
          id="perm-tool-mode"
          value={draft.toolPermission ?? ""}
          disabled={loading || saving}
          onChange={(e) => {
            const val = e.target.value;
            setDraft((prev) => ({
              ...prev,
              toolPermission: val ? (val as ToolPermissionMode) : null,
            }));
            setSavedNotice(null);
          }}
          className="tui-field w-full h-[30px] px-2 text-[12.5px]"
        >
          {scope === "workspace" ? (
            <option value="">
              Herdar do global ({globalSettings?.toolPermission ?? "request-review"})
            </option>
          ) : (
            <option value="">Padrao do agy (request-review)</option>
          )}
          {TOOL_PERMISSION_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {MODE_LABELS[mode]}
            </option>
          ))}
        </select>

        {draft.toolPermission === "always-proceed" ? (
          <div
            className="px-2.5 py-1.5 rounded-[2px] text-[11.5px]"
            style={{
              backgroundColor: "var(--accent-amber-tint)",
              border: "1px solid var(--border-default)",
              color: "var(--accent-amber)",
            }}
          >
            Atencao: `always-proceed` executa ferramentas sem pausa de aprovacao. Regras em DENY continuam bloqueadas.
          </div>
        ) : null}
      </div>

      {/* Sandbox & Access Toggles */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {renderTriStateToggle(
          "Terminal Sandbox",
          "Isola execucao de comandos de terminal (enableTerminalSandbox)",
          draft.enableTerminalSandbox,
          globalSettings?.enableTerminalSandbox ?? false,
          (next) =>
            setDraft((prev) => ({ ...prev, enableTerminalSandbox: next }))
        )}
        {renderTriStateToggle(
          "Acesso fora do workspace",
          "Permite ler/escrever fora da pasta do projeto (allowNonWorkspaceAccess)",
          draft.allowNonWorkspaceAccess,
          globalSettings?.allowNonWorkspaceAccess ?? false,
          (next) =>
            setDraft((prev) => ({ ...prev, allowNonWorkspaceAccess: next }))
        )}
      </div>

      {/* Rule Lists: Allow / Ask / Deny */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {RULE_COLUMNS.map((col) => {
          const rules = draft.permissions[col.key];
          const inheritedCount =
            scope === "workspace" && globalSettings
              ? globalSettings.permissions[col.key].length
              : 0;

          return (
            <div
              key={col.key}
              className="p-2.5 rounded-[2px] flex flex-col gap-2"
              style={{
                backgroundColor: "var(--bg-canvas)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span
                  className="font-semibold tracking-[0.04em]"
                  style={{ color: col.color }}
                >
                  {col.title} ({rules.length})
                </span>
                {inheritedCount > 0 ? (
                  <span style={{ color: "var(--fg-subtle)" }}>
                    +{inheritedCount} global
                  </span>
                ) : null}
              </div>

              <form
                onSubmit={(e) => handleAddRule(col.key, e)}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  value={ruleInputs[col.key]}
                  disabled={loading || saving}
                  onChange={(e) =>
                    setRuleInputs((prev) => ({ ...prev, [col.key]: e.target.value }))
                  }
                  placeholder={col.placeholder}
                  aria-label={`Adicionar regra em ${col.title}`}
                  className="tui-field flex-1 h-[26px] px-2 text-[11.5px] min-w-0"
                />
                <button
                  type="submit"
                  disabled={loading || saving || !ruleInputs[col.key].trim()}
                  className="tui-btn tui-btn-secondary !h-[26px] !px-2 !text-[11.5px] shrink-0"
                  aria-label={`Confirmar regra em ${col.title}`}
                >
                  +
                </button>
              </form>

              {rules.length === 0 ? (
                <div className="text-[11px] py-1" style={{ color: "var(--fg-subtle)" }}>
                  Nenhuma regra neste escopo.
                </div>
              ) : (
                <div className="space-y-1 max-h-[140px] overflow-y-auto tui-scroll">
                  {rules.map((rule) => (
                    <div
                      key={rule}
                      className="px-2 py-1 rounded-[2px] flex items-center justify-between gap-1.5 text-[11.5px]"
                      style={{
                        backgroundColor: "var(--bg-elevated)",
                        border: "1px solid var(--border-subtle)",
                        borderLeft: `2px solid ${col.color}`,
                      }}
                    >
                      <span
                        className="truncate"
                        style={{ color: "var(--fg-primary)" }}
                        title={rule}
                      >
                        {rule}
                      </span>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleRemoveRule(col.key, rule)}
                        className="bg-transparent border-0 p-0 cursor-pointer text-[11px] hover:text-[#EB6F6F] shrink-0"
                        style={{ color: "var(--fg-muted)" }}
                        aria-label={`Remover regra ${rule} de ${col.title}`}
                      >
                        x
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Footer Save / Revert */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="text-[12px]" style={{ color: "var(--status-success)" }}>
          {savedNotice ?? ""}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading || saving}
            onClick={handleRevert}
            className="tui-btn tui-btn-ghost !h-[28px] !text-[12px]"
          >
            Descartar
          </button>
          <button
            type="button"
            disabled={loading || saving}
            onClick={() => void handleSave()}
            className="tui-btn tui-btn-primary !h-[28px] !text-[12px]"
          >
            {saving
              ? "Salvando..."
              : scope === "workspace"
                ? "Salvar Workspace"
                : "Salvar Global"}
          </button>
        </div>
      </div>
    </section>
  );
}
