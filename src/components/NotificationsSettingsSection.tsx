import { useState } from "react";
import type { ErrorPayload, NotificationPreferences } from "../lib/ipc";
import { normalizeUnknownError } from "../lib/errors";

const THRESHOLD_PRESETS: Array<{ label: string; ms: number }> = [
  { label: "Sempre", ms: 0 },
  { label: "5s", ms: 5_000 },
  { label: "15s", ms: 15_000 },
  { label: "30s", ms: 30_000 },
  { label: "60s", ms: 60_000 },
  { label: "2m", ms: 120_000 },
];

interface NotificationsSettingsSectionProps {
  preferences: NotificationPreferences | null;
  saving: boolean;
  onUpdate: (next: NotificationPreferences) => Promise<void>;
  onSendTest: () => Promise<void>;
}

function ToggleChip({
  checked,
  disabled,
  label,
  onClick,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="px-2 py-0.5 rounded-[2px] text-[11.5px] font-semibold cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 shrink-0"
      style={{
        backgroundColor: checked ? "var(--accent-amber-tint)" : "var(--bg-canvas)",
        border: `1px solid ${checked ? "var(--accent-amber)" : "var(--border-default)"}`,
        color: checked ? "var(--accent-amber)" : "var(--fg-muted)",
        fontFamily: "var(--font-tui)",
      }}
    >
      {checked ? "[ON]" : "[OFF]"}
    </button>
  );
}

export function NotificationsSettingsSection({
  preferences,
  saving,
  onUpdate,
  onSendTest,
}: NotificationsSettingsSectionProps) {
  const [testing, setTesting] = useState(false);
  const [testSent, setTestSent] = useState(false);
  const [localError, setLocalError] = useState<ErrorPayload | null>(null);

  const prefs: NotificationPreferences = preferences ?? {
    enabled: true,
    notifyOnPermission: true,
    notifyOnLongTurn: true,
    longTurnThresholdMs: 0,
  };

  const applyChange = async (patch: Partial<NotificationPreferences>) => {
    setLocalError(null);
    try {
      await onUpdate({ ...prefs, ...patch });
    } catch (err) {
      setLocalError(normalizeUnknownError(err));
    }
  };

  const handleTest = async () => {
    setLocalError(null);
    setTesting(true);
    setTestSent(false);
    try {
      await onSendTest();
      setTestSent(true);
      setTimeout(() => setTestSent(false), 2600);
    } catch (err) {
      setLocalError(normalizeUnknownError(err));
    } finally {
      setTesting(false);
    }
  };

  const subDisabled = !prefs.enabled || saving;
  const thresholdDisabled = subDisabled || !prefs.notifyOnLongTurn;

  return (
    <section
      className="p-4 rounded-[3px] space-y-3"
      style={{
        backgroundColor: "var(--bg-elevated)",
        border: "1px solid var(--border-default)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="m-0 text-[13.5px] font-semibold">Notificacoes (Windows)</h2>
          <div className="text-[12px]" style={{ color: "var(--fg-muted)" }}>
            Toast nativo apenas quando a janela estiver em segundo plano
          </div>
        </div>
        <div className="flex items-center gap-2">
          {testSent ? (
            <span className="text-[11.5px]" style={{ color: "var(--status-success)" }}>
              Toast enviado
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => void handleTest()}
            disabled={testing}
            className="tui-btn tui-btn-secondary !h-[26px] !text-[12px]"
          >
            {testing ? "Enviando..." : "Testar notificacao"}
          </button>
        </div>
      </div>

      {localError ? (
        <div
          className="px-3 py-2 rounded-[2px] text-[12px]"
          style={{
            backgroundColor: "var(--status-danger-tint)",
            border: "1px solid var(--status-danger)",
            color: "var(--diff-del-fg)",
          }}
          role="alert"
        >
          {localError.code}: {localError.message}
        </div>
      ) : null}

      <div
        className="rounded-[2px] divide-y"
        style={{
          backgroundColor: "var(--bg-canvas)",
          border: "1px solid var(--border-subtle)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Master toggle */}
        <div className="px-3 py-2.5 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[12.5px] font-medium" style={{ color: "var(--fg-primary)" }}>
              Ativar notificacoes nativas
            </div>
            <div className="text-[11.5px]" style={{ color: "var(--fg-muted)" }}>
              Desativa todos os alertas do sistema quando desligado
            </div>
          </div>
          <ToggleChip
            checked={prefs.enabled}
            disabled={saving}
            label="Ativar notificacoes nativas"
            onClick={() => void applyChange({ enabled: !prefs.enabled })}
          />
        </div>

        {/* Permission toggle */}
        <div
          className="px-3 py-2.5 flex items-center justify-between gap-4"
          style={{
            borderColor: "var(--border-subtle)",
            opacity: prefs.enabled ? 1 : 0.5,
          }}
        >
          <div className="min-w-0">
            <div className="text-[12.5px]" style={{ color: "var(--fg-secondary)" }}>
              Aguardando aprovacao (Allow/Deny)
            </div>
            <div className="text-[11.5px]" style={{ color: "var(--fg-subtle)" }}>
              Notifica imediatamente quando uma ferramenta pedir confirmacao humana
            </div>
          </div>
          <ToggleChip
            checked={prefs.notifyOnPermission}
            disabled={subDisabled}
            label="Notificar ao aguardar aprovacao"
            onClick={() =>
              void applyChange({ notifyOnPermission: !prefs.notifyOnPermission })
            }
          />
        </div>

        {/* Long turn toggle + preset threshold */}
        <div
          className="px-3 py-2.5 space-y-2.5"
          style={{
            borderColor: "var(--border-subtle)",
            opacity: prefs.enabled ? 1 : 0.5,
          }}
        >
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[12.5px]" style={{ color: "var(--fg-secondary)" }}>
                Tarefa concluida (aguardando proximo prompt)
              </div>
              <div className="text-[11.5px]" style={{ color: "var(--fg-subtle)" }}>
                Notifica quando a IA terminar de responder (sucesso ou erro). Use Sempre ou defina um tempo minimo.
              </div>
            </div>
            <ToggleChip
              checked={prefs.notifyOnLongTurn}
              disabled={subDisabled}
              label="Notificar ao concluir turno longo"
              onClick={() =>
                void applyChange({ notifyOnLongTurn: !prefs.notifyOnLongTurn })
              }
            />
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-2 pt-1.5"
            style={{
              borderTop: "1px solid var(--border-subtle)",
              opacity: prefs.notifyOnLongTurn ? 1 : 0.5,
            }}
          >
            <span className="text-[11.5px]" style={{ color: "var(--fg-muted)" }}>
              TEMPO MINIMO DO TURNO
            </span>
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Tempo minimo do turno longo">
              {THRESHOLD_PRESETS.map((preset) => {
                const active = prefs.longTurnThresholdMs === preset.ms;
                return (
                  <button
                    key={preset.ms}
                    type="button"
                    disabled={thresholdDisabled}
                    aria-pressed={active}
                    onClick={() =>
                      void applyChange({ longTurnThresholdMs: preset.ms })
                    }
                    className="px-2 py-0.5 rounded-[2px] text-[11.5px] cursor-pointer disabled:cursor-not-allowed"
                    style={{
                      backgroundColor: active
                        ? "var(--accent-amber)"
                        : "var(--bg-input)",
                      color: active ? "var(--fg-inverse)" : "var(--fg-secondary)",
                      border: `1px solid ${active ? "var(--accent-amber)" : "var(--border-default)"}`,
                      fontFamily: "var(--font-tui)",
                      fontWeight: active ? 600 : 400,
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
