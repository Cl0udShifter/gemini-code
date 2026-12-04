import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  readTextFile,
  readWorkspaceFile,
  type ErrorPayload,
  type FileDiff,
  type PaneContent,
  type WorkspaceFileContent,
} from "../lib/ipc";
import { copyToClipboard, isTauriRuntime, pickTextFileDialog } from "../lib/desktop";
import { normalizeUnknownError } from "../lib/errors";
import { tokenColor, tokenizeLine } from "../lib/syntaxHighlight";
import { DiffViewer } from "./DiffViewer";
import { MarkdownContent } from "./MarkdownContent";

interface AuxPaneViewProps {
  content: Extract<PaneContent, { kind: "file" | "diff" | "preview" }>;
  workspacePath: string | null;
  recentDiffs: Record<string, FileDiff>;
  onUpdateContent: (next: PaneContent) => void;
  onOpenFile?: (filePath: string, line?: number | null) => void;
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function AuxPaneView({
  content,
  workspacePath,
  recentDiffs,
  onUpdateContent,
  onOpenFile,
}: AuxPaneViewProps) {
  const effectiveWorkspace = content.workspacePath ?? workspacePath;
  const [pathInput, setPathInput] = useState(content.filePath);
  const [fileData, setFileData] = useState<WorkspaceFileContent | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [copied, setCopied] = useState(false);

  // Viewer mode toggles
  const [mdMode, setMdMode] = useState<"render" | "raw">("render");
  const [jsonMode, setJsonMode] = useState<"format" | "raw">("format");
  const [imageZoom, setImageZoom] = useState<"fit" | "actual">("fit");

  // Inline Ctrl+F search state
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const findInputRef = useRef<HTMLInputElement>(null);
  const lineRefs = useRef<Record<number, HTMLTableRowElement | null>>({});

  useEffect(() => {
    setPathInput(content.filePath);
  }, [content.filePath]);

  const loadFile = useCallback(
    async (targetPath: string) => {
      const clean = targetPath.trim();
      if (!clean || isHttpUrl(clean)) {
        setFileData(null);
        setError(null);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        if (effectiveWorkspace) {
          const loaded = await readWorkspaceFile(effectiveWorkspace, clean);
          setFileData(loaded);
        } else {
          const rawText = await readTextFile(clean);
          const name = clean.split(/[\\/]/).pop() ?? clean;
          const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : null;
          setFileData({
            workspacePath: "",
            relativePath: clean,
            absolutePath: clean,
            name,
            extension: ext,
            kind: ext === "md" || ext === "markdown" ? "markdown" : ext === "json" ? "json" : "text",
            language: ext ?? "text",
            mimeType: "text/plain",
            sizeBytes: rawText.length,
            lineCount: rawText.split(/\r?\n/).length,
            truncated: false,
            textContent: rawText,
            dataBase64: null,
            requestedLine: null,
          });
        }
      } catch (err) {
        setFileData(null);
        setError(normalizeUnknownError(err));
      } finally {
        setLoading(false);
      }
    },
    [effectiveWorkspace]
  );

  useEffect(() => {
    if (content.kind === "file" || content.kind === "preview") {
      void loadFile(content.filePath);
    }
  }, [content.kind, content.filePath, loadFile]);

  const displayText = useMemo(() => {
    if (!fileData?.textContent) return "";
    if (fileData.kind === "json" && jsonMode === "format") {
      try {
        return JSON.stringify(JSON.parse(fileData.textContent), null, 2);
      } catch {
        return fileData.textContent;
      }
    }
    return fileData.textContent;
  }, [fileData, jsonMode]);

  const lines = useMemo(
    () => (displayText ? displayText.split(/\r?\n/) : []),
    [displayText]
  );

  const matchLines = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q || lines.length === 0) return [];
    const hits: number[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].toLowerCase().includes(q)) {
        hits.push(i + 1);
      }
    }
    return hits;
  }, [findQuery, lines]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [findQuery, fileData?.relativePath]);

  const targetLine =
    (matchLines.length > 0 ? matchLines[activeMatchIdx % matchLines.length] : null) ??
    fileData?.requestedLine ??
    (content.kind === "file" ? content.line : null);

  useEffect(() => {
    if (!targetLine) return;
    const row = lineRefs.current[targetLine];
    if (row && typeof row.scrollIntoView === "function") {
      row.scrollIntoView({ block: "center" });
    }
  }, [targetLine, fileData?.relativePath]);

  const handleSubmitPath = (e: FormEvent) => {
    e.preventDefault();
    const clean = pathInput.trim();
    if (content.kind === "file") {
      onUpdateContent({ ...content, filePath: clean, line: null });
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
        onUpdateContent({ ...content, filePath: picked, line: null });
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
  const isHtml = lowerPath.endsWith(".html") || lowerPath.endsWith(".htm");
  const showRenderedMarkdown =
    fileData?.kind === "markdown" &&
    (content.kind === "preview" || mdMode === "render");
  const canSearchText = Boolean(fileData?.textContent) && !showRenderedMarkdown && !isUrlPreview;

  return (
    <div
      className="flex-1 flex flex-col min-h-0 outline-none"
      style={{ backgroundColor: "var(--bg-canvas)" }}
      tabIndex={-1}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && canSearchText) {
          e.preventDefault();
          e.stopPropagation();
          setFindOpen(true);
          setTimeout(() => findInputRef.current?.focus(), 0);
        }
      }}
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
              ? "Arquivo (.md, .html, imagem) ou http://localhost:..."
              : "Caminho do arquivo (ex: src/App.tsx ou src/App.tsx#L42)"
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

        {fileData?.kind === "markdown" && content.kind === "file" ? (
          <button
            type="button"
            onClick={() => setMdMode((m) => (m === "render" ? "raw" : "render"))}
            className="tui-btn tui-btn-ghost !h-[24px] !px-1.5 !text-[11px]"
            title="Alternar Markdown renderizado / codigo fonte"
          >
            {mdMode === "render" ? "[raw]" : "[render]"}
          </button>
        ) : null}

        {fileData?.kind === "json" ? (
          <button
            type="button"
            onClick={() => setJsonMode((m) => (m === "format" ? "raw" : "format"))}
            className="tui-btn tui-btn-ghost !h-[24px] !px-1.5 !text-[11px]"
            title="Alternar JSON formatado / original"
          >
            {jsonMode === "format" ? "[raw]" : "[format]"}
          </button>
        ) : null}

        {fileData?.kind === "image" ? (
          <button
            type="button"
            onClick={() => setImageZoom((z) => (z === "fit" ? "actual" : "fit"))}
            className="tui-btn tui-btn-ghost !h-[24px] !px-1.5 !text-[11px]"
            title="Alternar zoom da imagem"
          >
            {imageZoom === "fit" ? "[100%]" : "[fit]"}
          </button>
        ) : null}

        {canSearchText ? (
          <button
            type="button"
            onClick={() => {
              setFindOpen((v) => !v);
              setTimeout(() => findInputRef.current?.focus(), 0);
            }}
            className="tui-btn tui-btn-ghost !h-[24px] !px-1.5 !text-[11px]"
            title="Buscar no arquivo (Ctrl+F)"
            aria-label="Buscar no arquivo"
          >
            [find]
          </button>
        ) : null}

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

        {fileData?.textContent ? (
          <button
            type="button"
            onClick={() => {
              void copyToClipboard(displayText).then((ok) => {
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

      {/* File metadata strip */}
      {fileData && !isUrlPreview ? (
        <div
          className="px-3 py-1 flex items-center justify-between gap-3 text-[11px] shrink-0"
          style={{
            backgroundColor: "var(--bg-canvas)",
            borderBottom: "1px solid var(--border-subtle)",
            color: "var(--fg-subtle)",
          }}
        >
          <span className="truncate">{fileData.relativePath}</span>
          <span className="shrink-0 tabular-nums">
            {fileData.language}
            {fileData.lineCount !== null ? ` · ${fileData.lineCount} linhas` : ""} ·{" "}
            {formatBytes(fileData.sizeBytes)}
            {fileData.truncated ? " · [truncado]" : ""}
          </span>
        </div>
      ) : null}

      {/* Inline Ctrl+F search bar */}
      {findOpen && canSearchText ? (
        <div
          className="px-3 py-1.5 flex items-center gap-2 text-[11.5px] shrink-0"
          style={{
            backgroundColor: "var(--bg-composer-bar)",
            borderBottom: "1px solid var(--border-default)",
          }}
        >
          <span style={{ color: "var(--fg-subtle)" }}>FIND</span>
          <input
            ref={findInputRef}
            type="text"
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setFindOpen(false);
                setFindQuery("");
              } else if (e.key === "Enter" && matchLines.length > 0) {
                e.preventDefault();
                setActiveMatchIdx((i) =>
                  e.shiftKey
                    ? (i - 1 + matchLines.length) % matchLines.length
                    : (i + 1) % matchLines.length
                );
              }
            }}
            placeholder="Buscar texto no arquivo..."
            aria-label="Buscar texto no arquivo"
            className="tui-field flex-1 h-[22px] px-2 text-[11.5px]"
          />
          <span className="tabular-nums shrink-0" style={{ color: "var(--fg-muted)" }}>
            {matchLines.length > 0
              ? `${(activeMatchIdx % matchLines.length) + 1}/${matchLines.length}`
              : findQuery.trim()
                ? "0/0"
                : ""}
          </span>
          <button
            type="button"
            disabled={matchLines.length === 0}
            onClick={() =>
              setActiveMatchIdx((i) => (i - 1 + matchLines.length) % matchLines.length)
            }
            className="tui-btn tui-btn-ghost !h-[20px] !px-1.5 !text-[11px]"
            aria-label="Ocorrencia anterior"
          >
            [↑]
          </button>
          <button
            type="button"
            disabled={matchLines.length === 0}
            onClick={() => setActiveMatchIdx((i) => (i + 1) % matchLines.length)}
            className="tui-btn tui-btn-ghost !h-[20px] !px-1.5 !text-[11px]"
            aria-label="Proxima ocorrencia"
          >
            [↓]
          </button>
          <button
            type="button"
            onClick={() => {
              setFindOpen(false);
              setFindQuery("");
            }}
            className="tui-btn tui-btn-ghost !h-[20px] !px-1.5 !text-[11px]"
            aria-label="Fechar busca"
          >
            [x]
          </button>
        </div>
      ) : null}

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
      ) : fileData?.kind === "image" && fileData.dataBase64 ? (
        <div className="tui-scroll flex-1 overflow-auto p-4 flex items-center justify-center min-h-0">
          <img
            src={`data:${fileData.mimeType};base64,${fileData.dataBase64}`}
            alt={fileData.name}
            className={
              imageZoom === "fit"
                ? "max-w-full max-h-full object-contain rounded-[2px]"
                : "max-w-none rounded-[2px]"
            }
            style={{ border: "1px solid var(--border-default)" }}
          />
        </div>
      ) : fileData?.kind === "binary" ? (
        <div className="py-8 px-4 text-center text-[12.5px] space-y-1" style={{ color: "var(--fg-muted)" }}>
          <div>Arquivo binario ({fileData.mimeType}) nao pode ser exibido como texto.</div>
          <div className="text-[11.5px]" style={{ color: "var(--fg-subtle)" }}>
            Tamanho: {formatBytes(fileData.sizeBytes)}
          </div>
        </div>
      ) : content.kind === "preview" && fileData?.textContent && isHtml ? (
        <iframe
          srcDoc={fileData.textContent}
          title={content.title ?? "HTML Preview"}
          sandbox="allow-scripts"
          className="flex-1 w-full border-0 bg-white min-h-0"
        />
      ) : showRenderedMarkdown && fileData?.textContent ? (
        <div className="tui-scroll flex-1 overflow-y-auto px-5 py-4 min-h-0">
          <MarkdownContent
            text={fileData.textContent}
            streaming={false}
            onOpenFile={onOpenFile}
          />
        </div>
      ) : fileData?.textContent !== null && fileData?.textContent !== undefined ? (
        <div className="tui-scroll flex-1 overflow-auto p-3 min-h-0">
          <table className="w-full border-collapse text-[12px] leading-[1.5]">
            <tbody>
              {lines.map((line, idx) => {
                const lineNum = idx + 1;
                const isTarget = targetLine === lineNum;
                const isMatch = matchLines.includes(lineNum);
                const tokens = tokenizeLine(line, fileData.language);
                return (
                  <tr
                    key={lineNum}
                    ref={(el) => {
                      lineRefs.current[lineNum] = el;
                    }}
                    data-line-number={lineNum}
                    data-line-highlighted={isTarget ? "true" : "false"}
                    style={{
                      backgroundColor: isTarget
                        ? "var(--accent-amber-tint)"
                        : isMatch
                          ? "rgba(229, 154, 99, 0.08)"
                          : "transparent",
                    }}
                  >
                    <td
                      className="select-none pr-3 text-right align-top w-[44px]"
                      style={{
                        color: isTarget ? "var(--accent-amber)" : "var(--fg-subtle)",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {lineNum}
                    </td>
                    <td className="whitespace-pre font-mono">
                      {tokens.map((tok, tIdx) => (
                        <span key={tIdx} style={{ color: tokenColor(tok.kind) }}>
                          {tok.text}
                        </span>
                      ))}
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
            ? "Informe um arquivo Markdown/HTML/imagem ou uma URL local (ex: http://localhost:3000)."
            : "Use o File Explorer, Ctrl+P (Quick Open) ou clique em um arquivo na conversa para abrir aqui."}
        </div>
      ) : null}
    </div>
  );
}
