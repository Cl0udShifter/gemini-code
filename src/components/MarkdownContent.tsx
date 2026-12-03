import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { copyToClipboard } from "../lib/desktop";

interface MarkdownBlock {
  type: "code" | "heading" | "list" | "paragraph";
  lang?: string;
  content: string;
  items?: string[];
  ordered?: boolean;
}

function parseBlocks(raw: string): MarkdownBlock[] {
  const normalized = raw.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trimStart().startsWith("```")) {
      const lang = line.trimStart().slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence
      blocks.push({
        type: "code",
        lang,
        content: codeLines.join("\n"),
      });
      continue;
    }

    // Blank line
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = /^#{1,4}\s+(.*)$/.exec(line);
    if (headingMatch) {
      blocks.push({ type: "heading", content: headingMatch[1] });
      i += 1;
      continue;
    }

    // Unordered or ordered list
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items: string[] = [];
      while (
        i < lines.length &&
        (ordered ? /^\s*\d+\.\s+/.test(lines[i]) : /^\s*[-*]\s+/.test(lines[i]))
      ) {
        items.push(lines[i].replace(/^\s*(?:[-*]|\d+\.)\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "list", content: "", items, ordered });
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trimStart().startsWith("```") &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: "paragraph", content: paraLines.join("\n") });
  }

  return blocks;
}

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(
        <Fragment key={`t-${key++}`}>{text.slice(lastIndex, match.index)}</Fragment>
      );
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={`c-${key++}`}
          className="tui-literal-code px-1 py-0.5 text-[13px] rounded-[2px]"
          style={{
            backgroundColor: "var(--bg-elevated)",
            border: "1px solid var(--border-subtle)",
            color: "var(--fg-primary)",
          }}
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={`b-${key++}`} className="font-semibold" style={{ color: "var(--fg-primary)" }}>
          {token.slice(2, -2)}
        </strong>
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(<Fragment key={`t-${key++}`}>{text.slice(lastIndex)}</Fragment>);
  }
  return nodes;
}

function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <div
      className="my-2.5 rounded-[3px] overflow-hidden"
      style={{
        backgroundColor: "var(--bg-elevated)",
        border: "1px solid var(--border-default)",
      }}
    >
      <div
        className="flex items-center justify-between px-3 py-1 text-[11px]"
        style={{
          backgroundColor: "var(--bg-composer-bar)",
          borderBottom: "1px solid var(--border-subtle)",
          color: "var(--fg-muted)",
        }}
      >
        <span>{lang || "code"}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="tui-btn tui-btn-ghost !h-[20px] !px-1.5 !text-[11px]"
          aria-label="Copiar bloco de codigo"
        >
          {copied ? "copied" : "copy"}
        </button>
      </div>
      <pre className="tui-literal-code tui-scroll m-0 p-3 overflow-x-auto text-[13px] leading-[1.55]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

interface MarkdownContentProps {
  text: string;
  streaming?: boolean;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function useSmoothStream(targetText: string, streaming: boolean): {
  visibleText: string;
  revealing: boolean;
} {
  const [visibleLen, setVisibleLen] = useState<number>(() =>
    streaming && !prefersReducedMotion() ? 0 : targetText.length
  );
  const targetLenRef = useRef(targetText.length);
  const streamingRef = useRef(streaming);

  useEffect(() => {
    targetLenRef.current = targetText.length;
    streamingRef.current = streaming;
  }, [targetText.length, streaming]);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setVisibleLen(targetText.length);
      return;
    }
    if (!streaming && visibleLen >= targetText.length) {
      return;
    }
    if (visibleLen > targetText.length) {
      setVisibleLen(targetText.length);
      return;
    }
    if (visibleLen >= targetText.length) {
      return;
    }

    let rafId = 0;
    const step = () => {
      setVisibleLen((current) => {
        const target = targetLenRef.current;
        if (current >= target) return target;
        const remaining = target - current;
        // Adaptive smooth reveal: word-like glide on small bursts, catches up cleanly on large chunks.
        const delta = Math.max(2, Math.ceil(remaining / (streamingRef.current ? 12 : 6)));
        const next = Math.min(target, current + delta);
        if (next < target) {
          rafId = window.requestAnimationFrame(step);
        }
        return next;
      });
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [targetText.length, streaming, visibleLen]);

  const effectiveLen = Math.min(visibleLen, targetText.length);
  return {
    visibleText: targetText.slice(0, effectiveLen),
    revealing: streaming || effectiveLen < targetText.length,
  };
}

export function MarkdownContent({ text, streaming = false }: MarkdownContentProps) {
  const { visibleText, revealing } = useSmoothStream(text, streaming);
  const blocks = parseBlocks(visibleText);

  if (blocks.length === 0) {
    return revealing ? <span className="tui-cursor" aria-hidden="true" /> : null;
  }

  return (
    <div className="space-y-2.5 text-[14px] leading-[1.58] break-words">
      {blocks.map((block, index) => {
        const isLast = index === blocks.length - 1;

        if (block.type === "code") {
          return (
            <div key={`b-${index}`}>
              <CodeBlock code={block.content} lang={block.lang} />
              {isLast && revealing ? (
                <span className="tui-cursor" aria-hidden="true" />
              ) : null}
            </div>
          );
        }

        if (block.type === "heading") {
          return (
            <div
              key={`b-${index}`}
              className="text-[14.5px] font-semibold pt-1"
              style={{ color: "var(--fg-primary)" }}
            >
              {renderInline(block.content)}
              {isLast && revealing ? (
                <span className="tui-cursor" aria-hidden="true" />
              ) : null}
            </div>
          );
        }

        if (block.type === "list" && block.items) {
          const Tag = block.ordered ? "ol" : "ul";
          return (
            <Tag
              key={`b-${index}`}
              className={`m-0 pl-5 space-y-1 ${block.ordered ? "list-decimal" : "list-disc"}`}
              style={{ color: "var(--fg-primary)" }}
            >
              {block.items.map((item, itemIdx) => (
                <li key={`li-${itemIdx}`}>
                  {renderInline(item)}
                  {isLast && revealing && itemIdx === block.items!.length - 1 ? (
                    <span className="tui-cursor" aria-hidden="true" />
                  ) : null}
                </li>
              ))}
            </Tag>
          );
        }

        return (
          <p key={`b-${index}`} className="m-0 whitespace-pre-wrap">
            {renderInline(block.content)}
            {isLast && revealing ? (
              <span className="tui-cursor" aria-hidden="true" />
            ) : null}
          </p>
        );
      })}
    </div>
  );
}
