"use client";

import { latestPage, type LatestEntry, type ShowPage } from "@/lib/podcasts/latest";
import { useCallback, useMemo, useState } from "react";
import { infiniteQueryOptions, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import {
  fetchShowEpisodes, PodcastCatalogError, PrivatePodcastFeedError, resolvePodcast, resolvePrivatePodcast,
} from "@/lib/podcasts/catalogClient";
import { enrollLibrary } from "@/lib/podcasts/enrollLibrary";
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
    queryFn: async ({ signal }): Promise<LibraryShow[]> => {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== did) throw new Error("Sign In To Use Podcasts.");
      const rows = await listPodcastSubscriptions(oauth);
      signal.throwIfAborted();
      if (getOAuthSession() !== oauth) throw new Error("Your Account Changed. Try Again.");
      return rows.map(subscription => ({ subscription }));
    },
  });

  // Space records are sufficient to open the library. Catalog enrollment is
  // independent so an unavailable publisher never hides unrelated shows.
  const publicRows = useMemo(() => (subscriptions.data ?? [])
    .map(item => item.subscription).filter(row => row.kind === "public" && row.showId), [subscriptions.data]);
  const catalog = useQuery({
    queryKey: ["podcasts", did, "enroll", subscriptions.dataUpdatedAt, publicRows.map(row => row.showId)],
    enabled: !!did && !!publicRows.length && !subscriptions.isFetching,
    staleTime: 5 * 60_000,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== did) throw new Error("Sign In To Use Podcasts.");
      return enrollLibrary(queryClient, oauth, publicRows, signal, () =>
        getOAuthSession() === oauth && queryClient.getQueryData(podcastSubscriptionsQueryKey(did)) === subscriptions.data);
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

  const shows = useMemo(() => {
    const byId = new Map(catalog.data);
    return (subscriptions.data ?? []).map(item => {
      const show = item.subscription.kind === "public" && item.subscription.showId && byId.get(item.subscription.showId);
      return show ? { ...item, show } : item;
    });
  }, [subscriptions.data, catalog.data]);
  return { did, shows, subscriptions, catalog, progress: progress.data ?? new Map<string, PodcastProgressRecord>(), subscribe, unsubscribe, refreshSubscriptions };
}

export { PrivatePodcastFeedError };

// A preview cursor belongs to the publisher feed even if indexing finishes mid-page.
async function publicEpisodes(oauth: Parameters<typeof resolvePodcast>[0], item: LibraryShow, cursor: string | undefined, signal: AbortSignal) {
  const { feedUrl, showId } = item.subscription;
  if (cursor?.startsWith("rss:")) return resolvePodcast(oauth, feedUrl, signal, { cursor });
  try {
    return await fetchShowEpisodes(oauth, item.show?.id ?? showId!, cursor, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (cursor || !(error instanceof PodcastCatalogError) || error.status !== 404) throw error;
    return resolvePodcast(oauth, feedUrl, signal, /^https:\/\//i.test(feedUrl) ? {} : undefined);
  }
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
  const scope = JSON.stringify([did, keys]);
  const [preview, setPreview] = useState<{ scope: string; entries: LatestEntry[]; signal: AbortSignal }>();
  const query = useInfiniteQuery({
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
    }, signal, pageParam.some(source => source.page) ? undefined : entries => {
      setPreview({ scope, entries, signal });
    }),
  });
  const previewEntries = query.isLoading && preview?.scope === scope && !preview.signal.aborted ? preview.entries : [];
  return { ...query, previewEntries };
}
