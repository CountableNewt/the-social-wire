"use client";

import { Clock3, ListMusic, LockKeyhole } from "lucide-react";
import type { LibraryShow } from "@/hooks/usePodcastLibrary";
import { cn } from "@/lib/utils";
import { usePodcastPlayer } from "./PodcastPlayerProvider";
import { PodcastArtwork } from "./PodcastArtwork";

export const LATEST = "latest";
export const UP_NEXT = "up-next";
export const CLIPS = "clips";

export function PodcastLibraryNav({ shows, selected, select }: {
  shows: LibraryShow[];
  selected: string;
  select: (key: string) => void;
}) {
  const count = usePodcastPlayer().queue.length;
  const row = (key: string) => ({
    onClick: () => select(key),
    "aria-current": selected === key ? "true" as const : undefined,
    className: cn("flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
      selected === key && "bg-accent font-semibold text-accent-foreground"),
  });
  return <nav aria-label="Podcast Library" className="flex flex-col gap-1">
    <button type="button" {...row(LATEST)}><Clock3 aria-hidden className="size-4" />Latest</button>
    <button type="button" {...row(UP_NEXT)}><ListMusic aria-hidden className="size-4" />Up Next
      {!!count && <span className="ml-auto text-xs tabular-nums">{count}</span>}
    </button>
    <h2 className="mt-2 border-t px-3 pt-4 pb-1 text-xs font-medium text-muted-foreground">Subscriptions</h2>
    {shows.map(({ subscription, show }) => <button type="button" key={subscription.rkey} {...row(subscription.rkey)}>
      <PodcastArtwork src={show?.artworkUrl ?? subscription.artworkUrl} className="size-10" />
      <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">{show?.title ?? subscription.title}</span>
      {subscription.kind === "private" && <LockKeyhole aria-label="Private" className="size-3.5 shrink-0 text-muted-foreground" />}
    </button>)}
  </nav>;
}
