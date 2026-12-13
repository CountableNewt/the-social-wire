"use client";
/* eslint-disable @next/next/no-img-element -- Preserve publisher image formats. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BookOpen, ExternalLink, Newspaper } from "lucide-react";
import { ArticleContentLabels } from "@/components/shared/ArticleContentLabels";
import { ArticleModerationGate } from "@/components/shared/ArticleModerationGate";
import { CachedImage } from "@/components/shared/CachedImage";
import type { StandardSiteEmbed } from "@/lib/standardSiteEmbedClient";
import { ensurePublicationFontsLoaded, resolveStandardSiteCardTheme } from "@/lib/standardSiteTheme";
import { socialHttpsUrl } from "./socialUrls";

function publicationHostname(rawUrl: string): string | undefined {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

export function StandardSiteArticleCard({
  metadata,
  thumb,
  imageSrc,
  headerActions,
  readLaterAction,
  footerActions,
  statusNotice,
  children,
  anchorUrl = metadata.articleUrl,
}: {
  metadata: StandardSiteEmbed;
  thumb?: string;
  imageSrc?: string;
  headerActions?: ReactNode;
  readLaterAction?: ReactNode;
  footerActions?: ReactNode;
  statusNotice?: ReactNode;
  children?: ReactNode;
  anchorUrl?: string;
}) {
  const thumbUrl = socialHttpsUrl(thumb);
  // Composer previews pass a proxied source for publisher og:images.
  const image = thumbUrl && (imageSrc ?? thumbUrl);
  const [failedImage, setFailedImage] = useState<string>();
  const icon = socialHttpsUrl(metadata.publicationIconUrl);
  const [failedIcon, setFailedIcon] = useState<string>();
  const resolvedTheme = useMemo(() => resolveStandardSiteCardTheme(metadata.theme), [metadata.theme]);
  const hasImage = Boolean(image && failedImage !== image);
  const host = useMemo(() => publicationHostname(metadata.publicationUrl), [metadata.publicationUrl]);

  useEffect(() => {
    ensurePublicationFontsLoaded(resolvedTheme.googleFamilies);
  }, [resolvedTheme.googleFamilies]);

  return (
    <ArticleModerationGate identity={metadata.articleUrl} contentLabels={metadata.contentLabels}>
      <section
        aria-label="Article Preview"
        style={resolvedTheme.style}
        className="stansite-folio flex flex-col gap-2 overflow-hidden rounded-[18px] p-2"
        onClick={event => event.stopPropagation()}
      >
        <div
          data-social-feed-section={JSON.stringify([anchorUrl, "preview-publication"])}
          className="flex flex-wrap items-center justify-between gap-2 px-1.5 pt-0.5"
        >
          <div className="flex min-w-0 flex-col">
            <a
              href={metadata.publicationUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-w-0 items-center gap-2 rounded-md text-sm font-bold leading-tight hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            >
              {icon && failedIcon !== icon ? (
                <CachedImage
                  src={icon}
                  alt=""
                  width={26}
                  height={26}
                  aria-hidden
                  className="size-6.5 shrink-0 rounded-md object-cover shadow-xs ring-1 ring-current/25"
                  onError={() => setFailedIcon(icon)}
                />
              ) : (
                <span className="flex size-6.5 shrink-0 items-center justify-center rounded-md bg-current/15 ring-1 ring-current/25" aria-hidden="true">
                  <Newspaper className="size-3.5 shrink-0" aria-hidden="true" />
                </span>
              )}
              <span className="truncate">{metadata.publicationName}</span>
            </a>
            {host ? <span className="truncate pl-8.5 text-[11px] leading-tight opacity-75">{host}</span> : null}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <a
              href={metadata.publicationUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="stansite-btn-on-accent inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring"
            >
              <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
              View Publication
            </a>
            {headerActions}
          </div>
        </div>

        <div className="stansite-sheet overflow-hidden rounded-xl">
          <a
            href={metadata.articleUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="block focus-visible:outline-2 focus-visible:outline-ring"
          >
            {hasImage ? (
              <div data-social-feed-section={JSON.stringify([anchorUrl, "preview-image"])} className="relative h-48 w-full bg-muted sm:h-60">
                <img
                  src={image}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full object-cover"
                  onError={() => setFailedImage(image)}
                />
                <div aria-hidden="true" className="stansite-hero-melt pointer-events-none absolute inset-0" />
              </div>
            ) : null}
            <div
              data-social-feed-section={JSON.stringify([anchorUrl, "preview-body"])}
              className={`space-y-1.5 px-4 pb-3.5 ${hasImage ? "pt-2" : "pt-4"}`}
            >
              <p className="stansite-title text-lg font-bold leading-snug tracking-tight">{metadata.title}</p>
              <ArticleContentLabels contentLabels={metadata.contentLabels} />
              {metadata.description ? (
                <p className="stansite-excerpt line-clamp-3 text-sm leading-relaxed">{metadata.description}</p>
              ) : null}
            </div>
          </a>

          <div
            data-social-feed-section={JSON.stringify([anchorUrl, "preview-actions"])}
            className="stansite-dock flex flex-wrap items-center gap-2 px-3.5 py-2.5"
          >
            <a
              href={metadata.articleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="stansite-btn-accent inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-ring"
            >
              <BookOpen className="size-3.5 shrink-0" aria-hidden="true" />
              Open Article
            </a>
            {readLaterAction}
            {footerActions || children ? (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {footerActions}
                {children}
              </div>
            ) : null}
            {statusNotice}
          </div>
        </div>
      </section>
    </ArticleModerationGate>
  );
}
