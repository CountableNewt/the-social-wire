"use client";

import { Maximize2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { currentPodcastChapter, usePodcastChapters } from "@/hooks/usePodcastChapters";
import { PodcastArtwork } from "./PodcastArtwork";
import { PodcastPlaybackSettings } from "./PodcastPlaybackSettings";
import { usePodcastPlayer } from "./PodcastPlayerProvider";
import { PodcastTransport } from "./PodcastTransport";

export function PodcastMiniPlayer({ floating }: { floating?: { expand: () => void; close: () => void } }) {
  const { nowPlaying, currentTime } = usePodcastPlayer();
  const { chapters } = usePodcastChapters(nowPlaying?.episode);
  if (!nowPlaying) return null;

  const { episode, showTitle, artworkUrl } = nowPlaying;
  const chapter = currentPodcastChapter(chapters, currentTime);
  const artwork = chapter?.artworkUrl || artworkUrl || episode.showArtworkUrl;
  return <section aria-label={floating ? "Floating Podcast Player" : "Podcast Mini Player"} data-podcast-preview={floating ? undefined : ""} className="flex min-w-0 flex-col gap-3">
    <div className="flex items-center gap-3">
      <PodcastArtwork key={artwork} src={artwork} className="size-16" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs text-muted-foreground">{showTitle}</p>
        <h3 className="line-clamp-2 wrap-anywhere text-sm font-semibold leading-snug">{episode.title}</h3>
        {chapter && <p className="truncate text-xs text-primary">{chapter.title}</p>}
      </div>
      {floating && <div className="flex flex-col">
        <Button size="icon-sm" variant="ghost" aria-label="Close Podcast Player" title="Stop and Close" onClick={floating.close}><X /></Button>
        <Button size="icon-sm" variant="ghost" aria-label="Expand Podcast Player" title="Show Episode Details" onClick={floating.expand}><Maximize2 /></Button>
      </div>}
    </div>
    <PodcastTransport compact />
    <PodcastPlaybackSettings />
  </section>;
}
