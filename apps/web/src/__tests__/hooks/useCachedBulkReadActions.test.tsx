import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import React from "react";
import { useCachedBulkReadActions } from "@/hooks/useCachedBulkReadActions";
import type { DiscoveredPublication } from "@/lib/atprotoClient";
import { ENTRIES_QUERY_KEY } from "@/hooks/useEntries";
import { PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY } from "@/lib/sidebarQueryKeys";
import * as PDSState from "@/lib/pdsReadStateRuntime";
import * as AuthHook from "@/hooks/useAuth";
import * as ReadRouteContext from "@/contexts/ReadRouteContext";
import * as PublicationProjectionClient from "@/lib/publicationProjectionClient";
import type { PublicationSidebarProjection } from "@/lib/publicationProjectionClient";

const markEntriesRead = mock(() => {});
const markEntriesUnread = mock(() => {});
const isEntryRead = mock((entryId: string) => entryId.length < 0);
let restoreHookSpies: (() => void) | undefined;

const pub: DiscoveredPublication = {
  publicationId: "did:plc:alice",
  subscriptionPublicationId: "did:plc:alice",
  authorDid: "did:plc:alice",
  authorHandle: "alice.test",
  title: "Alice",
  discoveredAt: "2026-01-01T00:00:00.000Z",
};
const viewerDid = "did:plc:viewer";
const oauth = { did: viewerDid } as unknown as NonNullable<ReturnType<ReturnType<typeof AuthHook.useAuth>["getOAuthSession"]>>;

function sidebarProjection(unreadCount: number): PublicationSidebarProjection {
  const row = {
    publicationId: pub.publicationId,
    authorDid: pub.authorDid,
    title: pub.title,
    unreadCount,
  } as PublicationSidebarProjection["allPublicationRows"][number];
  return {
    viewerDid,
    folders: [],
    publicationPrefs: [],
    folderSections: [],
    allPublicationRows: [row],
    myPublications: [],
    subscribedUnfoldered: [row],
    followingTabPublications: [],
    enrollAuthorDids: [],
    refreshedAt: "2026-01-01T00:00:00.000Z",
    unreadCountsByPublicationId: { [pub.publicationId]: unreadCount },
    unreadCountsGeneration: 7,
    unreadCountsAccuracy: "estimated",
  };
}

