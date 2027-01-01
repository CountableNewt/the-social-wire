"use client";

import { useQuery } from "@tanstack/react-query";
import { loadUserCompanions, type UserCompanions } from "@/lib/companions";

export function userCompanionsQueryKey(did: string | null | undefined) {
  return ["userCompanions", did ?? "anonymous"] as const;
}

export function useUserCompanions(did: string | null | undefined, enabled: boolean) {
  return useQuery<UserCompanions>({
    queryKey: userCompanionsQueryKey(did),
    queryFn: ({ signal }) =>
      loadUserCompanions(did!, AbortSignal.any([signal, AbortSignal.timeout(10_000)])),
    enabled: Boolean(did) && enabled,
    staleTime: 1000 * 60 * 10,
    gcTime: 1000 * 60 * 30,
    retry: false,
  });
}
