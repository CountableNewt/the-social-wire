"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useSocialWorkspaceSession } from "@/hooks/useSocialWorkspace";
import { getModeratedAccounts, type ModeratedAccountList } from "@/lib/socialAccountModerationClient";

export function useModeratedAccounts(list: ModeratedAccountList) {
  const { did, sequence, requireSession } = useSocialWorkspaceSession();
  return useInfiniteQuery({
    queryKey: ["blueskySocial", did, "moderatedAccounts", list, sequence],
    enabled: !!did,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => getModeratedAccounts(requireSession(), list, pageParam, signal),
    getNextPageParam: (page, _pages, _param, params) => page.cursor && !params.includes(page.cursor) ? page.cursor : undefined,
    retry: false,
  });
}
