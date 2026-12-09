import { afterEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { focusManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";

import * as Auth from "@/hooks/useAuth";
import { useRecoverMissingUnreadCounts } from "@/hooks/useRecoverMissingUnreadCounts";
import { recordReadEntryMutations } from "@/lib/feedRefreshCoordinator";
import type { PublicationSidebarProjection, SidebarPublicationRow } from "@/lib/publicationProjectionClient";
import { PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY } from "@/lib/sidebarQueryKeys";
import * as AppView from "@/lib/thinAppViewClient";

const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });

function row(publicationId: string): SidebarPublicationRow {
  return { publicationId, title: publicationId, authorDid: "did:plc:author", authorHandle: "author.example", discoveredAt: "2026-12-04T12:00:00Z",
    appViewScope: { authorDid: "did:plc:author", publicationAtUri: null, publicationScopeAtUris: [], publicationSiteUrls: [] } };
}
function fixture() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let oauth = { did: "did:plc:viewer" } as unknown as OAuthSession;
  const getOAuthSession = () => oauth;
  const auth = spyOn(Auth, "useAuth").mockImplementation(() => ({ session: { did: oauth.did }, getOAuthSession, oauthSessionReloadSeq: 0 }) as ReturnType<typeof Auth.useAuth>);
  const key = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(oauth.did);
  const projection: PublicationSidebarProjection = { viewerDid: oauth.did, folders: [], publicationPrefs: [],
    allPublicationRows: [row("all")], myPublications: [row("own")], subscribedUnfoldered: [row("subscribed")],
    followingTabPublications: [row("following")], folderSections: [{ folderRkey: "folder", folderUri: "at://did:plc:viewer/app.thesocialwire.folder/folder", publications: [row("folder")] }],
    enrollAuthorDids: [], refreshedAt: "2026-12-04T12:00:00Z" };
  client.setQueryData(key, projection);
  const fetch = spyOn(AppView, "fetchAppViewUnreadCounts");
  restores.push(() => auth.mockRestore(), () => fetch.mockRestore(), () => client.clear());
  const mount = (enabled = true) => renderHook(({ data, enabled }: { data: PublicationSidebarProjection; enabled: boolean }) => useRecoverMissingUnreadCounts(data, enabled), {
    initialProps: { data: projection, enabled },
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  return { client, projection, key, fetch, mount, getOAuthSession, switchAccount() { oauth = { did: "did:plc:other" } as unknown as OAuthSession; } };
}

it("recovers full totals across every sidebar scope once, independently of loaded pages", async () => {
  const env = fixture();
  env.fetch.mockResolvedValue({ counts: { all: 180, own: 9, subscribed: 210, following: 12, folder: 17 }, accuracy: "exact", countedAt: "2026-12-04T12:01:00Z" });
  env.client.setQueryData(["aggregateEntries", env.projection.viewerDid, "subscribed", "", "unread"], { pages: [{ entries: Array.from({ length: 50 }, (_, i) => ({ entryId: `${i}`, publicationId: "subscribed" })) }] });
  const hook = env.mount(false);
  expect(env.fetch).not.toHaveBeenCalled();
  hook.rerender({ data: env.projection, enabled: true });
  await waitFor(() => expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId?.subscribed).toBe(210));
  expect(env.fetch.mock.calls[0]?.[1]).toEqual(["all", "folder", "following", "own", "subscribed"]);
  hook.rerender({ data: { ...env.projection }, enabled: true });
  await act(async () => { env.client.setQueryData(["aggregateEntries", env.projection.viewerDid, "subscribed", "", "unread"], { pages: [{ entries: [] }, { entries: [] }] }); });
  expect(env.fetch).toHaveBeenCalledTimes(1);
});

it("preserves known zero, embedded and sparse snapshot evidence, recovering only missing totals", async () => {
  const env = fixture();
  const projection = { ...env.projection, unreadCountsByPublicationId: { all: 0 }, myPublications: [{ ...row("own"), unreadCount: 8 }],
    unreadCountsFreshnessByPublicationId: { following: { accuracy: "exact" as const, generation: 9 } } };
  env.client.setQueryData(env.key, projection);
  env.fetch.mockResolvedValue({ counts: { subscribed: 210 }, accuracy: "exact", generation: 10 });
  const hook = env.mount(false);
  hook.rerender({ data: projection, enabled: true });
  await waitFor(() => expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId?.subscribed).toBe(210));
  expect(env.fetch.mock.calls[0]?.[1]).toEqual(["folder", "subscribed"]);
  expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId).toEqual({ all: 0, subscribed: 210, folder: 0 });
});

