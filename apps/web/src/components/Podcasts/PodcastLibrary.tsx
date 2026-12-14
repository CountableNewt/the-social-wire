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
  const { did, shows, subscriptions, progress } = usePodcastLibrary();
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
        <SheetTrigger render={<Button size="sm" variant="outline" className="@min-[44rem]/podcasts:hidden" />}>
          <Library aria-hidden />Library
        </SheetTrigger>
        <SheetContent side="right" className="gap-3 overflow-y-auto p-4">
          <SheetTitle>Library</SheetTitle>
          {nav}
        </SheetContent>
      </Sheet>
      <Button size="sm" variant={active === CLIPS ? "secondary" : "ghost"} aria-pressed={active === CLIPS} onClick={() => select(CLIPS)}>
        <Scissors aria-hidden />My Clips
      </Button>
      <AddPodcastDialog onAdded={select} />
    </FeedHeader>
    <div className="flex min-h-0 min-w-0 flex-1">
      <section key={active} aria-label="Episodes" className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.5rem+var(--mobile-navigation-clearance,0px))]">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
          {subscriptions.error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-destructive">
            {subscriptions.error.message}
            <Button variant="outline" size="sm" onClick={() => void subscriptions.refetch()}>Retry</Button>
          </div>}
          {active === CLIPS ? <><h2 className="text-xl font-semibold">My Clips</h2><PodcastClipsList /></>
            : active === UP_NEXT ? <PodcastQueue {...feedProps} />
            : subscriptions.isLoading ? <p role="status">Loading Podcasts…</p>
            : shows.length ? <PodcastFeed {...feedProps} current={current} onRemoved={() => select(LATEST)} />
            : !subscriptions.error && <div className="py-12 text-center">
              <h2 className="font-semibold">No podcasts yet</h2>
              <p className="mt-2 text-sm text-muted-foreground">Choose New Podcast to subscribe. Episodes will appear here as they’re released.</p>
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
