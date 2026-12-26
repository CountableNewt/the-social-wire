"use client";

import { Button } from "@/components/ui/button";
import { useLatestEpisodes, useShowEpisodes, type LibraryShow } from "@/hooks/usePodcastLibrary";
import type { PodcastProgressRecord, PodcastShow } from "@/lib/podcasts/types";
import type { EpisodeProps } from "./PodcastEpisodeActions";
import { PodcastEpisodeRow } from "./PodcastEpisodeRow";
import { PodcastShowHeader } from "./PodcastShowHeader";

export type FeedProps = {
  shows: LibraryShow[];
  progress: Map<string, PodcastProgressRecord>;
  viewerDid: string;
  onSelect: (selection: Omit<EpisodeProps, "viewerDid">) => void;
};

export function showOf(item: LibraryShow, loaded?: PodcastShow): EpisodeProps["show"] {
  const show = loaded ?? item.show;
  return {
    id: show?.id ?? item.subscription.showId ?? item.subscription.rkey,
    title: show?.title ?? item.subscription.title,
    artworkUrl: show?.artworkUrl ?? item.subscription.artworkUrl,
    feedUrl: item.subscription.kind === "public" ? show?.feedUrl : undefined,
    visibility: item.subscription.kind === "private" ? "private" : undefined,
  };
}

export function PodcastFeed({ shows, current, progress, viewerDid, onSelect, onRemoved }: FeedProps & {
  current?: LibraryShow;
  onRemoved: () => void;
}) {
  const episodes = useShowEpisodes(current ?? null);
  const latest = useLatestEpisodes(current ? [] : shows);
  const feed = current ? episodes : latest;
  const loaded = episodes.data?.pages[0]?.show ?? current?.show;
  const byKey = new Map(shows.map(item => [item.subscription.rkey, item]));
  const rows = current
    ? episodes.data?.pages.flatMap(page => page.episodes.map(episode => ({ episode, show: showOf(current, loaded) })))
    : (latest.data?.pages.flatMap(page => page.entries) ?? latest.previewEntries ?? []).map(entry => ({
        episode: entry.episode, show: showOf(byKey.get(entry.key)!, entry.show),
      }));
  const unique = new Map(rows?.map(row => [row.episode.id, row]));
  const partial = !current && latest.data?.pages.some(page => page.failed.length);
  return <>
    {current ? <PodcastShowHeader item={current} show={loaded} onRemoved={onRemoved} /> : null}
    <h2 className="text-xl font-semibold">{current ? "Episodes" : "Latest"}</h2>
    {feed.isLoading && <p role="status" className="text-sm text-muted-foreground">Loading Episodes…</p>}
    {(feed.error || partial) && <div role="alert" className="flex items-center justify-between gap-2 text-sm">
      {feed.error?.message ?? "Some podcasts couldn’t be loaded."}
      <Button variant="outline" size="sm" disabled={feed.isFetching} onClick={() => void feed.refetch()}>Retry</Button>
    </div>}
    {!feed.isLoading && !feed.error && !partial && !unique.size && !feed.hasNextPage &&
      <p className="text-sm text-muted-foreground">No episodes available yet.</p>}
    {[...unique.values()].map(row => <PodcastEpisodeRow key={row.episode.id} {...row} viewerDid={viewerDid}
      progress={progress.get(row.episode.id)} onSelect={() => onSelect(row)} />)}
    {feed.hasNextPage && <Button variant="outline" disabled={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
      {feed.isFetchingNextPage ? "Loading…" : "Load More Episodes"}
    </Button>}
  </>;
}
