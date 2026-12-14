"use client";

import { useMemo } from "react";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { currentPodcastChapter, usePodcastChapters } from "@/hooks/usePodcastChapters";
import { sanitizeHTMLWithLinks } from "@/lib/sanitize";
import { linkPodcastTimecodes } from "@/lib/podcasts/showNotes";
import { formatEpisodeDate, formatPodcastTime } from "@/lib/podcasts/time";
import { PodcastArtwork } from "./PodcastArtwork";
import { PodcastChapters } from "./PodcastChapters";
import { PodcastClipDialog } from "./PodcastClipDialog";
import { PodcastEpisodeActions, type EpisodeProps } from "./PodcastEpisodeActions";
import { PodcastPlaybackSettings } from "./PodcastPlaybackSettings";
import { usePodcastPlayer } from "./PodcastPlayerProvider";
import { PodcastTranscript } from "./PodcastTranscript";
import { PodcastTransport } from "./PodcastTransport";

export function PodcastEpisodePane(props: EpisodeProps) {
  const { episode, show } = props;
  const player = usePodcastPlayer();
  const loaded = player.nowPlaying?.episode.id === episode.id;
  const { chapters, isLoading, isError } = usePodcastChapters(episode);
  const active = currentPodcastChapter(chapters, loaded ? player.currentTime : undefined);
  const artwork = active?.artworkUrl ?? episode.artworkUrl ?? episode.showArtworkUrl ?? show.artworkUrl;
  const notes = useMemo(() => episode.description ? linkPodcastTimecodes(sanitizeHTMLWithLinks(episode.description), episode.durationSeconds) : "", [episode.description, episode.durationSeconds]);
  const seek = (seconds: number) => {
    if (loaded) player.seek(seconds);
    else void player.play(episode, show, seconds);
  };
  return <>
    <header className="flex shrink-0 items-center gap-3 border-b p-4 pr-12">
      <PodcastArtwork key={artwork} src={artwork} className="size-16 sm:size-24" />
      <div className="flex min-w-0 flex-col gap-1">
        <DialogDescription className="truncate">{show.title}</DialogDescription>
        <DialogTitle className="line-clamp-3 text-base font-semibold leading-snug wrap-anywhere sm:text-lg">{episode.title}</DialogTitle>
        <p className="text-xs text-muted-foreground">
          {[formatEpisodeDate(episode.publishedAt), episode.durationSeconds ? formatPodcastTime(episode.durationSeconds) : ""].filter(Boolean).join(" · ")}
        </p>
      </div>
    </header>
    <div className="flex min-h-0 flex-col gap-5 overflow-y-auto overscroll-contain p-4 sm:p-6">
      {loaded && <PodcastTransport />}
      <div className="flex flex-wrap items-center gap-2">
        <PodcastEpisodeActions {...props} hasTransport={loaded} />
        {loaded && <PodcastClipDialog episode={episode} show={show} currentTime={player.currentTime} duration={player.duration || episode.durationSeconds || 0} />}
      </div>
      {loaded && <PodcastPlaybackSettings />}
      {!chapters.length && isLoading && <p role="status" className="text-sm text-muted-foreground">Loading Chapters…</p>}
      {!chapters.length && isError && <p role="status" className="text-sm text-muted-foreground">Chapters could not be loaded.</p>}
      <PodcastChapters chapters={chapters} active={active} onSeek={seek} />
      {notes && <section aria-label="Show Notes">
        <h3 className="mb-2 font-semibold">Show Notes</h3>
        <div className="prose prose-sm max-w-none wrap-anywhere dark:prose-invert"
          onClick={event => {
            const target = (event.target as HTMLElement).closest<HTMLElement>("[data-podcast-timecode]");
            if (target) seek(Number(target.dataset.podcastTimecode));
          }}
          dangerouslySetInnerHTML={{ __html: notes }} />
      </section>}
      <PodcastTranscript episode={episode} onSeek={seek} />
    </div>
  </>;
}
