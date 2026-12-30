"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { fetchWebTileDirectory } from "@/lib/webTileClient";

export function useWebTileDirectory(options: { q?: string; category?: string; limit?: number } = {}) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const q = options.q?.trim() ?? "";
  const category = options.category?.trim() ?? "";
  const limit = options.limit ?? 24;

  return useInfiniteQuery({
    queryKey: ["mediaMinisDirectory", session?.did, oauthSessionReloadSeq, q, category, limit],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => {
      const oauth = getOAuthSession();
      if (!oauth) throw new Error("Sign in to browse Minis.");
      return fetchWebTileDirectory(oauth, { q, category, cursor: pageParam, limit }, signal);
    },
    getNextPageParam: (lastPage) => lastPage.cursor || undefined,
    enabled: !!session,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}
