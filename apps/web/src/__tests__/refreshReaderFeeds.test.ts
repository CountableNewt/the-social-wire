import { afterAll, afterEach, describe, expect, it, spyOn } from "bun:test";
import { InfiniteQueryObserver, QueryClient, type InfiniteData, type QueryKey } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";

import type { EntriesPage } from "@/hooks/useEntries";
import * as appView from "@/lib/thinAppViewClient";
import { refreshReaderFeeds } from "@/lib/refreshReaderFeeds";
import { cancelViewerFeedRefreshes, advanceFeedRefreshRevision } from "@/lib/feedRefreshCoordinator";

const viewerDid = "did:plc:viewer";
const oauthSession = { did: viewerDid } as unknown as OAuthSession;
const entry = (entryId: string) => ({ entryId, title: entryId, publishedAt: "2026-10-20T00:00:00Z" });
const page = (...ids: string[]): EntriesPage => ({ entries: ids.map(entry) });
const publication = (id: string, filter = "all", did = viewerDid) => ["entries", did, id, filter] as const;
const aggregate = (kind = "subscribed", id = "", filter = "all") => ["aggregateEntries", viewerDid, kind, id, filter] as const;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};

describe("refreshReaderFeeds", () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const unsubscribes: (() => void)[] = [];
  const fetchPage = spyOn(appView, "listAggregateFeedFromAppView");
  afterAll(() => fetchPage.mockRestore());
  const seed = (queryKey: QueryKey, pages = [page("old")]) => {
    const data: InfiniteData<EntriesPage> = { pages, pageParams: pages.map((_, index) => index ? `page-${index + 1}` : undefined) };
    client.setQueryData(queryKey, data);
    return data;
  };
  const activate = (queryKey: QueryKey) => {
    const queryFn = () => Promise.reject(new Error("must not refetch paginated query"));
    const observer = new InfiniteQueryObserver<EntriesPage>(client, {
      queryKey, queryFn, initialPageParam: undefined as string | undefined,
      getNextPageParam: (last: EntriesPage) => last.cursor, staleTime: Infinity,
    });
    unsubscribes.push(observer.subscribe(() => {}));
    return observer;
  };
  const refresh = (signal?: AbortSignal) => refreshReaderFeeds({ queryClient: client, viewerDid, oauthSession, signal });

  afterEach(() => {
    unsubscribes.splice(0).forEach(unsubscribe => unsubscribe());
    client.clear();
    fetchPage.mockReset();
  });

  it("refreshes only active viewer feeds, leaves inactive feeds stale, and preserves All tail pages", async () => {
    const active = publication("pub");
    const inactive = publication("inactive");
    const otherViewer = publication("pub", "all", "did:plc:other");
    const unrelated = ["entry", "article"];
    const original = seed(active, [{ ...page("old"), cursor: "page-2" }, page("tail")]);
    seed(inactive);
    seed(otherViewer);
    client.setQueryData(unrelated, { title: "article detail" });
    activate(active);
    activate(otherViewer);
    fetchPage.mockResolvedValue({ ...page("new", "old"), cursor: "fresh-cursor" });

    expect(await refresh()).toEqual({ newArticleCount: 1 });
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage).toHaveBeenCalledWith({ feed: { kind: "publication", id: "pub" }, filter: "all", oauthSession, signal: expect.any(AbortSignal) });
    const updated = client.getQueryData<InfiniteData<EntriesPage>>(active)!;
    expect(updated.pages[0].entries.map(item => item.entryId)).toEqual(["new", "old"]);
    expect(updated.pages[1]).toEqual(original.pages[1]);
    expect(updated.pageParams).toEqual(original.pageParams);
    expect(client.getQueryState(active)?.isInvalidated).toBe(false);
    expect(client.getQueryState(inactive)?.isInvalidated).toBe(true);
    expect(client.getQueryState(otherViewer)?.isInvalidated).toBe(false);
    expect(client.getQueryState(unrelated)?.isInvalidated).toBe(false);
  });

  it("retries a transient warming response without discarding cached history", async () => {
    const key = aggregate();
    seed(key, [page("old"), page("tail")]);
    activate(key);
    fetchPage.mockRejectedValueOnce(new appView.AppViewRequestError({ message: "warming", status: 503, retryable: true })).mockResolvedValueOnce(page("new"));
    expect(await refresh()).toEqual({ newArticleCount: 1 });
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(client.getQueryData<InfiniteData<EntriesPage>>(key)?.pages[1]).toEqual(page("tail"));
  });

  it("does not retry terminal feed errors", async () => {
    const key = aggregate();
    const original = seed(key);
    activate(key);
    fetchPage.mockRejectedValue(new appView.AppViewRequestError({ message: "unavailable", status: 404 }));
    await expect(refresh()).rejects.toThrow("unavailable");
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(client.getQueryData<InfiniteData<EntriesPage>>(key)).toEqual(original);
  });

  it("cancels a warming retry when the refresh is aborted", async () => {
    const key = aggregate();
    const original = seed(key);
    activate(key);
    const controller = new AbortController();
    fetchPage.mockImplementation(async () => {
      queueMicrotask(() => controller.abort());
      throw new appView.AppViewRequestError({ message: "warming", status: 503, retryable: true });
    });
    await expect(refresh(controller.signal)).rejects.toThrow();
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(client.getQueryData<InfiniteData<EntriesPage>>(key)).toEqual(original);
  });

  it("keeps subscribed unread rows and reports a partial result when private publishers fail", async () => {
    const key = aggregate("subscribed", "", "unread");
    seed(key, [page("cached"), page("older")]);
    activate(key);
    fetchPage.mockResolvedValue({ ...page("healthy"), privateRSSPartial: true });
    expect(await refresh()).toEqual({ newArticleCount: 1, privateRSSPartial: true });
    const pages = client.getQueryData<InfiniteData<EntriesPage>>(key)!.pages;
    expect(pages.flatMap(p => p.entries.map(e => e.entryId))).toEqual(["healthy", "cached", "older"]);
  });

  it("replaces unread history and deduplicates new articles across overlapping active feeds", async () => {
    const all = aggregate();
    const unread = aggregate("subscribed", "", "unread");
    const folder = aggregate("folder", "folder-id");
    seed(all, [page("known", "already-in-all"), page("tail")]);
    seed(unread, [page("now-read"), page("stale-unread-tail")]);
    seed(folder);
    [all, unread, folder].forEach(activate);
    fetchPage.mockResolvedValue(page("new", "already-in-all"));

    expect(await refresh()).toEqual({ newArticleCount: 1 });
    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(client.getQueryData<InfiniteData<EntriesPage>>(unread)).toEqual({ pages: [page("new", "already-in-all")], pageParams: [undefined] });
    expect(client.getQueryData<InfiniteData<EntriesPage>>(all)?.pages[1]).toEqual(page("tail"));
    expect(fetchPage.mock.calls.some(([args]) => args.feed.kind === "folder" && args.feed.id === "folder-id")).toBe(true);
    expect(fetchPage.mock.calls.every(([args]) => args.cursor === undefined)).toBe(true);
  });

  it("reports only actual fresh IDs when navigation activates cached articles during a paint", async () => {
    const original = publication("original");
    const navigated = publication("navigated");
    seed(original, [page("original-cached")]);
    seed(navigated, [page("navigated-cached")]);
    activate(original);
    const started = deferred<void>(), response = deferred<EntriesPage>();
    fetchPage.mockImplementation(async () => { started.resolve(); return response.promise; });
    const reported: string[][] = [];
    const task = refreshReaderFeeds({ queryClient: client, viewerDid, oauthSession, onNewArticleIds: ids => reported.push([...ids]) });
    await started.promise;
    // Navigation paints pre-existing rows. They are not results of this read.
    activate(navigated);
    response.resolve(page("new", "original-cached"));
    expect(await task).toEqual({ newArticleCount: 1 });
    expect(reported).toEqual([["new"]]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    fetchPage.mockImplementation(async ({ feed }) => feed.id === "navigated" ? page("navigated-cached") : page("new", "original-cached"));
    await refreshReaderFeeds({ queryClient: client, viewerDid, oauthSession, onNewArticleIds: ids => reported.push([...ids]) });
    expect(reported).toEqual([["new"], []]);
  });

  for (const key of [publication("pub"), aggregate("folder", "folder-id")]) {
    for (const filter of ["all", "unread"] as const) {
      it(`rejects retired ${key[0]} ${filter} responses without reporting stale IDs`, async () => {
        const queryKey = [...key.slice(0, -1), filter];
        seed(queryKey, [page("old"), page("history")]);
        activate(queryKey);
        const started = deferred<void>(), response = deferred<EntriesPage>();
        fetchPage.mockImplementation(async () => { started.resolve(); return response.promise; });
        const reported: string[][] = [];
        const pending = refreshReaderFeeds({ queryClient: client, viewerDid, oauthSession, onNewArticleIds: ids => reported.push([...ids]) });
        await started.promise;
        await cancelViewerFeedRefreshes(client, viewerDid);
        client.setQueryData<InfiniteData<EntriesPage>>(queryKey, current => ({ ...current!, pages: current!.pages.map(page => ({ ...page, entries: page.entries.map(item => ({ ...item, isRead: false })) })) }));
        await client.invalidateQueries({ queryKey, exact: true, refetchType: "none" });
        const before = client.getQueryState(queryKey)!;
        response.resolve({ entries: [{ ...entry("old"), isRead: true }, entry("stale-new")] });
        expect(await pending).toEqual({ newArticleCount: 0 });
        const after = client.getQueryState(queryKey)!;
        expect(after.data).toBe(before.data);
        expect(after.dataUpdatedAt).toBe(before.dataUpdatedAt);
        expect(after.isInvalidated).toBe(true);
        expect(reported).toEqual([[]]);
      });
    }
  }

  it("fences queued requests at operation start when read state changes", async () => {
    for (let index = 0; index < 4; index++) { const key = publication(`pub-${index}`); seed(key); activate(key); }
    const started = deferred<void>(), release = deferred<void>();
    let count = 0;
    fetchPage.mockImplementation(async ({ feed }) => {
      if (++count === 3) started.resolve();
      if (feed.id !== "pub-3") await release.promise;
      return page(feed.id === "pub-3" ? "current-new" : "stale-new");
    });
    const pending = refresh();
    await started.promise;
    await cancelViewerFeedRefreshes(client, viewerDid);
    release.resolve();
    expect(await pending).toEqual({ newArticleCount: 0 });
    expect(client.getQueryData<InfiniteData<EntriesPage>>(publication("pub-0"))?.pages[0]).toEqual(page("old"));
    expect(client.getQueryData<InfiniteData<EntriesPage>>(publication("pub-3"))?.pages[0].entries[0].entryId).toBe("old");
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it("rejects a response owned by a removed and recreated exact query", async () => {
    const key = publication("pub");
    seed(key); activate(key);
    const started = deferred<void>(), response = deferred<EntriesPage>();
    fetchPage.mockImplementation(async () => { started.resolve(); return response.promise; });
    const pending = refresh();
    await started.promise;
    client.removeQueries({ queryKey: key, exact: true });
    seed(key, [page("replacement")]);
    const before = client.getQueryState(key)!;
    response.resolve(page("stale-new"));
    expect(await pending).toEqual({ newArticleCount: 0 });
    expect(client.getQueryState(key)?.data).toBe(before.data);
    expect(client.getQueryState(key)?.dataUpdatedAt).toBe(before.dataUpdatedAt);
  });

  it("marks inactive feeds stale without issuing reads and allows their next mount to refetch", async () => {
    const key = publication("inactive");
    seed(key);
    expect(await refresh()).toEqual({ newArticleCount: 0 });
    expect(fetchPage).not.toHaveBeenCalled();
    const fetched = deferred<void>();
    const observer = new InfiniteQueryObserver(client, {
      queryKey: key, initialPageParam: undefined,
      getNextPageParam: () => undefined, refetchOnMount: true,
      queryFn: async () => page("mounted"),
    });
    unsubscribes.push(observer.subscribe(result => {
      if (result.isSuccess && !result.isFetching) fetched.resolve();
    }));
    await fetched.promise;
    expect(client.getQueryData<InfiniteData<EntriesPage>>(key)?.pages).toEqual([page("mounted")]);
  });

  it("preserves cached data and invalidation while propagating a refresh failure", async () => {
    const key = aggregate("list", "list-id");
    const original = seed(key, [page("old"), page("tail")]);
    activate(key);
    fetchPage.mockRejectedValue(new Error("offline"));
    await expect(refresh()).rejects.toThrow("offline");
    expect(client.getQueryData<InfiniteData<EntriesPage>>(key)).toEqual(original);
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it("does not write responses after abort, even when the transport ignores the signal", async () => {
    const key = publication("pub");
    const original = seed(key);
    activate(key);
    const controller = new AbortController();
    const started = deferred<void>();
    const response = deferred<EntriesPage>();
    fetchPage.mockImplementation(async () => { started.resolve(); return response.promise; });
    const pending = refresh(controller.signal);
    await started.promise;
    controller.abort();
    response.resolve(page("new"));
    await expect(pending).rejects.toHaveProperty("name", "AbortError");
    expect(client.getQueryData<InfiniteData<EntriesPage>>(key)).toEqual(original);
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(fetchPage.mock.calls[0][0].signal?.aborted).toBe(true);
  });

  it("settles on a deadline even when a stalled transport ignores cancellation", async () => {
    const key = publication("pub");
    const original = seed(key);
    activate(key);
    const deadline = new AbortController();
    const timeout = spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    const started = deferred<void>();
    fetchPage.mockImplementation(async () => { started.resolve(); return new Promise<EntriesPage>(() => {}); });
    try {
      const pending = refresh();
      await started.promise;
      deadline.abort(new DOMException("Timed out", "TimeoutError"));
      await expect(pending).rejects.toHaveProperty("name", "TimeoutError");
      expect(client.getQueryData<InfiniteData<EntriesPage>>(key)).toEqual(original);
    } finally { timeout.mockRestore(); }
  });

  it("does not replace a newer refresh while a manual source batch is pending", async () => {
    const key = aggregate();
    seed(key);
    activate(key);
    const started = deferred<void>();
    const response = deferred<EntriesPage>();
    fetchPage.mockImplementation(async () => { started.resolve(); return response.promise; });
    const pending = refresh();
    await started.promise;
    advanceFeedRefreshRevision(client, key);
    const latest = seed(key, [page("latest")]);
    response.resolve(page("obsolete"));
    expect(await pending).toEqual({ newArticleCount: 0 });
    expect(client.getQueryData<InfiniteData<EntriesPage>>(key)).toEqual(latest);
  });

  it("does no work for an already-aborted signal", async () => {
    const key = publication("pub");
    seed(key);
    const controller = new AbortController();
    controller.abort();
    await expect(refresh(controller.signal)).rejects.toHaveProperty("name", "AbortError");
    expect(fetchPage).not.toHaveBeenCalled();
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  });

  it("awaits cancellation before reading baseline data or starting fresh requests", async () => {
    const key = publication("pub");
    seed(key);
    const observer = activate(key);
    const staleResponse = deferred<EntriesPage>();
    const events: string[] = [];
    observer.setOptions({
      queryKey: key,
      staleTime: Infinity,
      initialPageParam: undefined,
      getNextPageParam: (last: EntriesPage) => last.cursor,
      queryFn: async ({ signal }) => {
      signal.addEventListener("abort", () => { events.push("cancelled"); }, { once: true });
      return staleResponse.promise;
    } });
    const stale = observer.refetch();
    const cancelQueries = client.cancelQueries.bind(client);
    const cancel = spyOn(client, "cancelQueries");
    const cancelled = deferred<void>();
    const release = deferred<void>();
    cancel.mockImplementation(async (...args) => {
      await cancelQueries(...args);
      cancelled.resolve();
      await release.promise;
      // This is the authoritative baseline only available after cancellation settles.
      seed(key, [page("baseline")]);
    });
    fetchPage.mockImplementation(async () => { events.push("read"); return page("baseline", "new"); });
    try {
      const pending = refresh();
      await cancelled.promise;
      expect(fetchPage).not.toHaveBeenCalled();
      release.resolve();
      expect(await pending).toEqual({ newArticleCount: 1 });
      staleResponse.resolve(page("stale"));
      await stale;
      expect(events).toEqual(["cancelled", "read"]);
      expect(client.getQueryData<InfiniteData<EntriesPage>>(key)?.pages[0].entries.map(item => item.entryId)).toEqual(["baseline", "new"]);
    } finally {
      cancel.mockRestore();
    }
  });

  it("refreshes queued independent feeds and reports successful articles before rejecting a partial failure", async () => {
    for (let index = 0; index < 5; index++) { const key = publication(`pub-${index}`); seed(key); activate(key); }
    const started = deferred<void>(), fail = deferred<void>(), release = deferred<void>();
    const failure = new Error("feed failed");
    let running = 0;
    fetchPage.mockImplementation(async ({ feed }) => {
      if (++running === 3) started.resolve();
      if (feed.id === "pub-0") { await fail.promise; throw failure; }
      await release.promise;
      return page(`fresh-${feed.id}`);
    });
    let settled = false;
    const reported: string[][] = [];
    const outcome = refreshReaderFeeds({ queryClient: client, viewerDid, oauthSession, onNewArticleIds: ids => { reported.push([...ids]); } }).catch(error => { settled = true; return error; });
    await started.promise;
    fail.resolve();
    for (let index = 0; index < 12; index++) await Promise.resolve();
    expect(settled).toBe(false);
    expect(fetchPage).toHaveBeenCalledTimes(4);
    release.resolve();
    expect(await outcome).toBe(failure);
    expect(reported).toHaveLength(1);
    expect(reported[0].sort()).toEqual(["fresh-pub-1", "fresh-pub-2", "fresh-pub-3", "fresh-pub-4"]);
    expect(fetchPage).toHaveBeenCalledTimes(5);
    expect(client.getQueryData<InfiniteData<EntriesPage>>(publication("pub-0"))?.pages[0]).toEqual(page("old"));
    expect(client.getQueryState(publication("pub-0"))?.isInvalidated).toBe(true);
    for (let index = 1; index < 5; index++) {
      expect(client.getQueryData<InfiniteData<EntriesPage>>(publication(`pub-${index}`))?.pages[0].entries.map(item => item.entryId)).toEqual([`fresh-pub-${index}`, "old"]);
    }
    const snapshot = client.getQueryData<InfiniteData<EntriesPage>>(publication("pub-1"));
    await Promise.resolve();
    expect(client.getQueryData<InfiniteData<EntriesPage>>(publication("pub-1"))).toBe(snapshot);
  });

  it("bounds active first-page refreshes to three concurrent requests", async () => {
    for (let index = 0; index < 7; index++) {
      const key = publication(`pub-${index}`);
      seed(key);
      activate(key);
    }
    const firstBatch = deferred<void>();
    const release = deferred<void>();
    let running = 0;
    let maximum = 0;
    fetchPage.mockImplementation(async () => {
      running++;
      maximum = Math.max(maximum, running);
      if (running === 3) firstBatch.resolve();
      await release.promise;
      running--;
      return page("new");
    });
    const pending = refresh();
    await firstBatch.promise;
    expect(fetchPage).toHaveBeenCalledTimes(3);
    release.resolve();
    expect(await pending).toEqual({ newArticleCount: 1 });
    expect(fetchPage).toHaveBeenCalledTimes(7);
    expect(maximum).toBe(3);
  });
});
