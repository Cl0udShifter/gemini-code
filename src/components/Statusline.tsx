import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  EFFORT_LEVELS,
  formatNumber,
  type EffortLevel,
  type ModelOption,
  type QuotaBucket,
  type SessionContextStatus,
  type SessionState,
  type UpdateStatus,
} from "../lib/ipc";

function contextColor(level: SessionContextStatus["level"]): string {
  if (level === "critical") return "var(--status-danger)";
  if (level === "warning") return "var(--accent-amber)";
  return "var(--status-success)";
}

function modeDescription(mode: SessionState["mode"] | undefined): string {
  switch (mode) {
    case "accept-edits":
      return "Accept edits: aprova edicoes de arquivo no workspace automaticamente (comandos de terminal ainda pedem permissao)";
    case "auto":
      return "Auto: aprova edicoes e comandos seguros automaticamente; pede aprovacao em acoes irreversiveis";
    case "plan":
      return "Plan: planeja antes de executar tarefas";
    default:
      return "Default: pede permissao antes de edicoes e comandos";
  }
}

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

interface StatuslineProps {
  session: SessionState | null;
  models: ModelOption[];
  preferredModel: string | null;
  lowestQuotaBucket: QuotaBucket | null;
  usageOpen: boolean;
  contextStatus: SessionContextStatus | null;
  contextPopoverOpen: boolean;
  compacting: boolean;
  stderrCount: number;
  unreadStderrWarnings: number;
  stderrOpen: boolean;
  updateStatus: UpdateStatus | null;
  onCycleMode: () => void;
  onUpdateModel: (modelId: string) => void;
  onUpdateEffort: (effort: EffortLevel) => void;
  onToggleUsage: () => void;
  onToggleContextPopover: (open: boolean) => void;
  onCompactSession: (instructions?: string) => void;
  onToggleStderr: () => void;
  onOpenSettings: () => void;
}

