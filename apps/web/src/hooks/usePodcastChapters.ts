"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "./useAuth";
import { fetchChapters } from "@/lib/podcasts/catalogClient";
import type { PodcastChapter, PodcastEpisode } from "@/lib/podcasts/types";

export function currentPodcastChapter(chapters: PodcastChapter[], seconds?: number) {
  return seconds === undefined ? undefined : chapters.findLast(chapter => chapter.startSeconds <= seconds);
}

/** Use the same chapter list in the episode dialog and in the player. */
export function usePodcastChapters(episode?: PodcastEpisode | null) {
  const { session, getOAuthSession } = useAuth();
  const { data, isLoading, isError } = useQuery({
    queryKey: ["podcasts", session?.did, "chapters", episode?.id],
    enabled: !!session && !!episode?.chapterSourceUrl,
    staleTime: 60 * 60_000,
    retry: 1,
    queryFn: ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== session?.did || !episode) throw new Error("Sign In To Load Chapters.");
      return fetchChapters(oauth, episode, signal);
    },
  });
  const chapters = useMemo(() => {
    // A publisher may put titles inline but publish artwork only in the JSON file.
    const byStart = new Map(episode?.chapters.map(chapter => [chapter.startSeconds, chapter]));
    for (const chapter of data ?? []) {
      const inline = byStart.get(chapter.startSeconds);
      const title = inline && chapter.title === "Chapter" ? inline.title : chapter.title;
      byStart.set(chapter.startSeconds, { ...inline, ...chapter, title });
    }
    return [...byStart.values()].sort((a, b) => a.startSeconds - b.startSeconds);
  }, [episode?.chapters, data]);
  return { chapters, isLoading, isError };
}
