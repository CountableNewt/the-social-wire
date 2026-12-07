"use client";

import { useCallback, useContext, useSyncExternalStore } from "react";
import { hashKey, QueryClientContext, type QueryCache } from "@tanstack/react-query";
import type { AppBskyFeedDefs } from "@atproto/api";
import { managedSocialPost, socialPostManagementKey, type SocialPostOverride } from "@/lib/socialPostManagementCache";

const serverSnapshot = () => undefined;

type Listener = () => void;
type PostListeners = Map<string, Set<Listener>>;
const subscriptions = new WeakMap<QueryCache, { posts: PostListeners; unsubscribe: Listener }>();

// Feed actions, bookmarks, and thread queries all share this cache. Route overlay
// events through one subscription so loading another page does not wake every card.
function subscribeToPost(cache: QueryCache, key: string, listener: Listener) {
  let subscription = subscriptions.get(cache);
  if (!subscription) {
    const posts: PostListeners = new Map();
    const unsubscribe = cache.subscribe(event => {
      if (event.type !== "added" && event.type !== "updated" && event.type !== "removed") return;
      if (event.query.queryKey[2] !== "postManagement") return;
      posts.get(hashKey(event.query.queryKey))?.forEach(notify => notify());
    });
    subscription = { posts, unsubscribe };
    subscriptions.set(cache, subscription);
  }
  const { posts, unsubscribe } = subscription;
  let listeners = posts.get(key);
  if (!listeners) { listeners = new Set(); posts.set(key, listeners); }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) posts.delete(key);
    if (!posts.size) {
      unsubscribe();
      subscriptions.delete(cache);
    }
  };
}

/** Cards also render outside a query provider in static previews. */
export function useManagedSocialPost(post: AppBskyFeedDefs.PostView, viewerDid?: string) {
  const cache = useContext(QueryClientContext);
  const key = hashKey(socialPostManagementKey(viewerDid ?? "", post.uri));
  const subscribe = useCallback((listener: Listener) => cache ? subscribeToPost(cache.getQueryCache(), key, listener) : () => {}, [cache, key]);
  const snapshot = useCallback(() => cache?.getQueryData<SocialPostOverride>(socialPostManagementKey(viewerDid ?? "", post.uri)), [cache, viewerDid, post.uri]);
  const change = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  return managedSocialPost(post, change);
}