export function Statusline({
  session,
  models,
  preferredModel,
  lowestQuotaBucket,
  usageOpen,
  contextStatus,
  contextPopoverOpen,
  compacting,
  stderrCount,
  unreadStderrWarnings,
  stderrOpen,
  updateStatus,
  onCycleMode,
  onUpdateModel,
  onUpdateEffort,
  onToggleUsage,
  onToggleContextPopover,
  onCompactSession,
  onToggleStderr,
  onOpenSettings,
}: StatuslineProps) {
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [compactInstructions, setCompactInstructions] = useState("");
  const popoverRef = useRef<HTMLDivElement>(null);
  const contextPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!modelPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setModelPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModelPopoverOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [modelPopoverOpen]);

  useEffect(() => {
    if (!contextPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        contextPopoverRef.current &&
        !contextPopoverRef.current.contains(e.target as Node)
      ) {
        onToggleContextPopover(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onToggleContextPopover(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [contextPopoverOpen, onToggleContextPopover]);

  const effectiveModelId = session?.model ?? preferredModel ?? models[0]?.id ?? null;
  const activeModelObj = models.find((m) => m.id === effectiveModelId);
  const modelLabel = activeModelObj?.label ?? effectiveModelId ?? "selecionar modelo";
  const hasEmbeddedEffort = /\((low|medium|high|xhigh|extra|max)\)\s*$/i.test(modelLabel);
  const supportsEffort = Boolean(activeModelObj?.supportsEffort) && !hasEmbeddedEffort;
  const usage = session?.usage;

  const usageTooltip = usage
    ? `Input: ${formatNumber(usage.inputTokens)} | Output: ${formatNumber(usage.outputTokens)} | Thinking: ${formatNumber(usage.thinkingTokens)} | Cache read: ${formatNumber(usage.cacheReadTokens)} | Total: ${formatNumber(usage.totalTokens)}`
    : "Sem uso de tokens";

  return (
    <footer
      className="relative px-3.5 h-[30px] flex items-center justify-between gap-3 text-[12px] shrink-0 select-none"
      style={{
        backgroundColor: "var(--bg-statusline)",
        borderTop: "1px solid var(--border-default)",
        color: "var(--fg-muted)",
      }}
    >
      {/* Left: Mode + Model/Effort */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onCycleMode}
          disabled={!session}
          className="px-1.5 py-0.5 rounded-[2px] text-[12px] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
          style={{
            backgroundColor: "var(--bg-input)",
            border: "1px solid var(--border-default)",
            color: "var(--accent-amber)",
            fontFamily: "var(--font-tui)",
          }}
          title={`${modeDescription(session?.mode)} (Shift+Tab para alternar)`}
        >
          mode:{session?.mode ?? "default"}{" "}
          <span style={{ color: "var(--fg-subtle)" }}>[Shift+Tab]</span>
        </button>

        <div className="relative" ref={popoverRef}>
          <button
            type="button"
            onClick={() => setModelPopoverOpen((v) => !v)}
            disabled={!session}
            className="px-1.5 py-0.5 rounded-[2px] text-[12px] cursor-pointer hover:text-[#F5F2EE] disabled:cursor-not-allowed disabled:opacity-50 truncate max-w-[260px]"
            style={{
              backgroundColor: modelPopoverOpen ? "var(--bg-input)" : "transparent",
              border: "1px solid transparent",
              color: "var(--fg-secondary)",
              fontFamily: "var(--font-tui)",
            }}
            aria-expanded={modelPopoverOpen}
            aria-label="Selecionar modelo e effort"
          >
            {modelLabel}
            {supportsEffort && session ? ` (${session.effort})` : ""}
          </button>

          {modelPopoverOpen && session ? (
            <div
              className="tui-reveal absolute bottom-[34px] left-0 z-40 w-[300px] rounded-[4px] p-2.5 space-y-2.5"
              style={{
                backgroundColor: "var(--bg-composer-bar)",
                border: "1px solid var(--border-strong)",
                boxShadow: "0 12px 32px rgba(0, 0, 0, 0.52)",
              }}
            >
              <div>
                <div
                  className="px-1.5 pb-1 text-[11px] font-semibold"
                  style={{ color: "var(--fg-subtle)" }}
                >
                  MODELO
                </div>
                <div className="space-y-0.5 max-h-[180px] overflow-y-auto tui-scroll">
                  {models.length === 0 ? (
                    <div className="px-2 py-1 text-[12px]" style={{ color: "var(--fg-muted)" }}>
                      Usando modelo padrao do agy
                    </div>
                  ) : (
                    models.map((m) => {
                      const active = effectiveModelId === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            onUpdateModel(m.id);
                            setModelPopoverOpen(false);
                          }}
                          className="w-full text-left px-2 py-1.5 rounded-[3px] text-[12.5px] flex items-center justify-between cursor-pointer"
                          style={{
                            backgroundColor: active ? "var(--bg-input)" : "transparent",
                            color: active ? "var(--accent-amber)" : "var(--fg-primary)",
                            border: "none",
                            fontFamily: "var(--font-tui)",
                          }}
                        >
                          <span className="truncate">{m.label}</span>
                          {active ? <span className="text-[11px]">*</span> : null}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {supportsEffort ? (
                <div
                  className="pt-2"
                  style={{ borderTop: "1px solid var(--border-subtle)" }}
                >
                  <div
                    className="px-1.5 pb-1.5 text-[11px] font-semibold"
                    style={{ color: "var(--fg-subtle)" }}
                  >
                    EFFORT
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {EFFORT_LEVELS.map((level) => {
                      const active = session.effort === level;
                      return (
                        <button
                          key={level}
                          type="button"
                          onClick={() => onUpdateEffort(level)}
                          className="px-2 py-1 rounded-[2px] text-[11.5px] cursor-pointer"
                          style={{
                            backgroundColor: active
                              ? "var(--accent-amber)"
                              : "var(--bg-input)",
                            color: active ? "var(--fg-inverse)" : "var(--fg-secondary)",
                            border: "1px solid var(--border-default)",
                            fontFamily: "var(--font-tui)",
                            fontWeight: active ? 600 : 400,
                          }}
                        >
                          {level}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* Right: Context Window + Low-Quota Alert + Clickable Token Telemetry + Stderr + Update */}
      <div className="flex items-center gap-3.5 shrink-0">
        {session && contextStatus ? (
          <div className="relative" ref={contextPopoverRef}>
            {(() => {
              const pct = Math.min(100, Math.max(0, Math.round(contextStatus.fillRatio * 100)));
              const barColor = contextColor(contextStatus.level);
              const isBusy = session.status === "running" || compacting;

              const handleSubmitCompact = (e: FormEvent) => {
                e.preventDefault();
                if (isBusy) return;
                onCompactSession(compactInstructions);
                setCompactInstructions("");
              };

              return (
                <>
                  <button
                    type="button"
                    onClick={() => onToggleContextPopover(!contextPopoverOpen)}
                    className="flex items-center gap-1.5 px-1.5 py-0.5 rounded-[2px] text-[11.5px] cursor-pointer outline-none focus-visible:outline-1 focus-visible:outline-[#E59A63]"
                    style={{
                      backgroundColor: contextPopoverOpen
                        ? "var(--bg-input)"
                        : "transparent",
                      border: "1px solid transparent",
                      color:
                        contextStatus.level === "normal"
                          ? "var(--fg-muted)"
                          : barColor,
                      fontFamily: "var(--font-tui)",
                    }}
                    aria-expanded={contextPopoverOpen}
                    aria-label="Abrir detalhes da janela de contexto"
                    title={`Contexto: ${formatNumber(contextStatus.usedTokens)} / ${formatNumber(contextStatus.maxTokens)} tokens (${pct}%)`}
                  >
                    <span>ctx {pct}%</span>
                    <span
                      className="inline-block w-[44px] h-[5px] rounded-[1px] overflow-hidden"
                      style={{ backgroundColor: "var(--bg-input)" }}
                      aria-hidden="true"
                    >
                      <span
                        className="block h-full"
                        style={{
                          width: `${Math.max(pct, pct > 0 ? 4 : 0)}%`,
                          backgroundColor: barColor,
                        }}
                      />
                    </span>
                  </button>

                  {contextPopoverOpen ? (
                    <div
                      className="tui-reveal absolute bottom-[34px] right-0 z-40 w-[320px] rounded-[4px] p-3 space-y-3"
                      style={{
                        backgroundColor: "var(--bg-composer-bar)",
                        border: "1px solid var(--border-strong)",
                        boxShadow: "0 12px 32px rgba(0, 0, 0, 0.52)",
                      }}
                      role="dialog"
                      aria-label="Janela de contexto da sessao"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="text-[11px] font-semibold tracking-[0.04em]"
                          style={{ color: "var(--fg-muted)" }}
                        >
                          CONTEXT WINDOW
                        </span>
                        <span
                          className="text-[11px] font-semibold"
                          style={{ color: barColor }}
                        >
                          [{contextStatus.level.toUpperCase()}] {pct}%
                        </span>
                      </div>

                      <div
                        role="progressbar"
                        aria-label="Preenchimento da janela de contexto"
                        aria-valuenow={pct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        className="w-full h-[6px] rounded-[2px] overflow-hidden"
                        style={{ backgroundColor: "var(--bg-input)" }}
                      >
                        <div
                          className="h-full"
                          style={{ width: `${pct}%`, backgroundColor: barColor }}
                        />
                      </div>

                      <div
                        className="grid grid-cols-2 gap-2 p-2 rounded-[2px] text-[11.5px]"
                        style={{
                          backgroundColor: "var(--bg-canvas)",
                          border: "1px solid var(--border-subtle)",
                        }}
                      >
                        <div>
                          <div style={{ color: "var(--fg-subtle)" }}>USADO</div>
                          <div style={{ color: "var(--fg-primary)" }}>
                            {formatNumber(contextStatus.usedTokens)}
                          </div>
                        </div>
                        <div>
                          <div style={{ color: "var(--fg-subtle)" }}>
                            LIMITE{contextStatus.estimatedLimit ? " (~est.)" : ""}
                          </div>
                          <div style={{ color: "var(--fg-primary)" }}>
                            {formatCompactTokens(contextStatus.maxTokens)} (
                            {formatNumber(contextStatus.maxTokens)})
                          </div>
                        </div>
                        <div>
                          <div style={{ color: "var(--fg-subtle)" }}>RESTANTE</div>
                          <div style={{ color: "var(--fg-secondary)" }}>
                            {formatNumber(contextStatus.remainingTokens)}
                          </div>
                        </div>
                        <div>
                          <div style={{ color: "var(--fg-subtle)" }}>COMPACTACOES</div>
                          <div style={{ color: "var(--fg-secondary)" }}>
                            {contextStatus.compactionCount}
                          </div>
                        </div>
                      </div>

                      <form onSubmit={handleSubmitCompact} className="space-y-2">
                        <input
                          type="text"
                          value={compactInstructions}
                          onChange={(e) => setCompactInstructions(e.target.value)}
                          placeholder="Instrucoes para /compact (opcional)..."
                          aria-label="Instrucoes opcionais para compactacao"
                          disabled={isBusy}
                          className="tui-field w-full h-[28px] px-2 text-[12px]"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-[11px]"
                            style={{ color: "var(--fg-subtle)" }}
                          >
                            /compact
                          </span>
                          <button
                            type="submit"
                            disabled={isBusy}
                            className="tui-btn tui-btn-primary !h-[26px] !text-[12px]"
                          >
                            {compacting ? "Compactando..." : "Compactar (/compact)"}
                          </button>
                        </div>
                      </form>
                    </div>
                  ) : null}
                </>
              );
            })()}
          </div>
        ) : null}

        {lowestQuotaBucket && lowestQuotaBucket.remainingFraction <= 0.2 ? (
          <button
            type="button"
            onClick={onToggleUsage}
            className="px-1.5 py-0.5 rounded-[2px] text-[11.5px] font-semibold cursor-pointer outline-none focus-visible:outline-1 focus-visible:outline-[#E59A63]"
            style={{
              backgroundColor:
                lowestQuotaBucket.remainingFraction < 0.1
                  ? "var(--status-danger-tint)"
                  : "var(--accent-amber-tint)",
              border: `1px solid ${
                lowestQuotaBucket.remainingFraction < 0.1
                  ? "#5C2E2E"
                  : "var(--border-default)"
              }`,
              color:
                lowestQuotaBucket.remainingFraction < 0.1
                  ? "var(--status-danger)"
                  : "var(--accent-amber)",
              fontFamily: "var(--font-tui)",
            }}
            title={`${lowestQuotaBucket.name}: ${Math.round(lowestQuotaBucket.remainingFraction * 100)}% restante (${lowestQuotaBucket.description})`}
          >
            quota {lowestQuotaBucket.window === "weekly" ? "wk" : lowestQuotaBucket.window}{" "}
            {Math.round(lowestQuotaBucket.remainingFraction * 100)}%
          </button>
        ) : null}

        <button
          type="button"
          onClick={onToggleUsage}
          title={`${usageTooltip} (clique para abrir Model Usage)`}
          aria-expanded={usageOpen}
          aria-label="Abrir painel de Model Usage"
          className="cursor-pointer bg-transparent border-0 p-0 text-[12px] outline-none focus-visible:outline-1 focus-visible:outline-[#E59A63]"
          style={{
            color: usageOpen ? "var(--accent-amber)" : "var(--fg-muted)",
            fontFamily: "var(--font-tui)",
          }}
        >
          {usage ? (
            <>
              <span className="hidden lg:inline">
                in:{formatNumber(usage.inputTokens)} out:{formatNumber(usage.outputTokens)} think:
                {formatNumber(usage.thinkingTokens)} cache:{formatNumber(usage.cacheReadTokens)}
              </span>
              <span className="lg:hidden">tok:{formatNumber(usage.totalTokens)}</span>
            </>
          ) : (
            <span style={{ color: "var(--fg-subtle)" }}>tok:0</span>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleStderr}
          className="cursor-pointer bg-transparent border-0 p-0 text-[12px]"
          style={{
            color:
              stderrOpen || unreadStderrWarnings > 0
                ? "var(--accent-amber)"
                : "var(--fg-secondary)",
            fontFamily: "var(--font-tui)",
          }}
          aria-expanded={stderrOpen}
          aria-label="Alternar painel de diagnostico stderr"
        >
          stderr({stderrCount})
        </button>

        {updateStatus?.available && updateStatus.latestVersion ? (
          <button
            type="button"
            onClick={onOpenSettings}
            className="cursor-pointer bg-transparent border-0 p-0 text-[12px] font-medium"
            style={{ color: "var(--status-info)", fontFamily: "var(--font-tui)" }}
          >
            update v{updateStatus.latestVersion}
          </button>
        ) : null}
      </div>
    </footer>
  );
}
