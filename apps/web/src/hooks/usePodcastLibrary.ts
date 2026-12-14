"use client";

import { latestPage, type ShowPage } from "@/lib/podcasts/latest";
import { useCallback, useMemo } from "react";
import { infiniteQueryOptions, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import {
  fetchShowEpisodes, PrivatePodcastFeedError, putPodcastSubscriptions, resolvePodcast, resolvePrivatePodcast,
} from "@/lib/podcasts/catalogClient";
import { rememberEpisodes } from "@/lib/podcasts/episodeCache";
import {
  deletePodcastSubscription, listPodcastProgress, listPodcastSubscriptions, savePodcastSubscription,
} from "@/lib/podcasts/spaceState";
import type { PodcastProgressRecord, PodcastShow, PodcastSubscription } from "@/lib/podcasts/types";

export const podcastSubscriptionsQueryKey = (did: string) => ["podcasts", did, "subscriptions"] as const;
export const podcastProgressQueryKey = (did: string) => ["podcasts", did, "progress"] as const;
export const podcastEpisodesQueryKey = (did: string, rkey: string) => ["podcasts", did, "episodes", rkey] as const;

/** A subscription with its catalog show once known. Private shows only ever exist in this browser. */
export type LibraryShow = { subscription: PodcastSubscription; show?: PodcastShow };

/**
 * The viewer's podcast library. Subscriptions are read from the personal
 * Space; public shows are kept fresh by the AppView and private feeds are
 * read per request without being stored.
 */
export function usePodcastLibrary() {
  const { session, getOAuthSession } = useAuth();
  const did = session?.did ?? "";
  const queryClient = useQueryClient();

  const subscriptions = useQuery({
    queryKey: podcastSubscriptionsQueryKey(did),
    enabled: !!did,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }): Promise<LibraryShow[]> => {
      const oauth = getOAuthSession();
      if (!oauth) throw new Error("Sign In To Use Podcasts.");
      const rows = await listPodcastSubscriptions(oauth);
      const publicRows = rows.filter(row => row.kind === "public" && row.showId);
      const catalog = publicRows.length ? await putPodcastSubscriptions(oauth, publicRows.map(row => row.showId!), signal) : { shows: [], missing: [] };
      const byId = new Map(catalog.shows.map(show => [show.id, show]));
      // A fresh catalog (or a new environment) may not know a show yet; resolve it from the stored feed.
      for (const id of catalog.missing.slice(0, 10)) {
        const row = publicRows.find(item => item.showId === id);
        if (!row) continue;
        try {
          const page = await resolvePodcast(oauth, row.feedUrl, signal);
          byId.set(id, page.show);
        } catch { /* the show stays listed from its Space record */ }
      }
      return rows.map(subscription => ({ subscription, show: subscription.showId ? byId.get(subscription.showId) : undefined }));
    },
  });

  const progress = useQuery({
    queryKey: podcastProgressQueryKey(did),
    enabled: !!did,
    staleTime: 60_000,
    queryFn: async () => {
      const oauth = getOAuthSession();
      if (!oauth) return new Map<string, PodcastProgressRecord>();
      const rows = await listPodcastProgress(oauth);
      return new Map(rows.map(row => [row.episodeId, row]));
    },
  });

  const refreshSubscriptions = useCallback(() => queryClient.invalidateQueries({ queryKey: podcastSubscriptionsQueryKey(did) }), [did, queryClient]);

  const subscribe = useMutation({
    mutationFn: async ({ url, asPrivate }: { url: string; asPrivate?: boolean }) => {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== did) throw new Error("Sign In To Add Podcasts.");
      const page = asPrivate ? await resolvePrivatePodcast(oauth, url) : await resolvePodcast(oauth, url);
      if (getOAuthSession() !== oauth) throw new Error("Your Account Changed. Try Again.");
      const subscription = await savePodcastSubscription(oauth, {
        ...(asPrivate ? { kind: "private", feedUrl: url } : {
          kind: "public", showId: page.show.id, feedUrl: page.show.feedUrl ?? page.show.sourceUri ?? url,
        }),
        title: page.show.title, ...(page.show.artworkUrl ? { artworkUrl: page.show.artworkUrl } : {}),
      });
      if (getOAuthSession() !== oauth) throw new Error("Your Account Changed. Check Your Library.");
      return { page, subscription };
    },
    onSuccess: async ({ page, subscription }) => {
      const key = podcastSubscriptionsQueryKey(did);
      const episodesKey = podcastEpisodesQueryKey(did, subscription.rkey);
      await Promise.all([queryClient.cancelQueries({ queryKey: key }), queryClient.cancelQueries({ queryKey: episodesKey })]);
      if (getOAuthSession()?.did !== did) return;
      // Resolve already returned the first page. Show it as soon as the Space
      // write succeeds, while the full library reconciles in the background.
      queryClient.setQueryData(episodesKey, { pages: [page], pageParams: [undefined] });
      queryClient.setQueryData<LibraryShow[]>(key, (rows = []) => [
        ...rows.filter(row => row.subscription.rkey !== subscription.rkey),
        { subscription, show: page.show },
      ]);
      if (subscription.kind === "private") rememberEpisodes(did, page.episodes, page.show.title);
      void refreshSubscriptions();
    },
  });

  const unsubscribe = useMutation({
    mutationFn: async (subscription: PodcastSubscription) => {
      const oauth = getOAuthSession();
      if (!oauth) throw new Error("Sign In To Manage Podcasts.");
      await deletePodcastSubscription(oauth, subscription.rkey);
    },
    onSuccess: () => void refreshSubscriptions(),
  });

  const shows = useMemo(() => subscriptions.data ?? [], [subscriptions.data]);
  return { did, shows, subscriptions, progress: progress.data ?? new Map<string, PodcastProgressRecord>(), subscribe, unsubscribe, refreshSubscriptions };
}

