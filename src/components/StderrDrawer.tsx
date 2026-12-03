import { useEffect, useRef, useState } from "react";
import type { StderrEntry } from "../state/useAppController";
import { copyToClipboard } from "../lib/desktop";

interface StderrDrawerProps {
  open: boolean;
  lines: StderrEntry[];
  onClose: () => void;
  onClear: () => void;
}

function formatTime(epochMs: number): string {
  const date = new Date(epochMs);
  return date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function StderrDrawer({
  open,
  lines,
  onClose,
  onClear,
}: StderrDrawerProps) {
  const [height, setHeight] = useState(180);
  const [copied, setCopied] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickBottomRef = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !stickBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [lines, open]);

  if (!open) return null;

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickBottomRef.current = distanceFromBottom < 24;
  };

  const startResize = (startEvent: React.MouseEvent) => {
    startEvent.preventDefault();
    const startY = startEvent.clientY;
    const startH = height;

    const onMove = (e: MouseEvent) => {
      const next = Math.min(320, Math.max(120, startH + (startY - e.clientY)));
      setHeight(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleCopyAll = async () => {
    const text = lines
      .map((l) => `${formatTime(l.timestamp)} [${l.level}] ${l.line}`)
      .join("\n");
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <section
      aria-label="Diagnostico stderr do agy"
      className="tui-reveal shrink-0 flex flex-col"
      style={{
        height: `${height}px`,
        backgroundColor: "var(--bg-statusline)",
        borderTop: "1px solid var(--border-default)",
      }}
    >
      {/* Drag resize handle */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Redimensionar painel stderr"
        onMouseDown={startResize}
        className="h-1 cursor-ns-resize select-none shrink-0"
        style={{ backgroundColor: "transparent" }}
      />

      <header
        className="px-3.5 flex items-center justify-between gap-3 shrink-0 h-[28px] text-[11.5px]"
        style={{
          borderBottom: "1px solid var(--border-subtle)",
          color: "var(--fg-muted)",
        }}
      >
        <div className="flex items-center gap-2">
          <span className="font-semibold" style={{ color: "var(--fg-secondary)" }}>
            DIAGNOSTICS
          </span>
          <span>/</span>
          <span>agy stderr ({lines.length} linhas)</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopyAll()}
            disabled={lines.length === 0}
            className="tui-btn tui-btn-ghost !h-[22px] !px-2 !text-[11px]"
          >
            {copied ? "copied" : "copy"}
          </button>
          <button
            type="button"
            onClick={onClear}
            disabled={lines.length === 0}
            className="tui-btn tui-btn-ghost !h-[22px] !px-2 !text-[11px]"
          >
            clear
          </button>
          <button
            type="button"
            onClick={onClose}
            className="tui-btn tui-btn-ghost !h-[22px] !px-2 !text-[11px]"
            style={{ color: "var(--accent-amber)" }}
            aria-label="Fechar painel stderr"
          >
            [fechar]
          </button>
        </div>
      </header>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="tui-scroll tui-literal-code flex-1 overflow-y-auto px-3.5 py-2 text-[12px] leading-[1.5]"
      >
        {lines.length === 0 ? (
          <div style={{ color: "var(--fg-subtle)" }}>
            Nenhuma linha de diagnostico recebida de `agy` nesta sessao.
          </div>
        ) : (
          lines.map((entry) => {
            const levelColor =
              entry.level === "ERR"
                ? "var(--status-danger)"
                : entry.level === "WARN"
                  ? "var(--accent-amber)"
                  : "var(--fg-subtle)";
            return (
              <div key={entry.id} className="flex gap-3 py-0.5">
                <span className="shrink-0 select-none" style={{ color: "var(--fg-subtle)" }}>
                  {formatTime(entry.timestamp)}
                </span>
                <span
                  className="shrink-0 w-10 font-semibold select-none"
                  style={{ color: levelColor }}
                >
                  {entry.level}
                </span>
                <span className="break-all" style={{ color: "var(--fg-secondary)" }}>
                  {entry.line}
                </span>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
