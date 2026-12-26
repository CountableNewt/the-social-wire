"use client";

import { formatPodcastTime } from "@/lib/podcasts/time";
import type { PodcastChapter } from "@/lib/podcasts/types";
import { cn } from "@/lib/utils";
import { PodcastArtwork } from "./PodcastArtwork";

type Props = {
  chapters: PodcastChapter[];
  active?: PodcastChapter;
  onSeek: (seconds: number) => void;
};

export function PodcastChapters({ chapters, active, onSeek }: Props) {
  if (!chapters.length) return null;
  const hasArtwork = chapters.some(chapter => chapter.artworkUrl);
  return <section aria-label="Chapters" className="flex flex-col gap-2">
    <h3 className="font-semibold">Chapters</h3>
    <ol className="flex flex-col">
      {chapters.map(chapter => <li key={chapter.startSeconds}>
        <button type="button" onClick={() => onSeek(chapter.startSeconds)} aria-current={chapter === active ? "true" : undefined}
          className={cn("flex min-h-11 w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring", chapter === active && "bg-accent font-medium")}>
          {hasArtwork && (chapter.artworkUrl
            ? <PodcastArtwork key={chapter.artworkUrl} src={chapter.artworkUrl} className="size-11" />
            : <span className="size-11 shrink-0" aria-hidden="true" />)}
          <span className="min-w-0 flex-1 wrap-anywhere">{chapter.title}</span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatPodcastTime(chapter.startSeconds)}</span>
        </button>
      </li>)}
    </ol>
  </section>;
}