export { PrivatePodcastFeedError };

function showOptions(item: LibraryShow | null, auth: ReturnType<typeof useAuth>) {
  const { session, getOAuthSession } = auth;
  const did = session?.did ?? "";
  return infiniteQueryOptions({
    queryKey: podcastEpisodesQueryKey(did, item?.subscription.rkey ?? "none"),
    enabled: !!did && !!item,
    staleTime: 10 * 60_000,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: { cursor?: string }) => last.cursor,
    queryFn: async ({ pageParam, signal }): Promise<ShowPage> => {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== did || !item) throw new Error("Sign In To Load Episodes.");
      const { subscription } = item;
      if (subscription.kind === "private") {
        const page = await resolvePrivatePodcast(oauth, subscription.feedUrl, pageParam, signal);
        rememberEpisodes(did, page.episodes, page.show.title);
        return { episodes: page.episodes, cursor: page.cursor, show: page.show };
      }
      const page = await fetchShowEpisodes(oauth, item.show?.id ?? subscription.showId!, pageParam, signal);
      return page;
    },
  });
}

export function useShowEpisodes(item: LibraryShow | null) {
  return useInfiniteQuery(showOptions(item, useAuth()));
}

export function useLatestEpisodes(shows: LibraryShow[]) {
  const auth = useAuth();
  const client = useQueryClient();
  const did = auth.session?.did;
  const byKey = new Map(shows.map(item => [item.subscription.rkey, item]));
  const keys = [...byKey.keys()].sort();
  return useInfiniteQuery({
    queryKey: ["podcasts", did, "latest", keys],
    enabled: !!did && !!keys.length,
    staleTime: 5 * 60_000,
    initialPageParam: keys.map(key => ({ key })) as Parameters<typeof latestPage>[0],
    getNextPageParam: (last: Awaited<ReturnType<typeof latestPage>>) => last.next,
    queryFn: ({ pageParam, signal }) => latestPage(pageParam, async (key, cursor) => {
      const item = byKey.get(key)!;
      if (!cursor) {
        // Share the first page with the individual show and the subscribe dialog.
        const result = await client.fetchInfiniteQuery(showOptions(item, auth));
        return result.pages[0];
      }
      const oauth = auth.getOAuthSession();
      if (!oauth || oauth.did !== did) throw new Error("Sign In To Load Episodes.");
      const { subscription } = item;
      if (subscription.kind === "private") return resolvePrivatePodcast(oauth, subscription.feedUrl, cursor, signal);
      return fetchShowEpisodes(oauth, item.show?.id ?? subscription.showId!, cursor, signal);
    }, signal),
  });
}
