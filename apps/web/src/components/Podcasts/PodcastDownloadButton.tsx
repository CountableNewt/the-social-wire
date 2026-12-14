"use client";

import { useState } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteDownload, downloadEpisode, hasDownload, podcastDownloadQueryKey } from "@/lib/podcasts/downloads";
import type { PodcastEpisode } from "@/lib/podcasts/types";

/** The card and its dialog share one download and the same local availability. */
export function PodcastDownloadButton({ viewerDid, episode }: { viewerDid: string; episode: PodcastEpisode }) {
  const queryClient = useQueryClient();
  const key = podcastDownloadQueryKey(viewerDid, episode.id);
  const [progress, setProgress] = useState(0);
  const { data: saved, isPending } = useQuery({
    queryKey: key,
    queryFn: () => hasDownload(viewerDid, episode.id),
    staleTime: 60_000,
  });
  const busy = useIsMutating({ mutationKey: key }) > 0;
  const mutation = useMutation({
    mutationKey: key,
    mutationFn: async (remove: boolean) => {
      if (remove) await deleteDownload(viewerDid, episode.id);
      else await downloadEpisode(viewerDid, episode, { onProgress: setProgress });
      return !remove;
    },
    onSuccess: available => queryClient.setQueryData(key, available),
  });
  const label = saved ? "Remove Download" : "Download";
  const status = saved ? "Removing…" : mutation.isPending && progress ? `Downloading ${Math.round(progress * 100)}%` : "Downloading…";
  return <div className="flex max-w-full flex-col items-start gap-1">
    <Button variant="ghost" size="sm" className="rounded-full pointer-coarse:min-h-11" disabled={busy || isPending}
      aria-label={busy ? status : label} title={busy ? status : label} onClick={() => {
        setProgress(0);
        mutation.mutate(!!saved);
      }}>
      {busy ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : saved ? <Check aria-hidden="true" /> : <Download aria-hidden="true" />}
      <span className="hidden sm:inline">{busy ? status : saved ? "Downloaded" : label}</span>
    </Button>
    {mutation.error && saved === mutation.variables ? <p role="alert" className="max-w-64 text-xs text-muted-foreground">
      {mutation.error.message || "Download Failed."}
    </p> : null}
  </div>;
}
