"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import type { ModerationOpts } from "@atproto/api";
import { useEffect, useMemo } from "react";
import type { SocialActorScope } from "@/contexts/SocialHomeAccountContext";
import { useAuth } from "@/hooks/useAuth";
import { getBlueskySocialPage, type SocialFeed } from "@/lib/blueskySocialClient";
import { socialLabelerDids } from "@/lib/socialQueryScope";

type Source = { uri: string; cursor?: string };

/** Keep optional generator requests independent of Following's cursor and loading state. */
export function useSavedFeedCandidates(
  feeds: SocialFeed[] | undefined,
  moderation: ModerationOpts | undefined,
  pageCount: number,
  actor?: SocialActorScope,
) {
  const { getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const sources = useMemo(() => feeds?.filter(feed => feed.kind === "feed") ?? [], [feeds]);
  const enabled = !!moderation && pageCount > 0 && sources.length > 0;
  const scope = actor?.isDelegated
    ? ["brandAccounts", actor.ownerDid, actor.actorDid, actor.sessionGeneration]
    : ["blueskySocial", moderation?.userDid, "timeline", "mix-v1", oauthSessionReloadSeq];
  const query = useInfiniteQuery({
    queryKey: [...scope, "savedFeedCandidates", sources.map(feed => feed.uri), socialLabelerDids(moderation)],
    enabled,
    initialPageParam: sources.map(({ uri }): Source => ({ uri })),
    queryFn: async ({ pageParam, signal }) => {
      const session = actor?.isDelegated ? actor.getOAuthSession() : getOAuthSession();
      if (!session || !moderation || session.did !== moderation.userDid) throw new Error("Account changed");
      actor?.assertCurrentActor?.();
      // Rotate through saved generators, retiring failed or exhausted sources.
      const batch = pageParam.slice(0, 2);
      const limit = batch.length === 1 ? 10 : 5;
      const results = await Promise.allSettled(batch.map(({ uri, cursor }) =>
        getBlueskySocialPage({ session, moderation, signal, cursor, limit, feed: sources.find(feed => feed.uri === uri)! })
      ));
      signal.throwIfAborted();
      actor?.assertCurrentActor?.();
      const next = pageParam.slice(batch.length);
      const feed = [];
      for (let index = 0; index < limit; index++) {
        for (const [i, result] of results.entries()) {
          const item = result.status === "fulfilled" && result.value.feed[index];
          if (item) feed.push({ ...item, sourceUri: batch[i].uri });
        }
      }
      results.forEach((result, i) => {
        const cursor = result.status === "fulfilled" && result.value.cursor;
        if (cursor && cursor !== batch[i].cursor) next.push({ uri: batch[i].uri, cursor });
      });
      return { feed, next };
    },
    getNextPageParam: last => last.next.length ? last.next : undefined,
    retry: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const { fetchNextPage, hasNextPage, isFetching, isError, data } = query;
  useEffect(() => {
    if (enabled && hasNextPage && !isFetching && !isError && (data?.pages.length ?? 0) < pageCount) {
      void fetchNextPage();
    }
  }, [enabled, hasNextPage, isFetching, isError, data, pageCount, fetchNextPage]);
  const items = useMemo(() => {
    if (!enabled || !data) return [];
    const byUri = new Map(sources.map(source => [source.uri, source]));
    return data.pages.slice(0, pageCount).flatMap(page => page.feed.map(({ sourceUri, ...item }) => ({
      ...item, sourceFeed: byUri.get(sourceUri),
    })));
  }, [enabled, data, sources, pageCount]);
  return { items, refresh: enabled ? query.refetch : undefined };
}
