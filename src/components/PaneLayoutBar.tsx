import type { LayoutPreset } from "../lib/ipc";
import { LAYOUT_PRESETS } from "../state/paneLayout";

interface PaneLayoutBarProps {
  preset: LayoutPreset;
  paneCount: number;
  activePaneIndex: number;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onSelectPreset: (preset: LayoutPreset) => void;
  onSplitPane: () => void;
  onOpenPalette: () => void;
}

const PRESET_LABELS: Record<LayoutPreset, string> = {
  "1x1": "1x1",
  "2x1": "2x1",
  "3x1": "3 col",
  "2x2": "2x2",
};

export function PaneLayoutBar({
  preset,
  paneCount,
  activePaneIndex,
  sidebarOpen,
  onToggleSidebar,
  onSelectPreset,
  onSplitPane,
  onOpenPalette,
}: PaneLayoutBarProps) {
  return (
    <div
      className="h-[32px] px-3 flex items-center justify-between gap-3 shrink-0 select-none text-[11.5px]"
      style={{
        backgroundColor: "var(--bg-statusline)",
        borderBottom: "1px solid var(--border-default)",
        color: "var(--fg-muted)",
      }}
    >
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          className="tui-btn tui-btn-ghost !h-[22px] !px-1.5 !text-[11.5px] shrink-0"
          aria-label={sidebarOpen ? "Recolher sidebar" : "Abrir sidebar"}
          title="Alternar sidebar (Ctrl+B)"
        >
          {sidebarOpen ? "[<]" : "[>]"}
        </button>
        {paneCount > 1 ? (
          <span className="truncate" style={{ color: "var(--fg-subtle)" }}>
            painel{" "}
            <span style={{ color: "var(--accent-amber)", fontWeight: 600 }}>
              [{activePaneIndex + 1}/{paneCount}]
            </span>{" "}
            · Ctrl+1..{paneCount}
          </span>
        ) : null}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <div
          className="flex items-center rounded-[2px] p-0.5 gap-0.5"
          style={{
            backgroundColor: "var(--bg-canvas)",
            border: "1px solid var(--border-default)",
          }}
          role="group"
          aria-label="Selecionar layout multi-painel"
        >
          {LAYOUT_PRESETS.map((p) => {
            const active = preset === p;
            return (
              <button
                key={p}
                type="button"
                onClick={() => onSelectPreset(p)}
                aria-pressed={active}
                title={`Layout ${PRESET_LABELS[p]}`}
                className="px-1.5 py-0.5 rounded-[2px] text-[11px] leading-none cursor-pointer"
                style={{
                  backgroundColor: active ? "var(--accent-amber)" : "transparent",
                  color: active ? "var(--fg-inverse)" : "var(--fg-muted)",
                  border: "none",
                  fontFamily: "var(--font-tui)",
                  fontWeight: active ? 600 : 400,
                }}
              >
                {PRESET_LABELS[p]}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onSplitPane}
          className="tui-btn tui-btn-ghost !h-[22px] !px-1.5 !text-[11px]"
          title="Dividir painel (Ctrl+\)"
          aria-label="Dividir painel"
        >
          [+split]
        </button>

        <button
          type="button"
          onClick={onOpenPalette}
          className="tui-btn tui-btn-ghost !h-[22px] !px-1.5 !text-[11px]"
          title="Abrir Command Palette (Ctrl+K)"
        >
          <span className="tui-kbd">Ctrl+K</span>
        </button>
      </div>
    </div>
  );
}
