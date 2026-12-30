"use client";
/* eslint-disable @next/next/no-img-element -- Preserve publisher image formats. */
import { memo, useContext, useEffect, useRef, useState } from "react";
import type { AppBskyEmbedExternal } from "@atproto/api";
import { socialHttpsUrl } from "./socialUrls";
import { atmoRsvpEventReference } from "@/lib/atmoRsvpEmbedClient";
import { forgeEmbedReference } from "@/lib/forgeEmbed/forgeEmbedClient";
import { webTileReferenceFromExternal } from "@/lib/webTileReference";
import { SocialStandardSiteEmbed } from "./SocialStandardSiteEmbed";
import { SocialAtmoRsvpEmbed } from "./SocialAtmoRsvpEmbed";
import { SocialForgeEmbed } from "./ForgeEmbed/SocialForgeEmbed";
import { SocialWebTileEmbed } from "./SocialWebTileEmbed";
import { SocialFeedViewportContext } from "./SocialFeedViewportContext";
import { SocialFeedViewportBoundary } from "./SocialFeedViewportBoundary";

export const SocialExternalEmbed = memo(function SocialExternalEmbed({
  external,
  href,
  recordEmbed,
}: {
  external: AppBskyEmbedExternal.ViewExternal;
  href: string;
  recordEmbed?: unknown;
}) {
  const container = useRef<HTMLDivElement>(null);
  const viewport = useContext(SocialFeedViewportContext);
  const [nearby, setNearby] = useState(false);
  const feedContainer = viewport?.container;
  useEffect(() => {
    if (!container.current) return;
    if (typeof IntersectionObserver === "undefined") return;
    // The timeline scrolls inside a clipped pane. Expanding the browser viewport
    // alone still clips offscreen rows at the pane before the observer sees them.
    // Profile, thread, notification and search screens also use scroll panes
    // but do not provide the timeline's scroll-restoration context.
    const root = feedContainer?.current ?? container.current.closest<HTMLElement>(".overflow-y-auto, .overflow-auto");
    const lookahead = Math.min(2400, Math.max(800, 2 * (root?.clientHeight || window.innerHeight)));
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setNearby(true);
        observer.disconnect();
      }
    }, { root, rootMargin: `${lookahead}px 0px` });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, [feedContainer]);
  const thumb = socialHttpsUrl(external.thumb);
  const fallback = <a href={href} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl border bg-muted/30 hover:bg-muted/60">
    {thumb ? <div data-social-feed-section={JSON.stringify([href, "preview-image"])} className="relative h-48 w-full bg-muted sm:h-60"><img src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-cover" /></div> : null}
    <div data-social-feed-section={JSON.stringify([href, "preview-body"])} className="flex flex-col gap-1 p-3">
      <p className="text-sm font-medium">{external.title}</p>
      <p className="line-clamp-3 text-sm text-muted-foreground">{external.description}</p>
      <p className="text-xs text-muted-foreground">{new URL(href).hostname}</p>
    </div>
  </a>;
  const tileRef = webTileReferenceFromExternal(href, recordEmbed);
  const enhanced = tileRef
    ? <SocialWebTileEmbed key={tileRef.uri} tileRef={tileRef} external={external} href={href} fallback={fallback} />
    : atmoRsvpEventReference(href)
      ? <SocialAtmoRsvpEmbed key={href} external={external} href={href} fallback={fallback} />
      : forgeEmbedReference(href)
        ? <SocialForgeEmbed key={href} external={external} href={href} fallback={fallback} />
        : <SocialStandardSiteEmbed key={href} external={external} href={href} fallback={fallback} />;
  const content = <div ref={container}>{nearby ? enhanced : fallback}</div>;
  // The near-viewport switch can immediately reveal already-cached metadata.
  return viewport ? <SocialFeedViewportBoundary {...viewport}>{content}</SocialFeedViewportBoundary> : content;
});
