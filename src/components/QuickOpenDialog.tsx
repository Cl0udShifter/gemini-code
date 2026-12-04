import { useEffect, useRef, useState } from "react";
import { searchWorkspaceFiles, type WorkspaceFileMatch } from "../lib/ipc";
import { parseFileLinkTarget } from "../lib/syntaxHighlight";

interface QuickOpenDialogProps {
  open: boolean;
  workspacePath: string | null;
  onClose: () => void;
  onSelectFile: (relativePath: string, line?: number | null) => void;
}

export function QuickOpenDialog({
  open,
  workspacePath,
  onClose,
  onSelectFile,
}: QuickOpenDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<WorkspaceFileMatch[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      }
      setQuery("");
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }, [open]);

  useEffect(() => {
    if (!open || !workspacePath) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const strippedQuery = query.replace(/#L\d+.*$/i, "").replace(/:\d+(:\d+)?$/, "").trim();

    const timer = setTimeout(() => {
      setLoading(true);
      void searchWorkspaceFiles(workspacePath, strippedQuery, 40)
        .then((matches) => {
          if (!cancelled) {
            setResults(matches);
            setSelectedIndex(0);
          }
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 60);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, workspacePath, query]);

  const parsedAnchor = parseFileLinkTarget(query);
  const requestedLine = parsedAnchor?.line ?? null;

  const commitSelection = (match: WorkspaceFileMatch | undefined) => {
    if (match) {
      onSelectFile(match.relativePath, requestedLine);
      onClose();
      return;
    }
    if (parsedAnchor) {
      onSelectFile(parsedAnchor.path, parsedAnchor.line);
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="tui-dialog p-0 rounded-[4px] w-full max-w-[580px] mx-auto mt-[12vh]"
      style={{
        backgroundColor: "var(--bg-elevated)",
        border: "1px solid var(--border-strong)",
        color: "var(--fg-primary)",
        boxShadow: "0 16px 48px rgba(0, 0, 0, 0.6)",
      }}
      aria-label="Quick Open arquivos"
    >
      <div
        className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
        style={{
          backgroundColor: "var(--bg-composer-bar)",
          borderBottom: "1px solid var(--border-default)",
          color: "var(--fg-subtle)",
        }}
      >
        <span>QUICK OPEN · ARQUIVOS DO WORKSPACE</span>
        <span className="tui-kbd">Esc</span>
      </div>

      <div
        className="px-3 py-2"
        style={{ borderBottom: "1px solid var(--border-subtle)" }}
      >
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelectedIndex((i) =>
                results.length > 0 ? (i + 1) % results.length : 0
              );
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelectedIndex((i) =>
                results.length > 0 ? (i - 1 + results.length) % results.length : 0
              );
            } else if (e.key === "Enter") {
              e.preventDefault();
              commitSelection(results[selectedIndex]);
            }
          }}
          placeholder="Buscar arquivo (ex: App.tsx ou src/App.tsx:42)..."
          aria-label="Buscar arquivo no workspace"
          className="w-full bg-transparent border-0 outline-none text-[13px]"
          style={{ color: "var(--fg-primary)", fontFamily: "var(--font-tui)" }}
        />
      </div>

      <div className="tui-scroll max-h-[340px] overflow-y-auto py-1">
        {!workspacePath ? (
          <div className="px-3 py-4 text-[12px]" style={{ color: "var(--fg-muted)" }}>
            Nenhum workspace ativo.
          </div>
        ) : loading && results.length === 0 ? (
          <div className="px-3 py-4 text-[12px]" style={{ color: "var(--fg-muted)" }}>
            Buscando arquivos...
          </div>
        ) : results.length === 0 ? (
          <div className="px-3 py-4 text-[12px]" style={{ color: "var(--fg-muted)" }}>
            Nenhum arquivo encontrado para &quot;{query}&quot;.
          </div>
        ) : (
          results.map((item, idx) => {
            const active = idx === selectedIndex;
            return (
              <button
                key={item.relativePath}
                type="button"
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => commitSelection(item)}
                className="w-full text-left px-3 py-1.5 flex items-center justify-between gap-3 text-[12.5px] cursor-pointer"
                style={{
                  backgroundColor: active ? "var(--bg-input)" : "transparent",
                  borderLeft: active
                    ? "2px solid var(--accent-amber)"
                    : "2px solid transparent",
                  borderTop: "none",
                  borderRight: "none",
                  borderBottom: "none",
                  color: active ? "var(--fg-primary)" : "var(--fg-secondary)",
                  fontFamily: "var(--font-tui)",
                }}
              >
                <span className="truncate font-medium">{item.name}</span>
                <span
                  className="truncate text-[11.5px]"
                  style={{ color: "var(--fg-subtle)" }}
                >
                  {item.relativePath}
                </span>
              </button>
            );
          })
        )}
      </div>
    </dialog>
  );
}
