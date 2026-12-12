"use client";

import { useMemo } from "react";
import { ListPlus, ListX, Play, Pause } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { sanitizeHTMLWithLinks } from "@/lib/sanitize";
import { linkPodcastTimecodes } from "@/lib/podcasts/showNotes";
import { formatEpisodeDate, formatPodcastTime } from "@/lib/podcasts/time";
import type { PodcastEpisode, PodcastShow } from "@/lib/podcasts/types";
import { PodcastArtwork } from "./PodcastArtwork";
import { PodcastChapters } from "./PodcastChapters";
import { PodcastClipDialog } from "./PodcastClipDialog";
import { PodcastDownloadButton } from "./PodcastDownloadButton";
import { usePodcastPlayer } from "./PodcastPlayerProvider";
import { PodcastTranscript } from "./PodcastTranscript";
import { PodcastTransport } from "./PodcastTransport";

const RATES = [80, 100, 120, 150, 175, 200, 250, 300];

/** Episode details with playback controls when this episode is loaded in the player. */
export function PodcastEpisodePane({ episode, show, viewerDid }: { episode: PodcastEpisode; show: Pick<PodcastShow, "id" | "title" | "artworkUrl" | "feedUrl" | "visibility">; viewerDid: string }) {
  const player = usePodcastPlayer();
  const loaded = player.nowPlaying?.episode.id === episode.id;
  const queued = player.queue.some(item => item.episodeId === episode.id);
  const notes = useMemo(() => episode.description ? linkPodcastTimecodes(sanitizeHTMLWithLinks(episode.description), episode.durationSeconds) : "", [episode.description, episode.durationSeconds]);
  const seek = (seconds: number) => {
    if (loaded) player.seek(seconds);
    else void player.play(episode, show).then(() => player.seek(seconds));
  };
  return <article className="flex flex-col gap-5 p-4 sm:p-6" aria-labelledby={`episode-${episode.id}`}>
    <header className="flex gap-4">
      <PodcastArtwork src={episode.artworkUrl ?? show.artworkUrl} alt="" className="size-28 sm:size-36" />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm text-muted-foreground">{show.title}</p>
        <h2 id={`episode-${episode.id}`} className="text-lg font-semibold leading-snug">{episode.title}</h2>
        <p className="text-xs text-muted-foreground">
          {[formatEpisodeDate(episode.publishedAt), episode.durationSeconds ? formatPodcastTime(episode.durationSeconds) : ""].filter(Boolean).join(" · ")}
        </p>
      </div>
    </header>

    {loaded ? <PodcastTransport /> : <div>
      <Button onClick={() => void player.play(episode, show)}><Play aria-hidden="true" />Play Episode</Button>
    </div>}

    <div className="flex flex-wrap items-center gap-2">
      {loaded ? <Button variant="ghost" size="sm" onClick={player.toggle}>{player.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}{player.playing ? "Pause" : "Resume"}</Button> : null}
      <Button variant="ghost" size="sm" onClick={() => queued ? player.dequeue(episode.id) : player.enqueue(episode, show.title)}>
        {queued ? <ListX aria-hidden="true" /> : <ListPlus aria-hidden="true" />}{queued ? "Remove From Up Next" : "Add To Up Next"}
      </Button>
      <PodcastDownloadButton viewerDid={viewerDid} episode={episode} />
      {loaded ? <PodcastClipDialog episode={episode} show={show} currentTime={player.currentTime} duration={player.duration || episode.durationSeconds || 0} /> : null}
    </div>

    {loaded ? <div className="flex flex-wrap items-center gap-4 rounded-xl border p-3 text-sm">
      <label className="flex items-center gap-2">
        <span>Speed</span>
        <span className="relative">
          <select value={player.settings.playbackRate} onChange={event => player.updateSettings({ playbackRate: Number(event.currentTarget.value) })}
            className="h-8 appearance-none rounded-lg border bg-background py-1 pl-3 pr-9 text-sm">
            {RATES.map(rate => <option key={rate} value={rate}>{(rate / 100).toFixed(rate % 10 ? 2 : 1)}×</option>)}
          </select>
          <svg aria-hidden="true" viewBox="0 0 16 16" className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
        </span>
      </label>
      <label className="flex items-center gap-2">
        <Switch checked={player.settings.skipSilence} onCheckedChange={skipSilence => player.updateSettings({ skipSilence })} />
        <span>Skip Silences</span>
      </label>
      {player.settings.skipSilence ? <span role="status" className="text-xs text-muted-foreground">
        {player.silenceStatus === "analyzing" ? "Finding Silences…" : player.silenceStatus === "unavailable" ? "Download This Episode To Skip Silences" : player.silenceStatus === "active" ? "Skipping Silences" : ""}
      </span> : null}
    </div> : null}

    <PodcastChapters episode={episode} currentTime={loaded ? player.currentTime : undefined} onSeek={seek} />
    <PodcastTranscript episode={episode} onSeek={seek} />
    {notes ? <section aria-label="Show Notes" className="prose prose-sm max-w-none dark:prose-invert"
      onClick={event => {
        const target = (event.target as HTMLElement).closest<HTMLElement>("[data-podcast-timecode]");
        if (target) seek(Number(target.dataset.podcastTimecode));
      }}
      dangerouslySetInnerHTML={{ __html: notes }} /> : null}
  </article>;
}
