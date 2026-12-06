import { useMemo, useState } from "react";
import type {
  ChangedFileStatus,
  DiffViewMode,
  FileDiff,
  SessionChangedFile,
  SessionFilesChangedEvent,
} from "../lib/ipc";
import { copyToClipboard } from "../lib/desktop";
import { DiffViewer } from "./DiffViewer";

interface FilesChangedPanelProps {
  selectedPath: string;
  sessionFilesChanged: SessionFilesChangedEvent | null;
  recentDiffs: Record<string, FileDiff>;
  diffViewMode: DiffViewMode;
  onSelectPath: (filePath: string) => void;
  onChangeDiffViewMode: (mode: DiffViewMode) => void;
  onOpenFile?: (filePath: string, line?: number | null) => void;
}

function statusMeta(status: ChangedFileStatus): {
  code: "A" | "M" | "D";
  label: string;
  color: string;
} {
  if (status === "created") {
    return { code: "A", label: "Criado", color: "var(--status-success)" };
  }
  if (status === "deleted") {
    return { code: "D", label: "Removido", color: "var(--status-danger)" };
  }
  return { code: "M", label: "Modificado", color: "var(--accent-amber)" };
}

export function FilesChangedPanel({
  selectedPath,
  sessionFilesChanged,
  recentDiffs,
  diffViewMode,
  onSelectPath,
  onChangeDiffViewMode,
  onOpenFile,
}: FilesChangedPanelProps) {
  const [listExpanded, setListExpanded] = useState(true);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const files = useMemo<SessionChangedFile[]>(() => {
    const byPath = new Map<string, SessionChangedFile>();
    if (sessionFilesChanged) {
      for (const file of sessionFilesChanged.files) {
        byPath.set(file.path, file);
      }
    }
    for (const diff of Object.values(recentDiffs)) {
      if (!byPath.has(diff.path)) {
        byPath.set(diff.path, {
          path: diff.path,
          status: "modified",
          additions: diff.additions,
          deletions: diff.deletions,
          hunks: diff.hunks,
          originalText: null,
          modifiedText: null,
          editCount: 1,
          lastCallId: `recent-${diff.path}`,
        });
      }
    }
    return Array.from(byPath.values());
  }, [recentDiffs, sessionFilesChanged]);

  const totals = useMemo(() => {
    let additions = 0;
    let deletions = 0;
    for (const f of files) {
      additions += f.additions;
      deletions += f.deletions;
    }
    return { additions, deletions };
  }, [files]);

  const activeFile = useMemo(() => {
    if (files.length === 0) return null;
    if (selectedPath) {
      const exact = files.find((f) => f.path === selectedPath);
      if (exact) return exact;
    }
    return files[0];
  }, [files, selectedPath]);

  const handleCopyDiff = async (file: SessionChangedFile) => {
    const ok = await copyToClipboard(file.hunks);
    if (ok) {
      setCopiedPath(file.path);
      setTimeout(() => {
        setCopiedPath((curr) => (curr === file.path ? null : curr));
      }, 1400);
    }
  };

  return (
    <div
      className="flex-1 flex flex-col min-h-0"
      style={{ backgroundColor: "var(--bg-canvas)" }}
    >
      {/* Top summary & view-mode header */}
      <div
        className="px-3 py-1.5 flex items-center justify-between gap-2 text-[12px] shrink-0"
        style={{
          backgroundColor: "var(--bg-elevated)",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setListExpanded((v) => !v)}
            className="tui-btn tui-btn-ghost !h-[22px] !px-1.5 !text-[11px] shrink-0"
            aria-expanded={listExpanded}
            aria-label={
              listExpanded
                ? "Recolher lista de arquivos alterados"
                : "Expandir lista de arquivos alterados"
            }
            title={listExpanded ? "Recolher lista" : "Expandir lista"}
          >
            {listExpanded ? "[-]" : "[+]"}
          </button>
          <span
            className="text-[11px] font-semibold tracking-[0.04em] uppercase shrink-0"
            style={{ color: "var(--fg-secondary)" }}
          >
            FILES CHANGED
          </span>
          <span className="text-[11px] shrink-0" style={{ color: "var(--fg-muted)" }}>
            ({files.length})
          </span>
          {files.length > 0 ? (
            <span className="text-[11.5px] shrink-0">
              <span style={{ color: "var(--diff-add-sign)" }}>+{totals.additions}</span>{" "}
              <span style={{ color: "var(--diff-del-sign)" }}>-{totals.deletions}</span>
            </span>
          ) : null}
        </div>

        <div
          className="flex items-center rounded-[2px] p-0.5 gap-0.5 shrink-0"
          style={{
            backgroundColor: "var(--bg-canvas)",
            border: "1px solid var(--border-default)",
          }}
          role="group"
          aria-label="Modo de exibicao do diff"
        >
          <button
            type="button"
            onClick={() => onChangeDiffViewMode("unified")}
            aria-pressed={diffViewMode === "unified"}
            className="px-2 py-0.5 rounded-[2px] text-[11px] leading-none cursor-pointer"
            style={{
              backgroundColor:
                diffViewMode === "unified" ? "var(--bg-active)" : "transparent",
              color:
                diffViewMode === "unified"
                  ? "var(--accent-amber)"
                  : "var(--fg-muted)",
              border: "none",
              fontFamily: "var(--font-tui)",
            }}
          >
            unified
          </button>
          <button
            type="button"
            onClick={() => onChangeDiffViewMode("side_by_side")}
            aria-pressed={diffViewMode === "side_by_side"}
            className="px-2 py-0.5 rounded-[2px] text-[11px] leading-none cursor-pointer"
            style={{
              backgroundColor:
                diffViewMode === "side_by_side" ? "var(--bg-active)" : "transparent",
              color:
                diffViewMode === "side_by_side"
                  ? "var(--accent-amber)"
                  : "var(--fg-muted)",
              border: "none",
              fontFamily: "var(--font-tui)",
            }}
          >
            split
          </button>
        </div>
      </div>

      {/* Collapsible consolidated changed-files list */}
      {files.length > 0 && listExpanded ? (
        <div
          className="tui-scroll max-h-[180px] overflow-y-auto shrink-0"
          style={{
            backgroundColor: "var(--bg-sidebar)",
            borderBottom: "1px solid var(--border-default)",
          }}
          role="listbox"
          aria-label="Arquivos alterados na sessao"
        >
          {files.map((file) => {
            const isSelected = activeFile?.path === file.path;
            const badge = statusMeta(file.status);
            return (
              <button
                key={file.path}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => onSelectPath(file.path)}
                title={file.path}
                className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left text-[12px] cursor-pointer hover:bg-[#242120]"
                style={{
                  backgroundColor: isSelected ? "var(--bg-input)" : "transparent",
                  color: isSelected ? "var(--fg-primary)" : "var(--fg-secondary)",
                  borderTop: "none",
                  borderRight: "none",
                  borderBottom: "1px solid var(--border-subtle)",
                  borderLeft: isSelected
                    ? "2px solid var(--accent-amber)"
                    : "2px solid transparent",
                  fontFamily: "var(--font-tui)",
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-3.5 text-center font-semibold text-[11px] shrink-0"
                    style={{ color: badge.color }}
                    title={badge.label}
                  >
                    {badge.code}
                  </span>
                  <span className="truncate">{file.path}</span>
                  {file.editCount > 1 ? (
                    <span
                      className="text-[11px] shrink-0"
                      style={{ color: "var(--fg-subtle)" }}
                      title={`${file.editCount} edicoes nesta sessao`}
                    >
                      {file.editCount}x
                    </span>
                  ) : null}
                </div>

                <span className="text-[11.5px] shrink-0">
                  <span style={{ color: "var(--diff-add-sign)" }}>+{file.additions}</span>{" "}
                  <span style={{ color: "var(--diff-del-sign)" }}>-{file.deletions}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Selected file bar + DiffViewer */}
      {activeFile ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div
            className="px-3 py-1.5 flex items-center justify-between gap-2 text-[12px] shrink-0"
            style={{
              backgroundColor: "var(--bg-composer-bar)",
              borderBottom: "1px solid var(--border-subtle)",
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="text-[11px] font-semibold shrink-0"
                style={{ color: statusMeta(activeFile.status).color }}
              >
                {statusMeta(activeFile.status).code}
              </span>
              <span
                className="truncate font-medium"
                style={{ color: "var(--fg-primary)" }}
                title={activeFile.path}
              >
                {activeFile.path}
              </span>
              <span className="text-[11.5px] shrink-0">
                <span style={{ color: "var(--diff-add-sign)" }}>
                  +{activeFile.additions}
                </span>{" "}
                <span style={{ color: "var(--diff-del-sign)" }}>
                  -{activeFile.deletions}
                </span>
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenFile && activeFile.status !== "deleted" ? (
                <button
                  type="button"
                  onClick={() => onOpenFile(activeFile.path)}
                  className="tui-btn tui-btn-ghost !h-[22px] !px-2 !text-[11px]"
                  title="Abrir arquivo completo no painel de arquivo"
                >
                  Abrir arquivo
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleCopyDiff(activeFile)}
                className="tui-btn tui-btn-ghost !h-[22px] !px-2 !text-[11px]"
                aria-label="Copiar diff"
              >
                {copiedPath === activeFile.path ? "copied" : "copy"}
              </button>
            </div>
          </div>

          <DiffViewer
            diff={{
              path: activeFile.path,
              hunks: activeFile.hunks,
              additions: activeFile.additions,
              deletions: activeFile.deletions,
            }}
            viewMode={diffViewMode}
            originalText={activeFile.originalText}
            modifiedText={activeFile.modifiedText}
            compact
            fullHeight
          />
        </div>
      ) : (
        <div
          className="flex-1 flex flex-col items-center justify-center px-4 text-center gap-1.5"
          style={{ color: "var(--fg-muted)" }}
        >
          <div className="text-[13px]" style={{ color: "var(--fg-secondary)" }}>
            Nenhum arquivo alterado nesta sessao.
          </div>
          <div className="text-[12px]" style={{ color: "var(--fg-subtle)" }}>
            Arquivos criados, editados ou removidos por tools aparecerao aqui automaticamente.
          </div>
        </div>
      )}
    </div>
  );
}