it("coalesces concurrent consumers and does not recover an already complete snapshot", async () => {
  const env = fixture();
  let resolve!: (value: AppView.AppViewUnreadCountsResponse) => void;
  env.fetch.mockImplementation(() => new Promise(yes => { resolve = yes; }));
  env.mount();
  const second = env.mount();
  await waitFor(() => expect(env.fetch).toHaveBeenCalledTimes(1));
  const complete = { ...env.projection, unreadCountsByPublicationId: { all: 0, own: 0, subscribed: 0, following: 0, folder: 0 } };
  env.client.setQueryData(env.key, complete);
  second.rerender({ data: complete, enabled: true });
  await act(async () => { resolve({ counts: { subscribed: 210 } }); });
  expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId?.subscribed).toBe(0);
  expect(env.fetch).toHaveBeenCalledTimes(1);
});

it("does not overwrite authoritative counts arriving during recovery", async () => {
  const env = fixture();
  let resolve!: (value: AppView.AppViewUnreadCountsResponse) => void;
  env.fetch.mockImplementation(() => new Promise(yes => { resolve = yes; }));
  env.mount();
  await waitFor(() => expect(env.fetch).toHaveBeenCalledTimes(1));
  env.client.setQueryData(env.key, { ...env.projection, unreadCountsByPublicationId: { subscribed: 300 } });
  await act(async () => { resolve({ counts: { subscribed: 210, all: 180 } }); });
  expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId).toEqual({ subscribed: 300, all: 180, folder: 0, following: 0, own: 0 });
});

it("keeps existing totals after failure and does not poll on unrelated rerenders", async () => {
  const env = fixture();
  env.fetch.mockRejectedValue(new Error("One count chunk failed"));
  const projection = { ...env.projection, unreadCountsByPublicationId: { own: 90 } };
  env.client.setQueryData(env.key, projection);
  const hook = env.mount(false);
  hook.rerender({ data: projection, enabled: true });
  await waitFor(() => expect(env.client.getQueryCache().find({ queryKey: ["recoverMissingUnreadCounts"], exact: false })?.state.status).toBe("error"));
  hook.rerender({ data: { ...projection }, enabled: true });
  expect(env.fetch).toHaveBeenCalledTimes(1);
  expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId).toEqual({ own: 90 });
});

it("recovers after a burst of gateway failures during the same visit", async () => {
  const env = fixture();
  const failure = () => new AppView.AppViewRequestError({ status: 502, message: "Personal configuration authorization failed" });
  env.fetch.mockRejectedValueOnce(failure()).mockRejectedValueOnce(failure()).mockRejectedValueOnce(failure())
    .mockResolvedValue({ counts: { subscribed: 42 } });
  env.mount();
  await waitFor(() => expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId?.subscribed).toBe(42), { timeout: 10_000 });
  expect(env.fetch).toHaveBeenCalledTimes(4);
}, 15_000);

it("recovers a transient gateway failure during the same visit", async () => {
  const env = fixture();
  env.fetch.mockRejectedValueOnce(new AppView.AppViewRequestError({ status: 502, message: "Gateway unavailable" }))
    .mockResolvedValue({ counts: { subscribed: 210 } });
  env.mount();
  await waitFor(() => expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId?.subscribed).toBe(210), { timeout: 3_000 });
  expect(env.fetch).toHaveBeenCalledTimes(2);
});

it.each([[401, 1], [400, 1], [429, 1], [503, 5]])("bounds automatic retries for HTTP %i", async (status, attempts) => {
  const env = fixture();
  env.fetch.mockRejectedValue(new AppView.AppViewRequestError({ status, message: "Count request failed" }));
  env.mount();
  await waitFor(() => expect(env.client.getQueryCache().find({ queryKey: ["recoverMissingUnreadCounts"], exact: false })?.state.status).toBe("error"), { timeout: 20_000 });
  expect(env.fetch).toHaveBeenCalledTimes(attempts);
  expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId).toBeUndefined();
}, 25_000);

it("retries a superseded snapshot using the current read revision and still-missing scopes", async () => {
  const env = fixture();
  let resolve!: (value: AppView.AppViewUnreadCountsResponse) => void;
  env.fetch.mockImplementationOnce(() => new Promise(yes => { resolve = yes; }))
    .mockResolvedValue({ counts: { subscribed: 209 }, accuracy: "exact" });
  env.mount();
  await waitFor(() => expect(env.fetch).toHaveBeenCalledTimes(1));
  recordReadEntryMutations(env.client, env.getOAuthSession(), ["article"]);
  env.client.setQueryData(env.key, { ...env.projection, unreadCountsByPublicationId: { own: 9 } });
  await act(async () => { resolve({ counts: { subscribed: 210, own: 8 } }); });
  await waitFor(() => expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId?.subscribed).toBe(209));
  expect(env.fetch.mock.calls[1]?.[1]).toEqual(["all", "folder", "following", "subscribed"]);
  expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId?.own).toBe(9);
  expect(env.fetch).toHaveBeenCalledTimes(2);
});

