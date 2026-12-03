import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  EFFORT_LEVELS,
  EXECUTION_MODES,
  readCliSettings,
  updateCliSettings,
  type CliSettingsDocument,
  type ErrorPayload,
} from "../lib/ipc";
import { describeError, normalizeUnknownError } from "../lib/errors";

const MANAGED_KEYS = new Set(["defaultModel", "defaultEffort", "defaultMode", "autoCompact"]);

export function CliSettingsSection() {
  const [doc, setDoc] = useState<CliSettingsDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Structured common fields
  const [defaultModel, setDefaultModel] = useState("");
  const [defaultEffort, setDefaultEffort] = useState("");
  const [defaultMode, setDefaultMode] = useState("");
  const [autoCompact, setAutoCompact] = useState<boolean>(false);

  // Partial JSON patch editor
  const [patchText, setPatchText] = useState("{\n  \n}");
  const [showPreserved, setShowPreserved] = useState(false);

  const hydrate = useCallback((loaded: CliSettingsDocument) => {
    setDoc(loaded);
    const s = loaded.settings;
    setDefaultModel(typeof s.defaultModel === "string" ? s.defaultModel : "");
    setDefaultEffort(typeof s.defaultEffort === "string" ? s.defaultEffort : "");
    setDefaultMode(typeof s.defaultMode === "string" ? s.defaultMode : "");
    setAutoCompact(typeof s.autoCompact === "boolean" ? s.autoCompact : false);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const loaded = await readCliSettings();
      hydrate(loaded);
    } catch (err) {
      setError(normalizeUnknownError(err));
    } finally {
      setLoading(false);
    }
  }, [hydrate]);

  useEffect(() => {
    void load();
  }, [load]);

  const preservedSettings = useMemo(() => {
    if (!doc) return {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(doc.settings)) {
      if (!MANAGED_KEYS.has(k)) {
        out[k] = v;
      }
    }
    return out;
  }, [doc]);

  const preservedKeys = Object.keys(preservedSettings);

  const parsedPatch = useMemo(() => {
    const trimmed = patchText.trim();
    if (!trimmed) return { ok: true as const, value: null };
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return {
          ok: false as const,
          error: "O patch precisa ser um objeto JSON (ex: { \"chave\": \"valor\" }).",
        };
      }
      return { ok: true as const, value: parsed as Record<string, unknown> };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "JSON invalido",
      };
    }
  }, [patchText]);

  const handleSaveStructured = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const patch: Record<string, unknown> = { autoCompact };
      if (defaultModel.trim()) patch.defaultModel = defaultModel.trim();
      if (defaultEffort.trim()) patch.defaultEffort = defaultEffort.trim();
      if (defaultMode.trim()) patch.defaultMode = defaultMode.trim();

      const updated = await updateCliSettings(patch);
      hydrate(updated);
      setSavedNotice("Preferencias gravadas atomicamente (chaves desconhecidas preservadas).");
    } catch (err) {
      setError(normalizeUnknownError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleApplyJsonPatch = async () => {
    if (!parsedPatch.ok || !parsedPatch.value || Object.keys(parsedPatch.value).length === 0) {
      return;
    }
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const updated = await updateCliSettings(parsedPatch.value);
      hydrate(updated);
      setPatchText("{\n  \n}");
      setSavedNotice("Patch JSON aplicado com merge parcial.");
    } catch (err) {
      setError(normalizeUnknownError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className="p-4 rounded-[3px] space-y-4"
      style={{
        backgroundColor: "var(--bg-elevated)",
        border: "1px solid var(--border-default)",
      }}
      aria-labelledby="cli-settings-heading"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 id="cli-settings-heading" className="m-0 text-[13.5px] font-semibold">
              CLI Settings (agy)
            </h2>
            {doc ? (
              <span
                className="text-[11px] font-semibold"
                style={{
                  color: doc.exists ? "var(--status-success)" : "var(--accent-amber)",
                }}
              >
                {doc.exists ? "[EXISTS]" : "[NOVO]"}
              </span>
            ) : null}
          </div>
          <div
            className="tui-literal-code text-[11.5px] truncate"
            style={{ color: "var(--fg-muted)" }}
            title={doc?.path}
          >
            {doc?.path ?? "~/.gemini/antigravity-cli/settings.json"}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="tui-btn tui-btn-secondary !h-[26px] !text-[12px] shrink-0"
        >
          {loading ? "Lendo..." : "Reload"}
        </button>
      </div>

      {error ? (
        <div
          className="p-2.5 rounded-[3px] text-[12px]"
          style={{
            backgroundColor: "#261A1A",
            border: "1px solid #5C2E2E",
            borderLeft: "3px solid var(--status-danger)",
            color: "var(--fg-secondary)",
          }}
          role="alert"
        >
          <strong>{describeError(error).title}:</strong> {error.message}
        </div>
      ) : null}

      {savedNotice ? (
        <div
          className="p-2.5 rounded-[3px] text-[12px]"
          style={{
            backgroundColor: "var(--status-success-tint)",
            border: "1px solid var(--border-default)",
            borderLeft: "3px solid var(--status-success)",
            color: "var(--diff-add-fg)",
          }}
          role="status"
        >
          {savedNotice}
        </div>
      ) : null}

      {/* Structured common fields */}
      <form onSubmit={(e) => void handleSaveStructured(e)} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label className="space-y-1 text-[12px]" style={{ color: "var(--fg-muted)" }}>
            <span>defaultModel</span>
            <input
              type="text"
              value={defaultModel}
              onChange={(e) => setDefaultModel(e.target.value)}
              placeholder="gemini-2.5-pro"
              className="tui-field w-full h-[30px] px-2.5"
            />
          </label>

          <label className="space-y-1 text-[12px]" style={{ color: "var(--fg-muted)" }}>
            <span>defaultEffort</span>
            <select
              value={defaultEffort}
              onChange={(e) => setDefaultEffort(e.target.value)}
              className="tui-field w-full h-[30px] px-2"
            >
              <option value="">(padrao do agy)</option>
              {EFFORT_LEVELS.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {lvl}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-[12px]" style={{ color: "var(--fg-muted)" }}>
            <span>defaultMode</span>
            <select
              value={defaultMode}
              onChange={(e) => setDefaultMode(e.target.value)}
              className="tui-field w-full h-[30px] px-2"
            >
              <option value="">(padrao do agy)</option>
              {EXECUTION_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label
            className="inline-flex items-center gap-2 text-[12.5px] cursor-pointer"
            style={{ color: "var(--fg-secondary)" }}
          >
            <input
              type="checkbox"
              checked={autoCompact}
              onChange={(e) => setAutoCompact(e.target.checked)}
            />
            <span>autoCompact</span>
          </label>

          <button
            type="submit"
            disabled={saving || loading}
            className="tui-btn tui-btn-primary !h-[28px] !text-[12px]"
          >
            {saving ? "Salvando..." : "Salvar campos"}
          </button>
        </div>
      </form>

      {/* Validated Partial JSON Patch Editor */}
      <div
        className="pt-3 space-y-2"
        style={{ borderTop: "1px solid var(--border-subtle)" }}
      >
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span style={{ color: "var(--fg-muted)" }}>
            Patch JSON parcial (merge seguro sem apagar chaves existentes):
          </span>
          <button
            type="button"
            disabled={
              saving ||
              !parsedPatch.ok ||
              !parsedPatch.value ||
              Object.keys(parsedPatch.value).length === 0
            }
            onClick={() => void handleApplyJsonPatch()}
            className="tui-btn tui-btn-secondary !h-[26px] !text-[12px]"
          >
            Aplicar patch
          </button>
        </div>

        <textarea
          value={patchText}
          onChange={(e) => setPatchText(e.target.value)}
          rows={4}
          spellCheck={false}
          aria-label="Patch JSON parcial para settings.json"
          className="tui-field tui-literal-code tui-scroll w-full p-2.5 text-[12.5px] leading-[1.5]"
        />

        {!parsedPatch.ok ? (
          <div className="text-[11.5px]" style={{ color: "var(--status-danger)" }}>
            JSON invalido: {parsedPatch.error}
          </div>
        ) : null}
      </div>

      {/* Preserved Unknown Keys (Read-Only Inspector) */}
      <div
        className="pt-3 space-y-2"
        style={{ borderTop: "1px solid var(--border-subtle)" }}
      >
        <button
          type="button"
          onClick={() => setShowPreserved((v) => !v)}
          className="bg-transparent border-0 p-0 text-[12px] cursor-pointer"
          style={{ color: "var(--fg-muted)", fontFamily: "var(--font-tui)" }}
          aria-expanded={showPreserved}
        >
          {showPreserved ? "[-]" : "[+]"} Chaves preservadas em modo leitura ({preservedKeys.length}
          {preservedKeys.length > 0 ? `: ${preservedKeys.join(", ")}` : ""})
        </button>

        {showPreserved ? (
          <pre
            className="tui-literal-code tui-scroll m-0 p-3 rounded-[2px] text-[12px] overflow-x-auto max-h-[220px]"
            style={{
              backgroundColor: "var(--bg-canvas)",
              border: "1px solid var(--border-subtle)",
              color: "var(--fg-secondary)",
            }}
          >
            {preservedKeys.length > 0
              ? JSON.stringify(preservedSettings, null, 2)
              : "{}"}
          </pre>
        ) : null}
      </div>
    </section>
  );
}
