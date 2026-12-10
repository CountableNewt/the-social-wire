"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { fetchChapters } from "@/lib/podcasts/catalogClient";
import { formatPodcastTime } from "@/lib/podcasts/time";
import type { PodcastEpisode } from "@/lib/podcasts/types";
import { cn } from "@/lib/utils";

/** Chapters from the feed, loaded on demand when the episode is opened. */
export function PodcastChapters({ episode, currentTime, onSeek }: { episode: PodcastEpisode; currentTime?: number; onSeek: (seconds: number) => void }) {
  const { getOAuthSession } = useAuth();
  const { data: chapters = episode.chapters, isLoading } = useQuery({
    queryKey: ["podcasts", "chapters", episode.chapterSourceUrl ?? episode.id],
    enabled: !episode.chapters.length && !!episode.chapterSourceUrl,
    staleTime: Infinity,
    queryFn: ({ signal }) => { const oauth = getOAuthSession(); return oauth ? fetchChapters(oauth, episode, signal) : Promise.resolve([]); },
  });
  if (isLoading) return <p role="status" className="text-sm text-muted-foreground">Loading Chapters…</p>;
  if (!chapters.length) return null;
  const active = currentTime === undefined ? -1 : chapters.findLastIndex(chapter => chapter.startSeconds <= currentTime);
  return <section aria-labelledby={`chapters-${episode.id}`} className="flex flex-col gap-1">
    <h3 id={`chapters-${episode.id}`} className="text-sm font-semibold">Chapters</h3>
    <ol className="flex flex-col">
      {chapters.map((chapter, index) => <li key={`${chapter.startSeconds}-${index}`}>
        <button type="button" onClick={() => onSeek(chapter.startSeconds)} aria-current={index === active ? "true" : undefined}
          className={cn("flex w-full items-baseline gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring", index === active && "bg-accent font-medium")}>
          <span className="w-14 shrink-0 tabular-nums text-muted-foreground">{formatPodcastTime(chapter.startSeconds)}</span>
          <span className="min-w-0 flex-1">{chapter.title}</span>
        </button>
      </li>)}
    </ol>
  </section>;
}
