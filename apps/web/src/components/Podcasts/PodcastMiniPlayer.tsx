"use client";

import { currentPodcastChapter, usePodcastChapters } from "@/hooks/usePodcastChapters";
import { PodcastArtwork } from "./PodcastArtwork";
import { PodcastPlaybackSettings } from "./PodcastPlaybackSettings";
import { usePodcastPlayer } from "./PodcastPlayerProvider";
import { PodcastTransport } from "./PodcastTransport";

export function PodcastMiniPlayer() {
  const { nowPlaying, currentTime } = usePodcastPlayer();
  const { chapters } = usePodcastChapters(nowPlaying?.episode);
  if (!nowPlaying) return null;

  const { episode, showTitle, artworkUrl } = nowPlaying;
  const chapter = currentPodcastChapter(chapters, currentTime);
  const artwork = chapter?.artworkUrl || artworkUrl || episode.showArtworkUrl;
  return <section aria-label="Podcast Mini Player" className="flex min-w-0 flex-col gap-3">
    <div className="flex items-center gap-3">
      <PodcastArtwork key={artwork} src={artwork} className="size-16" />
      <div className="min-w-0">
        <p className="truncate text-xs text-muted-foreground">{showTitle}</p>
        <h3 className="line-clamp-2 text-sm font-semibold leading-snug">{episode.title}</h3>
        {chapter && <p className="truncate text-xs text-primary">{chapter.title}</p>}
      </div>
    </div>
    <PodcastTransport compact />
    <PodcastPlaybackSettings />
  </section>;
}
