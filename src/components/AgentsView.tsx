import { useCallback, useEffect, useState } from "react";
import { listAgents, type AgentOption, type ErrorPayload } from "../lib/ipc";
import { describeError, normalizeUnknownError } from "../lib/errors";
import { copyToClipboard } from "../lib/desktop";

interface AgentsViewProps {
  onClose: () => void;
  onInsertAgent: (snippet: string) => void;
}

export function AgentsView({ onClose, onInsertAgent }: AgentsViewProps) {
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<ErrorPayload | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listAgents();
      setAgents(list);
    } catch (err) {
      setError(normalizeUnknownError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCopy = async (agentId: string) => {
    const ok = await copyToClipboard(`@${agentId}`);
    if (ok) {
      setCopiedId(agentId);
      setTimeout(() => setCopiedId(null), 1400);
    }
  };

  const q = query.trim().toLowerCase();
  const filtered = q
    ? agents.filter(
        (a) =>
          a.id.toLowerCase().includes(q) ||
          a.name.toLowerCase().includes(q) ||
          (a.description?.toLowerCase().includes(q) ?? false)
      )
    : agents;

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
            <h1 className="m-0 text-[15px] font-semibold">Custom Agents · agy agents</h1>
            <div className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
              {agents.length} disponiveis · clique para inserir `@id` no composer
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
            placeholder="Filtrar agents por nome, id ou descricao..."
            aria-label="Filtrar custom agents"
            className="tui-field w-full h-[32px] px-2.5"
          />
        </div>

        {loading && agents.length === 0 ? (
          <div className="py-6 text-[13px]" style={{ color: "var(--fg-muted)" }}>
            Consultando `agy agents`...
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
              {agents.length === 0
                ? "Nenhum custom agent encontrado via agy."
                : `Nenhum agent corresponde a "${query}".`}
            </div>
            <div className="text-[12px]">
              Defina agents customizados no diretorio do Antigravity CLI e clique em Refresh.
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
            {filtered.map((agent, idx) => (
              <div
                key={agent.id}
                className="px-4 py-3 flex items-center justify-between gap-4"
                style={{
                  borderTop: idx === 0 ? "none" : "1px solid var(--border-subtle)",
                }}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] font-semibold">{agent.name}</span>
                    <span
                      className="tui-literal-code px-1.5 py-0.5 rounded-[2px] text-[11.5px]"
                      style={{
                        backgroundColor: "var(--bg-canvas)",
                        border: "1px solid var(--border-subtle)",
                        color: "var(--accent-amber)",
                      }}
                    >
                      @{agent.id}
                    </span>
                  </div>
                  {agent.description ? (
                    <div className="text-[12.5px]" style={{ color: "var(--fg-muted)" }}>
                      {agent.description}
                    </div>
                  ) : null}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopy(agent.id)}
                    className="tui-btn tui-btn-secondary !h-[28px] !text-[12px]"
                  >
                    {copiedId === agent.id ? "copied" : "copy @id"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onInsertAgent(`@${agent.id} `)}
                    className="tui-btn tui-btn-primary !h-[28px] !text-[12px]"
                  >
                    Inserir no composer
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
