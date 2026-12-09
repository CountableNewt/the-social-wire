"use client";

import { Code2 } from "lucide-react";
import type { ForgeStringEmbed } from "@/lib/forgeEmbed/forgeEmbedTypes";
import { ForgeFolioShell } from "./ForgeFolioShell";
import { ForgeCopyButton, formatByteSize, formatRelativeDate } from "./ForgeIcons";

export function ForgeStringBody({ data }: { data: ForgeStringEmbed }) {
  const createdAgo = formatRelativeDate(data.createdAt);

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
        <p className="line-clamp-2 text-sm leading-relaxed text-foreground">{data.description}</p>
      ) : null}

      <div className="overflow-hidden rounded-lg border border-border bg-muted/50 font-mono text-[11.5px] leading-relaxed">
        <div className="overflow-x-auto py-2">
          {data.codePreview.map((line, index) => (
            <div
              key={index}
              className="grid grid-cols-[2.25rem_minmax(0,1fr)] px-3 py-0.5 whitespace-pre"
            >
              <span className="select-none pr-2.5 text-right text-muted-foreground/65 tabular-nums">
                {index + 1}
              </span>
              <span className="text-foreground">{line || " "}</span>
            </div>
          ))}
          {data.totalLines > data.codePreview.length ? (
            <div className="px-3 pt-1 text-[11px] text-muted-foreground">
              … +{data.totalLines - data.codePreview.length} more lines
            </div>
          ) : null}
        </div>
      </div>
    </ForgeFolioShell>
  );
}
