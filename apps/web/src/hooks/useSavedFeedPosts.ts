"use client";

import { useAuth } from "./useAuth";
import { useTerminologyCache } from "./useTerminologyCache";

export function useSavedFeedPosts() {
  const { session } = useAuth();
  const { savedFeedPosts, setSavedFeedPosts, pendingFeedPosts } = useTerminologyCache(session?.did);
  return { savedFeedPosts, setSavedFeedPosts, pending: pendingFeedPosts !== undefined };
}
