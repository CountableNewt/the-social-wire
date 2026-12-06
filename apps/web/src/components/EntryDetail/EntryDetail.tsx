"use client";

import { ArticleModerationGate } from "@/components/shared/ArticleModerationGate";
import { ArticleContentLabels } from "@/components/shared/ArticleContentLabels";
import { useMemo } from "react";
import { ExternalLink } from "lucide-react";
import { ArticleContent } from "@/components/EntryDetail/ArticleContent";
import { EntryArticleEmbed } from "@/components/EntryDetail/EntryArticleEmbed";
import { Skeleton } from "@/components/ui/skeleton";
import { useEntry } from "@/hooks/useEntries";
import {
  lockedEntryArticlePresentation,
  type EntryArticlePresentation,
} from "@/lib/entryArticlePresentation";
import { outboundLinkProps } from "@/lib/outboundLinks";
import { normalizeHttpUrlToHttps } from "@/lib/publicResourceUrl";
import { sanitizeHTMLWithLinks } from "@/lib/sanitize";
import { cn } from "@/lib/utils";

interface EntryDetailProps {
  entryId: string;
}

export function EntryDetail({ entryId }: EntryDetailProps) {
  const { data: entry, isLoading, error } = useEntry(entryId);

  const safeHTML = useMemo(
    () => sanitizeHTMLWithLinks(entry?.contentHtml ?? ""),
    [entry?.contentHtml]
  );

  const presentation: EntryArticlePresentation | null = entry
    ? lockedEntryArticlePresentation(entryId, {
        contentHtml: safeHTML,
        embedUrl: entry.embedUrl,
        originalUrl: entry.originalUrl,
      })
    : null;

  const showEmbed = presentation === "embed" && Boolean(entry?.embedUrl);

  const canonicalArticleHref =
    entry?.embedUrl ?? entry?.originalUrl
      ? normalizeHttpUrlToHttps(
          entry?.embedUrl ?? entry?.originalUrl ?? ""
        )
      : undefined;

  if (isLoading) {
    return (
      <div className="space-y-4 p-4 sm:p-6">
        <Skeleton className="h-10 w-full max-w-xs" />
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-4 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !entry) {
    return (
      <div className="flex h-full items-center justify-center px-4 py-8 text-sm text-muted-foreground">
        Failed to load entry.
      </div>
    );
  }

  return (
    <ArticleModerationGate identity={entry.entryId} contentLabels={entry.contentLabels}>
    <article
      data-analytics-subject={entry.entryId}
      data-analytics-surface="article-reader"
      className={cn(
        "flex min-h-0 w-full max-w-none flex-1 flex-col px-3 pb-8 pt-1 sm:px-4 sm:pt-2 md:px-6 lg:px-8",
        showEmbed ? "md:pb-2" : "md:pb-8 lg:pb-10"
      )}
    >
      <div
        className={cn(
          "order-1 flex min-h-0 flex-col md:order-2",
          showEmbed && "flex-1"
        )}
      >
        <ArticleContentLabels contentLabels={entry.contentLabels} />
        {canonicalArticleHref && !showEmbed ? (
          <div className="mt-3 flex flex-wrap sm:mt-4">
            <a
              href={canonicalArticleHref}
              {...outboundLinkProps}
              className="inline-flex min-h-[44px] min-w-0 items-center gap-1 py-2 text-xs font-medium text-[var(--purple-foreground)] underline decoration-[var(--purple-border)] underline-offset-4 transition-colors hover:text-primary hover:decoration-primary sm:min-h-0 sm:text-sm sm:py-0"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              View original
            </a>
          </div>
        ) : null}

        {showEmbed ? (
          <div className="-mx-3 flex min-h-0 flex-1 flex-col sm:-mx-4 md:-mx-6 lg:-mx-8">
            <EntryArticleEmbed
              url={entry.embedUrl!}
              title={entry.title}
              className="min-h-0 flex-1"
              expectedAtUri={entry.entryId}
              fallbackContent={
                safeHTML.trim() ? (
                  <ArticleContent html={safeHTML} />
                ) : undefined
              }
            />
          </div>
        ) : null}

        {!showEmbed ? (
          !safeHTML.trim() ? (
            <p className="text-sm text-muted-foreground">
              No embed URL or HTML body is available for this entry.
            </p>
          ) : (
            <ArticleContent html={safeHTML} />
          )
        ) : null}
      </div>

    </article>
    </ArticleModerationGate>
  );
}
