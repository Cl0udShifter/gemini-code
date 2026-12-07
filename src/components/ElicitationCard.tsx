import { useMemo, useState } from "react";
import type {
  ElicitationAction,
  ElicitationField,
  ElicitationRequest,
} from "../lib/ipc";

interface ElicitationCardProps {
  request: ElicitationRequest;
  action: ElicitationAction | null;
  answers: Record<string, unknown> | null;
  submitting: boolean;
  onRespond: (
    action: ElicitationAction,
    content?: Record<string, unknown> | null
  ) => void;
}

function buildInitialValues(fields: ElicitationField[]): Record<string, unknown> {
  const initial: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.defaultValue !== undefined && field.defaultValue !== null) {
      initial[field.name] = field.defaultValue;
    } else if (field.kind === "multi_select") {
      initial[field.name] = [];
    }
  }
  return initial;
}

function isFieldSatisfied(
  field: ElicitationField,
  values: Record<string, unknown>,
  otherValues: Record<string, string>
): boolean {
  if (!field.required) return true;
  const val = values[field.name];
  const otherText = field.otherFieldName
    ? (otherValues[field.otherFieldName] ?? "").trim()
    : "";

  if (field.kind === "single_select") {
    return (typeof val === "string" && val.trim().length > 0) || otherText.length > 0;
  }
  if (field.kind === "multi_select") {
    return (Array.isArray(val) && val.length > 0) || otherText.length > 0;
  }
  if (field.kind === "boolean") {
    return typeof val === "boolean";
  }
  if (field.kind === "number") {
    return typeof val === "number" && !Number.isNaN(val);
  }
  return typeof val === "string" && val.trim().length > 0;
}

function formatAnswerSummary(
  field: ElicitationField,
  answers: Record<string, unknown> | null
): string | null {
  if (!answers) return null;
  const val = answers[field.name];
  const otherRaw = field.otherFieldName ? answers[field.otherFieldName] : null;
  const otherText = typeof otherRaw === "string" ? otherRaw.trim() : "";

  const optionLabel = (rawValue: string): string => {
    const found = field.options.find((opt) => opt.value === rawValue);
    return found ? found.label : rawValue;
  };

  if (field.kind === "single_select") {
    const parts: string[] = [];
    if (typeof val === "string" && val.trim()) {
      parts.push(optionLabel(val));
    }
    if (otherText) {
      parts.push(otherText);
    }
    return parts.length > 0 ? parts.join(" · ") : null;
  }

  if (field.kind === "multi_select") {
    const parts: string[] = [];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === "string" && item.trim()) {
          parts.push(optionLabel(item));
        }
      }
    }
    if (otherText) {
      parts.push(otherText);
    }
    return parts.length > 0 ? parts.join(", ") : null;
  }

  if (field.kind === "boolean") {
    if (typeof val === "boolean") return val ? "Sim" : "Nao";
    return null;
  }

  if (field.kind === "number") {
    if (typeof val === "number") return String(val);
    return null;
  }

  if (typeof val === "string" && val.trim()) {
    return val.trim();
  }
  return null;
}

