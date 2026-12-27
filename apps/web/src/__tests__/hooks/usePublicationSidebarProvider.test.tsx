import { ReaderRefreshWarning } from "@/lib/readerRefreshWarning";
import * as PersonalConfiguration from "@/lib/personalConfigurationRepository";
import * as ReadStateRuntime from "@/lib/pdsReadStateRuntime";
import { beforeEach, afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { InfiniteQueryObserver, QueryClient, QueryClientProvider, type InfiniteData } from "@tanstack/react-query";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import type { ReactNode } from "react";

import { Toaster } from "@/components/shared/Toaster";
import { PublicationSidebarProvider, useSidebarBootstrap, useSidebarProjection } from "@/contexts/PublicationSidebarContext";
import { ReadStateProvider, useReadState } from "@/contexts/ReadStateContext";
import type { EntriesPage } from "@/hooks/useEntries";
import { READ_STATE_STORAGE_KEY } from "@/lib/entryReadStateStorage";
import { cancelViewerFeedRefreshes, recordReadEntryMutations } from "@/lib/feedRefreshCoordinator";
import { effectiveEntryReadState } from "@/lib/pendingReadStateOverlay";
import * as auth from "@/hooks/useAuth";
import * as bootstrapClient from "@/lib/bootstrapStreamClient";
import * as imageCache from "@/lib/imageBlobCache";
import * as projectionClient from "@/lib/publicationProjectionClient";
import * as readerFeeds from "@/lib/refreshReaderFeeds";
import * as publicationSources from "@/lib/refreshPublicationSources";
import * as readerUnread from "@/lib/refreshReaderUnreadCounts";
import * as appview from "@/lib/thinAppViewClient";
import * as feedRefreshStream from "@/lib/feedRefreshStreamClient";
import * as attestation from "@/lib/pdsSessionAttestation";
import * as gatewayAuth from "@/lib/latrGatewayUserAuth";
import * as upstreamDpop from "@/lib/latrGatewayUpstreamDpop";
import { socialWireXrpc } from "@/lib/socialWireXrpc";
import { PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY } from "@/lib/sidebarQueryKeys";
import { PublicationSourceRefreshError } from "@/lib/publicationSourceRefreshError";

beforeEach(() => { spyOn(PersonalConfiguration,"preparePersonalConfiguration").mockResolvedValue(undefined); });
function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const actualRefreshReaderFeeds = readerFeeds.refreshReaderFeeds;
let viewerSequence = 0;
function mountProvider(options: {
  initialError?: boolean;
  initialGate?: ReturnType<typeof deferred>;
  streamedEntries?: boolean;
  streamedUnread?: { counts: Record<string, number>; replacePublicationIds: string[] };
} = {}) {
  const did = `did:plc:sidebar-test-${++viewerSequence}`;
  const oauthSession = { did } as OAuthSession;
  let currentOAuth = oauthSession;
  const changeOAuthSession = (next: OAuthSession) => { currentOAuth = next; };
  const authState = {
    session: { did }, getOAuthSession: () => currentOAuth, oauthSessionReloadSeq: 0,
  } as unknown as ReturnType<typeof auth.useAuth>;
  spyOn(auth, "useAuth").mockReturnValue(authState);
  spyOn(imageCache, "prefetchCachedImages").mockImplementation(() => undefined);
  const projection: projectionClient.PublicationSidebarProjection = {
    viewerDid: did, folders: [], publicationPrefs: [], allPublicationRows: [],
    myPublications: [], subscribedUnfoldered: [], followingTabPublications: [],
    enrollAuthorDids: [], refreshedAt: "2026-10-20T00:00:00Z",
  };
  const stream = spyOn(bootstrapClient, "consumeBootstrapStream").mockImplementation(async ({ handlers }) => {
    handlers.onEvent({ kind: "sidebarPriority", payload: projection });
    if (options.initialGate) {
      await options.initialGate.promise;
      handlers.onEvent({ kind: "sidebarPriority", payload: projection });
      if (options.streamedEntries) handlers.onEvent({ kind: "entriesPage", payload: {
        publicationId: encodeURIComponent("at://did:plc:author/site.standard.publication/pub"), source: "live_projection",
        entries: [{ entryId: "old", title: "Stale", publishedAt: "2026-10-20", isRead: true }, { entryId: "stale-new", title: "New", publishedAt: "2026-10-20" }],
      } });
    }
    if (options.streamedUnread) handlers.onEvent({ kind: "unreadCounts", payload: { ...options.streamedUnread, accuracy: "exact" } });
    if (options.initialError) handlers.onError?.(new Error("Initial bootstrap failed"));
    else handlers.onEvent({ kind: "done", payload: { refreshedAt: projection.refreshedAt } });
  });
  const post = spyOn(projectionClient, "refreshPublicationSidebar").mockResolvedValue(projection);
  const sources = spyOn(publicationSources, "refreshPublicationSources").mockImplementation(async ({ onBatch }) => { await onBatch(); });
  const unread = spyOn(readerUnread, "refreshReaderUnreadCounts").mockResolvedValue(undefined);
  const feeds = spyOn(readerFeeds, "refreshReaderFeeds").mockResolvedValue({ newArticleCount: 0 });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  function wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <PublicationSidebarProvider><ReadStateProvider>{children}</ReadStateProvider></PublicationSidebarProvider>
      </QueryClientProvider>
    );
  }
  return { ...renderHook(() => ({ ...useSidebarBootstrap(), readState: useReadState(), sidebarProjection: useSidebarProjection() }), { wrapper }), did, projection, queryClient, stream, post, sources, feeds, unread, oauthSession, changeOAuthSession };
}

const observers: (() => void)[] = [];
function sourceRow(id: string, author = id): projectionClient.SidebarPublicationRow {
  return { publicationId: id, authorDid: author, authorHandle: author, title: id, discoveredAt: "", appViewScope: { authorDid: author, publicationAtUri: null, publicationScopeAtUris: [], publicationSiteUrls: [] } };
}
function cacheActiveSources(mounted: ReturnType<typeof mountProvider>, rows = [sourceRow("did:plc:source")], viewerDid = mounted.did) {
  const projection = { ...mounted.projection, viewerDid, subscribedUnfoldered: rows, allPublicationRows: rows };
  mounted.queryClient.setQueryData(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(mounted.did), projection);
  const observer = new InfiniteQueryObserver(mounted.queryClient, { queryKey: ["aggregateEntries", mounted.did, "subscribed", "", "all"], queryFn: async () => ({ entries: [{ entryId: "existing" }], cursor: "tail" }), initialPageParam: undefined, getNextPageParam: () => undefined, staleTime: Infinity, initialData: { pages: [{ entries: [{ entryId: "existing" }], cursor: "tail" }], pageParams: [undefined] } });
  observers.push(observer.subscribe(() => {}));
  return projection;
}

afterEach(() => { while (observers.length) observers.pop()!(); cleanup(); mock.restore(); });

it("cancels pending focus work on unmount and never starts its request", async () => {
  const mounted = mountProvider();
  await waitFor(() => expect(mounted.result.current.bootstrapStreamComplete).toBe(true));
  cacheActiveSources(mounted);
  const now = Date.now(); spyOn(Date, "now").mockReturnValue(now + 6000);
  const counts = spyOn(appview, "fetchAppViewUnreadCounts").mockResolvedValue({ counts: {} });
  let task!: Promise<void>;
  act(() => { task = mounted.result.current.refreshUnreadCountsFromAppView(); });
  mounted.unmount(); await task;
  expect(counts).not.toHaveBeenCalled();
});

