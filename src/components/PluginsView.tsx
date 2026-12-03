import { useCallback, useEffect, useState } from "react";
import {
  listPlugins,
  togglePlugin,
  type ErrorPayload,
  type PluginInfo,
} from "../lib/ipc";
import { describeError, normalizeUnknownError } from "../lib/errors";

interface PluginsViewProps {
  hasActiveSession: boolean;
  needsRestartNotice: boolean;
  onConfigToggled: (pluginName: string) => void;
  onDismissRestartNotice: () => void;
  onClose: () => void;
  onRestartSession: () => void;
}

export function PluginsView({
  hasActiveSession,
  needsRestartNotice,
  onConfigToggled,
  onDismissRestartNotice,
  onClose,
  onRestartSession,
}: PluginsViewProps) {
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyName, setBusyName] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<ErrorPayload | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listPlugins();
      setPlugins(list);
    } catch (err) {
      setError(normalizeUnknownError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggle = async (plugin: PluginInfo) => {
    setBusyName(plugin.name);
    setError(null);
    try {
      const updated = await togglePlugin(plugin.name, !plugin.enabled);
      setPlugins(updated);
      onConfigToggled(plugin.name);
    } catch (err) {
      setError(normalizeUnknownError(err));
    } finally {
      setBusyName(null);
    }
  };

  const q = query.trim().toLowerCase();
  const filtered = q
    ? plugins.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.source?.toLowerCase().includes(q) ?? false) ||
          p.components.some((c) => c.toLowerCase().includes(q))
      )
    : plugins;

  const enabledCount = plugins.filter((p) => p.enabled).length;

  return (
    <div
      className="tui-scroll flex-1 overflow-y-auto px-6 py-5 min-h-0"
      style={{ backgroundColor: "var(--bg-canvas)" }}
    >
      <div className="mx-auto max-w-[960px] space-y-4">
        <header
          className="pb-3 flex items-center justify-between gap-4"
          style={{ borderBottom: "1px solid var(--border-default)" }}
        >
          <div>
            <h1 className="m-0 text-[15px] font-semibold">Plugins · agy plugin</h1>
            <div className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
              {plugins.length} instalados · {enabledCount} ativos
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="tui-btn tui-btn-secondary !h-[28px] !text-[12px]"
            >
              {loading ? "Atualizando..." : "Refresh"}
            </button>
            <button type="button" onClick={onClose} className="tui-btn tui-btn-secondary !h-[28px]">
              <span>Voltar</span>
              <span className="tui-kbd">Esc</span>
            </button>
          </div>
        </header>

        {needsRestartNotice ? (
          <div
            className="tui-reveal p-3 rounded-[3px] flex flex-wrap items-center justify-between gap-3 text-[12.5px]"
            style={{
              backgroundColor: "var(--accent-amber-tint)",
              border: "1px solid var(--border-default)",
              borderLeft: "3px solid var(--accent-amber)",
            }}
            role="status"
          >
            <span style={{ color: "var(--fg-primary)" }}>
              Alteracao salva no agy. Workers ACP ativos nao sao reiniciados automaticamente.
              {hasActiveSession ? " Reinicie a sessao ativa para aplicar." : ""}
            </span>
            <div className="flex items-center gap-2">
              {hasActiveSession ? (
                <button
                  type="button"
                  onClick={() => {
                    onRestartSession();
                    onClose();
                  }}
                  className="tui-btn tui-btn-primary !h-[26px] !text-[12px]"
                >
                  Restart session
                </button>
              ) : null}
              <button
                type="button"
                onClick={onDismissRestartNotice}
                className="tui-btn tui-btn-ghost !h-[26px] !px-2 !text-[11px]"
                aria-label="Dispensar aviso"
              >
                [x]
              </button>
            </div>
          </div>
        ) : null}

        {error ? (
          <div
            className="p-3 rounded-[3px] space-y-1 text-[12.5px]"
            style={{
              backgroundColor: "#261A1A",
              border: "1px solid #5C2E2E",
              borderLeft: "3px solid var(--status-danger)",
            }}
            role="alert"
          >
            <div className="font-semibold">
              {describeError(error).title}{" "}
              <span className="text-[11px] font-normal" style={{ color: "var(--fg-muted)" }}>
                ({error.code})
              </span>
            </div>
            <div style={{ color: "var(--fg-secondary)" }}>{error.message}</div>
          </div>
        ) : null}

        <div>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar plugins por nome, origem ou componentes..."
            aria-label="Filtrar plugins"
            className="tui-field w-full h-[32px] px-2.5"
          />
        </div>

        {loading && plugins.length === 0 ? (
          <div className="py-6 text-[13px]" style={{ color: "var(--fg-muted)" }}>
            Consultando `agy plugin list`...
          </div>
        ) : filtered.length === 0 ? (
          <div
            className="p-5 rounded-[3px] text-[13px] space-y-1"
            style={{
              backgroundColor: "var(--bg-elevated)",
              border: "1px solid var(--border-default)",
              color: "var(--fg-muted)",
            }}
          >
            <div style={{ color: "var(--fg-primary)" }}>
              {plugins.length === 0
                ? "Nenhum plugin instalado no agy."
                : `Nenhum plugin corresponde a "${query}".`}
            </div>
            <div className="text-[12px]">
              Instale plugins pelo CLI oficial (`agy plugin install`) e clique em Refresh.
            </div>
          </div>
        ) : (
          <div
            className="rounded-[3px] overflow-hidden"
            style={{
              backgroundColor: "var(--bg-elevated)",
              border: "1px solid var(--border-default)",
            }}
          >
            {filtered.map((plugin, idx) => {
              const busy = busyName === plugin.name;
              return (
                <div
                  key={plugin.name}
                  className="px-4 py-3 flex items-center justify-between gap-4"
                  style={{
                    borderTop: idx === 0 ? "none" : "1px solid var(--border-subtle)",
                  }}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="text-[11px] font-semibold"
                        style={{
                          color: plugin.enabled
                            ? "var(--status-success)"
                            : "var(--fg-subtle)",
                        }}
                      >
                        {plugin.enabled ? "[ON] " : "[OFF]"}
                      </span>
                      <span className="text-[13.5px] font-semibold truncate">
                        {plugin.name}
                      </span>
                      {plugin.version ? (
                        <span className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
                          v{plugin.version}
                        </span>
                      ) : null}
                      {plugin.source ? (
                        <span
                          className="px-1.5 py-0.5 rounded-[2px] text-[11px]"
                          style={{
                            backgroundColor: "var(--bg-canvas)",
                            border: "1px solid var(--border-subtle)",
                            color: "var(--fg-muted)",
                          }}
                        >
                          {plugin.source}
                        </span>
                      ) : null}
                    </div>

                    {plugin.components.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {plugin.components.map((comp) => (
                          <span
                            key={comp}
                            className="px-1.5 py-0.5 rounded-[2px] text-[11px]"
                            style={{
                              backgroundColor: "var(--bg-composer-bar)",
                              color: "var(--fg-secondary)",
                            }}
                          >
                            {comp}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggle(plugin)}
                    className={`tui-btn !h-[28px] !text-[12px] shrink-0 ${
                      plugin.enabled ? "tui-btn-secondary" : "tui-btn-primary"
                    }`}
                    aria-pressed={plugin.enabled}
                  >
                    {busy ? "..." : plugin.enabled ? "Disable" : "Enable"}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
