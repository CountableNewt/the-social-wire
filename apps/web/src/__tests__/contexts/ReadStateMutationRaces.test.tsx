import * as Thin from "@/lib/thinAppViewClient";
import { afterEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, type InfiniteData } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import type { ReactNode } from "react";
import * as Auth from "@/hooks/useAuth";
import * as Pending from "@/hooks/usePendingPDSReadState";
import * as Runtime from "@/lib/pdsReadStateRuntime";
import * as Status from "@/hooks/usePDSReadStateStatus";
import * as Notice from "@/components/Account/PDSReadStateSyncNotice";
import { ReadStateProvider, useReadState } from "@/contexts/ReadStateContext";
import { effectiveEntryReadState } from "@/lib/pendingReadStateOverlay";
import type { EntriesPage } from "@/hooks/useEntries";
import type { PDSReadStateSync } from "@/lib/pdsReadStateSync";
import { sidebarPublicationUnreadCounts } from "@/lib/unreadCounts";
import { PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY } from "@/lib/sidebarQueryKeys";
import { unreadCountsMapFromProjection, type PublicationSidebarProjection } from "@/lib/publicationProjectionClient";

const publicationId = "did:plc:author";
const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).forEach(restore => restore()); window.localStorage.clear(); });
const id = "at://did:plc:author/site.standard.document/article";
const alice = { did: "did:plc:alice" } as unknown as OAuthSession;
const bob = { did: "did:plc:bob" } as unknown as OAuthSession;
function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fixture(initialRead: boolean, pds = false, realNotice = false) {
  let oauth = alice;
  const getOAuthSession = () => oauth;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const key = ["aggregateEntries", alice.did, "subscribed", "", "all"];
  const page = (isRead: boolean): InfiniteData<EntriesPage> => ({ pages: [{ entries: [{ entryId: id, publicationId, isRead, title: "Article", publishedAt: "2026-10-16T00:00:00Z" }] }], pageParams: [undefined] });
  client.setQueryData(key, page(initialRead));
  const pending = new Map<string, boolean>();
  let durablePending = false;
  const spies = [
    spyOn(Auth, "useAuth").mockImplementation(() => ({ session: { did: oauth.did }, getOAuthSession } as ReturnType<typeof Auth.useAuth>)),
    spyOn(Pending, "usePendingPDSReadState").mockImplementation(() => pending),
    spyOn(Runtime, "pdsReadStateEnabled").mockReturnValue(false),
    spyOn(Runtime, "usesPDSReadState").mockResolvedValue(pds),
    spyOn(Runtime, "loadPDSReadStateSync").mockImplementation(async () => ({ snapshot: async () => ({ viewerDid: alice.did, entries: durablePending ? [{ intent: { selection: "exact", state: "unread", subjectUris: [id] } }] : [] }) } as unknown as PDSReadStateSync)),
    ...(realNotice ? [] : [spyOn(Notice, "PDSReadStateSyncNotice").mockReturnValue(null)]),
  ];
  const read = spyOn(Thin, "writeThroughReadMark").mockResolvedValue();
  const unread = spyOn(Thin, "writeThroughReadMarkDelete").mockResolvedValue();
  restores.push(() => { read.mockRestore(); unread.mockRestore(); spies.forEach(spy => spy.mockRestore()); client.clear(); });
  const hook = renderHook(useReadState, { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><ReadStateProvider>{children}</ReadStateProvider></QueryClientProvider> });
  const effective = () => effectiveEntryReadState(id, client.getQueryData<InfiniteData<EntriesPage>>(key)?.pages[0].entries[0].isRead, hook.result.current.isEntryRead, hook.result.current.pendingEntryReadState);
  return { ...hook, client, key, page, read, unread, effective,
    setDurablePending(value: boolean) { durablePending = value; if (value) pending.set(id, false); else pending.delete(id); hook.rerender(); },
    switchAccount() { oauth = bob; hook.rerender(); },
    confirm() { window.dispatchEvent(new window.CustomEvent(Runtime.PDS_READ_STATE_SYNC_EVENT, { detail: { viewerDid: alice.did, kind: "confirmed" } })); },
  };
}
it("preserves unread across old requests and 504 refresh, then yields to fresh server data", async () => {
  const env = fixture(true); await act(async () => {});
  const old = deferred<InfiniteData<EntriesPage>>();
  const request = env.client.fetchQuery({ queryKey: env.key, staleTime: 0, queryFn: () => old.promise }).catch(() => {});
  const write = deferred(); env.unread.mockReturnValue(write.promise);
  act(() => env.result.current.markEntryUnread(id));
  expect(env.effective()).toBe(false);
  old.resolve(env.page(true)); await request;
  expect(env.effective()).toBe(false);
  await act(async () => write.resolve());
  await waitFor(() => expect(env.result.current.pendingEntryReadState(id)).toBeUndefined());
  await env.client.fetchQuery({ queryKey: env.key, queryFn: async () => { throw new Error("getFeed 504"); }, staleTime: 0 }).catch(() => {});
  expect(env.effective()).toBe(false);
  act(() => env.client.setQueryData(env.key, env.page(true)));
  expect(env.effective()).toBe(true);
});
it("orders read then unread writes and ignores an earlier completion", async () => {
  const env = fixture(false); await act(async () => {});
  const first = deferred(); const second = deferred();
  env.read.mockReturnValue(first.promise); env.unread.mockReturnValue(second.promise);
  act(() => env.result.current.markEntryRead(id));
  await waitFor(() => expect(env.read).toHaveBeenCalledTimes(1));
  act(() => env.result.current.markEntryUnread(id));
  expect(env.effective()).toBe(false); expect(env.unread).not.toHaveBeenCalled();
  await act(async () => first.resolve());
  await waitFor(() => expect(env.unread).toHaveBeenCalledTimes(1));
  expect(env.effective()).toBe(false);
  await act(async () => second.resolve());
  await waitFor(() => expect(env.result.current.pendingEntryReadState(id)).toBeUndefined());
  expect(env.effective()).toBe(false);
});
it("rolls a failed latest gesture back to accepted state rather than skipped optimism", async () => {
  const env = fixture(false); await act(async () => {});
  env.unread.mockRejectedValue(new Error("offline"));
  act(() => { env.result.current.markEntryRead(id); env.result.current.markEntryUnread(id); });
  await waitFor(() => expect(screen.getByRole("alert")).toBeDefined());
  expect(env.read).not.toHaveBeenCalled(); expect(env.effective()).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("alert")).toBeNull();
});
it("does not resubmit an already-read gesture", async () => {
  const env = fixture(false); await act(async () => {});
  act(() => env.result.current.markEntryRead(id));
  await waitFor(() => expect(env.read).toHaveBeenCalledTimes(1));
  act(() => env.result.current.markEntryRead(id)); await act(async () => {});
  expect(env.read).toHaveBeenCalledTimes(1);
});
it("isolates a late old-viewer failure from the new account", async () => {
  const env = fixture(true); await act(async () => {});
  const write = deferred(); env.unread.mockReturnValue(write.promise);
  act(() => env.result.current.markEntryUnread(id));
  await waitFor(() => expect(env.unread).toHaveBeenCalledTimes(1));
  act(() => env.switchAccount());
  await act(async () => write.reject(new Error("old viewer offline")));
  expect(env.result.current.pendingEntryReadState(id)).toBeUndefined(); expect(screen.queryByRole("alert")).toBeNull();
});
it("bridges PDS enqueue even if confirmation precedes the write helper return", async () => {
  const env = fixture(true, true); await act(async () => {});
  const write = deferred(); env.unread.mockReturnValue(write.promise);
  act(() => env.result.current.markEntryUnread(id));
  act(() => env.client.setQueryData(env.key, env.page(true)));
  expect(env.effective()).toBe(false);
  act(() => env.confirm());
  await act(async () => write.resolve());
  await waitFor(() => expect(env.result.current.pendingEntryReadState(id)).toBeUndefined());
  expect(env.effective()).toBe(false);
  act(() => env.client.setQueryData(env.key, env.page(true)));
  expect(env.effective()).toBe(true);
});