it("joins pending and running focus refreshes and rejects a result superseded by a read revision", async () => {
  const mounted = mountProvider();
  await waitFor(() => expect(mounted.result.current.bootstrapStreamComplete).toBe(true));
  cacheActiveSources(mounted);
  const now = Date.now(); spyOn(Date, "now").mockReturnValue(now + 6000);
  const gate = deferred();
  const counts = spyOn(appview, "fetchAppViewUnreadCounts").mockImplementation(async () => { await gate.promise; return { counts: { "did:plc:source": 99 } }; });
  let first!: Promise<void>, second!: Promise<void>;
  act(() => { first = mounted.result.current.refreshUnreadCountsFromAppView(); second = mounted.result.current.refreshUnreadCountsFromAppView(); });
  expect(first).toBe(second);
  await waitFor(() => expect(counts).toHaveBeenCalledTimes(1));
  expect(mounted.result.current.refreshUnreadCountsFromAppView()).toBe(first);
  recordReadEntryMutations(mounted.queryClient, mounted.oauthSession, ["entry"]);
  await act(async () => { gate.resolve(); await first; });
  const projection = mounted.queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(mounted.did));
  expect(projection?.allPublicationRows[0]?.unreadCount).not.toBe(99);
});

it("refreshes authoritative unread counts from AppView immediately when PDS read-state confirmation fires", async () => {
  const { PDS_READ_STATE_SYNC_EVENT } = await import("@/lib/pdsReadStateRuntime");
  const mounted = mountProvider({ streamedUnread: { counts: { "did:plc:source": 12 }, replacePublicationIds: ["did:plc:source"] } });
  await waitFor(() => expect(mounted.result.current.bootstrapStreamComplete).toBe(true));
  const row = { ...sourceRow("did:plc:source"), unreadCount: 12 };
  mounted.queryClient.setQueryData(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(mounted.did), {
    ...mounted.projection,
    viewerDid: mounted.did,
    allPublicationRows: [row],
    subscribedUnfoldered: [row],
    unreadCountsByPublicationId: { "did:plc:source": 12 },
    unreadCountsAccuracy: "exact",
  });
  const counts = spyOn(appview, "fetchAppViewUnreadCounts").mockResolvedValue({
    counts: { "did:plc:source": 0 },
    accuracy: "exact",
    countedAt: "2026-12-09T20:00:00Z",
  });
  act(() => {
    window.dispatchEvent(new window.CustomEvent(PDS_READ_STATE_SYNC_EVENT, {
      detail: { viewerDid: mounted.did, kind: "confirmed" },
    }));
  });
  await waitFor(() => expect(counts).toHaveBeenCalledTimes(1));
  await waitFor(() => {
    const updated = mounted.queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(
      PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(mounted.did)
    );
    expect(updated?.unreadCountsByPublicationId?.["did:plc:source"]).toBe(0);
    expect(updated?.subscribedUnfoldered[0]?.unreadCount).toBe(0);
  });
});

