import { useState } from "react";
import type { DiffViewMode, FileDiff } from "../lib/ipc";
import { buildSideBySideRows, parseUnifiedDiff, type SideBySideCell } from "../lib/diff";
import { copyToClipboard } from "../lib/desktop";

interface DiffViewerProps {
  diff: FileDiff;
  compact?: boolean;
  viewMode?: DiffViewMode;
  originalText?: string | null;
  modifiedText?: string | null;
  fullHeight?: boolean;
}

function cellColors(kind: SideBySideCell["kind"]): {
  bg: string;
  fg: string;
  sign: string;
} {
  if (kind === "add") {
    return {
      bg: "var(--diff-add-bg)",
      fg: "var(--diff-add-fg)",
      sign: "var(--diff-add-sign)",
    };
  }
  if (kind === "del") {
    return {
      bg: "var(--diff-del-bg)",
      fg: "var(--diff-del-fg)",
      sign: "var(--diff-del-sign)",
    };
  }
  if (kind === "empty") {
    return {
      bg: "var(--bg-sidebar)",
      fg: "var(--fg-subtle)",
      sign: "var(--fg-subtle)",
    };
  }
  return {
    bg: "transparent",
    fg: "var(--diff-ctx-fg)",
    sign: "var(--diff-ln-fg)",
  };
}

