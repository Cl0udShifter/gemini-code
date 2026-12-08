import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getCustomizationsOverview,
  readCustomizationFile,
  type CustomizationFileContent,
  type CustomizationScope,
  type CustomizationsOverview,
  type ErrorPayload,
  type HookInfo,
  type RuleInfo,
  type SkillInfo,
} from "../lib/ipc";
import { copyToClipboard } from "../lib/desktop";
import { describeError, normalizeUnknownError } from "../lib/errors";
import { formatMediaSize } from "../lib/media";
import { tokenColor, tokenizeLine } from "../lib/syntaxHighlight";
import { MarkdownContent } from "./MarkdownContent";

interface CustomizationsViewProps {
  workspacePath: string | null;
  onClose: () => void;
  onOpenWorkspaceFile?: (relativePath: string) => void;
}

type CategoryTab = "skills" | "rules" | "hooks";
type ScopeFilter = "all" | CustomizationScope;

const SCOPE_TABS: Array<{ id: ScopeFilter; label: string }> = [
  { id: "all", label: "all" },
  { id: "workspace", label: "workspace" },
  { id: "global", label: "global" },
  { id: "plugin", label: "plugin" },
  { id: "builtin", label: "builtin" },
];

function scopeBadgeMeta(scope: CustomizationScope): {
  label: string;
  color: string;
} {
  switch (scope) {
    case "workspace":
      return { label: "WS", color: "var(--accent-amber)" };
    case "global":
      return { label: "GLOBAL", color: "var(--status-info)" };
    case "plugin":
      return { label: "PLUGIN", color: "var(--status-success)" };
    case "builtin":
      return { label: "BUILTIN", color: "var(--fg-muted)" };
  }
}

type SelectedItem =
  | { kind: "skill"; item: SkillInfo }
  | { kind: "rule"; item: RuleInfo }
  | { kind: "hook"; item: HookInfo };