describe("PublicationSidebarProvider", () => {
  for (const isRead of [true, false]) {
    it(`keeps a ${isRead ? "read" : "unread"} choice made during the real manual feed refresh`, async () => {
      const mounted = mountProvider();
      const { result, did, feeds, queryClient, oauthSession, post, unread } = mounted;
      await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
      const projection = cacheActiveSources(mounted);
      post.mockResolvedValue(projection);
      feeds.mockRestore();
      const key = ["aggregateEntries", did, "subscribed", "", "all"];
      const row = { entryId: "existing", title: "Existing", publishedAt: "2026-10-20T00:00:00Z", isRead: !isRead };
      queryClient.setQueryData(key, { pages: [{ entries: [row] }], pageParams: [undefined] });
      const requested = deferred(), released = deferred();
      spyOn(appview, "listAggregateFeedFromAppView").mockImplementation(async () => {
        requested.resolve(); await released.promise; return { entries: [row] };
      });
      let task!: Promise<void>;
      act(() => { task = result.current.refresh.mutateAsync(); });
      await requested.promise;
      act(() => {
        recordReadEntryMutations(queryClient, oauthSession, [row.entryId]);
        queryClient.setQueryData(key, { pages: [{ entries: [{ ...row, isRead }] }], pageParams: [undefined] });
      });
      await act(async () => { released.resolve(); await task; });
      expect(queryClient.getQueryData<InfiniteData<EntriesPage>>(key)?.pages[0].entries[0].isRead).toBe(isRead);
      expect(unread).toHaveBeenCalledTimes(1);
      expect(result.current.refreshMessage).toBe("Refresh Complete");
    });
  }

  it("ignores a manual sidebar response after the active OAuth account changes without a rerender", async () => {
    const { result, post, projection, queryClient, did, changeOAuthSession, sources, feeds } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const requested = deferred(), released = deferred();
    post.mockImplementation(async () => { requested.resolve(); await released.promise; return { ...projection, refreshedAt: "wrong-account" }; });
    let outcome!: Promise<unknown>;
    act(() => { outcome = result.current.refresh.mutateAsync().catch(error => error); });
    await requested.promise;
    changeOAuthSession({ did: "did:plc:other" } as unknown as OAuthSession);
    await act(async () => { released.resolve(); });
    expect(await outcome).toHaveProperty("name", "AbortError");
    expect(queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did))?.refreshedAt).toBe(projection.refreshedAt);
    expect(sources).not.toHaveBeenCalled();
    expect(feeds).not.toHaveBeenCalled();
  });


  for (const countFailure of [false, true]) {
    it(`preserves publisher details after articles update (count failure=${countFailure})`, async () => {
      const { result, sources, feeds, unread } = mountProvider();
      await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
      const warning = new PublicationSourceRefreshError(["publisher.test"]);
      sources.mockImplementation(async ({ onBatch }) => { await onBatch(); throw warning; });
      if (countFailure) unread.mockRejectedValue(new Error("counts unavailable"));
      let error: unknown;
      await act(async () => { error = await result.current.refresh.mutateAsync().catch(error => error); });
      await waitFor(() => expect(result.current.refresh.isError).toBe(true));
      expect(feeds).toHaveBeenCalledTimes(1);
      expect(unread).toHaveBeenCalledTimes(1);
      expect(error instanceof PublicationSourceRefreshError).toBe(!countFailure);
      if (countFailure) expect(error).toMatchObject({ publisherWarning: warning, statusMessage: "Sources and Unread Counts Unavailable" });
      else expect(error).toBe(warning);
    });
  }

  it("warns about partial private RSS even when public refresh and unread counts succeed", async () => {
    const { result, feeds, unread } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    feeds.mockResolvedValue({ newArticleCount: 1, privateRSSPartial: true });
    await act(async () => {
      await expect(result.current.refresh.mutateAsync()).rejects.toMatchObject({ statusMessage: "Some Sources Unavailable" });
    });
    expect(unread).toHaveBeenCalledTimes(1);
  });

  it("lets a complete final read clear an interim private feed warning", async () => {
    const { result, sources, feeds } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    sources.mockImplementation(async ({ onBatch }) => { await onBatch(); await onBatch(); });
    feeds.mockResolvedValueOnce({ newArticleCount: 0, privateRSSPartial: true });
    await act(async () => { await result.current.refresh.mutateAsync(); });
    expect(result.current.refreshMessage).toBe("Refresh Complete");
  });

  it("reports estimated counts after a successful article refresh", async () => {
    const { result, unread } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    unread.mockResolvedValue("estimated");
    await act(async () => { await result.current.refresh.mutateAsync(); });
    expect(result.current.refreshMessage).toBe("Refresh Complete — Unread Counts Estimated");
    render(<Toaster />);
    act(() => { void result.current.refresh.mutateAsync(); });
    expect((await screen.findByRole("group", { name: "Refresh Complete" })).textContent).toContain("Unread counts are estimated.");
  });

  it("explains a count timeout without discarding the publisher failure", async () => {
    const { result, sources, unread } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const warning = new PublicationSourceRefreshError(["publisher.test"]);
    const timeout = new DOMException("signal timed out", "TimeoutError");
    sources.mockImplementation(async ({ onBatch }) => { await onBatch(); throw warning; });
    unread.mockRejectedValue(timeout);
    let error: unknown;
    await act(async () => { error = await result.current.refresh.mutateAsync().catch(error => error); });
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("Unread counts also took too long");
    expect((error as Error).message).toContain("publisher.test");
    expect((error as Error).cause).toMatchObject({ errors: [warning, timeout] });
    expect(result.current.refreshMessage).not.toBe("Refresh Complete");
  });

  it("keeps folder sources and independent count freshness on a membership-only refresh", async () => {
    const mounted = mountProvider();
    const { result, post, sources, unread, queryClient, did } = mounted;
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const flat = sourceRow("did:plc:flat"), folded = sourceRow("did:plc:folded");
    const projection = {
      ...cacheActiveSources(mounted, [flat]),
      allPublicationRows: [flat, folded],
      folderSections: [{ folderRkey: "folder", folderUri: "at://folder", publications: [folded] }],
    };
    const key = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did);
    const counts = { [flat.publicationId]: 3, [folded.publicationId]: 77 };
    const freshness = { [flat.publicationId]: { generation: 200 }, [folded.publicationId]: { generation: 100 } };
    queryClient.setQueryData(key, { ...projection, unreadCountsByPublicationId: counts,
      unreadCountsGeneration: 200, unreadCountsFreshnessByPublicationId: freshness });
    post.mockResolvedValue(projection);
    await act(async () => { await result.current.refresh.mutateAsync(); });
    expect(sources.mock.calls.map(([args]) => args.rows)).toEqual([[flat, folded]]);
    expect(unread.mock.calls[0]?.[0].publicationIds).toEqual([flat.publicationId, folded.publicationId]);
    expect(queryClient.getQueryData(key)).toMatchObject({ unreadCountsByPublicationId: counts,
      unreadCountsFreshnessByPublicationId: freshness });
  });

  for (const action of ["markEntryUnread", "markEntriesUnread"] as const) {
    it(`rejects a delayed bootstrap seed for an absent publication after aggregate ${action}`, async () => {
      const runtime = spyOn(ReadStateRuntime, "pdsReadStateEnabled").mockReturnValue(false);
      window.localStorage.setItem(READ_STATE_STORAGE_KEY, JSON.stringify({
        old: "2026-01-01T00:00:00Z", history: "2026-01-01T00:00:00Z",
      }));
      spyOn(appview, "writeThroughReadMarkDelete").mockResolvedValue(undefined);
      spyOn(appview, "writeThroughReadStates").mockResolvedValue(new Map());
      const gate = deferred();
      const mounted = mountProvider({ initialGate: gate, streamedEntries: true });
      const { queryClient, did, result } = mounted;
      const publicationKey = ["entries", did, "at://did:plc:author/site.standard.publication/pub", "all"];
      const aggregateKey = ["aggregateEntries", did, "subscribed", "", "all"];
      const entryIds = action === "markEntriesUnread" ? ["old", "history"] : ["old"];
      queryClient.setQueryData(aggregateKey, {
        pages: [{ entries: [
          { entryId: "old", title: "Old", publishedAt: "2026-10-20", isRead: true },
          { entryId: "history", title: "History", publishedAt: "2026-10-19", isRead: true },
        ] }], pageParams: [undefined],
      });
      try {
        await waitFor(() => expect(mounted.stream).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(result.current.readState!.isEntryRead("old")).toBe(true));
        expect(result.current.bootstrapStreamComplete).toBe(false);
        expect(queryClient.getQueryCache().find({ queryKey: publicationKey, exact: true })).toBeUndefined();

        await act(async () => {
          if (action === "markEntriesUnread") result.current.readState!.markEntriesUnread(entryIds);
          else result.current.readState!.markEntryUnread("old");
        });
        for (const entryId of entryIds) {
          expect(result.current.readState!.isEntryRead(entryId)).toBe(false);
          expect(result.current.readState!.pendingEntryReadState(entryId)).toBeUndefined();
        }
        expect(queryClient.getQueryCache().find({ queryKey: publicationKey, exact: true })).toBeUndefined();
        const before = queryClient.getQueryData<{ pages: EntriesPage[] }>(aggregateKey)!;
        for (const entryId of entryIds) {
          expect(before.pages[0].entries.find(entry => entry.entryId === entryId)?.isRead).toBe(false);
        }

        await act(async () => { gate.resolve(); });
        await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));

        expect(queryClient.getQueryCache().find({ queryKey: publicationKey, exact: true })).toBeUndefined();
        const after = queryClient.getQueryData<{ pages: EntriesPage[] }>(aggregateKey)!;
        expect(after).toBe(before);
        for (const entryId of entryIds) {
          const entry = after.pages[0].entries.find(entry => entry.entryId === entryId)!;
          expect(entry.isRead).toBe(false);
          expect(effectiveEntryReadState(entryId, entry.isRead,
            result.current.readState!.isEntryRead, result.current.readState!.pendingEntryReadState)).toBe(false);
        }
      } finally {
        gate.resolve(); cleanup(); queryClient.clear();
        window.localStorage.removeItem(READ_STATE_STORAGE_KEY);
        runtime.mockRestore();
      }
    });
  }

  it("allows a delayed bootstrap seed for an absent publication after another viewer changes read state", async () => {
    const gate = deferred();
    const mounted = mountProvider({ initialGate: gate, streamedEntries: true });
    const { queryClient, did, result } = mounted;
    const publicationKey = ["entries", did, "at://did:plc:author/site.standard.publication/pub", "all"];
    try {
      await waitFor(() => expect(mounted.stream).toHaveBeenCalledTimes(1));
      expect(result.current.bootstrapStreamComplete).toBe(false);
      expect(queryClient.getQueryCache().find({ queryKey: publicationKey, exact: true })).toBeUndefined();
      await act(async () => { await cancelViewerFeedRefreshes(queryClient, `${did}-other-viewer`); });
      expect(queryClient.getQueryCache().find({ queryKey: publicationKey, exact: true })).toBeUndefined();
      await act(async () => { gate.resolve(); });
      await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
      expect(queryClient.getQueryData<{ pages: EntriesPage[] }>(publicationKey)?.pages[0].entries).toMatchObject([
        { entryId: "old", isRead: true }, { entryId: "stale-new" },
      ]);
    } finally {
      gate.resolve(); cleanup(); queryClient.clear();
    }
  });

  for (const mode of ["manual", "bootstrap"] as const) {
    for (const action of ["markEntryRead", "markEntryUnread"] as const) {
      it(`preserves read intent, flags, freshness and invalidation after blocked ${mode} ${action}`, async () => {
        const runtime = spyOn(ReadStateRuntime, "pdsReadStateEnabled").mockReturnValue(false);
        window.localStorage.removeItem(READ_STATE_STORAGE_KEY);
        if (action === "markEntryUnread") window.localStorage.setItem(READ_STATE_STORAGE_KEY, JSON.stringify({ old: "2026-01-01T00:00:00Z" }));
        spyOn(appview, "writeThroughReadMark").mockResolvedValue(undefined);
        spyOn(appview, "writeThroughReadMarkDelete").mockResolvedValue(undefined);
        const gate = deferred();
        const mounted = mountProvider({ initialGate: gate, streamedEntries: mode === "bootstrap" });
        const { queryClient, did, result } = mounted;
        const key = ["entries", did, "at://did:plc:author/site.standard.publication/pub", "all"];
        queryClient.setQueryData(key, {
          pages: [{ entries: [{ entryId: "old", title: "Old", publishedAt: "2026-10-20", isRead: action === "markEntryUnread" }], cursor: "tail" }, { entries: [{ entryId: "history", title: "History", publishedAt: "2026-10-19" }] }],
          pageParams: [undefined, "tail"],
        }, { updatedAt: 1 });
        const started = deferred(), release = deferred();
        const reported: string[][] = [];
        let pending: Promise<{ newArticleCount: number }> | undefined;
        try {
          await waitFor(() => expect(mounted.stream).toHaveBeenCalledTimes(1));
          await waitFor(() => expect(result.current.readState!.isEntryRead("old")).toBe(action === "markEntryUnread"));
          if (mode === "manual") {
            await act(async () => { gate.resolve(); });
            await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
            const observer = new InfiniteQueryObserver<EntriesPage>(queryClient, {
              queryKey: key, initialPageParam: undefined, getNextPageParam: () => undefined,
              staleTime: Infinity, queryFn: async () => { throw new Error("Unexpected refetch"); },
            });
            observers.push(observer.subscribe(() => {}));
            spyOn(appview, "listAggregateFeedFromAppView").mockImplementation(async () => {
              started.resolve(); await release.promise;
              return { entries: [{ entryId: "old", title: "Stale", publishedAt: "2026-10-20", isRead: true }, { entryId: "stale-new", title: "New", publishedAt: "2026-10-20" }] };
            });
            pending = actualRefreshReaderFeeds({ queryClient, viewerDid: did, oauthSession: mounted.oauthSession, onNewArticleIds: ids => reported.push([...ids]) });
            await started.promise;
          }
          await act(async () => { result.current.readState![action]("old"); });
          await waitFor(() => expect(result.current.readState!.isEntryRead("old")).toBe(action === "markEntryRead"));
          await queryClient.invalidateQueries({ queryKey: key, exact: true, refetchType: "none" });
          const before = queryClient.getQueryState(key)!;
          await act(async () => { release.resolve(); gate.resolve(); if (pending) expect(await pending).toEqual({ newArticleCount: 0 }); });
          await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
          const after = queryClient.getQueryState(key)!;
          expect(after.data).toBe(before.data);
          expect(after.dataUpdatedAt).toBe(before.dataUpdatedAt);
          expect(after.isInvalidated).toBe(true);
          if (mode === "manual") expect(reported).toEqual([[]]);
          expect(queryClient.getQueryCache().findAll({ predicate: query => query.queryKey[0] === "entries" })).toHaveLength(1);
        } finally {
          cleanup(); queryClient.clear();
          window.localStorage.removeItem(READ_STATE_STORAGE_KEY);
          runtime.mockRestore();
        }
      });
    }
  }

  it("starts a single bootstrap stream per provider mount", async () => {
    const { result, stream } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it("coalesces manual refreshes, consumes the full POST, and waits for sources, feeds, and unread counts", async () => {
    const { result, projection, stream, post, sources, feeds, unread, queryClient, did } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const posted = deferred(), ingested = deferred(), fetched = deferred(), counted = deferred();
    const order: string[] = [];
    const full = { ...projection, folders: [{ uri: "at://folder", rkey: "folder", value: { name: "Fresh Folder" } }], folderSections: [{ folderRkey: "folder", folderUri: "at://folder", publications: [] }] };
    post.mockImplementation(async () => { order.push("post"); await posted.promise; return full; });
    sources.mockImplementation(async ({ onProgress, onBatch }) => {
      order.push("sources"); onProgress(0, 78);
      await ingested.promise; order.push("ingested");
      onProgress(78, 78); await onBatch();
    });
    feeds.mockImplementation(async () => { order.push("feeds"); await fetched.promise; return { newArticleCount: 0 }; });
    unread.mockImplementation(async () => { order.push("counts"); await counted.promise; return undefined; });
    let first!: Promise<void>, duplicate!: Promise<void>;
    act(() => { first = result.current.refresh.mutateAsync(); duplicate = result.current.refresh.mutateAsync(); });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(sources).not.toHaveBeenCalled();
    await act(async () => { posted.resolve(); });
    await waitFor(() => expect(result.current.refreshMessage).toBe("Checking 0 of 78 Publications…"));
    expect(stream).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did))).toMatchObject(full);
    expect(feeds).not.toHaveBeenCalled();
    await act(async () => { ingested.resolve(); });
    await waitFor(() => expect(feeds).toHaveBeenCalledTimes(1));
    expect(result.current.refresh.isPending).toBe(true);
    expect(result.current.refreshMessage).toBe("Updating Articles…");
    expect(unread).not.toHaveBeenCalled();
    await act(async () => { fetched.resolve(); });
    await waitFor(() => expect(result.current.refreshMessage).toBe("Updating Unread Counts…"));
    expect(result.current.refresh.isPending).toBe(true);
    await act(async () => { counted.resolve(); await Promise.all([first, duplicate]); });
    expect(order).toEqual(["post", "sources", "ingested", "feeds", "counts"]);
    expect(result.current.refreshMessage).toBe("Refresh Complete");
    expect(feeds).toHaveBeenCalledTimes(1);
    expect(feeds.mock.calls[0]?.[0].signal).toBe(sources.mock.calls[0]?.[0].signal);
  });

  it("starts cached ingestion while POST is pending, gates paints on authority, and waits for seed and counts", async () => {
    const mounted = mountProvider();
    const { result, post, sources, feeds, unread, queryClient, did } = mounted;
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const cached = cacheActiveSources(mounted);
    const posted = deferred(), ingested = deferred(), counted = deferred(), paintRequested = deferred();
    post.mockImplementation(async () => { await posted.promise; return { ...cached, refreshedAt: "authoritative" }; });
    sources.mockImplementation(async ({ onBatch, onProgress }) => {
      onProgress(0, 1); paintRequested.resolve(); await onBatch();
      await ingested.promise; onProgress(1, 1); await onBatch();
    });
    feeds.mockImplementation(async ({ onNewArticleIds }) => {
      expect(queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did))?.refreshedAt).toBe("authoritative");
      onNewArticleIds?.(["existing", "new"]);
      return { newArticleCount: 2 };
    });
    unread.mockImplementation(async () => { await counted.promise; return undefined; });
    let first!: Promise<void>, duplicate!: Promise<void>;
    act(() => { first = result.current.refresh.mutateAsync(); duplicate = result.current.refresh.mutateAsync(); });
    await paintRequested.promise;
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(sources).toHaveBeenCalledTimes(1); expect(feeds).not.toHaveBeenCalled();
    expect(result.current.refresh.isPending).toBe(true); expect(unread).not.toHaveBeenCalled();
    expect(result.current.refreshMessage).toBe("Checking 0 of 1 Publication…");
    await act(async () => { posted.resolve(); });
    await waitFor(() => expect(feeds).toHaveBeenCalledTimes(1));
    expect(result.current.refresh.isPending).toBe(true); expect(unread).not.toHaveBeenCalled();
    await act(async () => { ingested.resolve(); });
    await waitFor(() => expect(unread).toHaveBeenCalledTimes(1));
    expect(feeds).toHaveBeenCalledTimes(2); expect(sources).toHaveBeenCalledTimes(1);
    expect(result.current.refresh.isPending).toBe(true);
    await act(async () => { counted.resolve(); await Promise.all([first, duplicate]); });
    expect(result.current.refreshMessage).toBe("1 New Article Loaded");
  });

  it("runs real ingestion alongside POST and releases an early paint only after authority while ingestion remains pending", async () => {
    const mounted = mountProvider();
    const { result, post, sources, feeds, unread } = mounted;
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const cached = cacheActiveSources(mounted), posted = deferred(), ingested = deferred();
    sources.mockRestore();
    const enroll = spyOn(feedRefreshStream, "consumeFeedRefreshStream").mockImplementation(async ({ onEvent }) => {
      onEvent({ kind: "started", total: 1 });
      onEvent({ kind: "publication", publicationId: "did:plc:source", status: "updated", indexed: 1, completed: 1, total: 1 });
      await ingested.promise;
      onEvent({ kind: "done", total: 1, indexed: 1, unavailable: 0 });
    });
    post.mockImplementation(async () => { await posted.promise; return cached; });
    let task!: Promise<void>;
    act(() => { task = result.current.refresh.mutateAsync(); });
    await waitFor(() => expect(enroll).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1100)); });
    expect(feeds).not.toHaveBeenCalled(); expect(unread).not.toHaveBeenCalled();
    await act(async () => { posted.resolve(); });
    await waitFor(() => expect(feeds).toHaveBeenCalledTimes(1));
    expect(result.current.refresh.isPending).toBe(true); expect(unread).not.toHaveBeenCalled();
    await act(async () => { ingested.resolve(); await task; });
    expect(feeds).toHaveBeenCalledTimes(2); expect(unread).toHaveBeenCalledTimes(1);
    expect(result.current.refreshMessage).toBe("Refresh Complete");
  });

  it("queues the authoritative POST before blocked seed enrollment on the real Gateway nonce lane", async () => {
    const mounted = mountProvider();
    const { result, post, sources, feeds, unread, oauthSession, queryClient, did } = mounted;
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const cached = cacheActiveSources(mounted, Array.from({ length: 5 }, (_, i) => sourceRow(`did:plc:source-${i}`)));
    // Select the real serialized Gateway path, mocking only proof creation and
    // transport. Neither the sidebar request nor enrollment bypasses its queue.
    Object.assign(oauthSession, { getTokenSet: async () => ({ access_token: "token" }), server: { dpopKey: {} } });
    spyOn(attestation, "createPdsSessionAttestationProof").mockResolvedValue("session-proof");
    spyOn(upstreamDpop, "createUpstreamDpopProof").mockResolvedValue("upstream-proof");
    spyOn(gatewayAuth, "buildLatrGatewayUserAuthHeaders").mockResolvedValue({ Authorization: "DPoP token", DPoP: "gateway-proof" });
    post.mockRestore();
    sources.mockRestore();
    const deadlines: { milliseconds: number; controller: AbortController }[] = [];
    spyOn(AbortSignal, "timeout").mockImplementation(milliseconds => {
      const controller = new AbortController();
      deadlines.push({ milliseconds, controller });
      return controller.signal;
    });
    const posted = deferred(), ingested = deferred();
    const requests: { path: string; signal: AbortSignal | null | undefined }[] = [];
    spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v1/auth/session") {
        return Response.json({ entries: [] }, { headers: { "X-ATProto-Session-Attestation-Receipt": "receipt" } });
      }
      requests.push({ path, signal: init?.signal });
      if (path === socialWireXrpc.refreshSidebar) {
        await posted.promise;
        return Response.json({ ...cached, refreshedAt: "authoritative-queued-first" });
      }
      if (path === socialWireXrpc.refreshFeed) {
        await ingested.promise;
        return new Response('{"kind":"started","started":{"total":0}}\n{"kind":"done","done":{"total":0,"indexed":0,"unavailable":0}}\n',
          { headers: { "Content-Type": "application/x-ndjson" } });
      }
      throw new Error(`Unexpected Gateway request: ${path}`);
    }, { preconnect: globalThis.fetch.preconnect }));
    let outcome!: Promise<unknown>;
    act(() => { outcome = result.current.refresh.mutateAsync().catch(error => error); });
    try {
      await waitFor(() => expect(requests).toHaveLength(1));
      expect(requests[0].path).toBe(socialWireXrpc.refreshSidebar);
      expect(feeds).not.toHaveBeenCalled();
      expect(unread).not.toHaveBeenCalled();
      await act(async () => { posted.resolve(); });
      await waitFor(() => expect(requests).toHaveLength(2));
      expect(requests.map(request => request.path)).toEqual([socialWireXrpc.refreshSidebar, socialWireXrpc.refreshFeed]);
      expect(queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did))?.refreshedAt).toBe("authoritative-queued-first");
      expect(deadlines.map(deadline => deadline.milliseconds)).toEqual([30_000, 300_000]);
      // Advance the POST's entire allowance while enrollment is still blocked.
      // Authority has already reached fetch and applied, so this cannot time it
      // out waiting behind the seed or cancel the independently owned seed.
      await act(async () => { deadlines[0].controller.abort(new DOMException("Sidebar deadline exceeded", "TimeoutError")); });
      expect(requests[0].signal?.aborted).toBe(true);
      expect(requests[1].signal?.aborted).toBe(false);
      expect(result.current.refresh.isPending).toBe(true);
      expect(unread).not.toHaveBeenCalled();
      await act(async () => { ingested.resolve(); expect(await outcome).toBeUndefined(); });
      expect(feeds).toHaveBeenCalledTimes(1);
      expect(unread).toHaveBeenCalledTimes(1);
      expect(result.current.refreshMessage).toBe("Refresh Complete");
    } finally {
      await act(async () => { posted.resolve(); ingested.resolve(); await outcome; });
    }
  });

  for (const invalid of ["missing", "other-viewer", "no-usable-sources"] as const) {
    it(`awaits authoritative POST before ingestion with ${invalid} cache`, async () => {
      const mounted = mountProvider();
      const { result, post, sources } = mounted;
      await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
      const fresh = cacheActiveSources(mounted);
      if (invalid === "missing") mounted.queryClient.removeQueries({ queryKey: PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(mounted.did), exact: true });
      else cacheActiveSources(mounted, invalid === "no-usable-sources" ? [sourceRow("empty", "")] : fresh.allPublicationRows, invalid === "other-viewer" ? "other" : mounted.did);
      const posted = deferred();
      post.mockImplementation(async () => { await posted.promise; return fresh; });
      let task!: Promise<void>;
      act(() => { task = result.current.refresh.mutateAsync(); });
      await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
      expect(sources).not.toHaveBeenCalled();
      await act(async () => { posted.resolve(); await task; });
      expect(sources).toHaveBeenCalledTimes(1);
      expect(sources.mock.calls[0]?.[0].rows).toEqual(fresh.allPublicationRows);
    });
  }

  for (const change of ["membership", "sources"] as const) {
    it(`settles failed seed before checking changed authoritative ${change} and ignores removed-source errors only after recheck`, async () => {
      const mounted = mountProvider();
      const { result, post, sources, feeds, unread } = mounted;
      await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
      const cached = cacheActiveSources(mounted);
      const freshRows = [sourceRow(change === "membership" ? "new-publication" : cached.allPublicationRows[0]!.publicationId, change === "membership" ? "did:plc:source" : "did:plc:new-source")];
      const fresh = { ...cached, allPublicationRows: freshRows, subscribedUnfoldered: freshRows };
      const posted = deferred(), seed = deferred(), checked = deferred(), paint = deferred();
      post.mockImplementation(async () => { await posted.promise; return fresh; });
      let calls = 0;
      sources.mockImplementation(async ({ onBatch }) => {
        if (++calls === 1) { await seed.promise; await onBatch(); throw new Error("Removed source failed"); }
        await checked.promise; await onBatch();
      });
      let paints = 0;
      feeds.mockImplementation(async () => { if (++paints === 1) await paint.promise; return { newArticleCount: 0 }; });
      let task!: Promise<void>;
      act(() => { task = result.current.refresh.mutateAsync(); });
      await waitFor(() => expect(sources).toHaveBeenCalledTimes(1));
      await act(async () => { posted.resolve(); seed.resolve(); });
      await waitFor(() => expect(feeds).toHaveBeenCalledTimes(1));
      expect(sources).toHaveBeenCalledTimes(1); expect(unread).not.toHaveBeenCalled();
      await act(async () => { paint.resolve(); });
      await waitFor(() => expect(sources).toHaveBeenCalledTimes(2));
      expect(sources.mock.calls[1]?.[0].rows).toEqual(freshRows);
      expect(result.current.refresh.isPending).toBe(true); expect(unread).not.toHaveBeenCalled();
      await act(async () => { checked.resolve(); await task; });
      expect(result.current.refreshMessage).toBe("Refresh Complete");
      expect(unread.mock.calls[0]?.[0].publicationIds).toEqual(freshRows.map(row => row.publicationId));
    });
  }

  it("uses current active scope after authoritative membership applies while the seed drains", async () => {
    const mounted = mountProvider();
    const { result, queryClient, did, post, sources, unread } = mounted;
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const cached = cacheActiveSources(mounted), following = sourceRow("did:plc:following");
    const fresh = { ...cached, followingTabPublications: [following], allPublicationRows: [...cached.allPublicationRows, following], refreshedAt: "authoritative" };
    const posted = deferred(), seed = deferred();
    post.mockImplementation(async () => { await posted.promise; return fresh; });
    let calls = 0;
    sources.mockImplementation(async ({ onBatch }) => { if (++calls === 1) await seed.promise; await onBatch(); });
    let task!: Promise<void>;
    act(() => { task = result.current.refresh.mutateAsync(); });
    await waitFor(() => expect(sources).toHaveBeenCalledTimes(1));
    expect(sources.mock.calls[0]?.[0].rows).toEqual(cached.subscribedUnfoldered);
    await act(async () => { posted.resolve(); });
    await waitFor(() => expect(queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did))?.refreshedAt).toBe("authoritative"));
    observers.pop()!();
    const observer = new InfiniteQueryObserver(queryClient, { queryKey: ["aggregateEntries", did, "following", "", "all"], queryFn: async () => ({ entries: [] }), initialPageParam: undefined, getNextPageParam: () => undefined, staleTime: Infinity, initialData: { pages: [{ entries: [] }], pageParams: [undefined] } });
    observers.push(observer.subscribe(() => {}));
    await act(async () => { seed.resolve(); await task; });
    expect(sources.mock.calls[1]?.[0].rows).toEqual([following]);
    expect(unread.mock.calls[0]?.[0].publicationIds).toEqual([following.publicationId]);
    expect(result.current.refreshMessage).toBe("Refresh Complete");
  });

  it("retains an early seed failure for unchanged authoritative sources and fresh counts", async () => {
    const mounted = mountProvider();
    const { result, post, sources, unread } = mounted;
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const cached = cacheActiveSources(mounted), posted = deferred();
    post.mockImplementation(async () => { await posted.promise; return cached; });
    sources.mockRejectedValue(new Error("RSS backoff"));
    let outcome!: Promise<unknown>;
    act(() => { outcome = result.current.refresh.mutateAsync().catch(error => error); });
    await waitFor(() => expect(sources).toHaveBeenCalledTimes(1));
    expect(result.current.refresh.isPending).toBe(true); expect(unread).not.toHaveBeenCalled();
    let error: unknown;
    await act(async () => { posted.resolve(); error = await outcome; });
    expect((error as Error).message).toBe("RSS backoff");
    expect(unread).toHaveBeenCalledTimes(1); expect(sources).toHaveBeenCalledTimes(1);
    expect(result.current.refreshMessage).not.toBe("Refresh Complete");
  });

  for (const failure of ["post", "session", "account", "unmount"] as const) {
    it(`aborts and settles a seed waiting for authority on ${failure} without painting`, async () => {
      const mounted = mountProvider();
      const { result, post, sources, feeds, unread, rerender, unmount, queryClient, did } = mounted;
      await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
      const cached = cacheActiveSources(mounted), posted = deferred(), paintRequested = deferred();
      post.mockImplementation(async () => { await posted.promise; return cached; });
      let seedSettled = false;
      sources.mockImplementation(async ({ onBatch }) => {
        try { paintRequested.resolve(); await onBatch(); } finally { seedSettled = true; }
      });
      let outcome!: Promise<unknown>;
      act(() => { outcome = result.current.refresh.mutateAsync().catch(error => error); });
      await paintRequested.promise;
      expect(seedSettled).toBe(false); expect(feeds).not.toHaveBeenCalled();
      const snapshot = queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did));
      await act(async () => {
        if (failure === "post") posted.reject(new Error("POST failed"));
        else if (failure === "unmount") unmount();
        else {
          spyOn(auth, "useAuth").mockReturnValue({ ...auth.useAuth(), ...(failure === "account" ? { session: { did: "other-account" }, getOAuthSession: () => null } : { oauthSessionReloadSeq: 1 }) } as ReturnType<typeof auth.useAuth>);
          rerender();
        }
      });
      let error: unknown;
      await act(async () => { error = await outcome; });
      expect(error).toBeInstanceOf(Error); expect(seedSettled).toBe(true);
      expect(sources.mock.calls[0]?.[0].signal.aborted).toBe(true);
      await act(async () => { posted.resolve(); });
      expect(feeds).not.toHaveBeenCalled(); expect(unread).not.toHaveBeenCalled();
      expect(queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did))).toBe(snapshot);
    });
  }

  it("preserves selection, history, and cached unread counts while replacing authoritative membership", async () => {
    const { result, post, stream, queryClient, did, projection } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const publicationId = "did:plc:publication";
    const key = ["entries", did, publicationId, "all"];
    const cached = { pages: [{ entries: [], cursor: "tail" }, { entries: [] }], pageParams: [undefined, "tail"] };
    queryClient.setQueryData(key, cached);
    queryClient.setQueryData(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did), { ...projection, folders: [{ uri: "old", rkey: "old", value: {} }], unreadCountsByPublicationId: { [publicationId]: 5 }, unreadCountsGeneration: 12, unreadCountsAccuracy: "exact" });
    post.mockResolvedValue(projection);
    await act(async () => { await result.current.refresh.mutateAsync(); });
    expect(result.current.streamSelectedPublicationId).toBeNull();
    expect(queryClient.getQueryData<typeof cached>(key)).toEqual(cached);
    const next = queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did));
    expect(next?.folders).toEqual([]);
    expect(next?.unreadCountsByPublicationId).toEqual({ [publicationId]: 5 });
    expect(next?.unreadCountsGeneration).toBe(12);
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it("deduplicates actual fresh article IDs across multiple paints instead of summing counts", async () => {
    const { result, sources, feeds, queryClient, did } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    queryClient.setQueryData(["entries", did, "inactive", "unread"], { pages: [{ entries: [{ entryId: "existing" }] }], pageParams: [undefined] });
    queryClient.setQueryData(["entries", "other-viewer", "inactive", "unread"], { pages: [{ entries: [{ entryId: "new" }] }], pageParams: [undefined] });
    sources.mockImplementation(async ({ onBatch }) => { await onBatch(); await onBatch(); await onBatch(); });
    let pass = 0;
    feeds.mockImplementation(async ({ onNewArticleIds }) => {
      pass++;
      onNewArticleIds?.(pass === 2 ? [] : ["new", "overlap", "existing"]);
      return { newArticleCount: 99 };
    });
    await act(async () => { await result.current.refresh.mutateAsync(); });
    expect(result.current.refreshMessage).toBe("2 New Articles Loaded");
  });

  it("retains only exact server-approved cached Following rows when the server snapshot is cold", async () => {
    const { result, post, sources, projection, queryClient, did } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const row = (publicationId: string, title = publicationId): projectionClient.SidebarPublicationRow => ({ publicationId, authorDid: publicationId, authorHandle: publicationId, title, discoveredAt: "", appViewScope: { authorDid: publicationId, publicationAtUri: null, publicationScopeAtUris: [], publicationSiteUrls: [] } });
    const keep = row("did:plc:keep"), winner = row("did:plc:winner", "cached"), hidden = row("did:plc:hidden"), removed = row("did:plc:removed"), alias = row("at%3A%2F%2Fdid%3Aplc%3Aalias%2Fsite.standard.publication%2Fkey");
    const freshWinner = { ...winner, title: "Server Wins" }, added = row("did:plc:added");
    queryClient.setQueryData(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did), { ...projection, followingTabPublications: [keep, winner, hidden, removed, alias], allPublicationRows: [keep, winner, hidden, removed, alias] });
    post.mockResolvedValue({ ...projection, followingTabPublications: [freshWinner, added], allPublicationRows: [freshWinner, added], retainedFollowingPublicationIds: [keep.publicationId, winner.publicationId, added.publicationId, "at://did:plc:alias/site.standard.publication/key"] });
    const observer = new InfiniteQueryObserver(queryClient, { queryKey: ["aggregateEntries", did, "following", "", "all"], queryFn: async () => ({ entries: [] }), initialPageParam: undefined, getNextPageParam: () => undefined, staleTime: Infinity, initialData: { pages: [{ entries: [] }], pageParams: [undefined] } });
    const stop = observer.subscribe(() => {});
    try {
      await act(async () => { await result.current.refresh.mutateAsync(); });
      const next = queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did))!;
      expect(next.followingTabPublications).toEqual([freshWinner, added, keep]);
      expect(next.allPublicationRows).toEqual([freshWinner, added, keep]);
      expect(sources.mock.calls.map(call => call[0].rows)).toEqual([[keep, winner, hidden, removed, alias], [freshWinner, added, keep]]);
    } finally { stop(); }
  });

  it("never carries another viewer's cached Following or unread state into the authoritative snapshot", async () => {
    const mounted = mountProvider();
    const { result, post, queryClient, did, projection, sources } = mounted;
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const other = sourceRow("did:plc:other-source");
    queryClient.setQueryData(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did), { ...projection, viewerDid: "another-viewer", followingTabPublications: [other], allPublicationRows: [other], unreadCountsByPublicationId: { [other.publicationId]: 12 } });
    post.mockResolvedValue({ ...projection, retainedFollowingPublicationIds: [other.publicationId] });
    await act(async () => { await result.current.refresh.mutateAsync(); });
    const current = queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did));
    expect(current?.followingTabPublications).toEqual([]);
    expect(current?.unreadCountsByPublicationId).toBeUndefined();
    expect(sources.mock.calls[0]?.[0].rows).toEqual([]);
  });

  it("does not retain cached Following rows when the server supplies no retained IDs", async () => {
    const { result, projection, queryClient, did } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    queryClient.setQueryData(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did), { ...projection, followingTabPublications: [{ publicationId: "removed" }] });
    await act(async () => { await result.current.refresh.mutateAsync(); });
    expect(queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did))?.followingTabPublications).toEqual([]);
  });

  it("clears an initial bootstrap error after a successful authoritative manual refresh", async () => {
    const { result } = mountProvider({ initialError: true });
    await waitFor(() => expect(result.current.projectionError?.message).toBe("Initial bootstrap failed"));
    await act(async () => { await result.current.refresh.mutateAsync(); });
    expect(result.current.projectionError).toBeNull();
    expect(result.current.refreshMessage).toBe("Refresh Complete");
  });

  it("ignores an older initial stream after the manual POST replaces the sidebar", async () => {
    const gate = deferred();
    const { result, stream, post, projection, queryClient, did } = mountProvider({ initialGate: gate });
    await waitFor(() => expect(stream).toHaveBeenCalledTimes(1));
    post.mockResolvedValue({ ...projection, refreshedAt: "new authoritative sidebar" });
    await act(async () => { await result.current.refresh.mutateAsync(); });
    await act(async () => { gate.resolve(); await gate.promise; });
    expect(queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did))?.refreshedAt).toBe("new authoritative sidebar");
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it("settles a stalled POST when its transport ignores cancellation", async () => {
    const { result, post, sources, feeds, rerender } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    const started = deferred();
    post.mockImplementation(async () => { started.resolve(); return new Promise<never>(() => {}); });
    let pending!: Promise<void>;
    act(() => { pending = result.current.refresh.mutateAsync(); });
    const outcome = pending.then(() => "success", () => "cancelled");
    await started.promise;
    spyOn(auth, "useAuth").mockReturnValue({ ...auth.useAuth(), oauthSessionReloadSeq: 1 });
    let settled: string | undefined;
    await act(async () => { rerender(); settled = await outcome; });
    expect(settled).toBe("cancelled");
    expect(sources).not.toHaveBeenCalled(); expect(feeds).not.toHaveBeenCalled();
  });

  for (const failure of ["post", "sources", "feeds", "counts"] as const) {
    it(`never reports success after a ${failure} failure`, async () => {
      const { result, post, sources, feeds, unread } = mountProvider();
      await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
      const error = new Error(`${failure} unavailable`);
      if (failure === "post") post.mockRejectedValue(error);
      if (failure === "sources") sources.mockImplementation(async ({ onBatch }) => { await onBatch(); throw error; });
      if (failure === "feeds") feeds.mockRejectedValue(error);
      if (failure === "counts") unread.mockRejectedValue(error);
      await act(async () => {
        const task = result.current.refresh.mutateAsync();
        if (failure === "counts") {
          const warning = await task.catch(reason => reason);
          expect(warning).toBeInstanceOf(ReaderRefreshWarning);
          expect(warning).toMatchObject({ statusMessage: "Articles Updated — Unread Counts Unavailable", cause: error });
        } else await expect(task).rejects.toThrow(error.message);
      });
      await waitFor(() => expect(result.current.refresh.isError).toBe(true));
      expect(result.current.refreshMessage).not.toBe("Refresh Complete");
      if (failure === "post") { expect(sources).not.toHaveBeenCalled(); expect(feeds).not.toHaveBeenCalled(); expect(unread).not.toHaveBeenCalled(); }
      if (failure === "sources" || failure === "feeds") expect(unread).toHaveBeenCalledTimes(1);
    });
  }

  it("rejects a POST sidebar for another viewer before applying it", async () => {
    const { result, post, projection, sources } = mountProvider();
    await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
    post.mockResolvedValue({ ...projection, viewerDid: "other" });
    await act(async () => { await expect(result.current.refresh.mutateAsync()).rejects.toThrow("Publication details are unavailable"); });
    expect(sources).not.toHaveBeenCalled();
  });

  for (const phase of ["post", "sources", "feeds", "counts"] as const) {
    it(`aborts on account unmount during ${phase} without subsequent cache work`, async () => {
      const { result, unmount, did, projection, queryClient, stream, post, sources, feeds, unread } = mountProvider();
      await waitFor(() => expect(result.current.bootstrapStreamComplete).toBe(true));
      const pending = deferred();
      let signal: AbortSignal | undefined;
      if (phase === "post") post.mockImplementation(async (_oauth, currentSignal) => { signal = currentSignal; await pending.promise; return projection; });
      if (phase === "sources") sources.mockImplementation(async args => { signal = args.signal; await pending.promise; await args.onBatch(); });
      if (phase === "feeds") feeds.mockImplementation(async args => { signal = args.signal; await pending.promise; return { newArticleCount: 0 }; });
      if (phase === "counts") unread.mockImplementation(async args => { signal = args.signal; await pending.promise; return undefined; });
      let outcome!: Promise<unknown>;
      act(() => { outcome = result.current.refresh.mutateAsync().catch((error: unknown) => error); });
      await waitFor(() => expect(signal).toBeDefined());
      const snapshot = queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did));
      const setQueryData = spyOn(queryClient, "setQueryData");
      unmount(); expect(signal?.aborted).toBe(true);
      pending.resolve();
      const error = await outcome;
      expect(error).toBeInstanceOf(DOMException);
      expect((error as DOMException).name).toBe("AbortError");
      if (phase === "post" || phase === "sources") expect(feeds).not.toHaveBeenCalled();
      if (phase !== "counts") expect(unread).not.toHaveBeenCalled();
      expect(stream).toHaveBeenCalledTimes(1);
      expect(setQueryData).not.toHaveBeenCalled();
      expect(queryClient.getQueryData<projectionClient.PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did))).toBe(snapshot);
    });
  }
});

