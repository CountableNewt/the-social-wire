"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/hooks/useAuth";
import { clipShareUrl, deletePublishedClip, listPublishedClips } from "@/lib/podcasts/publishClip";
import { formatEpisodeDate } from "@/lib/podcasts/time";

/** Clips the viewer published, read from their own repository. */
export function PodcastClipsList() {
  const { session, getOAuthSession } = useAuth();
  const did = session?.did ?? "";
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<{ rkey: string; title: string } | null>(null);
  const clips = useQuery({
    queryKey: ["podcasts", did, "clips"],
    enabled: !!did,
    queryFn: () => { const oauth = getOAuthSession(); return oauth ? listPublishedClips(oauth) : Promise.resolve([]); },
  });
  const remove = useMutation({
    mutationFn: async (rkey: string) => { const oauth = getOAuthSession(); if (!oauth) throw new Error("Sign In To Manage Clips."); await deletePublishedClip(oauth, rkey); },
    onSuccess: () => { setPending(null); void queryClient.invalidateQueries({ queryKey: ["podcasts", did, "clips"] }); },
  });
  if (clips.isLoading) return <p role="status" className="p-2 text-sm text-muted-foreground">Loading Clips…</p>;
  if (clips.error) return <p role="alert" className="p-2 text-sm text-destructive">{clips.error.message}</p>;
  if (!clips.data?.length) return <p className="p-4 text-center text-sm text-muted-foreground">Clips You Publish Appear Here.</p>;
  return <>
    <ul className="flex flex-col gap-1">
      {clips.data.map(clip => <li key={clip.uri} className="flex items-start gap-2 rounded-xl p-3 hover:bg-accent">
        <a href={clipShareUrl(window.location.origin, did, clip.rkey)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 focus-visible:outline-2 focus-visible:outline-ring">
          <span className="block truncate text-sm font-medium">{clip.title}</span>
          <span className="block truncate text-xs text-muted-foreground">{[clip.showTitle, clip.episodeTitle, formatEpisodeDate(clip.createdAt)].filter(Boolean).join(" · ")}</span>
        </a>
        <Button variant="ghost" size="xs" onClick={() => { remove.reset(); setPending({ rkey: clip.rkey, title: clip.title }); }}>Delete</Button>
      </li>)}
    </ul>
    <Dialog open={!!pending} onOpenChange={next => { if (!next) setPending(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {pending?.title}?</DialogTitle>
          <DialogDescription>The clip and its share page are removed from your account. Bluesky posts are not deleted.</DialogDescription>
        </DialogHeader>
        {remove.error ? <p role="alert" className="text-sm text-destructive">{remove.error.message}</p> : null}
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose>
          <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => pending && remove.mutate(pending.rkey)}>Delete Clip</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