export function DiffViewer({
  diff,
  compact = false,
  viewMode = "unified",
  originalText = null,
  modifiedText = null,
  fullHeight = false,
}: DiffViewerProps) {
  const [copied, setCopied] = useState(false);
  const lines = parseUnifiedDiff(diff.hunks);
  const sideBySideRows =
    viewMode === "side_by_side"
      ? buildSideBySideRows(diff.hunks, originalText, modifiedText)
      : [];

  const handleCopy = async () => {
    const ok = await copyToClipboard(diff.hunks);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <div
      className={
        fullHeight
          ? "tui-literal-code flex-1 flex flex-col min-h-0 overflow-hidden"
          : "tui-literal-code overflow-hidden"
      }
      style={{
        backgroundColor: "var(--bg-canvas)",
        borderTop: compact ? "none" : "1px solid var(--border-subtle)",
      }}
    >
      {compact ? null : (
        <div
          className="flex items-center justify-between px-3 py-1.5 text-[12px] shrink-0"
          style={{
            backgroundColor: "var(--bg-elevated)",
            borderBottom: "1px solid var(--border-subtle)",
            color: "var(--fg-muted)",
          }}
        >
          <span className="truncate">{diff.path}</span>
          <div className="flex items-center gap-3 shrink-0">
            <span>
              <span style={{ color: "var(--diff-add-sign)" }}>+{diff.additions}</span>{" "}
              <span style={{ color: "var(--diff-del-sign)" }}>-{diff.deletions}</span>
            </span>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="tui-btn tui-btn-ghost !h-[22px] !px-2 !text-[11px]"
              aria-label="Copiar diff"
            >
              {copied ? "copied" : "copy"}
            </button>
          </div>
        </div>
      )}

      <div
        className={
          fullHeight
            ? "tui-scroll flex-1 overflow-x-auto overflow-y-auto py-1 min-h-0"
            : "tui-scroll overflow-x-auto max-h-[480px] overflow-y-auto py-1"
        }
      >
        {viewMode === "side_by_side" ? (
          sideBySideRows.length === 0 ? (
            <div className="px-3 py-2 text-[12px]" style={{ color: "var(--fg-muted)" }}>
              Sem linhas de diff para exibir.
            </div>
          ) : (
            <table
              data-diff-mode="side_by_side"
              className="w-full table-fixed border-collapse text-[13px] leading-[1.55]"
            >
              <colgroup>
                <col style={{ width: "44px" }} />
                <col style={{ width: "20px" }} />
                <col style={{ width: "calc(50% - 64px)" }} />
                <col style={{ width: "44px" }} />
                <col style={{ width: "20px" }} />
                <col style={{ width: "calc(50% - 64px)" }} />
              </colgroup>
              <tbody>
                {sideBySideRows.map((row, index) => {
                  if (row.kind === "hunk") {
                    return (
                      <tr
                        key={`sbs-hunk-${index}`}
                        style={{
                          backgroundColor: "var(--diff-hunk-bg)",
                          color: "var(--fg-muted)",
                        }}
                      >
                        <td
                          colSpan={6}
                          className="px-3 py-0.5 text-[12px] select-none"
                        >
                          {row.content}
                        </td>
                      </tr>
                    );
                  }

                  const leftStyle = cellColors(row.left.kind);
                  const rightStyle = cellColors(row.right.kind);

                  return (
                    <tr key={`sbs-row-${index}`}>
                      <td
                        className="pr-2 pl-2 text-right select-none align-top whitespace-nowrap text-[12px]"
                        style={{
                          backgroundColor: leftStyle.bg,
                          color: "var(--diff-ln-fg)",
                        }}
                      >
                        {row.left.lineNumber}
                      </td>
                      <td
                        className="text-center select-none align-top whitespace-nowrap font-semibold"
                        style={{
                          backgroundColor: leftStyle.bg,
                          color: leftStyle.sign,
                        }}
                      >
                        {row.left.sign}
                      </td>
                      <td
                        className="pr-2 align-top whitespace-pre-wrap break-words"
                        style={{
                          backgroundColor: leftStyle.bg,
                          color: leftStyle.fg,
                          borderRight: "1px solid var(--border-subtle)",
                        }}
                      >
                        {row.left.content || " "}
                      </td>
                      <td
                        className="pr-2 pl-2 text-right select-none align-top whitespace-nowrap text-[12px]"
                        style={{
                          backgroundColor: rightStyle.bg,
                          color: "var(--diff-ln-fg)",
                        }}
                      >
                        {row.right.lineNumber}
                      </td>
                      <td
                        className="text-center select-none align-top whitespace-nowrap font-semibold"
                        style={{
                          backgroundColor: rightStyle.bg,
                          color: rightStyle.sign,
                        }}
                      >
                        {row.right.sign}
                      </td>
                      <td
                        className="pr-3 align-top whitespace-pre-wrap break-words"
                        style={{
                          backgroundColor: rightStyle.bg,
                          color: rightStyle.fg,
                        }}
                      >
                        {row.right.content || " "}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        ) : lines.length === 0 ? (
          <div className="px-3 py-2 text-[12px]" style={{ color: "var(--fg-muted)" }}>
            Sem linhas de diff para exibir.
          </div>
        ) : (
          <table
            data-diff-mode="unified"
            className="w-full border-collapse text-[13px] leading-[1.55]"
          >
            <tbody>
              {lines.map((line, index) => {
                if (line.kind === "hunk") {
                  return (
                    <tr
                      key={`hunk-${index}`}
                      style={{
                        backgroundColor: "var(--diff-hunk-bg)",
                        color: "var(--fg-muted)",
                      }}
                    >
                      <td
                        colSpan={3}
                        className="px-3 py-0.5 text-[12px] select-none"
                      >
                        {line.content}
                      </td>
                    </tr>
                  );
                }

                const rowBg =
                  line.kind === "add"
                    ? "var(--diff-add-bg)"
                    : line.kind === "del"
                      ? "var(--diff-del-bg)"
                      : "transparent";
                const rowFg =
                  line.kind === "add"
                    ? "var(--diff-add-fg)"
                    : line.kind === "del"
                      ? "var(--diff-del-fg)"
                      : "var(--diff-ctx-fg)";
                const signColor =
                  line.kind === "add"
                    ? "var(--diff-add-sign)"
                    : line.kind === "del"
                      ? "var(--diff-del-sign)"
                      : "var(--diff-ln-fg)";

                return (
                  <tr
                    key={`${line.kind}-${index}`}
                    style={{ backgroundColor: rowBg, color: rowFg }}
                  >
                    <td
                      className="w-10 pr-2.5 pl-2 text-right select-none align-top whitespace-nowrap text-[12px]"
                      style={{ color: "var(--diff-ln-fg)" }}
                    >
                      {line.oldLine || line.newLine}
                    </td>
                    <td
                      className="w-5 text-center select-none align-top whitespace-nowrap font-semibold"
                      style={{ color: signColor }}
                    >
                      {line.sign}
                    </td>
                    <td className="pr-3 align-top whitespace-pre-wrap break-words">
                      {line.content || " "}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
