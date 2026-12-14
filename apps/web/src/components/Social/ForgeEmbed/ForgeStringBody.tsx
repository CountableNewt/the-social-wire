"use client";

import { HighlightedCode } from "@/components/shared/HighlightedCode";
import { useId, useMemo, useState } from "react";
import { ChevronDown, Code2 } from "lucide-react";
import type { ForgeStringEmbed } from "@/lib/forgeEmbed/forgeEmbedTypes";
import { ForgeFolioShell } from "./ForgeFolioShell";
import { ForgeCopyButton, formatByteSize, formatRelativeDate } from "./ForgeIcons";

export function ForgeStringBody({ data }: { data: ForgeStringEmbed }) {
  const createdAgo = formatRelativeDate(data.createdAt);
  const codeId = useId();
  const [expandedUri, setExpandedUri] = useState<string | null>(null);
  const remaining = data.totalLines - data.codePreview.length;
  const expanded = remaining > 0 && expandedUri === data.uri;
  const lineCount = expanded ? data.totalLines : data.codePreview.length;

  // Keep the gutter independent of token boundaries.
  const lineNumbers = useMemo(
    () => Array.from({ length: lineCount }, (_, index) => index + 1).join("\n"),
    [lineCount],
  );

  return (
    <ForgeFolioShell
      ariaLabel="Tangled String Preview"
      anchorUrl={data.href}
      tone="sky"
      mark={<Code2 aria-hidden="true" className="size-3.5" />}
      headerTitle={data.filename}
      headerSubtitle={`Tangled String by @${data.authorHandle}`}
      headerHref={data.href}
      headerRight={<ForgeCopyButton value={data.rawCode} label="Copy Code" compact />}
      dockLeft={
        <>
          {data.language ? (
            <span className="font-semibold text-foreground">{data.language}</span>
          ) : null}
          <span className="font-mono text-[11px] tabular-nums">
            {data.totalLines} {data.totalLines === 1 ? "line" : "lines"} · {formatByteSize(data.byteSize)}
          </span>
          {createdAgo ? <span>{createdAgo}</span> : null}
        </>
      }
      ctaLabel="Open String"
      ctaHref={data.href}
    >
      {data.description ? (
        <p className={`text-sm leading-relaxed text-foreground ${expanded ? "wrap-anywhere" : "line-clamp-2"}`}>{data.description}</p>
      ) : null}

      <div className="overflow-hidden rounded-lg border border-border bg-muted/50 font-mono text-[11.5px] leading-relaxed">
        <pre
          key={data.uri}
          id={codeId}
          aria-label={data.filename}
          tabIndex={0}
          className="grid max-h-[60dvh] grid-cols-[auto_max-content] overflow-auto px-3 py-2 leading-5 whitespace-pre focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <span aria-hidden="true" className="min-w-9 pr-2.5 text-right text-muted-foreground/65 tabular-nums select-none">
            {lineNumbers}
          </span>
          <HighlightedCode source={expanded ? data.rawCode : data.codePreview.join("\n")}
            language={data.language} filename={data.filename} />
        </pre>
        {remaining > 0 && (
          <button
            type="button"
            aria-controls={codeId}
            aria-expanded={expanded}
            onClick={() => setExpandedUri(expanded ? null : data.uri)}
            className="flex min-h-10 w-full items-center justify-center gap-1.5 border-t border-border px-2 font-sans text-xs font-medium hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            <ChevronDown aria-hidden="true" className={expanded ? "size-4 rotate-180" : "size-4"} />
            {expanded ? "Collapse String" : "Show Full String"}
            {!expanded && (
              <span className="text-muted-foreground">({remaining} more {remaining === 1 ? "line" : "lines"})</span>
            )}
          </button>
        )}
      </div>
    </ForgeFolioShell>
  );
}
