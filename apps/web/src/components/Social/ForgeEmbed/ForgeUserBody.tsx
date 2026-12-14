"use client";
/* eslint-disable @next/next/no-img-element -- Preserve publisher image formats. */

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { BookMarked, MapPin, UserRound } from "lucide-react";
import type { ForgeUserEmbed } from "@/lib/forgeEmbed/forgeEmbedTypes";
import { ForgeFolioShell } from "./ForgeFolioShell";
import { ForgeProviderMark, providerDisplayName } from "./ForgeIcons";

export function ForgeUserBody({ data }: { data: ForgeUserEmbed }) {
  const terms = useSocialTerminology();
  const providerName = providerDisplayName(data.provider);
  const subtitle =
    data.provider === "tangled"
      ? "org.tangled.actor.profile"
      : "PDS-Native Forge · Knotless";
  const displayTitle = data.displayName ?? `@${data.handle}`;

  return (
    <ForgeFolioShell
      ariaLabel={`${providerName} Developer Profile Preview`}
      anchorUrl={data.href}
      tone={data.provider === "tangled" ? "primary" : "teal"}
      mark={<ForgeProviderMark provider={data.provider} />}
      headerTitle={`${providerName} Profile`}
      headerSubtitle={subtitle}
      headerHref={data.href}
      dockLeft={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
          {data.repoCount !== undefined ? (
            <span>
              <strong className="font-semibold text-foreground">{data.repoCount}</strong>{" "}
              {data.repoCount === 1 ? "repo" : "repos"}
            </span>
          ) : null}
          {data.stringCount !== undefined && data.stringCount > 0 ? (
            <span>
              <strong className="font-semibold text-foreground">{data.stringCount}</strong>{" "}
              {data.stringCount === 1 ? "string" : "strings"}
            </span>
          ) : null}
          {data.followersCount !== undefined ? (
            <span>
              <strong className="font-semibold text-foreground">{data.followersCount}</strong>{" "}
              {data.followersCount === 1 ? terms.follower : terms.followers}
            </span>
          ) : null}
        </span>
      }
      ctaLabel="View Profile"
      ctaHref={data.href}
    >
      <div className="flex items-center gap-3">
        {data.avatarUrl ? (
          <img
            src={data.avatarUrl}
            alt={displayTitle}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="size-11 shrink-0 rounded-xl border border-border bg-muted object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-muted text-muted-foreground"
          >
            <UserRound className="size-5" />
          </span>
        )}
        <div className="min-w-0">
          <a
            href={data.href}
            target="_blank"
            rel="noopener noreferrer"
            className="block truncate text-[15.5px] font-bold leading-snug text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            {displayTitle}
          </a>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span className="truncate font-mono">@{data.handle}</span>
            {data.pronouns ? <span>· {data.pronouns}</span> : null}
            {data.location ? (
              <span className="inline-flex items-center gap-1">
                · <MapPin aria-hidden="true" className="size-3" />
                {data.location}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {data.description ? (
        <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">
          {data.description}
        </p>
      ) : null}

      {data.pinnedRepos.length > 0 ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {data.pinnedRepos.map(repo => (
            <a
              key={repo.url}
              href={repo.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-muted/45 px-3 py-2 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex items-center gap-1.5 font-mono text-xs font-semibold text-foreground">
                <BookMarked aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
                <span className="truncate">{repo.name}</span>
              </span>
              {repo.description ? (
                <span className="line-clamp-1 text-[11.5px] text-muted-foreground">
                  {repo.description}
                </span>
              ) : null}
            </a>
          ))}
        </div>
      ) : null}
    </ForgeFolioShell>
  );
}
