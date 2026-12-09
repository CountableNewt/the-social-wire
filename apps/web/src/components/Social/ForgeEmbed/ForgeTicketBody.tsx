"use client";

import {
  CheckCircle2,
  CircleDot,
  GitBranch,
  GitMerge,
  GitPullRequest,
  MessageSquare,
} from "lucide-react";
import type { ForgeTicketEmbed } from "@/lib/forgeEmbed/forgeEmbedTypes";
import { ForgeFolioShell, type ForgeFolioTone } from "./ForgeFolioShell";
import { formatRelativeDate, providerDisplayName } from "./ForgeIcons";

function stateBadge(kind: ForgeTicketEmbed["kind"], state: ForgeTicketEmbed["state"]) {
  if (state === "merged") {
    return {
      label: "Merged",
      tone: "primary" as ForgeFolioTone,
      className: "border-primary/30 bg-primary/15 text-primary",
      Icon: GitMerge,
    };
  }
  if (state === "closed") {
    return {
      label: "Closed",
      tone: "slate" as ForgeFolioTone,
      className: "border-border bg-muted text-muted-foreground",
      Icon: CheckCircle2,
    };
  }
  return {
    label: "Open",
    tone: (kind === "pull" ? "primary" : "emerald") as ForgeFolioTone,
    className:
      "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    Icon: kind === "pull" ? GitPullRequest : CircleDot,
  };
}

export function ForgeTicketBody({ data }: { data: ForgeTicketEmbed }) {
  const providerName = providerDisplayName(data.provider);
  const isPull = data.kind === "pull";
  const badge = stateBadge(data.kind, data.state);
  const StateIcon = badge.Icon;
  const createdAgo = formatRelativeDate(data.createdAt);
  const subtitleParts = [
    isPull ? "Pull Request" : "Issue",
    data.number ? `#${data.number}` : undefined,
    data.roundCount ? `Round ${data.roundCount}` : undefined,
    providerName,
  ].filter(Boolean);

  return (
    <ForgeFolioShell
      ariaLabel={`${providerName} ${isPull ? "Pull Request" : "Issue"} Preview`}
      anchorUrl={data.href}
      tone={badge.tone}
      mark={
        isPull ? (
          <GitPullRequest aria-hidden="true" className="size-3.5" />
        ) : (
          <CircleDot aria-hidden="true" className="size-3.5" />
        )
      }
      headerTitle={`${data.ownerHandle}/${data.repoName}`}
      headerSubtitle={subtitleParts.join(" · ")}
      headerHref={data.repoUrl}
      headerRight={
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
        >
          <StateIcon aria-hidden="true" className="size-3" />
          {badge.label}
        </span>
      }
      dockLeft={
        <>
          {data.authorHandle ? (
            <span className="truncate">
              by <strong className="font-semibold text-foreground">@{data.authorHandle}</strong>
            </span>
          ) : null}
          {createdAgo ? <span>{createdAgo}</span> : null}
          {data.commentCount !== undefined ? (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <MessageSquare aria-hidden="true" className="size-3.5" />
              {data.commentCount}
            </span>
          ) : null}
        </>
      }
      ctaLabel={isPull ? "Review Pull Request" : "View Issue"}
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

      {isPull && (data.targetBranch || data.sourceBranch) ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground">
            <GitBranch aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">
              {data.targetBranch ?? "main"}
              {data.sourceBranch ? ` ← ${data.sourceBranch}` : ""}
            </span>
          </span>
          {data.roundCount ? (
            <span className="rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-primary">
              {data.roundCount} {data.roundCount === 1 ? "round" : "rounds"}
            </span>
          ) : null}
        </div>
      ) : null}

      {data.bodyExcerpt ? (
        <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">
          {data.bodyExcerpt}
        </p>
      ) : null}

      {data.labels.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {data.labels.map(label => (
            <span
              key={label}
              className="rounded-full border border-border bg-muted/70 px-2.5 py-0.5 text-[11px] font-semibold text-muted-foreground"
            >
              {label}
            </span>
          ))}
        </div>
      ) : null}
    </ForgeFolioShell>
  );
}
