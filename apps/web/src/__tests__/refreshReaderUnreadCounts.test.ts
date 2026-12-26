import { afterEach, expect, it, spyOn } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as appview from "@/lib/thinAppViewClient";
import { recordReadEntryMutations } from "@/lib/feedRefreshCoordinator";
import { refreshReaderUnreadCounts } from "@/lib/refreshReaderUnreadCounts";
import { PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY } from "@/lib/sidebarQueryKeys";
import type { PublicationSidebarProjection } from "@/lib/publicationProjectionClient";

let restore: (() => void) | undefined;
afterEach(() => restore?.());
const projection = (viewerDid: string): PublicationSidebarProjection => ({ viewerDid, folders: [], publicationPrefs: [], allPublicationRows: [], myPublications: [], subscribedUnfoldered: [], followingTabPublications: [], enrollAuthorDids: [], refreshedAt: "", unreadCountsByPublicationId: { a: 9, b: 4, unrelated: 7 } });
it("refreshes scoped badges after ingestion and zeros omitted sparse counts", async () => {
  const client = new QueryClient();
  const key = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY("viewer");
  const other = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY("other");
  client.setQueryData(key, projection("viewer"));
  client.setQueryData(other, projection("other"));
  const fetch = spyOn(appview, "fetchAppViewUnreadCounts").mockResolvedValue({ counts: { a: 12 } });
  restore = () => fetch.mockRestore();
  await refreshReaderUnreadCounts({ queryClient: client, viewerDid: "viewer", oauthSession: {} as OAuthSession, publicationIds: ["a", "b", "a"], signal: new AbortController().signal });
  expect(fetch.mock.calls[0]?.[1]).toEqual(["a", "b"]);
  expect(client.getQueryData<PublicationSidebarProjection>(key)?.unreadCountsByPublicationId).toEqual({ a: 12, b: 0, unrelated: 7 });
  expect(client.getQueryData<PublicationSidebarProjection>(other)?.unreadCountsByPublicationId?.a).toBe(9);
  client.clear();
});
it("bounds count request sizes and does not apply a response after cancellation", async () => {
  const client = new QueryClient();
  const key = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY("viewer");
  client.setQueryData(key, projection("viewer"));
  const controller = new AbortController();
  const fetch = spyOn(appview, "fetchAppViewUnreadCounts").mockImplementation(async () => { controller.abort(); return { counts: { a: 99 } }; });
  restore = () => fetch.mockRestore();
  await expect(refreshReaderUnreadCounts({ queryClient: client, viewerDid: "viewer", oauthSession: {} as OAuthSession, publicationIds: Array.from({ length: 101 }, (_, i) => `${i}`), signal: controller.signal })).rejects.toThrow();
  expect(fetch.mock.calls[0]?.[1]).toHaveLength(50);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(client.getQueryData<PublicationSidebarProjection>(key)?.unreadCountsByPublicationId?.a).toBe(9);
  client.clear();
});

it("preserves badge optimism when a read gesture supersedes a pending count snapshot", async () => {
  const client = new QueryClient();
  const session = {} as OAuthSession;
  const key = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY("viewer");
  client.setQueryData(key, projection("viewer"));
  const fetch = spyOn(appview, "fetchAppViewUnreadCounts").mockImplementation(async () => {
    recordReadEntryMutations(client, session, ["article"]);
    client.setQueryData(key, { ...projection("viewer"), unreadCountsByPublicationId: { a: 0 } });
    return { counts: { a: 9 } };
  });
  restore = () => fetch.mockRestore();
  await refreshReaderUnreadCounts({ queryClient: client, viewerDid: "viewer", oauthSession: session, publicationIds: ["a"], signal: new AbortController().signal });
  expect(client.getQueryData<PublicationSidebarProjection>(key)?.unreadCountsByPublicationId).toEqual({ a: 0 });
  client.clear();
});


it("applies later count batches with older disjoint publication generations", async () => {
  const client = new QueryClient();
  const key = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY("viewer");
  client.setQueryData(key, projection("viewer"));
  const ids = Array.from({ length: 51 }, (_, i) => `publication-${i}`);
  const fetch = spyOn(appview, "fetchAppViewUnreadCounts")
    .mockResolvedValueOnce({ counts: { "publication-0": 3 }, generation: 200, accuracy: "exact" })
    .mockResolvedValueOnce({ counts: { "publication-50": 77 }, generation: 100, accuracy: "estimated" });
  restore = () => fetch.mockRestore();
  const accuracy = await refreshReaderUnreadCounts({ queryClient: client, viewerDid: "viewer", oauthSession: {} as OAuthSession, publicationIds: ids, signal: new AbortController().signal });
  expect(accuracy).toBe("estimated");
  const counts = client.getQueryData<PublicationSidebarProjection>(key)?.unreadCountsByPublicationId;
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(counts?.["publication-0"]).toBe(3);
  expect(counts?.["publication-49"]).toBe(0);
  expect(counts?.["publication-50"]).toBe(77);
  client.clear();
});

it("fetches two count batches concurrently and never publishes a partial total", async () => {
  const client = new QueryClient();
  const key = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY("viewer");
  client.setQueryData(key, projection("viewer"));
  let release!: () => void;
  let rejectSecond!: (error: Error) => void;
  const first = new Promise<appview.AppViewUnreadCountsResponse>(resolve => { release = () => resolve({ counts: { a: 88 } }); });
  const second = new Promise<appview.AppViewUnreadCountsResponse>((_, reject) => { rejectSecond = reject; });
  const fetch = spyOn(appview, "fetchAppViewUnreadCounts").mockImplementationOnce(() => first).mockImplementationOnce(() => second);
  restore = () => fetch.mockRestore();
  const task = refreshReaderUnreadCounts({ queryClient: client, viewerDid: "viewer", oauthSession: {} as OAuthSession, publicationIds: Array.from({ length: 51 }, (_, index) => String(index)), signal: new AbortController().signal });
  expect(fetch).toHaveBeenCalledTimes(2);
  const failed = task.catch(error => error);
  release();
  await Promise.resolve();
  expect(client.getQueryData<PublicationSidebarProjection>(key)?.unreadCountsByPublicationId?.a).toBe(9);
  rejectSecond(new Error("second batch failed"));
  expect(await failed).toMatchObject({ message: "second batch failed" });
  expect(client.getQueryData<PublicationSidebarProjection>(key)?.unreadCountsByPublicationId?.a).toBe(9);
  client.clear();
});

it("does not report a failed refresh when a read gesture retires the count transport", async () => {
  const client = new QueryClient();
  const session = {} as OAuthSession;
  const key = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY("viewer");
  client.setQueryData(key, projection("viewer"));
  const fetch = spyOn(appview, "fetchAppViewUnreadCounts").mockImplementation(async () => {
    recordReadEntryMutations(client, session, ["article"]);
    client.setQueryData(key, { ...projection("viewer"), unreadCountsByPublicationId: { a: 0 } });
    throw new DOMException("Read state changed", "AbortError");
  });
  restore = () => fetch.mockRestore();
  await refreshReaderUnreadCounts({ queryClient: client, viewerDid: "viewer", oauthSession: session, publicationIds: ["a"], signal: new AbortController().signal });
  expect(client.getQueryData<PublicationSidebarProjection>(key)?.unreadCountsByPublicationId).toEqual({ a: 0 });
  client.clear();
});
