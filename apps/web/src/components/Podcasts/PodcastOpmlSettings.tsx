"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { podcastSubscriptionsQueryKey } from "@/hooks/usePodcastLibrary";
import { MAX_OPML_FILE_BYTES } from "@/lib/opmlImport";
import {
  importPodcastOpml, MAX_PUBLIC_PODCASTS, parsePodcastOpml, podcastExportFeeds, podcastOpmlXml,
  type PodcastOutline,
} from "@/lib/podcasts/opml";
import { listPodcastSubscriptions } from "@/lib/podcasts/spaceState";
import { toast } from "@/lib/toast";

type Review = ReturnType<typeof parsePodcastOpml>;

function download(feeds: PodcastOutline[], includePrivate: boolean) {
  const file = new Blob([podcastOpmlXml(feeds, includePrivate)], { type: "text/x-opml;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "podcasts.opml";
  try { link.click(); }
  finally { setTimeout(() => URL.revokeObjectURL(link.href), 1000); }
}

/** Mounted per viewer so a file preview or private export consent cannot follow account switches. */
export function PodcastOpmlSettings() {
  const { session, getOAuthSession } = useAuth();
  const did = session?.did;
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [includePrivate, setIncludePrivate] = useState(false);
  const [review, setReview] = useState<Review>();
  const [selected, setSelected] = useState(new Set<string>());
  const [asPrivate, setAsPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  useEffect(() => () => request.current?.abort(), []);

  // Export directly from the personal Space even if the shared catalog is unavailable.
  const library = useQuery({
    queryKey: ["podcasts", did, "opml"],
    enabled: !!did,
    retry: false,
    queryFn: async () => {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== did) throw new Error("Sign in to manage podcasts.");
      return listPodcastSubscriptions(oauth);
    },
  });
  const feeds = useMemo(() => podcastExportFeeds(library.data ?? []), [library.data]);
  const existing = useMemo(() => new Set(feeds.map(feed => feed.url)), [feeds]);
  const privateCount = feeds.filter(feed => feed.privateFeed).length;
  const exportCount = feeds.length - (includePrivate ? 0 : privateCount);
  const available = review?.feeds.filter(feed => !existing.has(feed.url)) ?? [];
  const chosen = available.filter(feed => selected.has(feed.url));
  const disabled = busy || !did || !library.isSuccess;

  function reset() {
    setReview(undefined);
    setSelected(new Set());
    setAsPrivate(false);
    setError("");
    setStatus("");
  }

  async function preview(file: File) {
    reset();
    if (file.size > MAX_OPML_FILE_BYTES) { setError("Choose an OPML file up to 2 MB."); return; }
    setBusy(true);
    try {
      const parsed = parsePodcastOpml(await file.text());
      setReview(parsed);
      setSelected(new Set(parsed.feeds.filter(feed => !feed.privateFeed && !existing.has(feed.url)).map(feed => feed.url)));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t read this file.");
    } finally { setBusy(false); }
  }

  async function importSelected() {
    const oauth = getOAuthSession();
    if (disabled || !chosen.length || request.current) return;
    if (!oauth || oauth.did !== did) { setError("Sign in again to import podcasts."); return; }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    const report = (count: number) => setStatus(`Importing ${count} of ${chosen.length}…`);
    report(0);
    try {
      const result = await importPodcastOpml({
        session: oauth, isCurrent: () => getOAuthSession() === oauth, signal: controller.signal,
        feeds: asPrivate ? chosen.map(feed => ({ ...feed, privateFeed: true })) : chosen,
        onProgress: report,
      });
      const summary = `${result.imported} imported · ${result.skipped} already subscribed · ${result.failed.size} ${result.rateLimited ? "remaining" : "failed"}`;
      setSelected(result.failed);
      if (result.failed.size) {
        setStatus(summary);
        setError(result.rateLimited ? "Rate limit reached. Retry the remaining feeds later."
          : result.limitReached ? `Your library can hold up to ${MAX_PUBLIC_PODCASTS} public podcasts.` : "Failed feeds remain selected for retry.");
      } else {
        setStatus("");
        setReview(undefined);
        if (!controller.signal.aborted) toast.success("Import Complete", { id: "podcast-opml-import", description: summary });
      }
    } catch {
      setStatus("");
      setError("Import stopped. Already saved podcasts will be skipped when you retry.");
    } finally {
      request.current = null;
      void client.invalidateQueries({ queryKey: podcastSubscriptionsQueryKey(oauth.did) });
      if (!controller.signal.aborted) await library.refetch();
      setBusy(false);
    }
  }

  return <section className="space-y-3 rounded-2xl border bg-card p-4 shadow-[var(--soft-elevation)]">
    <div>
      <h3 className="text-sm font-bold">Podcast Subscriptions</h3>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">Move RSS subscriptions between podcast apps with OPML. Playback history and shows without RSS feeds stay in your library.</p>
    </div>
    <div className="flex flex-wrap gap-2">
      <input ref={input} hidden type="file" aria-label="Podcast OPML File" accept=".opml,.xml,text/x-opml,application/xml,text/xml"
        disabled={disabled} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void preview(file);
        }} />
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => input.current?.click()}>
        <Upload aria-hidden />Import OPML
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={disabled || !exportCount} onClick={() => {
        download(feeds, includePrivate);
        setIncludePrivate(false);
      }}><Download aria-hidden />Export OPML ({exportCount})</Button>
    </div>
    {library.isLoading && <p role="status" className="text-xs">Checking subscriptions…</p>}
    {library.isError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      Couldn’t load subscriptions.
      <Button type="button" size="sm" variant="outline" onClick={() => void library.refetch()}>Retry</Button>
    </div>}
    {privateCount > 0 && <label className="flex items-start gap-2 text-xs">
      <input type="checkbox" className="mt-0.5 accent-primary" disabled={disabled} checked={includePrivate} onChange={event => setIncludePrivate(event.target.checked)} />
      <span>Include Private Feeds ({privateCount})<span className="mt-1 block text-muted-foreground">Anyone with the exported file may be able to access these feeds.</span></span>
    </label>}
    {review && <fieldset disabled={disabled} className="min-w-0 space-y-3 border-t pt-3 text-xs">
      <legend className="sr-only">Review Podcast Import</legend>
      <p>{available.length} new · {review.feeds.length - available.length} already subscribed · {review.duplicates} duplicates · {review.invalid} unsupported</p>
      {available.length > 0 && <>
        <p className="leading-5 text-muted-foreground">Private feeds start unchecked. Mark the import private if it contains personal links that should stay out of the shared catalog.</p>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="accent-primary" checked={asPrivate} onChange={event => setAsPrivate(event.target.checked)} />
          Import All Selected Feeds as Private
        </label>
        <div className="max-h-52 divide-y overflow-y-auto overscroll-contain rounded-xl border">
          {available.map(feed => <label key={feed.url} className="flex items-center gap-2 p-2">
            <input type="checkbox" className="accent-primary" checked={selected.has(feed.url)} onChange={event => {
              const next = new Set(selected);
              if (event.target.checked) next.add(feed.url); else next.delete(feed.url);
              setSelected(next);
            }} />
            <span className="min-w-0 flex-1 truncate">{feed.title}</span>
            {(feed.privateFeed || asPrivate) && <span className="text-muted-foreground">Private</span>}
          </label>)}
        </div>
      </>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={reset}>Cancel</Button>
        {available.length > 0 && <Button type="button" size="sm" disabled={!chosen.length} onClick={() => void importSelected()}>Import Selected ({chosen.length})</Button>}
      </div>
    </fieldset>}
    {status && <p role="status" className="text-xs">{status}</p>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </section>;
}