for (const includePublic of [false, true]) {
  it(`recovers private RSS totals after a complete ${includePublic ? "mixed" : "private-only"} bootstrap`, async () => {
    const privateFeed = sourceRow("rss:private");
    const publicFeed = sourceRow("did:plc:public");
    const counts: Record<string, number> = includePublic ? { [publicFeed.publicationId]: 5 } : {};
    const gate = deferred();
    const mounted = mountProvider({ initialGate: gate, streamedUnread: { counts, replacePublicationIds: Object.keys(counts) } });
    await waitFor(() => expect(mounted.stream).toHaveBeenCalledTimes(1));
    const publications = includePublic ? [privateFeed, publicFeed] : [privateFeed];
    mounted.projection.allPublicationRows = mounted.projection.subscribedUnfoldered = publications;
    mounted.projection.skyreaderLists = [{ id: "skyreader:test", title: "Skyreader", publicationIds: [privateFeed.publicationId] }];
    const recover = spyOn(appview, "fetchAppViewUnreadCounts").mockResolvedValue({ counts: { [privateFeed.publicationId]: 7 }, accuracy: "exact" });
    await act(async () => { gate.resolve(); });
    await waitFor(() => expect(mounted.result.current.sidebarProjection.unreadCountsByPublicationId.get(privateFeed.publicationId)).toBe(7));
    expect(mounted.result.current.bootstrapStreamComplete).toBe(true);
    expect(recover.mock.calls.map(call => call[1])).toEqual([[privateFeed.publicationId]]);
    if (includePublic) expect(mounted.result.current.sidebarProjection.unreadCountsByPublicationId.get(publicFeed.publicationId)).toBe(5);
  });
}

