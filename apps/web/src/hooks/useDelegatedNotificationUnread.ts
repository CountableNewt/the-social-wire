"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { queryOptions, useQueries, useQueryClient } from "@tanstack/react-query";
import { useBrandAccounts } from "@/hooks/useBrandAccounts";
import { restoreBrandAccount } from "@/lib/brandAccounts/brandAccountSessions";
import { includeBrandNotifications, onBrandNotificationPreferenceChanged } from "@/lib/brandAccounts/brandNotificationPreferences";
import { getSocialNotificationUnread } from "@/lib/blueskySocialDiscoveryClient";

/** Shared by the sidebar badge and the Notifications page so both show one delegated count. */
export function delegatedNotificationUnreadQueryOptions(ownerDid: string, brandDid: string, load?: (signal: AbortSignal) => Promise<number>) {
  return queryOptions({
    queryKey: ["brandAccounts", ownerDid, brandDid, "notificationUnread"] as const,
    queryFn: async ({ signal }) => load ? load(signal) : getSocialNotificationUnread(await restoreBrandAccount(ownerDid, brandDid), signal),
    staleTime: 15_000,
    retry: false,
  });
}

export function useIncludeBrandNotifications(ownerDid: string): boolean {
  return useSyncExternalStore(onBrandNotificationPreferenceChanged, () => !!ownerDid && includeBrandNotifications(ownerDid), () => false);
}

/**
 * Polls unread notifications for the included delegated accounts, like the personal badge,
 * and refreshes their notification lists when a count rises.
 */
export function useDelegatedNotificationUnread(ownerDid: string, refetchInterval?: number): number {
  const linked = useBrandAccounts(ownerDid);
  const included = useIncludeBrandNotifications(ownerDid);
  const brandDids = included ? linked : [];
  const queryClient = useQueryClient();
  const results = useQueries({
    queries: brandDids.map(brandDid => ({ ...delegatedNotificationUnreadQueryOptions(ownerDid, brandDid), refetchInterval })),
  });
  const counts = brandDids.map((brandDid, index) => {
    const result = results[index];
    return [brandDid, result && !result.isError ? result.data ?? null : null] as const;
  });
  const marker = JSON.stringify([ownerDid, counts]);
  const previous = useRef(new Map<string, number>());

  useEffect(() => {
    const [owner, current] = JSON.parse(marker) as [string, [string, number | null][]];
    const seen = previous.current;
    for (const [brandDid, count] of current) {
      if (count === null) continue;
      const key = `${owner}:${brandDid}`;
      const last = seen.get(key);
      seen.set(key, count);
      if (last === undefined || count <= last) continue;
      void queryClient.invalidateQueries({
        predicate: query => {
          const [scope, queryOwner, queryBrand, , kind] = query.queryKey;
          return scope === "brandAccounts" && queryOwner === owner && queryBrand === brandDid && kind === "notifications";
        },
      });
    }
  }, [marker, queryClient]);

  return counts.reduce((sum, [, count]) => sum + (count ?? 0), 0);
}
