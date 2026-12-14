"use client";

import { latestPage, type ShowPage } from "@/lib/podcasts/latest";
import { useCallback, useMemo } from "react";
import { infiniteQueryOptions, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import {
  fetchShowEpisodes, PrivatePodcastFeedError, putPodcastSubscriptions, resolvePodcast, resolvePrivatePodcast,
} from "@/lib/podcasts/catalogClient";
import { resolvePodcastSubscription } from "@/lib/podcasts/resolveSubscription";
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
    retry: false, // A retry would replay the catalog write. Offer a manual retry instead.
    queryFn: async ({ signal }): Promise<LibraryShow[]> => {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== did) throw new Error("Sign In To Use Podcasts.");
      const rows = await listPodcastSubscriptions(oauth);
      const publicRows = rows.filter(row => row.kind === "public" && row.showId);
      signal.throwIfAborted();
      if (!publicRows.length) return rows.map(subscription => ({ subscription }));
      let catalog: Awaited<ReturnType<typeof putPodcastSubscriptions>>;
      try {
        catalog = await putPodcastSubscriptions(oauth, publicRows.map(row => row.showId!), signal);
      } catch (error) {
        signal.throwIfAborted();
        if (getOAuthSession()?.did !== did) throw error;
        // Space owns membership. Keep its rows and known show details while
        // surfacing a refetch error so the library still offers Retry.
        queryClient.setQueryData<LibraryShow[]>(podcastSubscriptionsQueryKey(did), previous => {
          const known = new Map(previous?.map(item => [item.subscription.showId, item.show]));
          return rows.map(subscription => ({
            subscription,
            show: subscription.showId ? known.get(subscription.showId) : undefined,
          }));
        });
        throw new Error("Couldn’t refresh the podcast catalog. Showing your saved subscriptions.", { cause: error });
      }
      const byId = new Map(catalog.shows.map(show => [show.id, show]));
      // A fresh catalog (or a new environment) may not know a show yet; resolve it from the stored feed.
      let indexed = false;
      for (const id of catalog.missing.slice(0, 10)) {
        const row = publicRows.find(item => item.showId === id);
        if (!row) continue;
        try {
          const page = await resolvePodcast(oauth, row.feedUrl, signal);
          byId.set(id, page.show);
          indexed = true;
        } catch { signal.throwIfAborted(); /* Otherwise keep the saved Space row. */ }
      }
      // The first snapshot cannot enroll shows that were still missing.
      if (indexed && getOAuthSession() === oauth) {
        signal.throwIfAborted();
        try {
          await putPodcastSubscriptions(oauth, publicRows.map(row => byId.get(row.showId!)?.id ?? row.showId!), signal);
        } catch {
          signal.throwIfAborted(); // Keep the indexed shows. The next library refresh reconciles enrollment.
        }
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
      const { page, record } = await resolvePodcastSubscription(oauth, url, asPrivate);
      if (getOAuthSession() !== oauth) throw new Error("Your Account Changed. Try Again.");
      const subscription = await savePodcastSubscription(oauth, record);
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

// A preview cursor belongs to the publisher feed even if indexing finishes mid-page.
function publicEpisodes(oauth: Parameters<typeof resolvePodcast>[0], item: LibraryShow, cursor: string | undefined, signal: AbortSignal) {
  const { feedUrl, showId } = item.subscription;
  if (cursor?.startsWith("rss:") || (!cursor && !item.show && /^https:\/\//i.test(feedUrl))) {
    return resolvePodcast(oauth, feedUrl, signal, { cursor });
  }
  return fetchShowEpisodes(oauth, item.show?.id ?? showId!, cursor, signal);
}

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
      return publicEpisodes(oauth, item, pageParam, signal);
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
      return publicEpisodes(oauth, item, cursor, signal);
    }, signal),
  });
}
