import { useState } from "react";
import {
  formatNumber,
  type LocalFamilyUsage,
  type ModelFamily,
  type ModelUsageOverview,
  type QuotaBucket,
} from "../lib/ipc";
import { describeError } from "../lib/errors";

interface ModelUsageViewProps {
  overview: ModelUsageOverview | null;
  loading: boolean;
  onRefresh: (forceRefresh: boolean) => void;
  onClose: () => void;
}

type LedgerWindow = "5h" | "weekly";

const FAMILY_LABELS: Record<ModelFamily, string> = {
  gemini: "Gemini",
  claude: "Claude",
  gpt: "GPT",
  other: "Outros",
};

function clampFraction(fraction: number): number {
  if (!Number.isFinite(fraction)) return 0;
  return Math.max(0, Math.min(1, fraction));
}

function quotaColor(fraction: number): string {
  const pct = clampFraction(fraction) * 100;
  if (pct < 20) return "var(--status-danger)";
  if (pct < 50) return "var(--accent-amber)";
  return "var(--status-success)";
}

function formatClockTime(epochMs: number): string {
  return new Date(epochMs).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatResetTimestamp(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function sortBuckets(buckets: QuotaBucket[]): QuotaBucket[] {
  const rank = (w: string) => (w === "5h" ? 0 : w === "weekly" ? 1 : 2);
  return [...buckets].sort((a, b) => rank(a.window) - rank(b.window));
}

function windowBadge(window: string): string {
  if (window === "5h") return "[5H]";
  if (window === "weekly") return "[SEMANAL]";
  return `[${window.toUpperCase()}]`;
}

export function findLowestQuotaBucket(
  overview: ModelUsageOverview | null
): QuotaBucket | null {
  if (!overview?.quota) return null;
  let lowest: QuotaBucket | null = null;
  for (const group of overview.quota.groups) {
    for (const bucket of group.buckets) {
      if (
        !lowest ||
        clampFraction(bucket.remainingFraction) <
          clampFraction(lowest.remainingFraction)
      ) {
        lowest = bucket;
      }
    }
  }
  return lowest;
}

export function ModelUsageView({
  overview,
  loading,
  onRefresh,
  onClose,
}: ModelUsageViewProps) {
  const [ledgerWindow, setLedgerWindow] = useState<LedgerWindow>("5h");

  const quota = overview?.quota ?? null;
  const quotaError = overview?.quotaError ?? null;
  const localByFamily = overview?.localByFamily ?? [];

  const totals = localByFamily.reduce(
    (acc, row: LocalFamilyUsage) => {
      const usage = ledgerWindow === "5h" ? row.usage5h : row.usageWeekly;
      const turns = ledgerWindow === "5h" ? row.turns5h : row.turnsWeekly;
      return {
        turns: acc.turns + turns,
        input: acc.input + usage.inputTokens,
        output: acc.output + usage.outputTokens,
        thinking: acc.thinking + usage.thinkingTokens,
        cache: acc.cache + usage.cacheReadTokens,
        total: acc.total + usage.totalTokens,
      };
    },
    { turns: 0, input: 0, output: 0, thinking: 0, cache: 0, total: 0 }
  );

  return (
    <div
      className="tui-scroll flex-1 overflow-y-auto px-6 py-5 min-h-0"
      style={{ backgroundColor: "var(--bg-canvas)" }}
    >
      <div className="mx-auto max-w-[960px] space-y-5">
        <header
          className="pb-3 flex items-center justify-between gap-4"
          style={{ borderBottom: "1px solid var(--border-default)" }}
        >
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="m-0 text-[15px] font-semibold">
                Model Usage · agy usage
              </h1>
              {quota?.stale ? (
                <span
                  className="text-[11px] font-semibold"
                  style={{ color: "var(--accent-amber)" }}
                >
                  [CACHE STALE]
                </span>
              ) : null}
            </div>
            <div className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
              {quota
                ? `Cotas atualizadas as ${formatClockTime(quota.fetchedAt)} (cache 5 min)`
                : "Cotas oficiais (5h / semanal) e ledger local de tokens"}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onRefresh(true)}
              disabled={loading}
              className="tui-btn tui-btn-secondary !h-[28px] !text-[12px]"
            >
              {loading ? "Atualizando..." : "Refresh"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="tui-btn tui-btn-secondary !h-[28px]"
            >
              <span>Voltar</span>
              <span className="tui-kbd">Esc</span>
            </button>
          </div>
        </header>

        {/* Official Account Quotas */}
        <section className="space-y-3" aria-labelledby="usage-quotas-title">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="usage-quotas-title"
              className="m-0 text-[12px] font-semibold tracking-[0.04em]"
              style={{ color: "var(--fg-muted)" }}
            >
              COTAS OFICIAIS DA CONTA (5H E SEMANAL)
            </h2>
            {quota?.description ? (
              <span className="text-[12px]" style={{ color: "var(--fg-subtle)" }}>
                {quota.description}
              </span>
            ) : null}
          </div>

          {quotaError ? (
            <div
              className="p-3 rounded-[3px] flex flex-wrap items-center justify-between gap-3 text-[12.5px]"
              style={{
                backgroundColor: quota ? "var(--accent-amber-tint)" : "#261A1A",
                border: `1px solid ${quota ? "var(--border-default)" : "#5C2E2E"}`,
                borderLeft: `3px solid ${quota ? "var(--accent-amber)" : "var(--status-danger)"}`,
              }}
              role="alert"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="font-semibold">
                  {quota
                    ? "Exibindo ultimo cache de cotas (falha ao consultar agy usage)"
                    : describeError(quotaError).title}{" "}
                  <span
                    className="text-[11px] font-normal"
                    style={{ color: "var(--fg-muted)" }}
                  >
                    ({quotaError.code})
                  </span>
                </div>
                <div style={{ color: "var(--fg-secondary)" }}>
                  {quotaError.message}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onRefresh(true)}
                disabled={loading}
                className="tui-btn tui-btn-secondary !h-[26px] !text-[12px] shrink-0"
              >
                Tentar novamente
              </button>
            </div>
          ) : null}

          {loading && !overview ? (
            <div className="py-6 text-[13px]" style={{ color: "var(--fg-muted)" }}>
              Consultando `agy usage --json`...
            </div>
          ) : !quota || quota.groups.length === 0 ? (
            <div
              className="p-4 rounded-[3px] text-[13px] space-y-1"
              style={{
                backgroundColor: "var(--bg-elevated)",
                border: "1px solid var(--border-default)",
                color: "var(--fg-muted)",
              }}
            >
              <div style={{ color: "var(--fg-primary)" }}>
                Nenhuma cota oficial retornada pelo `agy usage --json`.
              </div>
              <div className="text-[12px]">
                Verifique sua autenticacao no `agy` ou clique em Refresh para tentar novamente.
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {quota.groups.map((group) => {
                const orderedBuckets = sortBuckets(group.buckets);
                return (
                  <div
                    key={group.name}
                    className="p-4 rounded-[3px] space-y-3"
                    style={{
                      backgroundColor: "var(--bg-elevated)",
                      border: "1px solid var(--border-default)",
                    }}
                  >
                    <div
                      className="pb-2.5 flex flex-wrap items-baseline justify-between gap-2"
                      style={{ borderBottom: "1px solid var(--border-subtle)" }}
                    >
                      <span className="text-[14px] font-semibold">
                        {group.name}
                      </span>
                      {group.description ? (
                        <span
                          className="text-[12px]"
                          style={{ color: "var(--fg-muted)" }}
                        >
                          {group.description}
                        </span>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {orderedBuckets.map((bucket) => {
                        const frac = clampFraction(bucket.remainingFraction);
                        const pct = Math.round(frac * 100);
                        const barColor = quotaColor(frac);
                        const localReset = formatResetTimestamp(bucket.resetTime);

                        return (
                          <div
                            key={bucket.id}
                            className="p-3 rounded-[3px] space-y-2"
                            style={{
                              backgroundColor: "var(--bg-canvas)",
                              border: "1px solid var(--border-subtle)",
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className="text-[11px] font-semibold shrink-0"
                                  style={{ color: barColor }}
                                >
                                  {windowBadge(bucket.window)}
                                </span>
                                <span
                                  className="text-[12.5px] truncate"
                                  style={{ color: "var(--fg-secondary)" }}
                                  title={bucket.name}
                                >
                                  {bucket.name}
                                </span>
                              </div>
                              <span
                                className="text-[14px] font-semibold shrink-0"
                                style={{ color: barColor }}
                              >
                                {pct}% restante
                              </span>
                            </div>

                            {/* Flat 6px TUI progress bar */}
                            <div
                              role="progressbar"
                              aria-label={`${group.name} ${bucket.name}`}
                              aria-valuenow={pct}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              className="w-full h-[6px] rounded-[2px] overflow-hidden"
                              style={{ backgroundColor: "var(--bg-input)" }}
                            >
                              <div
                                className="h-full"
                                style={{
                                  width: `${pct}%`,
                                  backgroundColor: barColor,
                                }}
                              />
                            </div>

                            <div
                              className="flex items-center justify-between gap-2 text-[11.5px]"
                              style={{ color: "var(--fg-muted)" }}
                            >
                              <span>{bucket.description || "Sem previsao de reset"}</span>
                              {localReset ? (
                                <span
                                  style={{ color: "var(--fg-subtle)" }}
                                  title={bucket.resetTime ?? undefined}
                                >
                                  reset {localReset}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Local SQLite Token Ledger by Model Family */}
        <section className="space-y-3" aria-labelledby="usage-local-title">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2
                id="usage-local-title"
                className="m-0 text-[12px] font-semibold tracking-[0.04em]"
                style={{ color: "var(--fg-muted)" }}
              >
                LEDGER LOCAL DE TOKENS (SQLITE · POR FAMILIA)
              </h2>
              <div className="text-[11.5px]" style={{ color: "var(--fg-subtle)" }}>
                Turnos registrados localmente neste computador
              </div>
            </div>

            <div
              className="inline-flex rounded-[3px] p-0.5"
              style={{
                backgroundColor: "var(--bg-elevated)",
                border: "1px solid var(--border-default)",
              }}
              role="tablist"
              aria-label="Janela do ledger local"
            >
              {(
                [
                  ["5h", "Janela 5h"],
                  ["weekly", "Semanal (7d)"],
                ] as const
              ).map(([key, label]) => {
                const active = ledgerWindow === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setLedgerWindow(key)}
                    className="px-2.5 py-1 rounded-[2px] text-[12px] cursor-pointer"
                    style={{
                      backgroundColor: active ? "var(--bg-input)" : "transparent",
                      color: active ? "var(--accent-amber)" : "var(--fg-muted)",
                      border: "none",
                      fontFamily: "var(--font-tui)",
                      fontWeight: active ? 600 : 400,
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            className="rounded-[3px] overflow-x-auto tui-scroll"
            style={{
              backgroundColor: "var(--bg-elevated)",
              border: "1px solid var(--border-default)",
            }}
          >
            {localByFamily.length === 0 ? (
              <div className="p-4 text-[12.5px]" style={{ color: "var(--fg-muted)" }}>
                Nenhum turno registrado no ledger local ainda.
              </div>
            ) : (
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr
                    style={{
                      backgroundColor: "var(--bg-composer-bar)",
                      borderBottom: "1px solid var(--border-default)",
                      color: "var(--fg-muted)",
                    }}
                  >
                    <th className="text-left font-medium px-3.5 py-2">Familia</th>
                    <th className="text-right font-medium px-3 py-2">Turnos</th>
                    <th className="text-right font-medium px-3 py-2">Input</th>
                    <th className="text-right font-medium px-3 py-2">Output</th>
                    <th className="text-right font-medium px-3 py-2">Thinking</th>
                    <th className="text-right font-medium px-3 py-2">Cache</th>
                    <th className="text-right font-medium px-3.5 py-2">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {localByFamily.map((row) => {
                    const usage =
                      ledgerWindow === "5h" ? row.usage5h : row.usageWeekly;
                    const turns =
                      ledgerWindow === "5h" ? row.turns5h : row.turnsWeekly;
                    const isEmpty = turns === 0 && usage.totalTokens === 0;
                    const rowColor = isEmpty
                      ? "var(--fg-subtle)"
                      : "var(--fg-primary)";

                    return (
                      <tr
                        key={row.family}
                        style={{
                          borderBottom: "1px solid var(--border-subtle)",
                          color: rowColor,
                        }}
                      >
                        <td className="px-3.5 py-2 font-medium">
                          {FAMILY_LABELS[row.family] ?? row.family}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatNumber(turns)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatNumber(usage.inputTokens)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatNumber(usage.outputTokens)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatNumber(usage.thinkingTokens)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatNumber(usage.cacheReadTokens)}
                        </td>
                        <td className="px-3.5 py-2 text-right font-semibold">
                          {formatNumber(usage.totalTokens)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr
                    style={{
                      backgroundColor: "var(--bg-composer-bar)",
                      color: "var(--fg-primary)",
                    }}
                  >
                    <td className="px-3.5 py-2 font-semibold">Total</td>
                    <td className="px-3 py-2 text-right font-semibold">
                      {formatNumber(totals.turns)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatNumber(totals.input)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatNumber(totals.output)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatNumber(totals.thinking)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatNumber(totals.cache)}
                    </td>
                    <td
                      className="px-3.5 py-2 text-right font-semibold"
                      style={{ color: "var(--accent-amber)" }}
                    >
                      {formatNumber(totals.total)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
