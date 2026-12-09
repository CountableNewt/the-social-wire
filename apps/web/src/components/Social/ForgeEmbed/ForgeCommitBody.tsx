"use client";

import { GitBranch, GitCommitHorizontal, Sparkles } from "lucide-react";
import type { ForgeCommitEmbed, ForgePipelineEmbed } from "@/lib/forgeEmbed/forgeEmbedTypes";
import { ForgeFolioShell } from "./ForgeFolioShell";
import { ForgeCopyButton, formatRelativeDate, providerDisplayName } from "./ForgeIcons";

export function ForgeCommitBody({ data }: { data: ForgeCommitEmbed }) {
  const providerName = providerDisplayName(data.provider);
  const shortSha = data.sha.slice(0, 7);
  const committedAgo = formatRelativeDate(data.committedAt);

  return (
    <ForgeFolioShell
      ariaLabel={`${providerName} Commit Preview`}
      anchorUrl={data.href}
      tone="emerald"
      mark={<GitCommitHorizontal aria-hidden="true" className="size-3.5" />}
      headerTitle={`${data.ownerHandle}/${data.repoName}`}
      headerSubtitle={`Commit ${shortSha}${data.branch ? ` on ${data.branch}` : ""} · ${providerName}`}
      headerHref={data.repoUrl}
      headerRight={<ForgeCopyButton value={data.sha} label={shortSha} compact />}
      dockLeft={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {data.additions !== undefined || data.deletions !== undefined ? (
            <span className="font-mono text-[11.5px] font-semibold tabular-nums">
              <span className="text-emerald-600 dark:text-emerald-400">+{data.additions ?? 0}</span>{" "}
              <span className="text-red-600 dark:text-red-400">−{data.deletions ?? 0}</span>
              {data.filesChanged !== undefined
                ? ` · ${data.filesChanged} ${data.filesChanged === 1 ? "file" : "files"}`
                : ""}
            </span>
          ) : null}
          {data.authorName ? <span className="truncate">{data.authorName}</span> : null}
          {committedAgo ? <span>{committedAgo}</span> : null}
        </span>
      }
      ctaLabel="View Commit"
      ctaHref={data.href}
    >
      <a
        href={data.href}
        target="_blank"
        rel="noopener noreferrer"
        className="line-clamp-2 text-[15.5px] font-bold leading-snug tracking-tight text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        {data.title}
      </a>

      {data.body ? (
        <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">{data.body}</p>
      ) : null}

      {data.diffLines.length > 0 ? (
        <div className="overflow-hidden rounded-lg border border-border bg-muted/50 font-mono text-[11px] leading-relaxed">
          {data.diffFile ? (
            <div className="truncate border-b border-border bg-muted/70 px-3 py-1 text-[11px] text-muted-foreground">
              {data.diffFile}
            </div>
          ) : null}
          <div className="overflow-x-auto py-1.5">
            {data.diffLines.map((line, index) => {
              const rowClass =
                line.kind === "add"
                  ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : line.kind === "del"
                    ? "bg-red-500/12 text-red-700 dark:text-red-300"
                    : "text-foreground";
              return (
                <div
                  key={index}
                  className={`grid grid-cols-[2.25rem_minmax(0,1fr)] px-2.5 py-0.5 whitespace-pre ${rowClass}`}
                >
                  <span className="select-none pr-2 text-right text-muted-foreground/65 tabular-nums">
                    {line.lineNumber ?? ""}
                  </span>
                  <span>{line.text}</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </ForgeFolioShell>
  );
}

export function ForgePipelineBody({ data }: { data: ForgePipelineEmbed }) {
  return (
    <ForgeFolioShell
      ariaLabel="Tangled Spindle CI Preview"
      anchorUrl={data.href}
      tone="emerald"
      mark={<Sparkles aria-hidden="true" className="size-3.5" />}
      headerTitle={`Spindle CI · ${data.ownerHandle}/${data.repoName}`}
      headerSubtitle={[data.spindle ?? "spindle.tangled.network", data.pipelineId ? `Run ${data.pipelineId}` : "Pipelines"]
        .filter(Boolean)
        .join(" · ")}
      headerHref={data.repoUrl}
      dockLeft={
        data.branch ? (
          <span className="inline-flex items-center gap-1 font-mono text-[11px]">
            <GitBranch aria-hidden="true" className="size-3" />
            {data.branch}
          </span>
        ) : null
      }
      ctaLabel="View Pipeline"
      ctaHref={data.href}
    >
      <a
        href={data.href}
        target="_blank"
        rel="noopener noreferrer"
        className="line-clamp-2 text-[15.5px] font-bold leading-snug tracking-tight text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        {data.title}
      </a>
      {data.description ? (
        <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">
          {data.description}
        </p>
      ) : null}
    </ForgeFolioShell>
  );
}
