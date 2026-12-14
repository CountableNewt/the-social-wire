import { afterEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";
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

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(podcastProgressQueryKey(did), new Map());
  client.setQueryData(podcastSubscriptionsQueryKey(did), []);
  const session = { did };
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session, getOAuthSession: () => session } as unknown as ReturnType<typeof Auth.useAuth>);
  const resolve = spyOn(Catalog, "resolvePodcast").mockResolvedValue(page);
  const privateResolve = spyOn(Catalog, "resolvePrivatePodcast").mockResolvedValue(page);
  const fetch = spyOn(Catalog, "fetchShowEpisodes").mockResolvedValue({ episodes: [] });
  const save = spyOn(Space, "savePodcastSubscription").mockImplementation(async (_, input) => ({ ...input, $type: Space.PODCAST_SUBSCRIPTION, createdAt: "now", rkey: "key" }));
  const list = spyOn(Space, "listPodcastSubscriptions").mockImplementation(() => new Promise(() => {}));
  for (const spy of [auth, resolve, privateResolve, fetch, save, list]) restores.push(() => spy.mockRestore());
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(usePodcastLibrary, { wrapper });
  return { result, client, wrapper, save, list, fetch, privateResolve };
}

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