describe("useCachedBulkReadActions", () => {
  beforeEach(() => {
    markEntriesRead.mockClear();
    markEntriesUnread.mockClear();
    isEntryRead.mockClear();
    isEntryRead.mockImplementation(() => false);
    const readRouteSpy = spyOn(ReadRouteContext, "useReadRoute").mockReturnValue({
      markEntriesRead,
      markEntriesUnread,
      isEntryRead,
    } as unknown as ReturnType<typeof ReadRouteContext.useReadRoute>);
    const authSpy = spyOn(AuthHook, "useAuth").mockReturnValue({
      session: { did: viewerDid },
      getOAuthSession: () => null,
    } as ReturnType<typeof AuthHook.useAuth>);
    restoreHookSpies = () => {
      authSpy.mockRestore();
      readRouteSpy.mockRestore();
    };
  });

  afterEach(() => {
    cleanup();
    restoreHookSpies?.();
    restoreHookSpies = undefined;
  });

  it("prepares one unread action for an entire section without requiring cached articles", async () => {
    const client = new QueryClient();
    const auth = spyOn(AuthHook, "useAuth").mockReturnValue({ session: { did: viewerDid }, getOAuthSession: () => oauth } as ReturnType<typeof AuthHook.useAuth>);
    const gateway = spyOn(PublicationProjectionClient, "markAllUnreadOnGateway").mockResolvedValue({
      pendingSync: true, validatedEntryIds: ["uncached"], marked: 0, boundaries: [], confirmedAt: "", unreadCounts: {},
    });
    try {
      const scans = spyOn(client.getQueryCache(), "findAll");
      const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
      const { result } = renderHook(() => useCachedBulkReadActions([pub, pub, { ...pub, publicationId: "second" }]), { wrapper });
      expect(result.current.bulkDisabled).toBe(false);
      expect(scans).not.toHaveBeenCalled();
      await act(async () => { expect(await result.current.applyMarkAllUnread()).toBe(true); });
      expect(scans).toHaveBeenCalledTimes(1);
      expect(gateway).toHaveBeenCalledTimes(1);
      expect(gateway).toHaveBeenCalledWith(oauth, { kind: "publications", publicationIds: [pub.publicationId, "second"] }, []);
      expect(markEntriesUnread).not.toHaveBeenCalled();
    } finally { gateway.mockRestore(); auth.mockRestore(); }
  });

  it("marks cached entries read without per-entry AppView sync after confirmation", async () => {
    const queryClient = new QueryClient();
    const entryId = "at://did:plc:alice/site.standard.document/one";
    queryClient.setQueryData([...ENTRIES_QUERY_KEY(viewerDid, pub.publicationId), "all"], {
      pages: [
        {
          entries: [
            {
              entryId,
              title: "One",
              publishedAt: "2026-01-01T00:00:00.000Z",
            },
          ],
          cursor: undefined,
        },
      ],
      pageParams: [undefined],
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const auth = spyOn(AuthHook, "useAuth").mockReturnValue({
      session: { did: viewerDid }, getOAuthSession: () => oauth,
    } as ReturnType<typeof AuthHook.useAuth>);
    const gateway = spyOn(PublicationProjectionClient, "markAllReadOnGateway").mockResolvedValue({
      marked: 1, confirmedAt: "2026-01-02T00:00:00Z", boundaries: [], unreadCounts: {},
    });
    const authenticated = renderHook(() => useCachedBulkReadActions([pub]), { wrapper });
    try {
      await act(async () => { await authenticated.result.current.applyMarkAllRead(); });
      expect(markEntriesRead).toHaveBeenCalledWith([entryId], {
      publications: [pub],
      syncToAppView: false,
      });
    } finally { auth.mockRestore(); gateway.mockRestore(); }
  });

  it("preserves the exact cache and read state when bulk persistence cannot start", async () => {
    const queryClient = new QueryClient();
    const previouslyReadId = "at://did:plc:alice/site.standard.document/read";
    const newlyReadId = "at://did:plc:alice/site.standard.document/unread";
    isEntryRead.mockImplementation((entryId) => entryId === previouslyReadId);
    const queryKey = [
      ...ENTRIES_QUERY_KEY(viewerDid, pub.publicationId),
      "all",
    ] as const;
    queryClient.setQueryData(queryKey, {
      pages: [
        {
          entries: [
            {
              entryId: previouslyReadId,
              title: "Read",
              publishedAt: "2026-01-01T00:00:00.000Z",
              isRead: true,
            },
            {
              entryId: newlyReadId,
              title: "Unread",
              publishedAt: "2026-01-02T00:00:00.000Z",
              isRead: false,
            },
          ],
        },
      ],
      pageParams: [undefined],
    });
    const before = queryClient.getQueryData(queryKey);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useCachedBulkReadActions([pub]), { wrapper });

    await act(async () => { expect(await result.current.applyMarkAllRead()).toBe(false); });

    expect(JSON.stringify(queryClient.getQueryData(queryKey))).toBe(
      JSON.stringify(before)
    );
    expect(markEntriesUnread).not.toHaveBeenCalled();
    expect(markEntriesRead).not.toHaveBeenCalled();
  });

  it("invalidates the sidebar projection cache once the gateway confirms mark-all-read", async () => {
    const queryClient = new QueryClient();
    // Simulate a stale persisted projection sitting in the cache — the bug this
    // guards against is this staying stale forever after a successful mark-all-read.
    queryClient.setQueryData(
      PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(viewerDid),
      sidebarProjection(4)
    );
    // An unread feed cache with no mounted observer: invalidation can never
    // refetch it (useEntries sets refetchOnMount: false), so it must be removed.
    const unreadQueryKey = [
      ...ENTRIES_QUERY_KEY(viewerDid, pub.publicationId),
      "unread",
    ] as const;
    queryClient.setQueryData(unreadQueryKey, {
      pages: [{ entries: [], cursor: undefined }],
      pageParams: [undefined],
    });
    // An unread feed with a live observer (the currently open feed) must be
    // kept and refetched instead.
    const activeUnreadQueryKey = [
      "aggregateEntries",
      viewerDid,
      "subscribed",
      "",
      "unread",
    ] as const;
    const activeUnreadFetch = mock(async () => ({
      pages: [{ entries: [], cursor: undefined }],
      pageParams: [undefined],
    }));
    const activeObserver = new QueryObserver(queryClient, {
      queryKey: activeUnreadQueryKey,
      queryFn: activeUnreadFetch,
    });
    const unsubscribeActiveObserver = activeObserver.subscribe(() => {});
    await waitFor(() => expect(activeUnreadFetch).toHaveBeenCalledTimes(1));
    const authSpy = spyOn(AuthHook, "useAuth").mockReturnValue({
      session: { did: viewerDid },
      getOAuthSession: () => oauth,
    } as unknown as ReturnType<typeof AuthHook.useAuth>);
    const gatewaySpy = spyOn(
      PublicationProjectionClient,
      "markAllReadOnGateway"
    ).mockResolvedValue({
      marked: 4,
      confirmedAt: "2026-01-02T00:00:00.000Z",
      boundaries: [{
        publicationId: pub.publicationId,
        createdAt: "2026-01-02T00:00:00.000Z",
      }],
      unreadCounts: { [pub.publicationId]: 0 },
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () =>
        useCachedBulkReadActions([pub], {
          gatewayScopes: [{ kind: "subscribed" }],
        }),
      { wrapper }
    );

    await act(async () => { await result.current.applyMarkAllRead(); });

    await waitFor(() => expect(gatewaySpy).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        queryClient.getQueryState(
          PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(viewerDid)
        )?.isInvalidated
      ).toBe(true)
    );
    const confirmedProjection = queryClient.getQueryData<PublicationSidebarProjection>(
      PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(viewerDid)
    );
    expect(confirmedProjection?.unreadCountsByPublicationId?.[pub.publicationId]).toBe(0);
    expect(confirmedProjection?.subscribedUnfoldered[0]?.unreadCount).toBe(0);
    expect(confirmedProjection?.unreadCountsAccuracy).toBe("exact");
    // The observer-less unread cache is gone entirely — not just invalidated.
    expect(queryClient.getQueryState(unreadQueryKey)).toBeUndefined();
    // The observed unread feed survives and refetches.
    await waitFor(() => expect(activeUnreadFetch).toHaveBeenCalledTimes(2));
    expect(queryClient.getQueryState(activeUnreadQueryKey)).toBeDefined();

    unsubscribeActiveObserver();
    authSpy.mockRestore();
    gatewaySpy.mockRestore();
  });

  it("keeps unverified articles that arrived mid-flight unread after confirmation", async () => {
    const queryClient = new QueryClient();
    const lateEntryId = "at://did:plc:alice/site.standard.document/late";
    const authSpy = spyOn(AuthHook, "useAuth").mockReturnValue({
      session: { did: viewerDid },
      getOAuthSession: () => oauth,
    } as unknown as ReturnType<typeof AuthHook.useAuth>);
    // Simulates a background prefetch landing while the gateway call is in flight —
    // this entry was never part of the synchronous cachedEntryIds snapshot.
    const gatewaySpy = spyOn(
      PublicationProjectionClient,
      "markAllReadOnGateway"
    ).mockImplementation(async () => {
      queryClient.setQueryData(
        [...ENTRIES_QUERY_KEY(viewerDid, pub.publicationId), "all"],
        {
          pages: [
            {
              entries: [
                {
                  entryId: lateEntryId,
                  title: "Late",
                  publishedAt: "2026-01-01T00:00:00.000Z",
                },
              ],
              cursor: undefined,
            },
          ],
          pageParams: [undefined],
        }
      );
      return {
        marked: 1,
        confirmedAt: "2026-01-02T00:00:00.000Z",
        boundaries: [{
          publicationId: pub.publicationId,
          createdAt: "2026-01-02T00:00:00.000Z",
        }],
        unreadCounts: { [pub.publicationId]: 0 },
      };
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () =>
        useCachedBulkReadActions([pub], {
          gatewayScopes: [{ kind: "subscribed" }],
        }),
      { wrapper }
    );

    await act(async () => { await result.current.applyMarkAllRead(); });

    await waitFor(() =>
      expect(markEntriesRead).toHaveBeenLastCalledWith([], {
        publications: [pub],
        syncToAppView: false,
      })
    );

    expect(queryClient.getQueryData<{ pages: { entries: { entryId: string; title: string; publishedAt: string; isRead?: boolean }[] }[] }>(
      [...ENTRIES_QUERY_KEY(viewerDid, pub.publicationId), "all"]
    )?.pages[0].entries[0]).toEqual({ entryId: lateEntryId, title: "Late", publishedAt: "2026-01-01T00:00:00.000Z" });
    authSpy.mockRestore();
    gatewaySpy.mockRestore();
  });
  it("blocks duplicate mutations and reads the cache at click time", async () => {
    const queryClient = new QueryClient();
    const queryKey = [...ENTRIES_QUERY_KEY(viewerDid, pub.publicationId), "all"];
    const auth = spyOn(AuthHook, "useAuth").mockReturnValue({ session: { did: viewerDid }, getOAuthSession: () => oauth } as ReturnType<typeof AuthHook.useAuth>);
    let confirm!: (response: PublicationProjectionClient.GatewayMarkAllReadResponse) => void;
    const gateway = spyOn(PublicationProjectionClient, "markAllReadOnGateway").mockImplementation(() => new Promise(resolve => { confirm = resolve; }));
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    const hook = renderHook(() => useCachedBulkReadActions([pub]), { wrapper });
    const entryId = "at://did:plc:alice/site.standard.document/just-prefetched";
    try {
      // The hook's throttled cache epoch has not rendered this entry yet.
      queryClient.setQueryData(queryKey, { pages: [{ entries: [{ entryId, title: "New", publishedAt: "2026-01-01T00:00:00Z", isRead: false }] }], pageParams: [undefined] });
      let request!: Promise<boolean>;
      act(() => { request = hook.result.current.applyMarkAllRead(); });
      expect(hook.result.current.isMarkingRead).toBe(true);
      expect(hook.result.current.bulkDisabled).toBe(true);
      expect(await hook.result.current.applyMarkAllRead()).toBe(false);
      expect(gateway).toHaveBeenCalledTimes(1);
      expect(markEntriesRead).not.toHaveBeenCalled();
      await act(async () => {
        confirm({ marked: 1, confirmedAt: "2026-01-02T00:00:00Z", boundaries: [], unreadCounts: {} });
        expect(await request).toBe(true);
      });
      expect(markEntriesRead).toHaveBeenCalledWith([entryId], { publications: [pub], syncToAppView: false });
      expect(hook.result.current.isMarkingRead).toBe(false);
    } finally { auth.mockRestore(); gateway.mockRestore(); }
  });

  it("preserves newly fetched posts and never sends compensating unread writes on failure", async () => {
    const queryClient = new QueryClient();
    const queryKey = [...ENTRIES_QUERY_KEY(viewerDid, pub.publicationId), "all"];
    const first = { entryId: "at://alice/document/old", title: "Old", publishedAt: "2026-01-01T00:00:00Z", isRead: false };
    const fresh = { ...first, entryId: "at://alice/document/new", title: "New" };
    queryClient.setQueryData(queryKey, { pages: [{ entries: [first] }], pageParams: [undefined] });
    const auth = spyOn(AuthHook, "useAuth").mockReturnValue({ session: { did: viewerDid }, getOAuthSession: () => oauth } as ReturnType<typeof AuthHook.useAuth>);
    const gateway = spyOn(PublicationProjectionClient, "markAllReadOnGateway").mockImplementation(async () => {
      queryClient.setQueryData(queryKey, { pages: [{ entries: [fresh, first] }], pageParams: [undefined] });
      throw new Error("Unavailable");
    });
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    try {
      const hook = renderHook(() => useCachedBulkReadActions([pub]), { wrapper });
      await act(async () => { expect(await hook.result.current.applyMarkAllRead()).toBe(false); });
      expect(hook.result.current.error).toContain("Please try again");
      expect(hook.result.current.isMarkingRead).toBe(false);
      expect(queryClient.getQueryData<unknown>(queryKey)).toEqual({ pages: [{ entries: [fresh, first] }], pageParams: [undefined] });
      expect(markEntriesRead).not.toHaveBeenCalled();
      expect(markEntriesUnread).not.toHaveBeenCalled();
    } finally { auth.mockRestore(); gateway.mockRestore(); }
  });

  it("waits for every in-flight scope before allowing a failed multi-scope operation to retry", async () => {
    const queryClient = new QueryClient();
    const auth = spyOn(AuthHook, "useAuth").mockReturnValue({ session: { did: viewerDid }, getOAuthSession: () => oauth } as ReturnType<typeof AuthHook.useAuth>);
    let confirm!: (response: PublicationProjectionClient.GatewayMarkAllReadResponse) => void;
    const gateway = spyOn(PublicationProjectionClient, "markAllReadOnGateway")
      .mockRejectedValueOnce(new Error("First scope failed"))
      .mockImplementationOnce(() => new Promise(resolve => { confirm = resolve; }));
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    try {
      const hook = renderHook(() => useCachedBulkReadActions([pub], { gatewayScopes: [{ kind: "subscribed" }, { kind: "following" }] }), { wrapper });
      let request!: Promise<boolean>;
      act(() => { request = hook.result.current.applyMarkAllRead(); });
      await act(async () => { await Promise.resolve(); });
      expect(hook.result.current.isMarkingRead).toBe(true);
      expect(await hook.result.current.applyMarkAllRead()).toBe(false);
      expect(gateway).toHaveBeenCalledTimes(2);
      await act(async () => {
        confirm({ marked: 1, confirmedAt: "2026-01-02T00:00:00Z", boundaries: [], unreadCounts: {} });
        expect(await request).toBe(false);
      });
      expect(hook.result.current.isMarkingRead).toBe(false);
      expect(markEntriesUnread).not.toHaveBeenCalled();
    } finally { auth.mockRestore(); gateway.mockRestore(); }
  });

  it("keeps only validated rows read through the handoff to a delayed refetch", async () => {
    const queryClient = new QueryClient();
    const queryKey = [...ENTRIES_QUERY_KEY(viewerDid, pub.publicationId), "all"];
    const entry = { entryId: "at://did:plc:alice/site.standard.document/cached", title: "Cached", publishedAt: "2026-01-01T00:00:00Z", isRead: false };
    const fresh = { ...entry, entryId: "fresh" };
    queryClient.setQueryData(queryKey, { pages: [{ entries: [entry, fresh] }], pageParams: [undefined] });
    queryClient.setQueryData(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(viewerDid), sidebarProjection(12));
    const enabled = spyOn(PDSState, "pdsReadStateEnabled").mockReturnValue(true);
    const oauth = { did: viewerDid } as unknown as NonNullable<ReturnType<ReturnType<typeof AuthHook.useAuth>["getOAuthSession"]>>;
    const auth = spyOn(AuthHook, "useAuth").mockReturnValue({ session: { did: viewerDid }, getOAuthSession: () => oauth } as ReturnType<typeof AuthHook.useAuth>);
    const gateway = spyOn(PublicationProjectionClient, "markAllReadOnGateway").mockResolvedValue({ marked: 0, confirmedAt: "2026-01-02T00:00:00Z", pendingSync: true, validatedEntryIds: [entry.entryId], boundaries: [{ publicationId: pub.publicationId, createdAt: "2026-01-02T00:00:00Z" }], unreadCounts: {} });
    try {
      const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
      const hook = renderHook(() => useCachedBulkReadActions([pub], { gatewayScopes: [{ kind: "subscribed" }] }), { wrapper });
      await act(async () => { await hook.result.current.applyMarkAllRead(); });
      await waitFor(() => expect(gateway).toHaveBeenCalledWith(oauth, { kind: "subscribed" }, [entry.entryId, fresh.entryId]));
      expect(markEntriesRead).not.toHaveBeenCalled();
      expect(queryClient.getQueryData<unknown>(queryKey)).toEqual({ pages: [{ entries: [{ ...entry, isRead: true }, fresh] }], pageParams: [undefined] });
      const projection = queryClient.getQueryData<PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(viewerDid));
      expect(projection?.unreadCountsByPublicationId?.[pub.publicationId]).toBe(0);
      expect(projection?.subscribedUnfoldered[0]?.unreadCount).toBe(0);
    } finally { enabled.mockRestore(); auth.mockRestore(); gateway.mockRestore(); }
  });

  it("prioritizes the open Subscribed feed when background pages fill the preview limit", async () => {
    const client = new QueryClient();
    client.setQueryData([...ENTRIES_QUERY_KEY(viewerDid, pub.publicationId), "all"], {
      pages: [{ entries: Array.from({ length: 1000 }, (_, i) => ({ entryId: "cached-" + i })) }], pageParams: [undefined],
    });
    const observer = new QueryObserver(client, {
      queryKey: ["aggregateEntries", viewerDid, "subscribed", "", "unread"],
      staleTime: Infinity,
      initialData: { pages: [{ entries: [{ entryId: "visible", publicationId: pub.publicationId }] }], pageParams: [undefined] },
    });
    const unsubscribe = observer.subscribe(() => {});
    const auth = spyOn(AuthHook, "useAuth").mockReturnValue({ session: { did: viewerDid }, getOAuthSession: () => oauth } as ReturnType<typeof AuthHook.useAuth>);
    const gateway = spyOn(PublicationProjectionClient, "markAllReadOnGateway").mockResolvedValue({
      marked: 0, pendingSync: true, confirmedAt: "2026-01-02T00:00:00Z", boundaries: [], unreadCounts: {},
    });
    try {
      const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
      const hook = renderHook(() => useCachedBulkReadActions([pub], { gatewayScopes: [{ kind: "subscribed" }] }), { wrapper });
      await act(async () => { await hook.result.current.applyMarkAllRead(); });
      const preview = gateway.mock.calls[0][2];
      expect(preview).toHaveLength(1000);
      expect(preview?.[0]).toBe("visible");
    } finally { unsubscribe(); auth.mockRestore(); gateway.mockRestore(); client.clear(); }
  });
});
