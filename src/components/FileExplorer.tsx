import { useCallback, useEffect, useState } from "react";
import {
  listWorkspaceDir,
  type ErrorPayload,
  type WorkspaceDirEntry,
} from "../lib/ipc";
import { normalizeUnknownError } from "../lib/errors";

interface FileExplorerProps {
  workspacePath: string | null;
  activeFilePath: string | null;
  onOpenFile: (relativePath: string) => void;
  onOpenQuickOpen: () => void;
}

export function FileExplorer({
  workspacePath,
  activeFilePath,
  onOpenFile,
  onOpenQuickOpen,
}: FileExplorerProps) {
  const [entriesByDir, setEntriesByDir] = useState<Record<string, WorkspaceDirEntry[]>>({});
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set([""]));
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set());
  const [showHidden, setShowHidden] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);

  const loadDir = useCallback(
    async (relPath: string) => {
      if (!workspacePath) return;
      setLoadingDirs((prev) => new Set(prev).add(relPath));
      setError(null);
      try {
        const items = await listWorkspaceDir(workspacePath, relPath || null);
        setEntriesByDir((prev) => ({ ...prev, [relPath]: items }));
      } catch (err) {
        setError(normalizeUnknownError(err));
      } finally {
        setLoadingDirs((prev) => {
          const next = new Set(prev);
          next.delete(relPath);
          return next;
        });
      }
    },
    [workspacePath]
  );

  useEffect(() => {
    setEntriesByDir({});
    setExpandedDirs(new Set([""]));
    setError(null);
    if (workspacePath) {
      void loadDir("");
    }
  }, [workspacePath, loadDir]);

  const toggleDir = (relPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) {
        next.delete(relPath);
      } else {
        next.add(relPath);
        if (!entriesByDir[relPath]) {
          void loadDir(relPath);
        }
      }
      return next;
    });
  };

  if (!workspacePath) {
    return (
      <div className="px-2 py-3 text-[12px]" style={{ color: "var(--fg-subtle)" }}>
        Selecione um workspace para explorar arquivos.
      </div>
    );
  }

  const renderLevel = (dirPath: string, depth: number) => {
    const rawItems = entriesByDir[dirPath] ?? [];
    const items = showHidden ? rawItems : rawItems.filter((e) => !e.hidden);

    if (loadingDirs.has(dirPath) && rawItems.length === 0) {
      return (
        <div
          className="py-1 text-[11.5px]"
          style={{ paddingLeft: `${depth * 12 + 8}px`, color: "var(--fg-subtle)" }}
        >
          carregando...
        </div>
      );
    }

    if (items.length === 0 && dirPath === "" && !loadingDirs.has("")) {
      return (
        <div className="px-2 py-3 text-[12px]" style={{ color: "var(--fg-subtle)" }}>
          Nenhum arquivo visivel nesta pasta.
        </div>
      );
    }

    return items.map((entry) => {
      const isExpanded = expandedDirs.has(entry.relativePath);
      const isSelected =
        !entry.isDir &&
        activeFilePath !== null &&
        (activeFilePath === entry.relativePath ||
          activeFilePath.replace(/\\/g, "/").endsWith(`/${entry.relativePath}`));

      return (
        <div key={entry.relativePath}>
          <button
            type="button"
            onClick={() => {
              if (entry.isDir) {
                toggleDir(entry.relativePath);
              } else {
                onOpenFile(entry.relativePath);
              }
            }}
            className="w-full text-left py-1 pr-2 rounded-[2px] flex items-center gap-1.5 text-[12px] cursor-pointer hover:bg-[#242120]"
            style={{
              paddingLeft: `${depth * 12 + 8}px`,
              backgroundColor: isSelected ? "var(--bg-input)" : "transparent",
              borderLeft: isSelected
                ? "2px solid var(--accent-amber)"
                : "2px solid transparent",
              color: entry.isDir
                ? "var(--fg-secondary)"
                : isSelected
                  ? "var(--fg-primary)"
                  : "var(--fg-muted)",
              borderTop: "none",
              borderRight: "none",
              borderBottom: "none",
              fontFamily: "var(--font-tui)",
            }}
            title={entry.relativePath}
          >
            <span
              className="text-[10.5px] shrink-0 w-[18px]"
              style={{
                color: entry.isDir ? "var(--accent-amber)" : "var(--fg-subtle)",
              }}
            >
              {entry.isDir ? (isExpanded ? "[-]" : "[+]") : "·"}
            </span>
            <span className="truncate">{entry.name}</span>
          </button>

          {entry.isDir && isExpanded ? renderLevel(entry.relativePath, depth + 1) : null}
        </div>
      );
    });
  };

  return (
    <div className="space-y-1.5">
      <div className="px-1 flex items-center justify-between gap-1 text-[11px]">
        <span className="tracking-[0.04em]" style={{ color: "var(--fg-subtle)" }}>
          FILES
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenQuickOpen}
            className="bg-transparent border-0 p-0 cursor-pointer hover:text-[#E59A63]"
            style={{ color: "var(--fg-subtle)", fontFamily: "var(--font-tui)" }}
            title="Quick Open (Ctrl+P)"
          >
            [Ctrl+P]
          </button>
          <button
            type="button"
            onClick={() => setShowHidden((v) => !v)}
            className="bg-transparent border-0 p-0 cursor-pointer"
            style={{
              color: showHidden ? "var(--accent-amber)" : "var(--fg-subtle)",
              fontFamily: "var(--font-tui)",
            }}
            title="Mostrar/ocultar arquivos ocultos"
            aria-pressed={showHidden}
          >
            [.*]
          </button>
          <button
            type="button"
            onClick={() => void loadDir("")}
            className="bg-transparent border-0 p-0 cursor-pointer hover:text-[#E59A63]"
            style={{ color: "var(--fg-subtle)", fontFamily: "var(--font-tui)" }}
            title="Atualizar arvore de arquivos"
            aria-label="Atualizar arvore de arquivos"
          >
            [↻]
          </button>
        </div>
      </div>

      {error ? (
        <div
          className="px-2 py-1.5 rounded-[2px] text-[11.5px]"
          style={{
            backgroundColor: "var(--status-danger-tint)",
            color: "var(--diff-del-fg)",
          }}
          role="alert"
        >
          {error.message}
        </div>
      ) : null}

      <div className="space-y-0.5" role="tree" aria-label="Arvore de arquivos do workspace">
        {renderLevel("", 0)}
      </div>
    </div>
  );
}
