"use client";
/* eslint-disable @next/next/no-img-element -- Preserve tile preview image formats. */

import { useContext, useState, type ReactNode } from "react";
import type { AppBskyEmbedExternal } from "@atproto/api";
import { Boxes, ExternalLink, Play } from "lucide-react";
import { useWebTile, useWebTilePreviewUrl } from "@/hooks/useWebTile";
import { webTileFallbackUrl, type WebTileReference } from "@/lib/webTileReference";
import { socialHttpsUrl } from "./socialUrls";
import { SocialFeedViewportContext } from "./SocialFeedViewportContext";
import { SocialFeedViewportBoundary } from "./SocialFeedViewportBoundary";
import { SocialWebTileRunner } from "./SocialWebTileRunner";
import { Button } from "@/components/ui/button";

/**
 * Renders a DASL Web Tile (ing.dasl.masl) as a static preview card first,
 * loading the sandboxed interactive frame only on explicit user action.
 */
export function SocialWebTileEmbed({
  tileRef,
  external,
  href,
  fallback,
}: {
  tileRef: WebTileReference;
  external?: AppBskyEmbedExternal.ViewExternal;
  href?: string;
  fallback: ReactNode;
}) {
  const viewport = useContext(SocialFeedViewportContext);
  const { data } = useWebTile(tileRef);
  const [running, setRunning] = useState(false);

  const screenshotUrl = useWebTilePreviewUrl(data?.did, data?.screenshot);
  const iconUrl = useWebTilePreviewUrl(data?.did, data?.icon);

  const bounded = (node: ReactNode) =>
    viewport ? <SocialFeedViewportBoundary {...viewport}>{node}</SocialFeedViewportBoundary> : node;

  if (!data) return bounded(fallback);

  const fallbackHref = webTileFallbackUrl(data.uri, href ?? data.fallbackUrl);
  const posterUrl = screenshotUrl ?? socialHttpsUrl(external?.thumb);

  if (running) {
    return bounded(
      <SocialWebTileRunner
        metadata={data}
        fallbackHref={fallbackHref}
        onClose={() => setRunning(false)}
      />,
    );
  }

  return bounded(
    <div
      data-testid="web-tile-card"
      className="overflow-hidden rounded-xl border bg-muted/30"
    >
      {posterUrl ? (
        <div
          data-social-feed-section={JSON.stringify([data.uri, "preview-image"])}
          className="relative h-48 w-full bg-muted sm:h-60"
        >
          <img
            src={posterUrl}
            alt={data.screenshot?.label || data.name}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover"
          />
        </div>
      ) : null}

      <div
        data-social-feed-section={JSON.stringify([data.uri, "preview-body"])}
        className="flex flex-col gap-2.5 p-3"
      >
        <div className="flex items-start gap-2.5">
          {iconUrl ? (
            <img
              src={iconUrl}
              alt=""
              width={36}
              height={36}
              className="size-9 shrink-0 rounded-lg border object-cover"
            />
          ) : (
            <div
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted text-muted-foreground"
            >
              <Boxes className="size-4" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="truncate text-sm font-semibold">{data.name}</p>
              <span className="shrink-0 rounded-full border bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                Web Tile
              </span>
            </div>
            {data.description ? (
              <p className="mt-0.5 line-clamp-3 text-sm text-muted-foreground">
                {data.description}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <Button
            type="button"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setRunning(true)}
          >
            <Play className="size-3.5" aria-hidden="true" />
            <span>Run Tile</span>
          </Button>
          <a
            href={fallbackHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
            <span>Open Externally</span>
          </a>
        </div>
      </div>
    </div>,
  );
}