it("keeps the PDS confirmation bridge until its cached flags are reconciled", async () => {
  const env = fixture(true, true); await act(async () => {});
  act(() => env.setDurablePending(true));
  act(() => env.result.current.markEntryUnread(id));
  await waitFor(() => expect(env.unread).toHaveBeenCalledTimes(1));
  await act(async () => {});
  act(() => env.client.setQueryData(env.key, env.page(true)));
  expect(env.effective()).toBe(false);
  act(() => env.setDurablePending(false));
  expect(env.effective()).toBe(false);
  await act(async () => env.confirm());
  await waitFor(() => expect(env.result.current.pendingEntryReadState(id)).toBeUndefined());
  expect(env.effective()).toBe(false);
});
it("rolls back to an earlier accepted write when the latest opposite action fails", async () => {
  const env = fixture(false); await act(async () => {});
  const first = deferred(); env.read.mockReturnValue(first.promise);
  env.unread.mockRejectedValue(new Error("unread failed"));
  act(() => env.result.current.markEntryRead(id));
  await waitFor(() => expect(env.read).toHaveBeenCalledTimes(1));
  act(() => env.result.current.markEntryUnread(id));
  await act(async () => first.resolve());
  await waitFor(() => expect(screen.getByRole("alert")).toBeDefined());
  expect(env.effective()).toBe(true);
});

