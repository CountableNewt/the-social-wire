"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { fetchEpisodesById } from "@/lib/podcasts/catalogClient";
import { rememberEpisodes } from "@/lib/podcasts/episodeCache";
import { ArrowLeft, ListMusic, Podcast, Scissors } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePodcastLibrary, useShowEpisodes, type LibraryShow } from "@/hooks/usePodcastLibrary";
import type { PodcastEpisode, PodcastShow } from "@/lib/podcasts/types";
import { cn } from "@/lib/utils";
import { AddPodcastDialog } from "./AddPodcastDialog";
import { PodcastArtwork } from "./PodcastArtwork";
import { PodcastClipsList } from "./PodcastClipsList";
import { PodcastEpisodePane } from "./PodcastEpisodePane";
import { PodcastEpisodeRow } from "./PodcastEpisodeRow";
import { usePodcastPlayer } from "./PodcastPlayerProvider";
import { PodcastUnsubscribeDialog } from "./PodcastUnsubscribeDialog";

const UP_NEXT = "up-next";
const CLIPS = "clips";
type Selected = { episode: PodcastEpisode; show: Pick<PodcastShow, "id" | "title" | "artworkUrl" | "feedUrl" | "visibility"> };

function showOf(item: LibraryShow, loaded?: PodcastShow): Selected["show"] {
  const show = loaded ?? item.show;
  return {
    id: show?.id ?? item.subscription.showId ?? item.subscription.rkey,
    title: show?.title ?? item.subscription.title,
    artworkUrl: show?.artworkUrl ?? item.subscription.artworkUrl,
    feedUrl: item.subscription.kind === "public" ? show?.feedUrl : undefined,
    visibility: item.subscription.kind === "private" ? "private" : undefined,
  };
}

