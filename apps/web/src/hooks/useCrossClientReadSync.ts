"use client";

import { useSidebarBootstrap } from "@/contexts/PublicationSidebarContext";
import { useAuth } from "@/hooks/useAuth";
import { useVisibleFeedRefresh } from "@/hooks/useVisibleFeedRefresh";

/** Poll interval for sidebar unread baselines while the tab is visible. */
export const UNREAD_COUNTS_REFRESH_INTERVAL_MS = 60_000;

/**
 * Keep AppView unread baselines current while the tab is visible, and refresh them
 * immediately when the tab becomes visible or focused again.
 */
export function useCrossClientReadSync(enabled = true) {
  const { refreshUnreadCountsFromAppView } = useSidebarBootstrap();
  const { session, oauthSessionReloadSeq } = useAuth();

  useVisibleFeedRefresh(
    enabled && session ? JSON.stringify([session.did, oauthSessionReloadSeq]) : null,
    () => refreshUnreadCountsFromAppView(),
    UNREAD_COUNTS_REFRESH_INTERVAL_MS,
  );
}
