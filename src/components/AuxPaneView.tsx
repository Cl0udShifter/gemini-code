import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  readTextFile,
  type ErrorPayload,
  type FileDiff,
  type PaneContent,
} from "../lib/ipc";
import { copyToClipboard, isTauriRuntime, pickTextFileDialog } from "../lib/desktop";
import { normalizeUnknownError } from "../lib/errors";
import { DiffViewer } from "./DiffViewer";
import { MarkdownContent } from "./MarkdownContent";

interface AuxPaneViewProps {
  content: Extract<PaneContent, { kind: "file" | "diff" | "preview" }>;
  recentDiffs: Record<string, FileDiff>;
  onUpdateContent: (next: PaneContent) => void;
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

export function AuxPaneView({
  content,
  recentDiffs,
  onUpdateContent,
}: AuxPaneViewProps) {
  const [pathInput, setPathInput] = useState(content.filePath);
  const [fileText, setFileText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setPathInput(content.filePath);
  }, [content.filePath]);

  const loadFile = useCallback(async (targetPath: string) => {
    const clean = targetPath.trim();
    if (!clean || isHttpUrl(clean)) {
      setFileText(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const text = await readTextFile(clean);
      setFileText(text);
    } catch (err) {
      setFileText(null);
      setError(normalizeUnknownError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (content.kind === "file" || content.kind === "preview") {
      void loadFile(content.filePath);
    }
  }, [content.kind, content.filePath, loadFile]);

  const handleSubmitPath = (e: FormEvent) => {
    e.preventDefault();
    const clean = pathInput.trim();
    if (content.kind === "file") {
      onUpdateContent({ ...content, filePath: clean });
    } else if (content.kind === "preview") {
      onUpdateContent({
        ...content,
        filePath: clean,
        title: clean.split(/[\\/]/).pop() ?? clean,
      });
    } else {
      onUpdateContent({
        ...content,
        filePath: clean,
        title: clean.split(/[\\/]/).pop() ?? clean,
      });
    }
  };

  const handleBrowse = async () => {
    const picked = await pickTextFileDialog("Abrir arquivo no painel");
    if (picked) {
      setPathInput(picked);
      if (content.kind === "file") {
        onUpdateContent({ ...content, filePath: picked });
      } else if (content.kind === "preview") {
        onUpdateContent({
          ...content,
          filePath: picked,
          title: picked.split(/[\\/]/).pop() ?? picked,
        });
      }
    }
  };

  if (content.kind === "diff") {
    const diffList = Object.values(recentDiffs);
    const activeDiff =
      recentDiffs[content.filePath] ??
      (content.filePath === "" ? diffList[diffList.length - 1] : undefined);

    return (
      <div
        className="flex-1 flex flex-col min-h-0"
        style={{ backgroundColor: "var(--bg-canvas)" }}
      >
        <div
          className="px-3 py-2 flex items-center gap-2 text-[12px] shrink-0"
          style={{
            backgroundColor: "var(--bg-elevated)",
            borderBottom: "1px solid var(--border-subtle)",
          }}
        >
          <span style={{ color: "var(--fg-subtle)" }}>DIFF</span>
          <select
            value={activeDiff?.path ?? ""}
            onChange={(e) =>
              onUpdateContent({
                ...content,
                filePath: e.target.value,
                title: e.target.value.split(/[\\/]/).pop() ?? e.target.value,
              })
            }
            aria-label="Selecionar diff para inspecionar"
            className="tui-field flex-1 h-[24px] px-2 text-[12px] min-w-0"
          >
            <option value="">
              {diffList.length === 0
                ? "Nenhum diff capturado nesta sessao"
                : "Selecione um diff..."}
            </option>
            {diffList.map((d) => (
              <option key={d.path} value={d.path}>
                {d.path} (+{d.additions} / -{d.deletions})
              </option>
            ))}
          </select>
        </div>

        <div className="tui-scroll flex-1 overflow-y-auto p-3 min-h-0">
          {activeDiff ? (
            <DiffViewer diff={activeDiff} />
          ) : (
            <div className="py-8 text-center text-[12.5px]" style={{ color: "var(--fg-muted)" }}>
              Clique em <strong>Abrir no painel</strong> em qualquer diff do chat para inspecionar lado a lado.
            </div>
          )}
        </div>
      </div>
    );
  }

  const isUrlPreview = content.kind === "preview" && isHttpUrl(content.filePath);
  const lowerPath = content.filePath.trim().toLowerCase();
  const isMarkdown = lowerPath.endsWith(".md") || lowerPath.endsWith(".markdown");
  const isHtml = lowerPath.endsWith(".html") || lowerPath.endsWith(".htm");
  const lines = fileText ? fileText.split(/\r?\n/) : [];

  return (
    <div
      className="flex-1 flex flex-col min-h-0"
      style={{ backgroundColor: "var(--bg-canvas)" }}
    >
      <form
        onSubmit={handleSubmitPath}
        className="px-3 py-2 flex items-center gap-1.5 text-[12px] shrink-0"
        style={{
          backgroundColor: "var(--bg-elevated)",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <input
          type="text"
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          placeholder={
            content.kind === "preview"
              ? "Caminho de arquivo (.md, .html) ou http://localhost:..."
              : "Caminho do arquivo (ex: C:\\...\\src\\App.tsx)"
          }
          aria-label={
            content.kind === "preview" ? "Caminho ou URL de preview" : "Caminho do arquivo"
          }
          className="tui-field flex-1 h-[24px] px-2 text-[12px] min-w-0"
        />
        {isTauriRuntime() ? (
          <button
            type="button"
            onClick={() => void handleBrowse()}
            className="tui-btn tui-btn-secondary !h-[24px] !px-2 !text-[11px]"
          >
            Abrir...
          </button>
        ) : null}
        <button
          type="submit"
          className="tui-btn tui-btn-primary !h-[24px] !px-2 !text-[11px]"
        >
          Ir
        </button>
        {content.filePath && !isUrlPreview ? (
          <button
            type="button"
            onClick={() => void loadFile(content.filePath)}
            disabled={loading}
            className="tui-btn tui-btn-ghost !h-[24px] !px-1.5 !text-[11px]"
            title="Recarregar arquivo"
          >
            {loading ? "..." : "↻"}
          </button>
        ) : null}
        {fileText ? (
          <button
            type="button"
            onClick={() => {
              void copyToClipboard(fileText).then((ok) => {
                if (ok) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1200);
                }
              });
            }}
            className="tui-btn tui-btn-ghost !h-[24px] !px-1.5 !text-[11px]"
          >
            {copied ? "copied" : "copy"}
          </button>
        ) : null}
      </form>

      {error ? (
        <div
          className="m-3 p-2.5 rounded-[2px] text-[12px]"
          style={{
            backgroundColor: "var(--status-danger-tint)",
            border: "1px solid var(--status-danger)",
            color: "var(--diff-del-fg)",
          }}
          role="alert"
        >
          {error.code}: {error.message}
        </div>
      ) : null}

      {isUrlPreview ? (
        <iframe
          src={content.filePath.trim()}
          title={content.title ?? "Preview"}
          sandbox="allow-scripts allow-forms allow-same-origin"
          className="flex-1 w-full border-0 bg-white min-h-0"
        />
      ) : content.kind === "preview" && fileText !== null && isHtml ? (
        <iframe
          srcDoc={fileText}
          title={content.title ?? "HTML Preview"}
          sandbox="allow-scripts"
          className="flex-1 w-full border-0 bg-white min-h-0"
        />
      ) : content.kind === "preview" && fileText !== null && isMarkdown ? (
        <div className="tui-scroll flex-1 overflow-y-auto px-5 py-4 min-h-0">
          <MarkdownContent text={fileText} streaming={false} />
        </div>
      ) : fileText !== null ? (
        <div className="tui-scroll flex-1 overflow-auto p-3 min-h-0">
          <table className="w-full border-collapse text-[12px] leading-[1.5]">
            <tbody>
              {lines.map((line, idx) => {
                const lineNum = idx + 1;
                const highlighted =
                  content.kind === "file" && content.line === lineNum;
                return (
                  <tr
                    key={lineNum}
                    style={{
                      backgroundColor: highlighted
                        ? "var(--accent-amber-tint)"
                        : "transparent",
                    }}
                  >
                    <td
                      className="select-none pr-3 text-right align-top w-[42px]"
                      style={{
                        color: highlighted ? "var(--accent-amber)" : "var(--fg-subtle)",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {lineNum}
                    </td>
                    <td
                      className="whitespace-pre font-mono"
                      style={{ color: "var(--fg-secondary)" }}
                    >
                      {line || " "}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : !loading && !error ? (
        <div className="py-8 px-4 text-center text-[12.5px]" style={{ color: "var(--fg-muted)" }}>
          {content.kind === "preview"
            ? "Informe um arquivo Markdown/HTML ou uma URL local (ex: http://localhost:3000)."
            : "Informe o caminho de um arquivo local ou clique em Abrir... para visualizar."}
        </div>
      ) : null}
    </div>
  );
}
