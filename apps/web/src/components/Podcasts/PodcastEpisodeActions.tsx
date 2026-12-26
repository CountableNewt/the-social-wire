"use client";

import { ListPlus, ListX, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PodcastEpisode, PodcastShow } from "@/lib/podcasts/types";
import { PodcastDownloadButton } from "./PodcastDownloadButton";
import { usePodcastPlayer } from "./PodcastPlayerProvider";

export type EpisodeProps = {
  episode: PodcastEpisode;
  show: Pick<PodcastShow, "id" | "title" | "artworkUrl" | "feedUrl" | "visibility">;
  viewerDid: string;
};

export function PodcastEpisodeActions({ episode, show, viewerDid, hasTransport }: EpisodeProps & { hasTransport?: boolean }) {
  const player = usePodcastPlayer();
  const loaded = player.nowPlaying?.episode.id === episode.id;
  const playing = loaded && player.playing;
  const queued = player.queue.some(item => item.episodeId === episode.id);
  const queueLabel = queued ? "Remove From Up Next" : "Add To Up Next";
  return <>
    {!hasTransport && <Button size="sm" className="rounded-full pointer-coarse:min-h-11"
      aria-label={playing ? "Pause Episode" : loaded ? "Resume Episode" : "Play Episode"}
      onClick={() => loaded ? player.toggle() : void player.play(episode, show)}>
      {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      {playing ? "Pause" : loaded ? "Resume" : "Play"}
    </Button>}
    <Button variant={queued ? "secondary" : "ghost"} size="sm" className="rounded-full pointer-coarse:min-h-11"
      aria-label={queueLabel} title={queueLabel}
      onClick={() => queued ? player.dequeue(episode.id) : player.enqueue(episode, show.title)}>
      {queued ? <ListX aria-hidden="true" /> : <ListPlus aria-hidden="true" />}
      <span className="hidden sm:inline">{queued ? "Queued" : "Queue"}</span>
    </Button>
    <PodcastDownloadButton viewerDid={viewerDid} episode={episode} />
  </>;
}
