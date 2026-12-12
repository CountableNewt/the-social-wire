"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { fetchTranscript } from "@/lib/podcasts/catalogClient";
import { formatPodcastTime } from "@/lib/podcasts/time";
import type { PodcastEpisode } from "@/lib/podcasts/types";

const preference = ["application/json", "text/vtt", "application/x-subrip", "application/srt", "text/html", "text/plain"];

/** The publisher's transcript, preferring timed formats so lines can seek. */
export function PodcastTranscript({ episode, onSeek }: { episode: PodcastEpisode; onSeek: (seconds: number) => void }) {
  const { getOAuthSession } = useAuth();
  const source = [...episode.transcripts].sort((a, b) => rank(a.type) - rank(b.type))[0];
  const { data, isLoading, error } = useQuery({
    queryKey: ["podcasts", "transcript", source?.url],
    enabled: !!source,
    staleTime: Infinity,
    queryFn: ({ signal }) => { const oauth = getOAuthSession(); return oauth && source ? fetchTranscript(oauth, source.url, source.type, signal) : Promise.resolve({ text: "", cues: [] }); },
  });
  if (!source) return null;
  return <section aria-labelledby={`transcript-${episode.id}`} className="flex flex-col gap-2">
    <h3 id={`transcript-${episode.id}`} className="text-sm font-semibold">Transcript</h3>
    {isLoading ? <p role="status" className="text-sm text-muted-foreground">Loading Transcript…</p> : null}
    {error ? <p className="text-sm text-muted-foreground">The Transcript Could Not Be Loaded.</p> : null}
    {data?.cues.length ? <ol className="flex max-h-96 flex-col overflow-y-auto">
      {data.cues.map((cue, index) => <li key={index}>
        <button type="button" onClick={() => onSeek(cue.startSeconds)} className="flex w-full gap-3 rounded-md px-2 py-1 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
          <span className="w-14 shrink-0 tabular-nums text-muted-foreground">{formatPodcastTime(cue.startSeconds)}</span>
          <span className="min-w-0 flex-1">{cue.text}</span>
        </button>
      </li>)}
    </ol> : data?.text ? <p className="max-h-96 overflow-y-auto whitespace-pre-wrap text-sm">{data.text}</p> : null}
  </section>;
}

function rank(type: string): number {
  const index = preference.findIndex(item => type.toLowerCase().includes(item.split("/")[1]!));
  return index < 0 ? preference.length : index;
}