it("stacks a failed gesture and the real PDS synchronization notice without covering either", async () => {
  const status = spyOn(Status, "usePDSReadStateStatus").mockReturnValue({
    enabled: true, error: "Read history sync is unavailable. Saved pending changes will retry.", migrate: async () => {}, validate: async () => {}, validation: undefined,
  });
  restores.push(() => status.mockRestore());
  const env = fixture(true, true, true); await act(async () => {});
  env.unread.mockRejectedValue(new Error("PDS enqueue failed"));
  act(() => env.result.current.markEntryUnread(id));
  const alert = await screen.findByRole("alert");
  const notice = screen.getByRole("status");
  expect(alert.textContent).toContain("Could not confirm");
  expect(notice.textContent).toContain("Saved pending changes will retry");
  const stack = alert.parentElement!;
  expect(notice.parentElement).toBe(stack);
  expect(stack.classList.contains("fixed")).toBe(true);
  expect(stack.classList.contains("bottom-4")).toBe(true);
  expect(stack.classList.contains("flex-col")).toBe(true);
  expect(stack.classList.contains("gap-2")).toBe(true);
  expect(stack.classList.contains("w-[calc(100vw-2rem)]")).toBe(true);
  expect(alert.classList.contains("fixed")).toBe(false);
  expect(notice.classList.contains("fixed")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("status")).toBe(notice);
});

function subscribedBadge(env: ReturnType<typeof fixture>, count: number) {
  const key = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(alice.did);
  env.client.setQueryData<PublicationSidebarProjection>(key, {
    viewerDid: alice.did, folders: [], publicationPrefs: [], allPublicationRows: [],
    myPublications: [], subscribedUnfoldered: [], followingTabPublications: [], enrollAuthorDids: [],
    refreshedAt: "2026-01-01T00:00:00Z", unreadCountsByPublicationId: { [publicationId]: count },
    unreadCountsGeneration: 7, unreadCountsAccuracy: "exact",
  });
  return () => sidebarPublicationUnreadCounts(env.client, [{ publicationId }],
    unreadCountsMapFromProjection(env.client.getQueryData(key)), alice.did, env.result.current.isEntryRead,
    { pendingEntryReadState: env.result.current.pendingEntryReadState }).get(publicationId);
}

for (const wasRead of [false, true]) {
  it(`keeps a Subscribed badge stable through ${wasRead ? "unread" : "read"} confirmation with only part of the feed cached`, async () => {
    const env = fixture(wasRead);
    await act(async () => {});
    const badge = subscribedBadge(env, 100);
    const write = deferred();
    (wasRead ? env.unread : env.read).mockReturnValue(write.promise);
    const duplicate = ["entries", alice.did, publicationId, "all"];
    env.client.setQueryData(duplicate, env.page(wasRead));
    const expected = wasRead ? 101 : 99;
    act(() => wasRead ? env.result.current.markEntryUnread(id) : env.result.current.markEntryRead(id));
    await act(async () => {});
    expect(badge()).toBe(expected);
    await act(async () => write.resolve());
    await waitFor(() => expect(env.result.current.pendingEntryReadState(id)).toBeUndefined());
    expect(badge()).toBe(expected);
    expect(env.client.getQueryData<PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(alice.did))?.unreadCountsGeneration).toBe(7);
    env.client.removeQueries({ queryKey: duplicate });
    expect(badge()).toBe(expected);
  });
}

it("refreshes feeds only once for a confirmed durable action", async () => {
  const env = fixture(true, true);
  await act(async () => {});
  act(() => env.setDurablePending(true));
  act(() => env.result.current.markEntryUnread(id));
  await waitFor(() => expect(env.unread).toHaveBeenCalledTimes(1));
  const invalidations = spyOn(env.client, "invalidateQueries");
  act(() => env.setDurablePending(false));
  await act(async () => env.confirm());
  await waitFor(() => expect(env.result.current.pendingEntryReadState(id)).toBeUndefined());
  expect(invalidations).toHaveBeenCalledTimes(1);
});

it("does not decrement a newer count when a delayed read settles", async () => {
  const env = fixture(false);
  await act(async () => {});
  const badge = subscribedBadge(env, 100);
  const write = deferred();
  env.read.mockReturnValue(write.promise);
  act(() => env.result.current.markEntryRead(id));
  expect(badge()).toBe(99);
  const key = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(alice.did);
  env.client.setQueryData<PublicationSidebarProjection>(key, current => ({
    ...current!,
    unreadCountsByPublicationId: { [publicationId]: 96 },
    unreadCountsFreshnessByPublicationId: {
      [publicationId]: { generation: 8, accuracy: "exact", countedAt: new Date(Date.now() + 1000).toISOString() },
    },
  }));
  await act(async () => write.resolve());
  expect(badge()).toBe(96);
});

it("rolls back a failed gesture without rewriting unrelated cached pages", async () => {
  const env = fixture(false);
  await act(async () => {});
  const badge = subscribedBadge(env, 100);
  const otherKey = ["entries", alice.did, "another-publication", "all"];
  env.client.setQueryData(otherKey, { pages: [{ entries: [{ entryId: "different" }] }] }, { updatedAt: 1 });
  const write = deferred();
  env.read.mockReturnValue(write.promise);
  act(() => env.result.current.markEntryRead(id));
  expect(badge()).toBe(99);
  await act(async () => write.reject(new Error("offline")));
  expect(badge()).toBe(100);
  expect(env.client.getQueryState(otherKey)?.dataUpdatedAt).toBe(1);
});
