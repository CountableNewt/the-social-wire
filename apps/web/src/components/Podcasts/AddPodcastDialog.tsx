"use client";

import { useId, useRef, useState } from "react";
import { CirclePlus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { PrivatePodcastFeedError, usePodcastLibrary } from "@/hooks/usePodcastLibrary";
import { searchPodcastDirectory } from "@/lib/podcasts/catalogClient";
import type { PodcastDirectoryCandidate } from "@/lib/podcasts/types";
import { PodcastArtwork } from "./PodcastArtwork";

/** Find a podcast by name, or add one from a feed URL, ATProto URI or handle. */
export function AddPodcastDialog({ mode, onAdded }: { mode: "search" | "feed"; onAdded: (rkey: string) => void }) {
  const directory = mode === "search";
  const title = directory ? "Search Podcasts" : "New Podcast";
  const Icon = directory ? Search : CirclePlus;
  const request = useRef<AbortController | null>(null);
  const { getOAuthSession } = useAuth();
  const { subscribe } = usePodcastLibrary();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PodcastDirectoryCandidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [url, setUrl] = useState("");
  const [privateFeed, setPrivateFeed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  const onOpenChange = (next: boolean) => {
    if (next) { setQuery(""); setResults(null); setUrl(""); setPrivateFeed(null); setError(null); subscribe.reset(); }
    request.current?.abort();
    setSearching(false);
    setOpen(next);
  };

  const add = async (target: string, asPrivate = false) => {
    setError(null);
    try {
      const { subscription } = await subscribe.mutateAsync({ url: target, asPrivate });
      onAdded(subscription.rkey);
      setOpen(false);
    } catch (failure) {
      if (failure instanceof PrivatePodcastFeedError) { setPrivateFeed(target); return; }
      setError(failure instanceof Error ? failure.message : "This Podcast Could Not Be Added.");
    }
  };

  const search = async () => {
    const oauth = getOAuthSession();
    if (query.trim().length < 2 || searching) return;
    if (!oauth) { setError("Sign In To Search Podcasts."); return; }
    const controller = new AbortController();
    request.current = controller;
    setSearching(true); setError(null);
    try {
      const matches = await searchPodcastDirectory(oauth, query.trim(), controller.signal);
      if (!controller.signal.aborted) setResults(matches);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Podcast Search Is Unavailable.");
    } finally { if (!controller.signal.aborted) setSearching(false); }
  };

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogTrigger render={<Button variant="outline" size="sm" aria-label={title} title={title} />}>
      <Icon aria-hidden />
      <span className="@max-[32rem]/podcasts:hidden">{directory ? "Search" : title}</span>
    </DialogTrigger>
    <DialogContent aria-describedby={`${id}-description`} className={cn(
      "max-h-[85svh] grid-cols-1 overflow-y-auto", directory && "sm:max-w-[min(42rem,calc(100%-1.5rem))]",
    )}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription id={`${id}-description`}>
          Subscriptions are saved privately in your personal Space. Episodes play straight from each publisher.
        </DialogDescription>
      </DialogHeader>
      {privateFeed ? <div className="flex flex-col gap-3 text-sm">
        <p>This feed looks private, for example a supporter feed with a personal link. It will be saved only in your personal Space and read on demand, never stored by Social Wire.</p>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => setPrivateFeed(null)}>Back</Button>
          <Button type="button" disabled={subscribe.isPending} onClick={() => void add(privateFeed, true)}>Add Private Podcast</Button>
        </DialogFooter>
      </div> : <div className="flex flex-col gap-4">
        {directory ? <>
          <form className="flex flex-col gap-1.5" onSubmit={event => { event.preventDefault(); void search(); }}>
            <Label htmlFor={`${id}-search`}>Search</Label>
            <div className="flex gap-2">
              <Input id={`${id}-search`} value={query} placeholder="Podcast Name Or Topic" onChange={event => {
                request.current?.abort();
                setSearching(false);
                setResults(null);
                setError(null);
                setQuery(event.currentTarget.value);
              }} />
              <Button type="submit" variant="secondary" disabled={searching || query.trim().length < 2} aria-label="Find Podcasts"><Search aria-hidden="true" /></Button>
            </div>
          </form>
          {searching ? <p role="status" className="text-sm text-muted-foreground">Searching…</p> : null}
          {results ? results.length ? <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto" aria-label="Search Results">
            {results.map(candidate => <li key={`${candidate.provider}-${candidate.id}`}>
              <button type="button" disabled={subscribe.isPending} onClick={() => void add(candidate.feedUrl)}
                className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 rounded-lg p-2 text-left sm:grid-cols-[auto_minmax(0,1fr)_auto] hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50">
                <PodcastArtwork src={candidate.artworkUrl} className="row-span-2 size-12 self-start sm:row-span-1 sm:self-center" />
                <span className="min-w-0 wrap-anywhere">
                  <span className="block whitespace-normal text-sm font-medium">{candidate.title}</span>
                  {candidate.description ? <span className="line-clamp-2 text-xs text-muted-foreground">{candidate.description}</span> : null}
                </span>
                <span className="col-start-2 text-xs font-medium text-primary sm:col-start-3">Subscribe</span>
              </button>
            </li>)}
          </ul> : <p className="text-sm text-muted-foreground">No Podcasts Found.</p> : null}
        </> : <form className="flex flex-col gap-1.5" onSubmit={event => { event.preventDefault(); if (url.trim()) void add(url.trim()); }}>
          <Label htmlFor={`${id}-url`}>Feed URL, AT-URI Or Handle</Label>
          <div className="flex gap-2">
            <Input id={`${id}-url`} value={url} placeholder="https://example.com/feed.xml" onChange={event => setUrl(event.currentTarget.value)} />
            <Button type="submit" disabled={subscribe.isPending || !url.trim()}>Add</Button>
          </div>
        </form>}
        {subscribe.isPending ? <p role="status" className="text-sm text-muted-foreground">Adding Podcast…</p> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter><DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose></DialogFooter>
      </div>}
    </DialogContent>
  </Dialog>;
}
