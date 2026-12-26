"use client";

import { useState } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteDownload, downloadEpisode, hasDownload, podcastDownloadQueryKey } from "@/lib/podcasts/downloads";
import { toast } from "@/lib/toast";
import type { PodcastEpisode } from "@/lib/podcasts/types";

/** The card and its dialog share one download and the same local availability. */
export function PodcastDownloadButton({ viewerDid, episode }: { viewerDid: string; episode: PodcastEpisode }) {
  const queryClient = useQueryClient();
  const key = podcastDownloadQueryKey(viewerDid, episode.id);
  const toastId = `podcast-download-${episode.id}`;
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
  return <Button variant="ghost" size="sm" className="rounded-full pointer-coarse:min-h-11" disabled={busy || isPending}
    aria-label={busy ? status : label} title={busy ? status : label} onClick={() => {
      setProgress(0);
      toast.close(toastId);
      mutation.mutate(!!saved, {
        onError: (error, remove) => {
          // Another copy of this control may already have reached the requested state.
          if (!!queryClient.getQueryData(key) !== remove) return;
          toast.error(remove ? "Could Not Remove Download" : "Download Failed", { id: toastId, description: error.message || undefined });
        },
      });
    }}>
    {busy ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : saved ? <Check aria-hidden="true" /> : <Download aria-hidden="true" />}
    <span className="hidden sm:inline">{busy ? status : saved ? "Downloaded" : label}</span>
  </Button>;
}
