import { useState, type FormEvent } from "react";
import type {
  AgyHealthStatus,
  ModelOption,
  NotificationPreferences,
  UpdateStatus,
} from "../lib/ipc";
import { APP_VERSION, isTauriRuntime, pickBinaryDialog } from "../lib/desktop";
import { CliSettingsSection } from "./CliSettingsSection";
import { NotificationsSettingsSection } from "./NotificationsSettingsSection";
import { PermissionSandboxSection } from "./PermissionSandboxSection";

interface SettingsPanelProps {
  health: AgyHealthStatus | null;
  models: ModelOption[];
  workspacePath?: string | null;
  binaryOverride: string;
  checkingHealth: boolean;
  updateStatus: UpdateStatus | null;
  checkingUpdate: boolean;
  installingUpdate: boolean;
  notificationPrefs: NotificationPreferences | null;
  savingNotificationPrefs: boolean;
  onClose: () => void;
  onSaveBinaryPath: (path: string) => void;
  onRecheckHealth: () => void;
  onCheckUpdate: () => void;
  onInstallUpdate: () => void;
  onUpdateNotificationPrefs: (next: NotificationPreferences) => Promise<void>;
}

const SHORTCUTS = [
  ["Ctrl+K", "Abrir / fechar Command Palette"],
  ["Ctrl+P", "Quick Open: buscar e abrir arquivo do workspace"],
  ["Ctrl+B", "Recolher / expandir sidebar"],
  ["Ctrl+N", "Iniciar nova sessao no workspace ativo"],
  ["Ctrl+\\", "Dividir painel (1x1 -> 2x1 -> 3x1 -> 2x2)"],
  ["Ctrl+1..4", "Focar painel 1 a 4 no grid multi-painel"],
  ["Ctrl+Shift+W", "Fechar painel ativo no grid multi-painel"],
  ["Ctrl+J", "Abrir / fechar painel de diagnostico stderr"],
  ["Shift+Tab", "Alternar modo de execucao (default / accept-edits / plan / auto)"],
  ["Enter / Ctrl+Enter", "Enviar prompt ou steering message"],
  ["Shift+Enter", "Inserir quebra de linha no composer"],
  ["Y / N", "Aprovar (allow_once) ou negar (deny) permissao pendente"],
  ["Esc", "Cancelar turno ativo ou fechar overlay"],
];