it("shows recovered full unread totals after a partial bootstrap fails", async () => {
  const gate = deferred();
  const mounted = mountProvider({ initialGate: gate, initialError: true });
  await waitFor(() => expect(mounted.stream).toHaveBeenCalledTimes(1));
  const subscribed = sourceRow("did:plc:subscribed");
  const own = sourceRow("did:plc:own");
  const following = sourceRow("did:plc:following");
  const folder = sourceRow("did:plc:folder");
  mounted.projection.allPublicationRows = [subscribed, own, following, folder];
  mounted.projection.myPublications = [own];
  mounted.projection.subscribedUnfoldered = [subscribed];
  mounted.projection.followingTabPublications = [following];
  mounted.projection.folderSections = [{ folderRkey: "folder", folderUri: "at://viewer/folder/folder", publications: [folder] }];
  mounted.queryClient.setQueryData(["aggregateEntries", mounted.did, "subscribed", "", "unread"], {
    pages: [{ entries: Array.from({ length: 50 }, (_, index) => ({ entryId: `article-${index}`, publicationId: subscribed.publicationId })), cursor: "next-page" }],
    pageParams: [undefined],
  });
  let finishCounts!: (snapshot: appview.AppViewUnreadCountsResponse) => void;
  const counts = spyOn(appview, "fetchAppViewUnreadCounts").mockImplementation(() => new Promise(resolve => { finishCounts = resolve; }));
  await act(async () => { gate.resolve(); });
  await waitFor(() => expect(mounted.result.current.projectionError?.message).toBe("Initial bootstrap failed"));
  await waitFor(() => expect(counts).toHaveBeenCalledTimes(1));
  expect(counts.mock.calls[0]?.[1]).toEqual([folder.publicationId, following.publicationId, own.publicationId, subscribed.publicationId]);
  await act(async () => { finishCounts({ counts: { [subscribed.publicationId]: 210, [own.publicationId]: 9, [following.publicationId]: 12, [folder.publicationId]: 17 }, accuracy: "exact" }); });
  await waitFor(() => expect(mounted.result.current.sidebarProjection.unreadCountsByPublicationId.get(subscribed.publicationId)).toBe(210));
  expect(mounted.result.current.sidebarProjection.unreadCountsByPublicationId.get(folder.publicationId)).toBe(17);
  expect(mounted.result.current.sidebarProjection.publicationSidebarProjection).toBe(
    mounted.queryClient.getQueryData(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(mounted.did))
  );
  expect(mounted.result.current.bootstrapStreamComplete).toBe(false);
});
