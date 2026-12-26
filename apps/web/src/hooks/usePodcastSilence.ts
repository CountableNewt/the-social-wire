"use client";

import { useQuery } from "@tanstack/react-query";
import { getDownload, hasDownload, podcastDownloadQueryKey } from "@/lib/podcasts/downloads";
import { analyzeSilence } from "@/lib/podcasts/silence";

// Never start a second network stream to analyze audio. A completed download
// makes the episode available to the decoder, even during ongoing playback.
export function usePodcastSilence(viewerDid: string, episodeId: string, skipSilence: boolean) {
  const enabled = !!viewerDid && !!episodeId && skipSilence;
  const download = useQuery({
    queryKey: podcastDownloadQueryKey(viewerDid, episodeId),
    enabled,
    staleTime: Infinity,
    queryFn: () => hasDownload(viewerDid, episodeId),
  });
  // Drop the observer when disabled so React Query aborts the decoder.
  const analyze = enabled && download.data === true;
  const analysis = useQuery({
    queryKey: ["podcasts", viewerDid, "silence", analyze ? episodeId : null],
    enabled: analyze,
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      const row = await getDownload(viewerDid, episodeId);
      if (!row) throw new Error("Download unavailable.");
      signal.throwIfAborted();
      return analyzeSilence(row.audio, { signal });
    },
  });
  if (!enabled) return { status: "off" } as const;
  if (download.isError || download.data === false) return { status: "unavailable" } as const;
  if (analysis.isError) return { status: "unsupported" } as const;
  if (download.data && analysis.data) return { status: "active", intervals: analysis.data } as const;
  return { status: "analyzing" } as const;
}
