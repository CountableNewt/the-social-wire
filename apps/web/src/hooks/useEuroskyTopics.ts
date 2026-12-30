"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { ModerationOpts } from "@atproto/api";
import { useSocialWorkspaceSession } from "@/hooks/useSocialWorkspace";
import {
  EUROSKY_TOPIC_SUGGESTION_LIMIT,
  getEuroskyTopic,
  getEuroskyTopicOfFeed,
  getEuroskyTopicPostsPage,
  getEuroskyTopicTrends,
  isFeedGeneratorUri,
  searchEuroskyTopicQuery,
  searchEuroskyTopics,
} from "@/lib/euroskyTopics/topicsClient";
import { euroskyTopicKey } from "@/lib/euroskyTopics/topicTag";
import { socialModerationScope } from "@/lib/socialQueryScope";

export function useEuroskyTopicTrends(enabled: boolean, limit = 10) {
  return useQuery({
    queryKey: ["euroskyTopics", "trends", limit],
    enabled,
    queryFn: ({ signal }) => getEuroskyTopicTrends({ limit, signal }),
    staleTime: 60_000,
    retry: false,
  });
}

export function useEuroskyTopicSearch(query: string, enabled: boolean, limit = EUROSKY_TOPIC_SUGGESTION_LIMIT) {
  const q = searchEuroskyTopicQuery(query);
  return useQuery({
    queryKey: ["euroskyTopics", "search", q ?? "", limit],
    enabled: enabled && !!q,
    queryFn: ({ signal }) => searchEuroskyTopics(q!, limit, signal),
    staleTime: 30_000,
    retry: false,
  });
}

export function useEuroskyTopic(topic: string | undefined, enabled = true) {
  const key = topic ? euroskyTopicKey(topic) : "";
  return useQuery({
    queryKey: ["euroskyTopics", "topic", key],
    enabled: enabled && !!key,
    queryFn: ({ signal }) => getEuroskyTopic(topic!, signal),
    staleTime: 60_000,
    retry: false,
  });
}

export function useEuroskyTopicOfFeed(feedUri: string | undefined, enabled = true) {
  const valid = isFeedGeneratorUri(feedUri);
  return useQuery({
    queryKey: ["euroskyTopics", "feed", feedUri ?? ""],
    enabled: enabled && valid,
    queryFn: ({ signal }) => getEuroskyTopicOfFeed(feedUri!, signal),
    staleTime: 60_000,
    retry: false,
  });
}

export function useEuroskyTopicPosts(topic: string | undefined, moderation: ModerationOpts | undefined) {
  const { did, sequence, requireSession } = useSocialWorkspaceSession();
  const key = topic ? euroskyTopicKey(topic) : "";
  return useInfiniteQuery({
    queryKey: ["blueskySocial", did, "euroskyTopicPosts", key, sequence, moderation ? socialModerationScope(moderation) : ""],
    enabled: !!did && !!key && moderation?.userDid === did,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => {
      if (!moderation || moderation.userDid !== did) {
        throw new Error("Your account changed. Please reload this page.");
      }
      return getEuroskyTopicPostsPage({
        session: requireSession(),
        moderation,
        topic: topic!,
        cursor: pageParam,
        signal,
      });
    },
    getNextPageParam: page => page.cursor,
    staleTime: 15_000,
    retry: false,
  });
}
