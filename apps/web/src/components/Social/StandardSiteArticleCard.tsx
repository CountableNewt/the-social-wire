"use client";
/* eslint-disable @next/next/no-img-element -- Preserve publisher image formats. */
import { ArticleModerationGate } from "@/components/shared/ArticleModerationGate";
import { ArticleContentLabels } from "@/components/shared/ArticleContentLabels";
import { useState, type ReactNode } from "react";
import { BookOpen, Newspaper } from "lucide-react";
import { CachedImage } from "@/components/shared/CachedImage";
import type { StandardSiteEmbed } from "@/lib/standardSiteEmbedClient";
import { socialHttpsUrl } from "./socialUrls";

export function StandardSiteArticleCard({ metadata, thumb, imageSrc, children, anchorUrl = metadata.articleUrl }: { metadata: StandardSiteEmbed; thumb?: string; imageSrc?: string; children?: ReactNode; anchorUrl?: string }) {
  const thumbUrl = socialHttpsUrl(thumb);
  // Composer previews pass a proxied source for publisher og:images.
  const image = thumbUrl && (imageSrc ?? thumbUrl);
  const [failedImage, setFailedImage] = useState<string>();
  const icon = socialHttpsUrl(metadata.publicationIconUrl);
  const [failedIcon, setFailedIcon] = useState<string>();
  const linkStyle = "inline-flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";
  return <ArticleModerationGate identity={metadata.articleUrl} contentLabels={metadata.contentLabels}><section aria-label="Article Preview" className="overflow-hidden rounded-xl border bg-muted/30" onClick={event => event.stopPropagation()}>
    <a href={metadata.articleUrl} target="_blank" rel="noopener noreferrer" className="block hover:bg-muted/60">
      {image && failedImage !== image ? <div data-social-feed-section={JSON.stringify([anchorUrl, "preview-image"])} className="relative h-48 w-full bg-muted sm:h-60"><img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-contain" onError={() => setFailedImage(image)} /></div> : null}
      <div data-social-feed-section={JSON.stringify([anchorUrl, "preview-body"])} className="space-y-2 p-3">
        <p className="text-sm font-semibold">{metadata.title}</p>
        <ArticleContentLabels contentLabels={metadata.contentLabels} />
        {metadata.description ? <p className="line-clamp-3 text-sm text-muted-foreground">{metadata.description}</p> : null}
      </div>
    </a>
    <a data-social-feed-section={JSON.stringify([anchorUrl, "preview-publication"])} href={metadata.publicationUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 px-3 pb-3 text-sm font-medium hover:underline">
      {icon && failedIcon !== icon
        ? <CachedImage src={icon} alt="" width={20} height={20} aria-hidden className="size-5 shrink-0 rounded-sm object-cover" onError={() => setFailedIcon(icon)} />
        : <Newspaper className="size-4 shrink-0" aria-hidden="true" />}
      {metadata.publicationName}
    </a>
    <div data-social-feed-section={JSON.stringify([anchorUrl, "preview-actions"])} className="flex flex-wrap items-center gap-1 border-t p-1">
      <a className={linkStyle} href={metadata.articleUrl} target="_blank" rel="noopener noreferrer"><BookOpen className="size-4" aria-hidden="true" />Read Article</a>
      <a className={linkStyle} href={metadata.publicationUrl} target="_blank" rel="noopener noreferrer">View Publication</a>
      {children}
    </div>
  </section></ArticleModerationGate>;
}