export function CustomizationsView({
  workspacePath,
  onClose,
  onOpenWorkspaceFile,
}: CustomizationsViewProps) {
  const [overview, setOverview] = useState<CustomizationsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ErrorPayload | null>(null);

  const [activeTab, setActiveTab] = useState<CategoryTab>("skills");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [query, setQuery] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<CustomizationFileContent | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<ErrorPayload | null>(null);
  const [mdMode, setMdMode] = useState<"render" | "raw">("render");
  const [copied, setCopied] = useState(false);

  const fileReqSeqRef = useRef(0);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getCustomizationsOverview(workspacePath);
      setOverview(data);
    } catch (err) {
      setError(normalizeUnknownError(err));
    } finally {
      setLoading(false);
    }
  }, [workspacePath]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const q = query.trim().toLowerCase();

  const filteredSkills = useMemo(() => {
    const list = overview?.skills ?? [];
    return list.filter((s) => {
      if (scopeFilter !== "all" && s.scope !== scopeFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.source.toLowerCase().includes(q) ||
        (s.relativePath?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [overview?.skills, q, scopeFilter]);

  const filteredRules = useMemo(() => {
    const list = overview?.rules ?? [];
    return list.filter((r) => {
      if (scopeFilter !== "all" && r.scope !== scopeFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        (r.description?.toLowerCase().includes(q) ?? false) ||
        (r.trigger?.toLowerCase().includes(q) ?? false) ||
        r.source.toLowerCase().includes(q) ||
        (r.relativePath?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [overview?.rules, q, scopeFilter]);

  const filteredHooks = useMemo(() => {
    const list = overview?.hooks ?? [];
    return list.filter((h) => {
      if (scopeFilter !== "all" && h.scope !== scopeFilter) return false;
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.source.toLowerCase().includes(q) ||
        h.events.some(
          (ev) =>
            ev.event.toLowerCase().includes(q) ||
            (ev.matcher?.toLowerCase().includes(q) ?? false) ||
            ev.handlers.some((hd) => hd.command.toLowerCase().includes(q))
        )
      );
    });
  }, [overview?.hooks, q, scopeFilter]);

  const activeItems = useMemo<SelectedItem[]>(() => {
    if (activeTab === "skills") {
      return filteredSkills.map((item) => ({ kind: "skill", item }));
    }
    if (activeTab === "rules") {
      return filteredRules.map((item) => ({ kind: "rule", item }));
    }
    return filteredHooks.map((item) => ({ kind: "hook", item }));
  }, [activeTab, filteredHooks, filteredRules, filteredSkills]);

  const selectedEntry = useMemo<SelectedItem | null>(() => {
    if (activeItems.length === 0) return null;
    if (selectedId) {
      const found = activeItems.find((entry) => entry.item.id === selectedId);
      if (found) return found;
    }
    return activeItems[0];
  }, [activeItems, selectedId]);

  const selectedPath = selectedEntry?.item.path ?? null;

  useEffect(() => {
    if (!selectedPath) {
      setFileContent(null);
      setFileError(null);
      setLoadingFile(false);
      return;
    }
    const seq = ++fileReqSeqRef.current;
    setLoadingFile(true);
    setFileError(null);

    void readCustomizationFile(selectedPath, workspacePath)
      .then((loaded) => {
        if (fileReqSeqRef.current !== seq) return;
        setFileContent(loaded);
      })
      .catch((err) => {
        if (fileReqSeqRef.current !== seq) return;
        setFileContent(null);
        setFileError(normalizeUnknownError(err));
      })
      .finally(() => {
        if (fileReqSeqRef.current === seq) {
          setLoadingFile(false);
        }
      });
  }, [selectedPath, workspacePath]);

  const formattedCodeText = useMemo(() => {
    if (!fileContent) return "";
    if (fileContent.language === "json") {
      try {
        return JSON.stringify(JSON.parse(fileContent.content), null, 2);
      } catch {
        return fileContent.content;
      }
    }
    return fileContent.content;
  }, [fileContent]);

  const codeLines = useMemo(
    () => (formattedCodeText ? formattedCodeText.split(/\r?\n/) : []),
    [formattedCodeText]
  );

  const handleCopyContent = async () => {
    if (!fileContent) return;
    const ok = await copyToClipboard(fileContent.content);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  };

  const totalSkills = overview?.skills.length ?? 0;
  const totalRules = overview?.rules.length ?? 0;
  const totalHooks = overview?.hooks.length ?? 0;

  return (
    <div
      className="flex-1 flex flex-col min-h-0 px-6 py-5 overflow-hidden"
      style={{ backgroundColor: "var(--bg-canvas)" }}
    >
      <div className="mx-auto w-full max-w-[1160px] flex-1 flex flex-col min-h-0 space-y-3">
        {/* Header */}
        <header
          className="pb-3 flex items-center justify-between gap-4 shrink-0"
          style={{ borderBottom: "1px solid var(--border-default)" }}
        >
          <div className="min-w-0">
            <h1 className="m-0 text-[15px] font-semibold">
              Skills, Rules &amp; Hooks
            </h1>
            <div className="text-[12px] truncate" style={{ color: "var(--fg-muted)" }}>
              workspace + ~/.gemini/ (somente leitura) · {totalSkills} skills ·{" "}
              {totalRules} rules · {totalHooks} hooks
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loading}
              className="tui-btn tui-btn-secondary !h-[28px] !text-[12px]"
            >
              {loading ? "Atualizando..." : "Refresh"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="tui-btn tui-btn-secondary !h-[28px]"
            >
              <span>Voltar</span>
              <span className="tui-kbd">Esc</span>
            </button>
          </div>
        </header>

        {error ? (
          <div
            className="p-3 rounded-[3px] space-y-1 text-[12.5px] shrink-0"
            style={{
              backgroundColor: "#261A1A",
              border: "1px solid #5C2E2E",
              borderLeft: "3px solid var(--status-danger)",
            }}
            role="alert"
          >
            <div className="font-semibold">
              {describeError(error).title}{" "}
              <span
                className="text-[11px] font-normal"
                style={{ color: "var(--fg-muted)" }}
              >
                ({error.code})
              </span>
            </div>
            <div style={{ color: "var(--fg-secondary)" }}>{error.message}</div>
          </div>
        ) : null}

        {/* Category tabs, scope filter, and search */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div
            className="flex items-center rounded-[3px] p-0.5 gap-0.5"
            style={{
              backgroundColor: "var(--bg-elevated)",
              border: "1px solid var(--border-default)",
            }}
            role="tablist"
            aria-label="Categoria de customizacoes"
          >
            {(
              [
                ["skills", `Skills (${filteredSkills.length})`],
                ["rules", `Rules (${filteredRules.length})`],
                ["hooks", `Hooks (${filteredHooks.length})`],
              ] as const
            ).map(([tabKey, label]) => {
              const active = activeTab === tabKey;
              return (
                <button
                  key={tabKey}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setActiveTab(tabKey);
                    setSelectedId(null);
                  }}
                  className="px-2.5 py-1 rounded-[2px] text-[12px] leading-none cursor-pointer"
                  style={{
                    backgroundColor: active ? "var(--bg-active)" : "transparent",
                    color: active ? "var(--accent-amber)" : "var(--fg-muted)",
                    border: "none",
                    fontFamily: "var(--font-tui)",
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-[260px]">
            <div
              className="flex items-center rounded-[2px] p-0.5 gap-0.5"
              style={{
                backgroundColor: "var(--bg-elevated)",
                border: "1px solid var(--border-default)",
              }}
              role="group"
              aria-label="Filtrar por escopo"
            >
              {SCOPE_TABS.map((tab) => {
                const active = scopeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setScopeFilter(tab.id)}
                    className="px-2 py-0.5 rounded-[2px] text-[11px] leading-none cursor-pointer"
                    style={{
                      backgroundColor: active ? "var(--bg-active)" : "transparent",
                      color: active ? "var(--accent-amber)" : "var(--fg-muted)",
                      border: "none",
                      fontFamily: "var(--font-tui)",
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrar por nome, origem ou evento..."
              aria-label="Filtrar customizacoes"
              className="tui-field h-[28px] px-2.5 text-[12px] w-full sm:w-[240px]"
            />
          </div>
        </div>

        {/* Master-Detail Split */}
        <div
          className="flex-1 min-h-0 flex flex-col lg:flex-row rounded-[3px] overflow-hidden"
          style={{
            border: "1px solid var(--border-default)",
            backgroundColor: "var(--bg-canvas)",
          }}
        >
          {/* Left Master List */}
          <div
            className="tui-scroll lg:w-[350px] max-h-[240px] lg:max-h-none shrink-0 overflow-y-auto"
            style={{
              backgroundColor: "var(--bg-sidebar)",
              borderBottom: "1px solid var(--border-default)",
              borderRight: "1px solid var(--border-default)",
            }}
            role="listbox"
            aria-label={`Lista de ${activeTab}`}
          >
            {loading && !overview ? (
              <div
                className="px-3.5 py-4 text-[12.5px]"
                style={{ color: "var(--fg-muted)" }}
              >
                Inspecionando workspace e ~/.gemini/...
              </div>
            ) : activeItems.length === 0 ? (
              <div
                className="px-3.5 py-4 text-[12.5px]"
                style={{ color: "var(--fg-muted)" }}
              >
                Nenhum item encontrado para os filtros atuais.
              </div>
            ) : (
              activeItems.map((entry) => {
                const isSelected = selectedEntry?.item.id === entry.item.id;
                const badge = scopeBadgeMeta(entry.item.scope);

                return (
                  <button
                    key={entry.item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => setSelectedId(entry.item.id)}
                    className="w-full text-left px-3 py-2.5 cursor-pointer transition-colors block"
                    style={{
                      backgroundColor: isSelected ? "var(--bg-input)" : "transparent",
                      borderTop: "none",
                      borderRight: "none",
                      borderBottom: "1px solid var(--border-subtle)",
                      borderLeft: isSelected
                        ? "2px solid var(--accent-amber)"
                        : "2px solid transparent",
                      color: isSelected ? "var(--fg-primary)" : "var(--fg-secondary)",
                      fontFamily: "var(--font-tui)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-semibold truncate">
                        {entry.item.name}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {entry.kind === "hook" ? (
                          <span
                            className="text-[10px] font-semibold"
                            style={{
                              color: entry.item.enabled
                                ? "var(--status-success)"
                                : "var(--fg-subtle)",
                            }}
                          >
                            {entry.item.enabled ? "ON" : "OFF"}
                          </span>
                        ) : null}
                        <span
                          className="text-[10px] font-semibold tracking-[0.04em]"
                          style={{ color: badge.color }}
                        >
                          {badge.label}
                        </span>
                      </div>
                    </div>

                    {entry.kind === "skill" ? (
                      <>
                        {entry.item.description ? (
                          <div
                            className="text-[11.5px] mt-1 line-clamp-2"
                            style={{ color: "var(--fg-muted)" }}
                          >
                            {entry.item.description}
                          </div>
                        ) : null}
                        <div
                          className="text-[10.5px] mt-1 flex items-center gap-2 flex-wrap"
                          style={{ color: "var(--fg-subtle)" }}
                        >
                          <span>{entry.item.source}</span>
                          {entry.item.hasScripts ? <span>+scripts</span> : null}
                          {entry.item.hasReferences ? <span>+refs</span> : null}
                          {entry.item.hasExamples ? <span>+examples</span> : null}
                        </div>
                      </>
                    ) : null}

                    {entry.kind === "rule" ? (
                      <>
                        {entry.item.description ? (
                          <div
                            className="text-[11.5px] mt-1 line-clamp-2"
                            style={{ color: "var(--fg-muted)" }}
                          >
                            {entry.item.description}
                          </div>
                        ) : null}
                        <div
                          className="text-[10.5px] mt-1 flex items-center gap-2 flex-wrap"
                          style={{ color: "var(--fg-subtle)" }}
                        >
                          <span>{entry.item.relativePath ?? entry.item.source}</span>
                          {entry.item.trigger ? (
                            <span style={{ color: "var(--accent-amber)" }}>
                              [{entry.item.trigger}]
                            </span>
                          ) : null}
                        </div>
                      </>
                    ) : null}

                    {entry.kind === "hook" ? (
                      <div
                        className="text-[11px] mt-1 flex items-center gap-1.5 flex-wrap"
                        style={{ color: "var(--fg-muted)" }}
                      >
                        {entry.item.events.map((ev, i) => (
                          <span
                            key={`${ev.event}-${i}`}
                            className="px-1.5 py-px rounded-[2px] text-[10.5px]"
                            style={{
                              backgroundColor: "var(--bg-elevated)",
                              border: "1px solid var(--border-subtle)",
                            }}
                          >
                            {ev.event}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>

          {/* Right Detail Viewer */}
          <div className="flex-1 min-w-0 flex flex-col min-h-0">
            {selectedEntry ? (
              <>
                <div
                  className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    borderBottom: "1px solid var(--border-subtle)",
                  }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="text-[13px] font-semibold truncate"
                        style={{ color: "var(--fg-primary)" }}
                      >
                        {selectedEntry.item.name}
                      </span>
                      <span
                        className="text-[10.5px] font-semibold shrink-0"
                        style={{
                          color: scopeBadgeMeta(selectedEntry.item.scope).color,
                        }}
                      >
                        [{selectedEntry.item.source}]
                      </span>
                      {fileContent ? (
                        <span
                          className="text-[11px] shrink-0"
                          style={{ color: "var(--fg-subtle)" }}
                        >
                          {formatMediaSize(fileContent.sizeBytes)}
                        </span>
                      ) : null}
                    </div>
                    <div
                      className="text-[11px] truncate mt-0.5"
                      style={{ color: "var(--fg-subtle)" }}
                      title={selectedEntry.item.path}
                    >
                      {selectedEntry.item.relativePath ?? selectedEntry.item.path}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {fileContent?.language === "markdown" ? (
                      <div
                        className="flex items-center rounded-[2px] p-0.5 gap-0.5"
                        style={{
                          backgroundColor: "var(--bg-canvas)",
                          border: "1px solid var(--border-default)",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => setMdMode("render")}
                          className="px-2 py-0.5 rounded-[2px] text-[11px] leading-none cursor-pointer"
                          style={{
                            backgroundColor:
                              mdMode === "render" ? "var(--bg-active)" : "transparent",
                            color:
                              mdMode === "render"
                                ? "var(--accent-amber)"
                                : "var(--fg-muted)",
                            border: "none",
                            fontFamily: "var(--font-tui)",
                          }}
                        >
                          render
                        </button>
                        <button
                          type="button"
                          onClick={() => setMdMode("raw")}
                          className="px-2 py-0.5 rounded-[2px] text-[11px] leading-none cursor-pointer"
                          style={{
                            backgroundColor:
                              mdMode === "raw" ? "var(--bg-active)" : "transparent",
                            color:
                              mdMode === "raw"
                                ? "var(--accent-amber)"
                                : "var(--fg-muted)",
                            border: "none",
                            fontFamily: "var(--font-tui)",
                          }}
                        >
                          raw
                        </button>
                      </div>
                    ) : null}

                    {selectedEntry.item.scope === "workspace" &&
                    selectedEntry.item.relativePath &&
                    onOpenWorkspaceFile ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenWorkspaceFile(selectedEntry.item.relativePath!)
                        }
                        className="tui-btn tui-btn-ghost !h-[24px] !px-2 !text-[11px]"
                      >
                        Abrir no painel file
                      </button>
                    ) : null}

                    {fileContent ? (
                      <button
                        type="button"
                        onClick={() => void handleCopyContent()}
                        className="tui-btn tui-btn-ghost !h-[24px] !px-2 !text-[11px]"
                      >
                        {copied ? "copied" : "copy"}
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Extra structured metadata for Rules (globs) and Hooks (events/handlers) */}
                {selectedEntry.kind === "rule" &&
                (selectedEntry.item.trigger || selectedEntry.item.globs.length > 0) ? (
                  <div
                    className="px-4 py-2 flex flex-wrap items-center gap-2 text-[11.5px] shrink-0"
                    style={{
                      backgroundColor: "var(--bg-composer-bar)",
                      borderBottom: "1px solid var(--border-subtle)",
                      color: "var(--fg-muted)",
                    }}
                  >
                    {selectedEntry.item.trigger ? (
                      <span>
                        trigger:{" "}
                        <strong style={{ color: "var(--accent-amber)" }}>
                          {selectedEntry.item.trigger}
                        </strong>
                      </span>
                    ) : null}
                    {selectedEntry.item.globs.length > 0 ? (
                      <span>globs: {selectedEntry.item.globs.join(", ")}</span>
                    ) : null}
                  </div>
                ) : null}

                {selectedEntry.kind === "hook" && selectedEntry.item.events.length > 0 ? (
                  <div
                    className="px-4 py-2.5 space-y-2 text-[12px] shrink-0"
                    style={{
                      backgroundColor: "var(--bg-composer-bar)",
                      borderBottom: "1px solid var(--border-subtle)",
                    }}
                  >
                    {selectedEntry.item.events.map((ev, idx) => (
                      <div key={`${ev.event}-${idx}`} className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span
                            className="font-semibold"
                            style={{ color: "var(--accent-amber)" }}
                          >
                            {ev.event}
                          </span>
                          {ev.matcher ? (
                            <span
                              className="text-[11px]"
                              style={{ color: "var(--fg-muted)" }}
                            >
                              matcher: {ev.matcher}
                            </span>
                          ) : null}
                        </div>
                        {ev.handlers.map((hd, hIdx) => (
                          <div
                            key={`hd-${hIdx}`}
                            className="pl-3 text-[11.5px] flex items-center justify-between gap-2"
                            style={{ color: "var(--fg-secondary)" }}
                          >
                            <span className="truncate">
                              [{hd.handlerType}] {hd.command}
                            </span>
                            {hd.timeoutSecs !== null ? (
                              <span
                                className="text-[11px] shrink-0"
                                style={{ color: "var(--fg-subtle)" }}
                              >
                                {hd.timeoutSecs}s
                              </span>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                ) : null}

                {/* File content viewer */}
                <div className="tui-scroll flex-1 min-h-0 overflow-auto p-4">
                  {loadingFile ? (
                    <div className="text-[12.5px]" style={{ color: "var(--fg-muted)" }}>
                      Carregando conteudo...
                    </div>
                  ) : fileError ? (
                    <div
                      className="text-[12.5px]"
                      style={{ color: "var(--status-danger)" }}
                    >
                      {fileError.message}
                    </div>
                  ) : fileContent ? (
                    <div className="space-y-3">
                      {fileContent.truncated ? (
                        <div
                          className="px-3 py-1.5 rounded-[2px] text-[11.5px]"
                          style={{
                            backgroundColor: "var(--accent-amber-tint)",
                            border: "1px solid var(--border-default)",
                            color: "var(--accent-amber)",
                          }}
                        >
                          Arquivo truncado em 512 KB para visualizacao rapida.
                        </div>
                      ) : null}

                      {fileContent.language === "markdown" && mdMode === "render" ? (
                        <MarkdownContent text={fileContent.content} />
                      ) : (
                        <table className="tui-literal-code w-full border-collapse text-[12.5px] leading-[1.55]">
                          <tbody>
                            {codeLines.map((line, idx) => (
                              <tr key={`line-${idx}`}>
                                <td
                                  className="w-10 pr-3 text-right select-none align-top whitespace-nowrap text-[11.5px]"
                                  style={{ color: "var(--diff-ln-fg)" }}
                                >
                                  {idx + 1}
                                </td>
                                <td className="align-top whitespace-pre-wrap break-words">
                                  {tokenizeLine(line, fileContent.language).map(
                                    (tok, tIdx) => (
                                      <span
                                        key={`tok-${tIdx}`}
                                        style={{ color: tokenColor(tok.kind) }}
                                      >
                                        {tok.text}
                                      </span>
                                    )
                                  )}
                                  {line.length === 0 ? " " : null}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  ) : null}
                </div>
              </>
            ) : (
              <div
                className="flex-1 flex items-center justify-center p-6 text-[12.5px]"
                style={{ color: "var(--fg-muted)" }}
              >
                Selecione uma skill, rule ou hook na lista para inspecionar.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
