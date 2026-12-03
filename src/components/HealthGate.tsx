import { useState, type FormEvent } from "react";
import type { AgyHealthStatus, ErrorPayload } from "../lib/ipc";
import { describeError } from "../lib/errors";
import { copyToClipboard, isTauriRuntime, pickBinaryDialog } from "../lib/desktop";

interface HealthGateProps {
  health: AgyHealthStatus | null;
  checking: boolean;
  binaryOverride: string;
  globalError: ErrorPayload | null;
  onRecheck: () => void;
  onSaveBinaryPath: (path: string) => void;
}

export function HealthGate({
  health,
  checking,
  binaryOverride,
  globalError,
  onRecheck,
  onSaveBinaryPath,
}: HealthGateProps) {
  const [pathInput, setPathInput] = useState(binaryOverride);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const activeErrorCode = health?.errorCode ?? globalError?.code ?? null;
  const presentation = activeErrorCode
    ? describeError({
        code: activeErrorCode,
        message: health?.errorMessage ?? globalError?.message ?? "",
        details: globalError?.details ?? null,
      })
    : null;

  const handleBrowse = async () => {
    const picked = await pickBinaryDialog("Selecionar executavel agy");
    if (picked) {
      setPathInput(picked);
      onSaveBinaryPath(picked);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSaveBinaryPath(pathInput);
  };

  const handleCopyCommand = async (cmd: string) => {
    const ok = await copyToClipboard(cmd);
    if (ok) {
      setCopiedCmd(cmd);
      setTimeout(() => setCopiedCmd(null), 1400);
    }
  };

  const foundOk = Boolean(health?.found);
  const acpOk = Boolean(health?.acpSupported);
  const authOk = Boolean(health?.authenticated);

  return (
    <div
      className="h-full w-full flex items-center justify-center p-6 overflow-y-auto tui-scroll"
      style={{ backgroundColor: "var(--bg-canvas)" }}
    >
      <section
        className="w-full max-w-[580px] rounded-[3px] overflow-hidden"
        style={{
          backgroundColor: "var(--bg-elevated)",
          border: "1px solid var(--border-default)",
        }}
        aria-labelledby="health-gate-title"
      >
        <header
          className="px-4 py-3 flex items-center justify-between"
          style={{
            backgroundColor: "var(--bg-composer-bar)",
            borderBottom: "1px solid var(--border-default)",
          }}
        >
          <div className="flex items-center gap-2.5">
            <span
              className="inline-block w-2 h-2"
              style={{ backgroundColor: "var(--accent-amber)" }}
            />
            <h1 id="health-gate-title" className="m-0 text-[15px] font-semibold">
              Gemini Code · Diagnostico do CLI agy
            </h1>
          </div>
          <span className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
            v0.1.0
          </span>
        </header>

        <div className="p-4 space-y-4">
          {/* CLI-style diagnostic checklist */}
          <div
            className="p-3 rounded-[3px] space-y-2 text-[13px]"
            style={{
              backgroundColor: "var(--bg-canvas)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="text-[11px] font-semibold shrink-0"
                  style={{
                    color: foundOk ? "var(--status-success)" : "var(--status-danger)",
                  }}
                >
                  {foundOk ? "[OK] " : "[ERR]"}
                </span>
                <span>Binario oficial agy</span>
              </div>
              <span
                className="text-[12px] truncate"
                style={{ color: "var(--fg-muted)" }}
                title={health?.binaryPath ?? undefined}
              >
                {health?.binaryPath ?? "nao encontrado"}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="text-[11px] font-semibold shrink-0"
                  style={{
                    color: acpOk ? "var(--status-success)" : "var(--status-danger)",
                  }}
                >
                  {acpOk ? "[OK] " : "[ERR]"}
                </span>
                <span>Suporte a agy acp (JSON-RPC)</span>
              </div>
              <span className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
                {health?.version ? `v${health.version}` : "indisponivel"}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="text-[11px] font-semibold shrink-0"
                  style={{
                    color: authOk ? "var(--status-success)" : "var(--accent-amber)",
                  }}
                >
                  {authOk ? "[OK] " : "[AUTH]"}
                </span>
                <span>Autenticacao local (keyring do agy)</span>
              </div>
              <span className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
                {authOk ? "autenticado" : "pendente"}
              </span>
            </div>
          </div>

          {/* Active error details & recovery */}
          {presentation ? (
            <div
              className="p-3 rounded-[3px] space-y-1.5 text-[13px]"
              style={{
                backgroundColor: "var(--bg-composer-bar)",
                border: "1px solid var(--border-default)",
                borderLeft: `3px solid ${
                  activeErrorCode === "AGY_NOT_AUTHENTICATED"
                    ? "var(--accent-amber)"
                    : "var(--status-danger)"
                }`,
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{presentation.title}</span>
                <span className="text-[11px]" style={{ color: "var(--fg-muted)" }}>
                  {presentation.code}
                </span>
              </div>
              <p className="m-0 text-[12.5px]" style={{ color: "var(--fg-secondary)" }}>
                {presentation.description}
              </p>
              <p className="m-0 text-[12px]" style={{ color: "var(--fg-muted)" }}>
                {presentation.recoveryHint}
              </p>
            </div>
          ) : null}

          {/* Copyable CLI commands for auth or update */}
          {activeErrorCode === "AGY_NOT_AUTHENTICATED" ? (
            <div className="space-y-2">
              <div className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
                Execute um dos comandos abaixo no terminal e clique em Re-check:
              </div>
              <div className="flex flex-wrap gap-2">
                {["agy acp --login", "agy"].map((cmd) => (
                  <button
                    key={cmd}
                    type="button"
                    onClick={() => void handleCopyCommand(cmd)}
                    className="tui-btn tui-btn-secondary !text-[12px]"
                  >
                    <span>$ {cmd}</span>
                    <span className="text-[11px]" style={{ color: "var(--fg-muted)" }}>
                      {copiedCmd === cmd ? "copiado" : "copiar"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {activeErrorCode === "AGY_VERSION_UNSUPPORTED" ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyCommand("agy update")}
                className="tui-btn tui-btn-secondary !text-[12px]"
              >
                <span>$ agy update</span>
                <span className="text-[11px]" style={{ color: "var(--fg-muted)" }}>
                  {copiedCmd === "agy update" ? "copiado" : "copiar"}
                </span>
              </button>
            </div>
          ) : null}

          {/* Custom binary path form */}
          <form onSubmit={handleSubmit} className="space-y-2">
            <label
              htmlFor="agy-binary-override"
              className="block text-[12px]"
              style={{ color: "var(--fg-muted)" }}
            >
              Caminho customizado do binario agy (opcional, salvo no SQLite local):
            </label>
            <div className="flex items-center gap-2">
              <input
                id="agy-binary-override"
                type="text"
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                placeholder="C:\Users\...\agy.exe (deixe vazio para usar PATH)"
                className="tui-field flex-1 h-[30px] px-2.5 min-w-0"
              />
              {isTauriRuntime() ? (
                <button
                  type="button"
                  onClick={() => void handleBrowse()}
                  className="tui-btn tui-btn-secondary shrink-0"
                >
                  Select binary...
                </button>
              ) : null}
              <button
                type="submit"
                disabled={checking}
                className="tui-btn tui-btn-secondary shrink-0"
              >
                Salvar
              </button>
            </div>
          </form>
        </div>

        <footer
          className="px-4 py-3 flex items-center justify-between gap-3"
          style={{
            backgroundColor: "var(--bg-composer-bar)",
            borderTop: "1px solid var(--border-default)",
          }}
        >
          <span className="text-[11.5px]" style={{ color: "var(--fg-muted)" }}>
            Toda autenticacao permanece exclusiva no CLI oficial agy.
          </span>
          <button
            type="button"
            onClick={onRecheck}
            disabled={checking}
            className="tui-btn tui-btn-primary"
          >
            {checking ? "Verificando..." : "Re-check health"}
          </button>
        </footer>
      </section>
    </div>
  );
}
