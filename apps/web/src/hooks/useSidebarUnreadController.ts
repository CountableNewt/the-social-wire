"use client";

import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useEntriesCacheEpoch } from "@/hooks/useEntriesCacheEpoch";
import type { DiscoveredPublication } from "@/lib/atprotoClient";
import {
  sidebarPublicationUnreadCounts,
  completeUnreadTotalForPublications,
} from "@/lib/unreadCounts";

export type SidebarUnreadControllerOptions = {
  publications: DiscoveredPublication[];
  unreadCountsByPublicationId: Map<string, number> | undefined;
  isEntryRead?: (entryId: string) => boolean;
  pendingEntryReadState?: (entryId: string) => boolean | undefined;
  pendingReadPublications?: ReadonlySet<string>;
  entryReadAt?: (entryId: string) => string | undefined;
  /** When each publication's server count was taken. */
  unreadCountedAt?: (publicationId: string) => string | undefined;
  /** From {@link useReadState}; bumps when local read map changes. */
  readEpoch?: number;
  viewerDid?: string;
};

/**
 * Per-publication unread counts merging AppView baseline with local read state
 * for cached feed rows. Subscribes to entries-cache updates via {@link useEntriesCacheEpoch}.
 */
export function useSidebarUnreadController(
  options: SidebarUnreadControllerOptions
): Map<string, number> {
  const { publications, unreadCountsByPublicationId, isEntryRead, pendingEntryReadState, pendingReadPublications, entryReadAt, unreadCountedAt,
    readEpoch, viewerDid } = options;
  const queryClient = useQueryClient();
  const entriesEpoch = useEntriesCacheEpoch(viewerDid);

  return useMemo(() => {
    void entriesEpoch;
    void readEpoch;
    return sidebarPublicationUnreadCounts(queryClient, publications, unreadCountsByPublicationId, viewerDid, isEntryRead,
      { pendingEntryReadState, pendingReadPublications, entryReadAt, unreadCountedAt });
    // entriesEpoch drives recomputation when prefetch/bootstrap fills entry cache
  }, [
    publications,
    unreadCountsByPublicationId,
    isEntryRead,
    pendingEntryReadState,
    pendingReadPublications,
    entryReadAt,
    unreadCountedAt,
    queryClient,
    entriesEpoch,
    readEpoch,
    viewerDid,
  ]);
}

/** Sum unread badges for a publication list (folder/section headers). */
export function useSidebarSectionUnreadSum(
  publications: DiscoveredPublication[],
  publicationUnreadCounts: Map<string, number>
): number | undefined {
  return useMemo(
    () => completeUnreadTotalForPublications(publications, publicationUnreadCounts),
    [publications, publicationUnreadCounts]
  );
}