export function ElicitationCard({
  request,
  action,
  answers,
  submitting,
  onRespond,
}: ElicitationCardProps) {
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    buildInitialValues(request.fields)
  );
  const [otherValues, setOtherValues] = useState<Record<string, string>>({});

  const isResolved = action !== null;

  const canSubmit = useMemo(() => {
    if (isResolved || submitting) return false;
    return request.fields.every((field) =>
      isFieldSatisfied(field, values, otherValues)
    );
  }, [isResolved, otherValues, request.fields, submitting, values]);

  const accentColor =
    action === "accept"
      ? "var(--status-success)"
      : action === "decline"
        ? "var(--status-danger)"
        : action === "cancel"
          ? "var(--fg-subtle)"
          : "var(--status-info)";

  const statusText =
    action === "accept"
      ? "Respondido"
      : action === "decline"
        ? "Recusado"
        : action === "cancel"
          ? "Cancelado"
          : "Aguardando resposta";

  const handleSubmitAccept = () => {
    if (!canSubmit) return;
    const payload: Record<string, unknown> = {};
    for (const field of request.fields) {
      const val = values[field.name];
      if (field.kind === "multi_select") {
        if (Array.isArray(val) && val.length > 0) {
          payload[field.name] = val;
        }
      } else if (field.kind === "text") {
        if (typeof val === "string" && val.trim()) {
          payload[field.name] = val.trim();
        }
      } else if (val !== undefined && val !== null && val !== "") {
        payload[field.name] = val;
      }

      if (field.otherFieldName) {
        const other = (otherValues[field.otherFieldName] ?? "").trim();
        if (other) {
          payload[field.otherFieldName] = other;
        }
      }
    }
    onRespond("accept", payload);
  };

  if (isResolved) {
    const resolvedItems =
      action === "accept"
        ? request.fields
            .map((field) => ({
              label: field.label,
              value: formatAnswerSummary(field, answers),
            }))
            .filter((row): row is { label: string; value: string } => Boolean(row.value))
        : [];

    return (
      <div
        className="py-3"
        style={{ borderBottom: "1px solid var(--border-subtle)" }}
        data-elicitation-card="resolved"
      >
        <div className="flex items-start gap-3">
          <span
            className="text-[11px] font-semibold tracking-[0.04em] shrink-0 w-[56px] pt-1"
            style={{ color: accentColor }}
          >
            ASK
          </span>
          <div
            className="flex-1 min-w-0 rounded-[3px] overflow-hidden"
            style={{
              backgroundColor: "var(--bg-elevated)",
              border: "1px solid var(--border-default)",
              borderLeft: `3px solid ${accentColor}`,
            }}
          >
            <div className="px-3.5 py-2 flex items-center justify-between gap-3 text-[12px]">
              <span
                className="truncate font-medium"
                style={{ color: "var(--fg-secondary)" }}
              >
                {request.message || "Pergunta interativa"}
              </span>
              <span
                className="text-[11px] font-semibold shrink-0"
                style={{ color: accentColor }}
              >
                {statusText}
              </span>
            </div>
            {resolvedItems.length > 0 ? (
              <div
                className="px-3.5 py-2 space-y-1 text-[12px]"
                style={{
                  backgroundColor: "var(--bg-canvas)",
                  borderTop: "1px solid var(--border-subtle)",
                }}
              >
                {resolvedItems.map((item, idx) => (
                  <div
                    key={`ans-${idx}`}
                    className="flex items-baseline justify-between gap-4"
                  >
                    <span style={{ color: "var(--fg-muted)" }}>{item.label}</span>
                    <span
                      className="font-medium text-right"
                      style={{ color: "var(--fg-primary)" }}
                    >
                      {item.value}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="py-3"
      style={{ borderBottom: "1px solid var(--border-subtle)" }}
      data-elicitation-card="pending"
      role="region"
      aria-label="Pergunta interativa do agy"
    >
      <div className="flex items-start gap-3">
        <span
          className="text-[11px] font-semibold tracking-[0.04em] shrink-0 w-[56px] pt-1"
          style={{ color: accentColor }}
        >
          ASK
        </span>

        <div
          className="flex-1 min-w-0 rounded-[3px] overflow-hidden"
          style={{
            backgroundColor: "var(--bg-elevated)",
            border: "1px solid var(--border-default)",
            borderLeft: `3px solid ${accentColor}`,
          }}
        >
          {/* Header */}
          <div
            className="px-3.5 py-2.5 flex items-center justify-between gap-3"
            style={{ borderBottom: "1px solid var(--border-subtle)" }}
          >
            <div
              className="text-[13px] font-semibold"
              style={{ color: "var(--fg-primary)" }}
            >
              {request.message || "Pergunta interativa"}
            </div>
            <span
              className="text-[11px] shrink-0"
              style={{ color: "var(--fg-subtle)" }}
            >
              req:{request.requestId}
            </span>
          </div>

          {/* Fields */}
          <div
            className="px-3.5 py-3 space-y-4"
            style={{ backgroundColor: "var(--bg-canvas)" }}
          >
            {request.fields.map((field) => {
              const currentVal = values[field.name];
              const otherVal = field.otherFieldName
                ? (otherValues[field.otherFieldName] ?? "")
                : "";

              return (
                <div key={field.name} className="space-y-2">
                  <div>
                    <div
                      className="text-[13px] font-medium"
                      style={{ color: "var(--fg-primary)" }}
                    >
                      {field.label}
                      {field.required ? (
                        <span
                          className="ml-1"
                          style={{ color: "var(--accent-amber)" }}
                          aria-hidden="true"
                        >
                          *
                        </span>
                      ) : null}
                    </div>
                    {field.description ? (
                      <div
                        className="text-[12px] mt-0.5"
                        style={{ color: "var(--fg-muted)" }}
                      >
                        {field.description}
                      </div>
                    ) : null}
                  </div>

                  {field.kind === "single_select" ? (
                    <div className="space-y-1.5" role="radiogroup" aria-label={field.label}>
                      {field.options.map((opt, idx) => {
                        const selected = currentVal === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            disabled={submitting}
                            onClick={() =>
                              setValues((prev) => ({ ...prev, [field.name]: opt.value }))
                            }
                            className="w-full text-left px-3 py-2 rounded-[3px] flex items-start gap-2.5 cursor-pointer transition-colors"
                            style={{
                              backgroundColor: selected
                                ? "var(--bg-input)"
                                : "var(--bg-elevated)",
                              border: `1px solid ${
                                selected ? "var(--accent-amber)" : "var(--border-default)"
                              }`,
                              color: selected
                                ? "var(--fg-primary)"
                                : "var(--fg-secondary)",
                              fontFamily: "var(--font-tui)",
                            }}
                          >
                            <span
                              className="text-[12px] font-semibold shrink-0 pt-px"
                              style={{
                                color: selected
                                  ? "var(--accent-amber)"
                                  : "var(--fg-subtle)",
                              }}
                            >
                              {selected ? "(*)" : "( )"}
                            </span>
                            <div className="flex-1 min-w-0">
                              <div className="text-[12.5px] font-medium">
                                {opt.label}
                              </div>
                              {opt.description ? (
                                <div
                                  className="text-[11.5px] mt-0.5"
                                  style={{ color: "var(--fg-muted)" }}
                                >
                                  {opt.description}
                                </div>
                              ) : null}
                            </div>
                            <span className="tui-kbd shrink-0">{idx + 1}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {field.kind === "multi_select" ? (
                    <div className="space-y-1.5" role="group" aria-label={field.label}>
                      {field.options.map((opt, idx) => {
                        const list = Array.isArray(currentVal)
                          ? (currentVal as string[])
                          : [];
                        const checked = list.includes(opt.value);
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            disabled={submitting}
                            onClick={() => {
                              setValues((prev) => {
                                const prevList = Array.isArray(prev[field.name])
                                  ? (prev[field.name] as string[])
                                  : [];
                                const nextList = prevList.includes(opt.value)
                                  ? prevList.filter((v) => v !== opt.value)
                                  : [...prevList, opt.value];
                                return { ...prev, [field.name]: nextList };
                              });
                            }}
                            className="w-full text-left px-3 py-2 rounded-[3px] flex items-start gap-2.5 cursor-pointer transition-colors"
                            style={{
                              backgroundColor: checked
                                ? "var(--bg-input)"
                                : "var(--bg-elevated)",
                              border: `1px solid ${
                                checked ? "var(--accent-amber)" : "var(--border-default)"
                              }`,
                              color: checked
                                ? "var(--fg-primary)"
                                : "var(--fg-secondary)",
                              fontFamily: "var(--font-tui)",
                            }}
                          >
                            <span
                              className="text-[12px] font-semibold shrink-0 pt-px"
                              style={{
                                color: checked
                                  ? "var(--accent-amber)"
                                  : "var(--fg-subtle)",
                              }}
                            >
                              {checked ? "[x]" : "[ ]"}
                            </span>
                            <div className="flex-1 min-w-0">
                              <div className="text-[12.5px] font-medium">
                                {opt.label}
                              </div>
                              {opt.description ? (
                                <div
                                  className="text-[11.5px] mt-0.5"
                                  style={{ color: "var(--fg-muted)" }}
                                >
                                  {opt.description}
                                </div>
                              ) : null}
                            </div>
                            <span className="tui-kbd shrink-0">{idx + 1}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {field.otherFieldName ? (
                    <div className="pt-1">
                      <input
                        type="text"
                        value={otherVal}
                        disabled={submitting}
                        onChange={(e) =>
                          setOtherValues((prev) => ({
                            ...prev,
                            [field.otherFieldName!]: e.target.value,
                          }))
                        }
                        placeholder={field.otherLabel || "Outra resposta..."}
                        aria-label={field.otherLabel || "Outra resposta"}
                        className="tui-field w-full h-[30px] px-2.5 text-[12.5px]"
                      />
                    </div>
                  ) : null}

                  {field.kind === "text" ? (
                    <input
                      type="text"
                      value={typeof currentVal === "string" ? currentVal : ""}
                      disabled={submitting}
                      onChange={(e) =>
                        setValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                      }
                      placeholder="Digite sua resposta..."
                      aria-label={field.label}
                      className="tui-field w-full h-[30px] px-2.5 text-[12.5px]"
                    />
                  ) : null}

                  {field.kind === "number" ? (
                    <input
                      type="number"
                      value={
                        typeof currentVal === "number" && !Number.isNaN(currentVal)
                          ? String(currentVal)
                          : ""
                      }
                      disabled={submitting}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setValues((prev) => ({
                          ...prev,
                          [field.name]: raw === "" ? undefined : Number(raw),
                        }));
                      }}
                      placeholder="Informe um numero..."
                      aria-label={field.label}
                      className="tui-field w-full h-[30px] px-2.5 text-[12.5px]"
                    />
                  ) : null}

                  {field.kind === "boolean" ? (
                    <div className="flex items-center gap-2" role="group" aria-label={field.label}>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() =>
                          setValues((prev) => ({ ...prev, [field.name]: true }))
                        }
                        className="tui-btn !h-[28px] !px-3 !text-[12px]"
                        style={{
                          backgroundColor:
                            currentVal === true
                              ? "var(--accent-amber-tint)"
                              : "var(--bg-elevated)",
                          border: `1px solid ${
                            currentVal === true
                              ? "var(--accent-amber)"
                              : "var(--border-default)"
                          }`,
                          color:
                            currentVal === true
                              ? "var(--accent-amber)"
                              : "var(--fg-secondary)",
                        }}
                      >
                        Sim
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() =>
                          setValues((prev) => ({ ...prev, [field.name]: false }))
                        }
                        className="tui-btn !h-[28px] !px-3 !text-[12px]"
                        style={{
                          backgroundColor:
                            currentVal === false
                              ? "var(--accent-amber-tint)"
                              : "var(--bg-elevated)",
                          border: `1px solid ${
                            currentVal === false
                              ? "var(--accent-amber)"
                              : "var(--border-default)"
                          }`,
                          color:
                            currentVal === false
                              ? "var(--accent-amber)"
                              : "var(--fg-secondary)",
                        }}
                      >
                        Nao
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {/* Footer actions */}
          <div
            className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2"
            style={{
              backgroundColor: "var(--bg-composer-bar)",
              borderTop: "1px solid var(--border-subtle)",
            }}
          >
            <span className="text-[11.5px]" style={{ color: "var(--fg-muted)" }}>
              {submitting
                ? "Enviando resposta ao agy..."
                : canSubmit
                  ? "Revise e clique em Enviar resposta."
                  : "Preencha os campos obrigatorios (*) para enviar."}
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => onRespond("cancel", null)}
                className="tui-btn tui-btn-ghost !h-[28px] !px-2.5 !text-[12px]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => onRespond("decline", null)}
                className="tui-btn tui-btn-secondary !h-[28px] !px-3 !text-[12px]"
              >
                Recusar
              </button>
              <button
                type="button"
                disabled={!canSubmit}
                onClick={handleSubmitAccept}
                className="tui-btn tui-btn-primary !h-[28px] !px-3 !text-[12px]"
              >
                Enviar resposta
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
