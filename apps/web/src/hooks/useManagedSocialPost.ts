"use client";

import { useCallback, useContext, useSyncExternalStore } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import type { AppBskyFeedDefs } from "@atproto/api";
import { managedSocialPost, socialPostManagementKey, type SocialPostOverride } from "@/lib/socialPostManagementCache";

const serverSnapshot = () => undefined;

/** Cards also render outside a query provider in static previews. */
export function useManagedSocialPost(post: AppBskyFeedDefs.PostView, viewerDid?: string) {
  const cache = useContext(QueryClientContext);
  const subscribe = useCallback((listener: () => void) => cache?.getQueryCache().subscribe(listener) ?? (() => {}), [cache]);
  const snapshot = useCallback(() => cache?.getQueryData<SocialPostOverride>(socialPostManagementKey(viewerDid ?? "", post.uri)), [cache, viewerDid, post.uri]);
  const change = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  return managedSocialPost(post, change);
}
