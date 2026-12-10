"use client";

import { CircleDot, GitBranch, GitCommitHorizontal, GitFork, GitPullRequest, Star } from "lucide-react";
import type { ForgeRepoEmbed } from "@/lib/forgeEmbed/forgeEmbedTypes";
import { ForgeFolioShell } from "./ForgeFolioShell";
import { ForgeCopyButton, ForgeProviderMark, formatRelativeDate, providerDisplayName } from "./ForgeIcons";
import { ForgeLanguageBar } from "./ForgeLanguageBar";

export function ForgeRepoBody({ data }: { data: ForgeRepoEmbed }) {
  const providerName = providerDisplayName(data.provider);
  const subtitle =
    data.provider === "tangled"
      ? [data.knot, "org.tangled.repo"].filter(Boolean).join(" · ")
      : "PDS-Hosted Git · dev.knotless.repo";
  const commitAgo = formatRelativeDate(data.latestCommit?.committedAt);

  return (
    <ForgeFolioShell
      ariaLabel={`${providerName} Repository Preview`}
      anchorUrl={data.href}
      tone={data.provider === "tangled" ? "primary" : "teal"}
      mark={<ForgeProviderMark provider={data.provider} />}
      headerTitle={`${providerName} Repository`}
      headerSubtitle={subtitle}
      headerHref={data.href}
      headerRight={
        <div className="flex items-center gap-1.5">
          {data.stars !== undefined ? (
            <span className="inline-flex min-h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-semibold tabular-nums text-foreground">
              <Star aria-hidden="true" className="size-3.5 text-amber-500" />
              {data.stars}
            </span>
          ) : null}
          {data.cloneUrl ? <ForgeCopyButton value={data.cloneUrl} label="Clone" compact /> : null}
        </div>
      }
      dockLeft={
        data.latestCommit ? (
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <GitCommitHorizontal aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="font-mono text-[11px] font-semibold text-foreground">
              {data.latestCommit.sha.slice(0, 7)}
            </span>
            <span className="truncate">{data.latestCommit.message}</span>
            {commitAgo ? <span className="shrink-0 opacity-75">· {commitAgo}</span> : null}
          </span>
        ) : (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
            {data.forks !== undefined ? (
              <span className="inline-flex items-center gap-1">
                <GitFork aria-hidden="true" className="size-3.5" />
                {data.forks} forks
              </span>
            ) : null}
            {data.openIssues !== undefined ? (
              <span className="inline-flex items-center gap-1">
                <CircleDot aria-hidden="true" className="size-3.5" />
                {data.openIssues} issues
              </span>
            ) : null}
            {data.openPulls !== undefined ? (
              <span className="inline-flex items-center gap-1">
                <GitPullRequest aria-hidden="true" className="size-3.5" />
                {data.openPulls} PRs
              </span>
            ) : null}
            {data.spindle ? (
              <span className="font-mono text-[11px] opacity-80">{data.spindle}</span>
            ) : null}
          </span>
        )
      }
      ctaLabel="Open Repository"
      ctaHref={data.href}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-mono text-xs text-muted-foreground">
            {data.ownerHandle} /
          </div>
          <a
            href={data.href}
            target="_blank"
            rel="noopener noreferrer"
            className="block truncate text-[16px] font-bold leading-snug tracking-tight text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            {data.name}
          </a>
        </div>
        {data.defaultBranch ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-muted px-2.5 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
            <GitBranch aria-hidden="true" className="size-3" />
            {data.defaultBranch}
          </span>
        ) : null}
      </div>

      {data.description ? (
        <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">
          {data.description}
        </p>
      ) : null}

      {data.topics.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {data.topics.map(topic => (
            <span
              key={topic}
              className="rounded-full border border-border bg-muted/70 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground"
            >
              {topic}
            </span>
          ))}
        </div>
      ) : null}

      {data.languages.length > 0 ? <ForgeLanguageBar languages={data.languages} /> : null}

      {data.latestCommit &&
      (data.openIssues !== undefined || data.openPulls !== undefined || data.forks !== undefined) ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
          {data.forks !== undefined ? (
            <span className="inline-flex items-center gap-1">
              <GitFork aria-hidden="true" className="size-3.5" />
              {data.forks} forks
            </span>
          ) : null}
          {data.openIssues !== undefined ? (
            <span className="inline-flex items-center gap-1">
              <CircleDot aria-hidden="true" className="size-3.5" />
              {data.openIssues} open issues
            </span>
          ) : null}
          {data.openPulls !== undefined ? (
            <span className="inline-flex items-center gap-1">
              <GitPullRequest aria-hidden="true" className="size-3.5" />
              {data.openPulls} open PRs
            </span>
          ) : null}
        </div>
      ) : null}
    </ForgeFolioShell>
  );
}