/** Size panes against the space remaining beside the resizable app sidebar. */
export function PodcastLibrary() {
  const { did, shows, subscriptions, progress } = usePodcastLibrary();
  const player = usePodcastPlayer();
  const [chosenKey, setSelectedKey] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [pane, setPane] = useState<"shows" | "episodes" | "episode">("shows");

  // Until the viewer chooses, open Up Next when it has episodes, else the first show.
  const selectedKey = chosenKey ?? (player.queue.length ? UP_NEXT : shows[0]?.subscription.rkey ?? null);

  const { getOAuthSession } = useAuth();
  // Up Next syncs as IDs; fill in public episodes this browser has not seen yet.
  const unknownQueued = player.queue.filter(item => !player.queuedEpisode(item.episodeId) && !item.episodeId.startsWith("private-podcast:")).map(item => item.episodeId);
  const backfill = useQuery({
    queryKey: ["podcasts", did, "queue-backfill", unknownQueued],
    enabled: !!did && unknownQueued.length > 0,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth) return [];
      const found = await fetchEpisodesById(oauth, unknownQueued, signal);
      for (const episode of found) {
        const show = shows.find(item => item.show?.id === episode.showId || item.subscription.showId === episode.showId);
        rememberEpisodes(did, [episode], show?.show?.title ?? show?.subscription.title);
      }
      return found;
    },
  });

  const current = shows.find(item => item.subscription.rkey === selectedKey) ?? null;
  const episodes = useShowEpisodes(current);
  const loadedShow = episodes.data?.pages[0]?.show;
  const list: { episode: PodcastEpisode; show: Selected["show"] }[] = useMemo(() => {
    if (selectedKey === UP_NEXT) {
      return player.queue.flatMap(item => {
        const episode = player.queuedEpisode(item.episodeId) ?? backfill.data?.find(found => found.id === item.episodeId);
        return episode ? [{ episode, show: { id: item.showId, title: player.queuedShowTitle(item.episodeId) ?? "", artworkUrl: episode.showArtworkUrl } }] : [];
      });
    }
    if (!current) return [];
    const show = showOf(current, loadedShow);
    return (episodes.data?.pages ?? []).flatMap(page => page.episodes).map(episode => ({ episode, show }));
  }, [current, episodes.data, loadedShow, player, selectedKey, backfill.data]);

  const selectShow = (key: string) => { setSelectedKey(key); setSelected(null); setPane("episodes"); };

  const hasEpisodes = list.length > 0 || !!selected;
  return <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
    <nav aria-label="Podcasts" className={cn("flex min-h-0 min-w-0 w-full flex-col @min-[40rem]/podcasts:w-64 @min-[40rem]/podcasts:shrink-0 @min-[40rem]/podcasts:border-r", pane !== "shows" && "hidden @min-[40rem]/podcasts:flex")}>
      <div className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 p-3">
        <h2 className="text-base font-semibold">Library</h2>
        <AddPodcastDialog onAdded={() => setSelectedKey(null)} />
      </div>
      <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-[calc(0.75rem+var(--mobile-navigation-clearance,0px))]">
        <li>
          <button type="button" onClick={() => selectShow(UP_NEXT)} aria-current={selectedKey === UP_NEXT ? "true" : undefined}
            className={cn("flex w-full items-center gap-3 rounded-xl p-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring", selectedKey === UP_NEXT && "bg-accent font-medium")}>
            <span className="flex size-10 items-center justify-center rounded-lg bg-muted"><ListMusic className="size-5" aria-hidden="true" /></span>
            <span className="flex-1">Up Next</span>
            {player.queue.length ? <span className="text-xs text-muted-foreground">{player.queue.length}</span> : null}
          </button>
        </li>
        <li>
          <button type="button" onClick={() => selectShow(CLIPS)} aria-current={selectedKey === CLIPS ? "true" : undefined}
            className={cn("flex w-full items-center gap-3 rounded-xl p-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring", selectedKey === CLIPS && "bg-accent font-medium")}>
            <span className="flex size-10 items-center justify-center rounded-lg bg-muted"><Scissors className="size-5" aria-hidden="true" /></span>
            <span className="flex-1">My Clips</span>
          </button>
        </li>
        {subscriptions.isLoading ? <li role="status" className="p-2 text-sm text-muted-foreground">Loading Podcasts…</li> : null}
        {subscriptions.error ? <li role="alert" className="p-2 text-sm text-destructive">{subscriptions.error.message}</li> : null}
        {shows.map(item => {
          const key = item.subscription.rkey, active = key === selectedKey;
          return <li key={key}>
            <button type="button" onClick={() => selectShow(key)} aria-current={active ? "true" : undefined}
              className={cn("flex w-full items-center gap-3 rounded-xl p-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring", active && "bg-accent font-medium")}>
              <PodcastArtwork src={item.show?.artworkUrl ?? item.subscription.artworkUrl} className="size-10" />
              <span className="min-w-0 flex-1 truncate">{item.show?.title ?? item.subscription.title}</span>
              {item.subscription.kind === "private" ? <span className="text-xs text-muted-foreground">Private</span> : null}
            </button>
          </li>;
        })}
        {!subscriptions.isLoading && !subscriptions.error && !shows.length ? <li className="flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground">
          <Podcast className="size-8" aria-hidden="true" />No podcasts yet. Use Add Podcast to subscribe to a show.
        </li> : null}
      </ul>
    </nav>

    <section aria-label="Episodes" className={cn(
      "flex min-h-0 min-w-0 flex-1 flex-col",
      hasEpisodes && "@min-[60rem]/podcasts:flex-none @min-[60rem]/podcasts:w-80 @min-[60rem]/podcasts:border-r",
      pane === "shows" && "hidden @min-[40rem]/podcasts:flex",
      pane === "episode" && "hidden @min-[60rem]/podcasts:flex",
    )}>
      <div className="flex min-h-14 shrink-0 items-center gap-2 p-3">
        <Button variant="ghost" size="icon-sm" className="@min-[40rem]/podcasts:hidden" onClick={() => setPane("shows")} aria-label="Back To Podcasts"><ArrowLeft aria-hidden="true" /></Button>
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{selectedKey === CLIPS ? "My Clips" : selectedKey === UP_NEXT ? "Up Next" : current ? showOf(current, loadedShow).title : "Episodes"}</h2>
        {current ? <PodcastUnsubscribeDialog item={current} onRemoved={() => { setSelectedKey(null); setPane("shows"); }} /> : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-3">
        {selectedKey === CLIPS ? <PodcastClipsList /> : null}
        {episodes.isLoading && selectedKey !== UP_NEXT ? <p role="status" className="p-2 text-sm text-muted-foreground">Loading Episodes…</p> : null}
        {episodes.error && selectedKey !== UP_NEXT ? <p role="alert" className="p-2 text-sm text-destructive">{episodes.error.message}</p> : null}
        {!current && selectedKey !== UP_NEXT && selectedKey !== CLIPS && !subscriptions.isLoading && !subscriptions.error ?
          <p className="m-auto p-4 text-center text-sm text-muted-foreground">{shows.length ? "Select a podcast to see its episodes." : "Episodes will appear here when you subscribe to a podcast."}</p> : null}
        {current && !episodes.isLoading && !episodes.error && !list.length && !episodes.hasNextPage ?
          <p className="m-auto p-4 text-center text-sm text-muted-foreground">No episodes available yet.</p> : null}
        {selectedKey === UP_NEXT && !list.length ? (
          backfill.isLoading ? <p role="status" className="p-2 text-sm text-muted-foreground">Loading Episodes…</p> :
          backfill.error ? <p role="alert" className="p-2 text-sm text-destructive">{backfill.error.message}</p> :
          <p className="m-auto p-4 text-center text-sm text-muted-foreground">{player.queue.length ? "Queued episodes are unavailable." : "Add episodes to Up Next to play them in order."}</p>
        ) : null}
        {list.map(({ episode, show }) => <PodcastEpisodeRow key={episode.id} episode={episode} progress={progress.get(episode.id)}
          selected={selected?.episode.id === episode.id} playing={player.nowPlaying?.episode.id === episode.id && player.playing}
          onSelect={() => { setSelected({ episode, show }); setPane("episode"); }} />)}
        {selectedKey !== UP_NEXT && episodes.hasNextPage ? <Button variant="ghost" size="sm" disabled={episodes.isFetchingNextPage} onClick={() => void episodes.fetchNextPage()}>
          {episodes.isFetchingNextPage ? "Loading…" : "Load More Episodes"}
        </Button> : null}
      </div>
    </section>

    {hasEpisodes ? <section aria-label="Episode" className={cn("min-h-0 min-w-0 flex-1 overflow-y-auto pb-[var(--mobile-navigation-clearance,0px)]", pane !== "episode" && "hidden @min-[60rem]/podcasts:block")}>
      <Button variant="ghost" size="sm" className="m-2 @min-[60rem]/podcasts:hidden" onClick={() => setPane("episodes")}><ArrowLeft aria-hidden="true" />Episodes</Button>
      {selected && did ? <PodcastEpisodePane key={selected.episode.id} episode={selected.episode} show={selected.show} viewerDid={did} />
        : <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">Select an episode</div>}
    </section> : null}
  </div>;
}
