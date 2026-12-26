"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { fetchEpisodesById } from "@/lib/podcasts/catalogClient";
import { cachedEpisodes, rememberEpisodes } from "@/lib/podcasts/episodeCache";
import { PodcastEpisodeRow } from "./PodcastEpisodeRow";
import { showOf, type FeedProps } from "./PodcastFeed";
import { usePodcastPlayer } from "./PodcastPlayerProvider";

export function PodcastQueue({ viewerDid, shows, progress, onSelect }: FeedProps) {
  const { getOAuthSession } = useAuth();
  const { queue, dequeue } = usePodcastPlayer();
  const cached = useMemo(() => {
    const entries = cachedEpisodes(viewerDid);
    return new Map(queue.map(({ episodeId }) => [episodeId, entries[episodeId]]));
  }, [viewerDid, queue]);
  const missing = queue.filter(({ episodeId }) => !episodeId.startsWith("private-podcast:") && !cached.get(episodeId)?.episode).map(item => item.episodeId);
  const backfill = useQuery({
    queryKey: ["podcasts", viewerDid, "queue-backfill", missing],
    enabled: !!viewerDid && missing.length > 0,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== viewerDid) throw new Error("Sign In To Load Episodes.");
      const found = [];
      for (let start = 0; start < missing.length; start += 100) {
        found.push(...await fetchEpisodesById(oauth, missing.slice(start, start + 100), signal));
      }
      for (const episode of found) {
        const item = shows.find(row => row.show?.id === episode.showId || row.subscription.showId === episode.showId);
        rememberEpisodes(viewerDid, [episode], item?.show?.title ?? item?.subscription.title);
      }
      return found;
    },
  });
  return <>
    <h2 className="text-xl font-semibold">Up Next</h2>
    {!queue.length && <p className="text-sm text-muted-foreground">Add episodes to Up Next to play them in order.</p>}
    {backfill.isLoading && <p role="status">Loading Episodes…</p>}
    {backfill.error && <p role="alert">{backfill.error.message}</p>}
    {queue.map(({ episodeId, showId }) => {
      const episode = cached.get(episodeId)?.episode ?? backfill.data?.find(row => row.id === episodeId);
      if (!episode) return backfill.isLoading ? null : <p key={episodeId} className="text-sm text-muted-foreground">Episode unavailable on this device. <button className="underline" onClick={() => dequeue(episodeId)}>Remove From Up Next</button></p>;
      const item = shows.find(row => row.show?.id === showId || row.subscription.showId === showId);
      const show = item ? showOf(item) : { id: showId, title: cached.get(episodeId)?.showTitle ?? "", artworkUrl: episode.showArtworkUrl, visibility: episode.visibility };
      return <PodcastEpisodeRow key={episodeId} episode={episode} show={show} viewerDid={viewerDid}
        progress={progress.get(episodeId)} onSelect={() => onSelect({ episode, show })} />;
    })}
  </>;
}
