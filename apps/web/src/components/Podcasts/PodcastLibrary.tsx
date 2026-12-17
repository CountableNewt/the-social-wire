"use client";

import { useState } from "react";
import { Library, Scissors } from "lucide-react";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { floatingSidebarClassName } from "@/components/shared/floatingSidebarStyles";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { usePodcastLibrary } from "@/hooks/usePodcastLibrary";
import { AddPodcastDialog } from "./AddPodcastDialog";
import { PodcastClipsList } from "./PodcastClipsList";
import { PodcastEpisodeDialog } from "./PodcastEpisodeDialog";
import type { EpisodeProps } from "./PodcastEpisodeActions";
import { PodcastFeed } from "./PodcastFeed";
import { CLIPS, LATEST, UP_NEXT, PodcastLibraryNav } from "./PodcastLibraryNav";
import { PodcastQueue } from "./PodcastQueue";

export function PodcastLibrary() {
  const { did, shows, subscriptions, catalog, progress } = usePodcastLibrary();
  const [key, setKey] = useState(LATEST);
  const [selected, setSelected] = useState<Omit<EpisodeProps, "viewerDid"> | null>(null);
  const [open, setOpen] = useState(false);
  function select(next: string) {
    setKey(next);
    setOpen(false);
    setSelected(null);
  }
  const current = shows.find(item => item.subscription.rkey === key);
  const active = current || key === UP_NEXT || key === CLIPS ? key : LATEST;
  const nav = <PodcastLibraryNav shows={shows} selected={active} select={select} />;
  const feedProps = { shows, progress, viewerDid: did, onSelect: setSelected };

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <FeedHeader title="Podcasts">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger render={<Button size="sm" variant="outline" aria-label="Library" title="Library" className="@min-[44rem]/podcasts:hidden" />}>
          <Library aria-hidden /><span className="@max-[23rem]/podcasts:hidden">Library</span>
        </SheetTrigger>
        <SheetContent side="right" className="gap-3 overflow-y-auto p-4">
          <SheetTitle>Library</SheetTitle>
          {nav}
        </SheetContent>
      </Sheet>
      <Button size="sm" variant={active === CLIPS ? "secondary" : "ghost"} aria-label="My Clips" title="My Clips" aria-pressed={active === CLIPS} onClick={() => select(CLIPS)}>
        <Scissors aria-hidden /><span className="@max-[23rem]/podcasts:hidden">My Clips</span>
      </Button>
      <AddPodcastDialog mode="search" onAdded={select} />
      <AddPodcastDialog mode="feed" onAdded={select} />
    </FeedHeader>
    <div className="flex min-h-0 min-w-0 flex-1">
      <section key={active} aria-label="Episodes" className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.5rem+var(--mobile-navigation-clearance,0px))]">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
          {!subscriptions.error && catalog?.error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-destructive">
            Couldn’t refresh the podcast catalog. Showing your saved subscriptions.
            <Button variant="outline" size="sm" disabled={catalog.isFetching} onClick={() => void catalog.refetch()}>Retry</Button>
          </div>}
          {subscriptions.error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-destructive">
            {subscriptions.error.message}
            <Button variant="outline" size="sm" disabled={subscriptions.isFetching} onClick={() => void subscriptions.refetch()}>Retry</Button>
          </div>}
          {active === CLIPS ? <><h2 className="text-xl font-semibold">My Clips</h2><PodcastClipsList /></>
            : active === UP_NEXT ? <PodcastQueue {...feedProps} />
            : subscriptions.isLoading ? <p role="status">Loading Podcasts…</p>
            : shows.length ? <PodcastFeed {...feedProps} current={current} onRemoved={() => select(LATEST)} />
            : !subscriptions.error && <div className="py-12 text-center">
              <h2 className="font-semibold">No podcasts yet</h2>
              <p className="mt-2 text-sm text-muted-foreground">Search by name or topic, or choose New Podcast to add a feed directly.</p>
            </div>}
        </div>
      </section>
      <aside aria-label="Library" className="hidden min-h-0 w-72 shrink-0 pr-4 pb-4 @min-[44rem]/podcasts:flex">
        <div className={`${floatingSidebarClassName} max-h-full w-full overflow-y-auto overscroll-contain`}>{nav}</div>
      </aside>
    </div>
    {selected && did && <PodcastEpisodeDialog {...selected} viewerDid={did} onClose={() => setSelected(null)} />}
  </div>;
}
