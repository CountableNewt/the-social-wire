"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ModerationOpts } from "@atproto/api";
import { useAuth } from "@/hooks/useAuth";
import { socialNotificationsQueryOptions } from "@/hooks/useSocialDiscovery";

/**
 * Warms the Notifications list in the background when the polled unread count changes,
 * so opening Notifications paints current rows instead of a skeleton.
 *
 * Reads moderation from the persisted Social catalog cache only; it never fetches the
 * catalog itself, and skips until a Social surface has loaded it once.
 */
export function usePrefetchSocialNotifications(unreadCount: number | undefined) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const queryClient = useQueryClient();
  const lastPrefetched = useRef<string | null>(null);
  const did = session?.did;

  useEffect(() => {
    if (!did || unreadCount === undefined || document.visibilityState !== "visible") return;
    const moderation = queryClient.getQueryData<{ moderation?: ModerationOpts }>(
      ["blueskySocial", did, "catalog", "cache-v1"],
    )?.moderation;
    if (moderation?.userDid !== did) return;
    const options = socialNotificationsQueryOptions({ did, oauthSessionReloadSeq, moderation, getOAuthSession });
    const cached = queryClient.getQueryData(options.queryKey);
    const marker = JSON.stringify([did, oauthSessionReloadSeq, unreadCount]);
    // Prefetch once per new count, or when the list has been evicted.
    if (cached && lastPrefetched.current === marker) return;
    lastPrefetched.current = marker;
    void queryClient.prefetchInfiniteQuery(options);
  }, [did, getOAuthSession, oauthSessionReloadSeq, queryClient, unreadCount]);
}
