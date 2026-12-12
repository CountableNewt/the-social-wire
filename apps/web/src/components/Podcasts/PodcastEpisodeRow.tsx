"use client";

import { CheckCircle2 } from "lucide-react";
import { formatEpisodeDate, formatPodcastTime } from "@/lib/podcasts/time";
import { podcastNotesExcerpt } from "@/lib/podcasts/showNotes";
import type { PodcastEpisode, PodcastProgressRecord } from "@/lib/podcasts/types";
import { cn } from "@/lib/utils";
import { PodcastArtwork } from "./PodcastArtwork";

export function PodcastEpisodeRow({ episode, progress, selected, playing, onSelect }: {
  episode: PodcastEpisode; progress?: PodcastProgressRecord; selected: boolean; playing: boolean; onSelect: () => void;
}) {
  const duration = progress?.durationMs ? progress.durationMs / 1000 : episode.durationSeconds;
  const remaining = progress && !progress.completed && duration ? duration - progress.positionMs / 1000 : undefined;
  const meta = [formatEpisodeDate(episode.publishedAt),
    progress?.completed ? "Played" : remaining !== undefined && progress!.positionMs > 0 ? `${formatPodcastTime(remaining)} Left` : duration ? formatPodcastTime(duration) : ""]
    .filter(Boolean).join(" · ");
  return <button type="button" onClick={onSelect} aria-current={selected ? "true" : undefined}
    className={cn("flex w-full items-start gap-3 rounded-xl p-3 text-left transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring", selected && "bg-accent")}>
    <PodcastArtwork src={episode.artworkUrl ?? episode.showArtworkUrl} className="size-12" />
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className={cn("line-clamp-2 text-sm font-medium", progress?.completed && "text-muted-foreground")}>{episode.title}</span>
      {episode.description ? <span className="line-clamp-2 text-xs text-muted-foreground">{podcastNotesExcerpt(episode.description)}</span> : null}
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        {progress?.completed ? <CheckCircle2 className="size-3" aria-hidden="true" /> : null}{meta}{playing ? " · Playing" : ""}
      </span>
    </span>
  </button>;
}
