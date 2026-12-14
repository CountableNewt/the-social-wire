import { afterEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import * as Auth from "@/hooks/useAuth";
import { type LibraryShow, podcastEpisodesQueryKey, podcastProgressQueryKey, podcastSubscriptionsQueryKey, usePodcastLibrary, useShowEpisodes } from "@/hooks/usePodcastLibrary";
import * as Catalog from "@/lib/podcasts/catalogClient";
import * as Space from "@/lib/podcasts/spaceState";

const did = "did:plc:viewer";
const url = "https://feeds.example/radio";
const show = { id: "radio", sourceKind: "rss" as const, title: "Radio", hosts: [] };
const page = { show, episodes: [], cursor: "next" };
const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).forEach(fn => fn()); });

function setup(cold = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0 } } });
  client.setQueryData(podcastProgressQueryKey(did), new Map());
  if (!cold) client.setQueryData(podcastSubscriptionsQueryKey(did), []);
  const session = { did };
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session, getOAuthSession: () => session } as unknown as ReturnType<typeof Auth.useAuth>);
  const resolve = spyOn(Catalog, "resolvePodcast").mockResolvedValue(page);
  const privateResolve = spyOn(Catalog, "resolvePrivatePodcast").mockResolvedValue(page);
  const fetch = spyOn(Catalog, "fetchShowEpisodes").mockResolvedValue({ episodes: [] });
  const save = spyOn(Space, "savePodcastSubscription").mockImplementation(async (_, input) => ({ ...input, $type: Space.PODCAST_SUBSCRIPTION, createdAt: "now", rkey: "key" }));
  const list = spyOn(Space, "listPodcastSubscriptions").mockImplementation(() => new Promise(() => {}));
  const saved = { $type: Space.PODCAST_SUBSCRIPTION, title: show.title, feedUrl: url, createdAt: "now" } as const;
  if (cold) list.mockResolvedValue([
    { ...saved, kind: "public", rkey: "public", showId: show.id },
    { ...saved, kind: "private", rkey: "private", feedUrl: "https://feeds.example/private" },
  ]);
  for (const spy of [auth, resolve, privateResolve, fetch, save, list]) restores.push(() => spy.mockRestore());
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(usePodcastLibrary, { wrapper });
  return { result, client, wrapper, save, list, fetch, resolve, privateResolve };
}

it("saves public RSS before indexing and follows publisher cursors", async () => {
  const env = setup();
  env.resolve.mockResolvedValueOnce({ ...page, cursor: "rss:episode:1" });
  const saved = await act(() => env.result.current.subscribe.mutateAsync({ url }));
  expect(env.resolve.mock.calls[0]?.[3]).toEqual({});
  expect(saved.subscription.kind).toBe("public");
  const episodes = renderHook(() => useShowEpisodes({ subscription: saved.subscription, show }), { wrapper: env.wrapper });
  await act(async () => { await episodes.result.current.fetchNextPage(); });
  expect(env.resolve.mock.calls[1]?.[3]).toEqual({ cursor: "rss:episode:1" });
  expect(env.fetch).not.toHaveBeenCalled();
});

for (const asPrivate of [false, true]) {
  it("opens the saved " + (asPrivate ? "private" : "public") + " show before library refresh without refetching episodes", async () => {
    const env = setup();
    const add = () => env.result.current.subscribe.mutateAsync({ url, asPrivate });
    const saved = await act(add);
    expect(env.list).toHaveBeenCalled();
    expect(env.client.getQueryData<LibraryShow[]>(podcastSubscriptionsQueryKey(did))).toEqual([{ subscription: saved.subscription, show }]);
    const episodes = renderHook(() => useShowEpisodes({ subscription: saved.subscription, show }), { wrapper: env.wrapper });
    expect(episodes.result.current.hasNextPage).toBe(true);
    expect(env.fetch).not.toHaveBeenCalled();
    expect(env.privateResolve).toHaveBeenCalledTimes(asPrivate ? 1 : 0);
    await act(add);
    expect(env.client.getQueryData<LibraryShow[]>(podcastSubscriptionsQueryKey(did))).toHaveLength(1);
  });
}

it("does not display a subscription when its Space write fails", async () => {
  const env = setup();
  env.save.mockRejectedValueOnce(new Error("offline"));
  await expect(env.result.current.subscribe.mutateAsync({ url })).rejects.toThrow("offline");
  expect(env.client.getQueryData<LibraryShow[]>(podcastSubscriptionsQueryKey(did))).toEqual([]);
  expect(env.client.getQueryData(podcastEpisodesQueryKey(did, "key"))).toBeUndefined();
});

it("keeps saved public and private subscriptions usable on a catalog timeout until manual retry", async () => {
  const put = spyOn(Catalog, "putPodcastSubscriptions").mockRejectedValueOnce(new Error("timeout")).mockResolvedValue({ shows: [show], missing: [] });
  restores.push(() => put.mockRestore());
  const { result, list } = setup(true);
  await waitFor(() => expect(result.current.subscriptions.isRefetchError).toBe(true));
  expect(result.current.shows.map(item => item.subscription.rkey)).toEqual(["public", "private"]);
  expect(result.current.subscriptions.error?.message).toContain("saved subscriptions");
  expect(put).toHaveBeenCalledTimes(1);
  expect(put.mock.calls[0]?.[1]).toEqual([show.id]);
  expect(list).toHaveBeenCalledTimes(1);
  await act(async () => { await result.current.subscriptions.refetch(); });
  await waitFor(() => expect(result.current.subscriptions.error).toBeNull());
  expect(result.current.shows[0]?.show).toEqual(show);
  expect(put).toHaveBeenCalledTimes(2);
});

it("enrolls newly indexed public shows after the initial snapshot", async () => {
  const put = spyOn(Catalog, "putPodcastSubscriptions").mockResolvedValueOnce({ shows: [], missing: [show.id] }).mockResolvedValue({ shows: [show], missing: [] });
  restores.push(() => put.mockRestore());
  const { result, resolve } = setup(true);
  await waitFor(() => expect(result.current.subscriptions.isSuccess).toBe(true));
  expect(resolve.mock.calls[0]?.[3]).toBeUndefined();
  expect(put).toHaveBeenCalledTimes(2);
  expect(put.mock.calls[1]?.[1]).toEqual([show.id]);
});
