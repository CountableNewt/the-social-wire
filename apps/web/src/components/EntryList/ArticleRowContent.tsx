"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ArticleContentLabels } from "@/components/shared/ArticleContentLabels";
import { CachedImage } from "@/components/shared/CachedImage";
import { PublicationChip } from "@/components/shared/PublicationChip";
import { decodeHtmlEntities } from "@/lib/decodeHtmlEntities";
import { thumbnailImageSrcAttempts } from "@/lib/publicResourceUrl";
import { cn } from "@/lib/utils";

interface ArticleRowContentProps {
  title: string;
  summary?: string;
  thumbnailUrl?: string;
  thumbnailFallbackUrl?: string;
  imageFallback?: ReactNode;
  publication?: { name: string; faviconUrl?: string };
  formattedDate?: string;
  contentLabels?: string[];
  showUnreadChrome?: boolean;
  actions?: ReactNode;
  footer?: ReactNode;
}

export function ArticleRowContent({
  title, summary, thumbnailUrl, thumbnailFallbackUrl, imageFallback,
  publication, formattedDate, contentLabels, showUnreadChrome, actions, footer,
}: ArticleRowContentProps) {
  const thumbAttempts = useMemo(
    () =>
      thumbnailImageSrcAttempts(thumbnailUrl, thumbnailFallbackUrl),
    [thumbnailUrl, thumbnailFallbackUrl],
  );
  const displayTitle = useMemo(
    () => decodeHtmlEntities(title),
    [title],
  );
  const displaySummary = useMemo(
    () => (summary ? decodeHtmlEntities(summary) : undefined),
    [summary],
  );
  const [attemptIdx, setAttemptIdx] = useState(0);
  const activeThumbSrc = thumbAttempts[attemptIdx];

  return <>
    <div className="relative aspect-[1.08] w-full shrink-0 self-center overflow-hidden rounded-md border border-border/70 bg-muted/40">
      {activeThumbSrc ? (
        <CachedImage
          src={activeThumbSrc}
          alt=""
          width={192}
          height={178}
          loading="lazy"
          className="absolute inset-0 size-full object-cover"
          onError={() => setAttemptIdx(i => Math.min(i + 1, thumbAttempts.length))}
        />
      ) : imageFallback ?? (thumbAttempts.length > 0 ? (
        <span className="absolute inset-0 bg-muted/30" aria-hidden />
      ) : null)}
      {showUnreadChrome ? (
        <span
          className="absolute right-2 top-2 size-2 rounded-full bg-primary ring-2 ring-background"
          aria-hidden
        />
      ) : null}
    </div>
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {publication?.faviconUrl ? (
          <PublicationChip
            publication={publication}
            className="max-w-[12rem] border-0 bg-transparent px-0 py-0 text-foreground/80"
          />
        ) : publication ? (
          <span className="max-w-full truncate font-semibold text-foreground/80">{publication.name}</span>
        ) : null}
        {publication && formattedDate ? <span aria-hidden>•</span> : null}
        {formattedDate && <span>{formattedDate}</span>}
        <ArticleContentLabels contentLabels={contentLabels} />
      </div>
      <p data-authored-content=""
        className={cn(
          "line-clamp-2 text-base font-semibold leading-snug text-foreground underline-offset-4 group-hover/entry-row:underline",
          showUnreadChrome && "font-bold",
          actions && !displaySummary && "pr-8",
        )}
      >
        {displayTitle}
      </p>
      {displaySummary ? (
        <p data-authored-content="" className={cn("line-clamp-2 text-sm leading-5 text-muted-foreground", actions && "pr-8")}>
          {displaySummary}
        </p>
      ) : null}
      {footer}
      {actions && <div className="absolute bottom-2.5 right-2.5 flex items-center">{actions}</div>}
    </div>
  </>;
}
