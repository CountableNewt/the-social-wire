"use client";

import { useEffect, useState } from "react";
import { Check, Download, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteDownload, downloadEpisode, getDownload } from "@/lib/podcasts/downloads";
import type { PodcastEpisode } from "@/lib/podcasts/types";

/** Saves the publisher's file in this browser when the publisher allows it. */
export function PodcastDownloadButton({ viewerDid, episode }: { viewerDid: string; episode: PodcastEpisode }) {
  const [state, setState] = useState<"checking" | "none" | "saved" | number>("checking");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void getDownload(viewerDid, episode.id).then(row => { if (!cancelled) setState(row ? "saved" : "none"); });
    return () => { cancelled = true; };
  }, [viewerDid, episode.id]);
  if (state === "checking") return null;
  if (state === "saved") return <Button variant="ghost" size="sm" onClick={() => void deleteDownload(viewerDid, episode.id).then(() => setState("none"))}>
    <Check aria-hidden="true" />Downloaded<Trash2 aria-label="Remove Download" />
  </Button>;
  return <div className="flex flex-col items-start gap-1">
    <Button variant="ghost" size="sm" disabled={typeof state === "number"} onClick={() => {
      setError(null); setState(0);
      downloadEpisode(viewerDid, episode, { onProgress: fraction => setState(fraction) })
        .then(() => setState("saved"), failure => { setState("none"); setError(failure instanceof Error ? failure.message : "Download Failed."); });
    }}>
      <Download aria-hidden="true" />{typeof state === "number" ? `Downloading ${Math.round(state * 100)}%` : "Download"}
    </Button>
    {error ? <p role="alert" className="max-w-64 text-xs text-muted-foreground">{error}</p> : null}
  </div>;
}
