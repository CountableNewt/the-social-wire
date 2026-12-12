"use client";

import { Pause, Play, RotateCcw, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatPodcastTime } from "@/lib/podcasts/time";
import { usePodcastPlayer } from "./PodcastPlayerProvider";

/** Seek bar and skip/play controls for the episode that is loaded in the player. */
export function PodcastTransport({ compact = false }: { compact?: boolean }) {
  const player = usePodcastPlayer();
  const total = player.duration || player.nowPlaying?.episode.durationSeconds || 0;
  const back = player.settings.skipBackSeconds ?? 15, forward = player.settings.skipForwardSeconds ?? 30;
  return <div className="flex w-full flex-col gap-2">
    <input type="range" min={0} max={Math.max(1, total)} step={1} value={Math.min(player.currentTime, total || player.currentTime)}
      onChange={event => player.seek(Number(event.currentTarget.value))} aria-label="Playback Position"
      aria-valuetext={`${formatPodcastTime(player.currentTime)} of ${formatPodcastTime(total)}`}
      className="h-2 w-full cursor-pointer accent-primary" disabled={!player.nowPlaying} />
    <div className="flex items-center justify-between text-xs tabular-nums text-muted-foreground">
      <span>{formatPodcastTime(player.currentTime)}</span>
      <span>-{formatPodcastTime(Math.max(0, total - player.currentTime))}</span>
    </div>
    <div className={`flex items-center justify-center ${compact ? "gap-1" : "gap-3"}`}>
      <Button variant="ghost" size={compact ? "icon-sm" : "icon"} onClick={() => player.skip(-back)} aria-label={`Back ${back} Seconds`} disabled={!player.nowPlaying}>
        <RotateCcw aria-hidden="true" />
      </Button>
      <Button size={compact ? "icon" : "icon-lg"} className="rounded-full" onClick={player.toggle} aria-label={player.playing ? "Pause" : "Play"} disabled={!player.nowPlaying}>
        {player.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      </Button>
      <Button variant="ghost" size={compact ? "icon-sm" : "icon"} onClick={() => player.skip(forward)} aria-label={`Forward ${forward} Seconds`} disabled={!player.nowPlaying}>
        <RotateCw aria-hidden="true" />
      </Button>
    </div>
  </div>;
}
