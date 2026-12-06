interface PaneLayoutBarProps {
  paneCount: number;
  activePaneIndex: number;
  sidebarOpen: boolean;
  changedFilesCount?: number;
  onToggleSidebar: () => void;
  onOpenAuxPane: (kind: "file" | "diff" | "preview") => void;
  onOpenPalette: () => void;
}

const AUX_PANE_BUTTONS: Array<{ kind: "file" | "diff" | "preview"; label: string; title: string }> = [
  { kind: "file", label: "file", title: "Dividir tela com painel de arquivo" },
  { kind: "diff", label: "diff", title: "Dividir tela com painel de diff" },
  { kind: "preview", label: "preview", title: "Dividir tela com painel de preview" },
];

export function PaneLayoutBar({
  paneCount,
  activePaneIndex,
  sidebarOpen,
  changedFilesCount = 0,
  onToggleSidebar,
  onOpenAuxPane,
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
          aria-label="Abrir painel auxiliar dividido"
        >
          {AUX_PANE_BUTTONS.map((btn) => {
            const showCount = btn.kind === "diff" && changedFilesCount > 0;
            const title = showCount
              ? `Dividir tela com Files Changed (${changedFilesCount} ${changedFilesCount === 1 ? "arquivo" : "arquivos"})`
              : btn.title;
            return (
              <button
                key={btn.kind}
                type="button"
                onClick={() => onOpenAuxPane(btn.kind)}
                title={title}
                className="px-2 py-0.5 rounded-[2px] text-[11px] leading-none cursor-pointer hover:text-[#F5F2EE] hover:bg-[#2A2624] inline-flex items-center gap-1"
                style={{
                  backgroundColor: "transparent",
                  color: "var(--fg-secondary)",
                  border: "none",
                  fontFamily: "var(--font-tui)",
                }}
              >
                <span>{btn.label}</span>
                {showCount ? (
                  <span
                    className="font-semibold"
                    style={{ color: "var(--accent-amber)" }}
                  >
                    {changedFilesCount}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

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
