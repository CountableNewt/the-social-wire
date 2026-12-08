"use client";

/* eslint-disable @next/next/no-img-element -- Publisher thumbnails use the bounded image proxy. */
import { useState } from "react";
import type { ComposeLinkPreview } from "@/lib/blueskyExternalEmbed";
import { useStandardSiteEmbed } from "@/hooks/useStandardSiteEmbed";
import { StandardSiteArticleCard } from "./StandardSiteArticleCard";
import { socialHttpsUrl } from "./socialUrls";

/** Full-size proxy: og:images over the 1 MB thumbnail cap still preview and are re-encoded on post. */
const proxiedImage = (url: string) => `/api/bluesky-card-thumb?${new URLSearchParams({ url, purpose: "original" })}`;

export function SocialComposeLinkCard({ preview, loading, unavailable, remove, disabled }: { preview?: ComposeLinkPreview; loading: boolean; unavailable: boolean; remove: () => void; disabled: boolean }) {
  const [failedImage, setFailedImage] = useState<string>();
  const article = useStandardSiteEmbed(preview?.uri);
  if (loading) return <p role="status" className="text-xs text-muted-foreground">Loading Link Preview…</p>;
  if (unavailable) return <p role="status" className="text-xs text-muted-foreground">Link Preview Unavailable. You Can Still Post the Link.</p>;
  if (!preview) return null;
  const image = socialHttpsUrl(preview.image);
  const removeButton = <button type="button" disabled={disabled} onClick={remove} className="inline-flex min-h-11 items-center rounded-md px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">Remove Link Preview</button>;
  // Match the feed: standard.site articles render as the full article card.
  if (article.data) return <div className="min-w-0"><StandardSiteArticleCard metadata={article.data} thumb={image} imageSrc={image && proxiedImage(image)} anchorUrl={preview.uri}>{removeButton}</StandardSiteArticleCard></div>;
  return <section aria-label="Link Preview" className="min-w-0 overflow-hidden rounded-xl border">
    {image && failedImage !== image ? <img src={proxiedImage(image)} alt="" className="max-h-48 w-full object-cover" onError={() => setFailedImage(image)} /> : null}
    <div className="space-y-1 p-3 [overflow-wrap:anywhere]">
      <p className="line-clamp-2 text-sm font-medium">{preview.title}</p>
      {preview.description ? <p className="line-clamp-3 text-xs text-muted-foreground">{preview.description}</p> : null}
      <a href={preview.uri} target="_blank" rel="noopener noreferrer" className="block truncate text-xs text-muted-foreground">{preview.uri}</a>
      <button type="button" disabled={disabled} onClick={remove} className="text-xs underline">Remove Link Preview</button>
    </div>
  </section>;
}
