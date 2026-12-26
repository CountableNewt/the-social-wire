"use client";

import { useId, useMemo } from "react";
import { CheckCircle2 } from "lucide-react";
import { formatEpisodeDate, formatPodcastTime } from "@/lib/podcasts/time";
import { podcastNotesExcerpt } from "@/lib/podcasts/showNotes";
import type { PodcastProgressRecord } from "@/lib/podcasts/types";
import { cn } from "@/lib/utils";
import { PodcastArtwork } from "./PodcastArtwork";
import { PodcastEpisodeActions, type EpisodeProps } from "./PodcastEpisodeActions";

export function PodcastEpisodeRow({ progress, onSelect, ...props }: EpisodeProps & { progress?: PodcastProgressRecord; onSelect: () => void }) {
  const { episode, show } = props;
  const metadataId = useId();
  const duration = progress?.durationMs ? progress.durationMs / 1000 : episode.durationSeconds;
  const position = (progress?.positionMs ?? 0) / 1000;
  const remaining = duration && position > 0 ? Math.max(0, duration - position) : undefined;
  const meta = [formatEpisodeDate(episode.publishedAt),
    progress?.completed ? "Played" : remaining !== undefined ? `${formatPodcastTime(remaining)} Left` : duration ? formatPodcastTime(duration) : "",
    episode.chapters.length || episode.chapterSourceUrl ? "Chapters" : ""]
    .filter(Boolean).join(" · ");
  const excerpt = useMemo(() => episode.description ? podcastNotesExcerpt(episode.description) : "", [episode.description]);

  return <article aria-label={episode.title} className="relative flex shrink-0 flex-col gap-3 rounded-2xl border bg-card p-4 transition-colors hover:border-primary/40">
    <button type="button" aria-haspopup="dialog" onClick={onSelect} aria-label={episode.title} aria-describedby={metadataId}
      className="flex w-full cursor-pointer flex-col items-start gap-3 text-left outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
      <span className="flex w-full items-start gap-3">
        <PodcastArtwork src={episode.artworkUrl ?? episode.showArtworkUrl ?? show.artworkUrl} className="size-16 sm:size-20" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          {show.title && <span className="truncate text-xs font-medium text-muted-foreground">{show.title}</span>}
          <span className={cn("line-clamp-2 font-semibold leading-snug wrap-anywhere", progress?.completed && "text-muted-foreground")}>{episode.title}</span>
          <span id={metadataId} className="flex items-center gap-1 text-xs text-muted-foreground">
            {progress?.completed && <CheckCircle2 className="size-3" aria-hidden="true" />}{meta}
          </span>
        </span>
      </span>
      {excerpt && <span className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">{excerpt}</span>}
    </button>
    <div className="relative flex max-w-full flex-wrap items-center gap-1 self-start">
      <PodcastEpisodeActions {...props} />
    </div>
  </article>;
}