it("bounds superseded retries without accepting their stale counts", async () => {
  const env = fixture();
  env.fetch.mockImplementation(async () => {
    recordReadEntryMutations(env.client, env.getOAuthSession(), ["article"]);
    return { counts: { subscribed: 210 } };
  });
  env.mount();
  await waitFor(() => expect(env.client.getQueryCache().find({ queryKey: ["recoverMissingUnreadCounts"], exact: false })?.state.status).toBe("error"), { timeout: 2000 });
  expect(env.fetch).toHaveBeenCalledTimes(3);
  expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId).toBeUndefined();
});

it("retries when a read gesture aborts the shared count transport", async () => {
  const env = fixture();
  let reject!: (error: unknown) => void;
  env.fetch.mockImplementationOnce(() => new Promise((_, no) => { reject = no; }))
    .mockResolvedValue({ counts: { subscribed: 209 }, accuracy: "exact" });
  env.mount();
  await waitFor(() => expect(env.fetch).toHaveBeenCalledTimes(1));
  recordReadEntryMutations(env.client, env.getOAuthSession(), ["article"]);
  await act(async () => { reject(new DOMException("Read state changed", "AbortError")); });
  await waitFor(() => expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId?.subscribed).toBe(209));
  expect(env.fetch).toHaveBeenCalledTimes(2);
});

for (const trigger of ["focus", "online"] as const) it(`allows a failed recovery to retry on ${trigger}`, async () => {
  const env = fixture();
  env.fetch.mockRejectedValueOnce(new Error("temporarily unavailable")).mockResolvedValue({ counts: { subscribed: 210 } });
  env.mount();
  await waitFor(() => expect(env.client.getQueryCache().find({ queryKey: ["recoverMissingUnreadCounts"], exact: false })?.state.status).toBe("error"));
  restores.push(() => { focusManager.setFocused(undefined); onlineManager.setOnline(true); });
  act(() => {
    if (trigger === "focus") { focusManager.setFocused(false); focusManager.setFocused(true); }
    else { onlineManager.setOnline(false); onlineManager.setOnline(true); }
  });
  await waitFor(() => expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId?.subscribed).toBe(210), { timeout: 3_000 });
  expect(env.fetch).toHaveBeenCalledTimes(2);
});

for (const supersede of ["read", "account", "cancel"] as const) it(`discards recovery after ${supersede} supersedes it`, async () => {
  const env = fixture();
  let resolve!: (value: AppView.AppViewUnreadCountsResponse) => void;
  env.fetch.mockImplementation(() => new Promise(yes => { resolve = yes; }));
  const hook = env.mount();
  await waitFor(() => expect(env.fetch).toHaveBeenCalledTimes(1));
  if (supersede === "read") recordReadEntryMutations(env.client, env.getOAuthSession(), ["article"]);
  if (supersede === "account") env.switchAccount();
  if (supersede === "cancel") hook.unmount();
  await act(async () => { resolve({ counts: { subscribed: 210 } }); });
  expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId).toBeUndefined();
});

it("retries after a timeout and applies multi-chunk RSS counts progressively", async () => {
  const env = fixture();
  const rssRows = Array.from({ length: 10 }, (_, index) => row(`rss:feed-${String(index).padStart(2, "0")}`));
  const projection: PublicationSidebarProjection = {
    ...env.projection,
    allPublicationRows: rssRows,
    myPublications: [],
    subscribedUnfoldered: rssRows,
    followingTabPublications: [],
    folderSections: [],
  };
  env.client.setQueryData(env.key, projection);
  let secondChunkAttempts = 0;
  env.fetch.mockImplementation(async (_oauth, ids) => {
    if (ids.includes("rss:feed-08")) {
      secondChunkAttempts += 1;
      if (secondChunkAttempts === 1) throw new DOMException("Timed out", "TimeoutError");
    }
    return { counts: Object.fromEntries(ids.map(id => [id, 3])), accuracy: "exact" };
  });
  const hook = env.mount(false);
  hook.rerender({ data: projection, enabled: true });
  // First chunk should land immediately while the second chunk retries.
  await waitFor(() => expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId?.["rss:feed-00"]).toBe(3));
  await waitFor(() => expect(env.client.getQueryData<PublicationSidebarProjection>(env.key)?.unreadCountsByPublicationId?.["rss:feed-09"]).toBe(3), { timeout: 5_000 });
  // Retry requested only the still-missing second chunk (feeds 08 and 09), not feeds 00-07 again.
  expect(env.fetch.mock.calls.map(call => call[1])).toEqual([
    rssRows.slice(0, 8).map(r => r.publicationId),
    rssRows.slice(8).map(r => r.publicationId),
    rssRows.slice(8).map(r => r.publicationId),
  ]);
}, 10_000);