export function SettingsPanel({
  health,
  models,
  workspacePath = null,
  binaryOverride,
  checkingHealth,
  updateStatus,
  checkingUpdate,
  installingUpdate,
  notificationPrefs,
  savingNotificationPrefs,
  onClose,
  onSaveBinaryPath,
  onRecheckHealth,
  onCheckUpdate,
  onInstallUpdate,
  onUpdateNotificationPrefs,
}: SettingsPanelProps) {
  const [pathValue, setPathValue] = useState(binaryOverride);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSaveBinaryPath(pathValue);
  };

  const handleBrowse = async () => {
    const picked = await pickBinaryDialog("Selecionar executavel agy");
    if (picked) {
      setPathValue(picked);
      onSaveBinaryPath(picked);
    }
  };

  return (
    <div
      className="tui-scroll flex-1 overflow-y-auto px-6 py-5 min-h-0"
      style={{ backgroundColor: "var(--bg-canvas)" }}
    >
      <div className="mx-auto max-w-[960px] space-y-6">
        <header
          className="pb-3 flex items-center justify-between gap-4"
          style={{ borderBottom: "1px solid var(--border-default)" }}
        >
          <div>
            <h1 className="m-0 text-[15px] font-semibold">Settings · Gemini Code</h1>
            <div className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
              Preferencias locais (SQLite), binario oficial agy e atualizacoes
            </div>
          </div>
          <button type="button" onClick={onClose} className="tui-btn tui-btn-secondary">
            <span>Voltar</span>
            <span className="tui-kbd">Esc</span>
          </button>
        </header>

        {/* Section 1: agy Binary & Health */}
        <section
          className="p-4 rounded-[3px] space-y-3"
          style={{
            backgroundColor: "var(--bg-elevated)",
            border: "1px solid var(--border-default)",
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="m-0 text-[13.5px] font-semibold">CLI oficial agy</h2>
            <button
              type="button"
              onClick={onRecheckHealth}
              disabled={checkingHealth}
              className="tui-btn tui-btn-secondary !h-[26px] !text-[12px]"
            >
              {checkingHealth ? "Verificando..." : "Re-check health"}
            </button>
          </div>

          <div
            className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-2.5 rounded-[2px] text-[12px]"
            style={{
              backgroundColor: "var(--bg-canvas)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <div>
              <div style={{ color: "var(--fg-subtle)" }}>VERSAO</div>
              <div>{health?.version ?? "desconhecida"}</div>
            </div>
            <div>
              <div style={{ color: "var(--fg-subtle)" }}>PROTOCOLO ACP</div>
              <div
                style={{
                  color: health?.acpSupported
                    ? "var(--status-success)"
                    : "var(--status-danger)",
                }}
              >
                {health?.acpSupported ? "suportado" : "indisponivel"}
              </div>
            </div>
            <div>
              <div style={{ color: "var(--fg-subtle)" }}>AUTENTICACAO</div>
              <div
                style={{
                  color: health?.authenticated
                    ? "var(--status-success)"
                    : "var(--accent-amber)",
                }}
              >
                {health?.authenticated ? "valida no keyring" : "pendente"}
              </div>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-2">
            <label
              htmlFor="settings-binary-path"
              className="block text-[12px]"
              style={{ color: "var(--fg-muted)" }}
            >
              Caminho customizado do binario (vazio = detectar via PATH):
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="settings-binary-path"
                type="text"
                value={pathValue}
                onChange={(e) => setPathValue(e.target.value)}
                placeholder={health?.binaryPath ?? "agy"}
                className="tui-field flex-1 h-[30px] px-2.5 min-w-[240px]"
              />
              {isTauriRuntime() ? (
                <button
                  type="button"
                  onClick={() => void handleBrowse()}
                  className="tui-btn tui-btn-secondary"
                >
                  Select binary...
                </button>
              ) : null}
              <button type="submit" className="tui-btn tui-btn-primary">
                Salvar caminho
              </button>
            </div>
          </form>
        </section>

        {/* Section 2: In-App Updater */}
        <section
          className="p-4 rounded-[3px] space-y-3"
          style={{
            backgroundColor: "var(--bg-elevated)",
            border: "1px solid var(--border-default)",
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="m-0 text-[13.5px] font-semibold">Atualizacoes (GitHub Releases)</h2>
              <div className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
                Versao instalada: v{updateStatus?.currentVersion ?? APP_VERSION}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onCheckUpdate}
                disabled={checkingUpdate}
                className="tui-btn tui-btn-secondary !h-[28px] !text-[12px]"
              >
                {checkingUpdate ? "Checando..." : "Check for updates"}
              </button>
              {updateStatus?.available ? (
                <button
                  type="button"
                  onClick={onInstallUpdate}
                  disabled={installingUpdate}
                  className="tui-btn tui-btn-primary !h-[28px] !text-[12px]"
                >
                  {installingUpdate
                    ? "Instalando..."
                    : `Install v${updateStatus.latestVersion}`}
                </button>
              ) : null}
            </div>
          </div>

          {updateStatus?.available ? (
            <div
              className="p-3 rounded-[2px] text-[12.5px] space-y-1"
              style={{
                backgroundColor: "var(--status-info-tint)",
                border: "1px solid var(--status-info)",
              }}
            >
              <div className="font-semibold" style={{ color: "var(--status-info)" }}>
                Nova versao disponivel: v{updateStatus.latestVersion}
              </div>
              {updateStatus.releaseNotes ? (
                <div className="whitespace-pre-wrap" style={{ color: "var(--fg-secondary)" }}>
                  {updateStatus.releaseNotes}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
              Nenhuma atualizacao pendente no canal estavel.
            </div>
          )}
        </section>

        {/* Section 3: Native Windows Notifications */}
        <NotificationsSettingsSection
          preferences={notificationPrefs}
          saving={savingNotificationPrefs}
          onUpdate={onUpdateNotificationPrefs}
        />

        {/* Section 4: CLI Settings (~/.gemini/antigravity-cli/settings.json) */}
        <CliSettingsSection models={models} />

        {/* Section 5: Permissions & Sandbox (Global + Workspace) */}
        <PermissionSandboxSection workspacePath={workspacePath} />

        {/* Section 4: Keyboard Shortcuts */}
        <section
          className="p-4 rounded-[3px] space-y-2.5"
          style={{
            backgroundColor: "var(--bg-elevated)",
            border: "1px solid var(--border-default)",
          }}
        >
          <h2 className="m-0 text-[13.5px] font-semibold">Atalhos de teclado</h2>
          <div className="divide-y" style={{ borderColor: "var(--border-subtle)" }}>
            {SHORTCUTS.map(([keys, desc]) => (
              <div
                key={keys}
                className="py-1.5 flex items-center justify-between gap-4 text-[12.5px]"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <span style={{ color: "var(--fg-secondary)" }}>{desc}</span>
                <span className="tui-kbd shrink-0">{keys}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
