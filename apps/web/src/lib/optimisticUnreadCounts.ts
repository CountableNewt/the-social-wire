import type { QueryClient } from "@tanstack/react-query";

import { applyUnreadCountsEvent } from "@/lib/bootstrapStreamState";
import { PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY } from "@/lib/sidebarQueryKeys";
import {
  normalizeAtRepoParam,
  type DiscoveredPublication,
} from "@/lib/atprotoClient";
import {
  unreadCountsMapFromProjection,
  type PublicationSidebarProjection,
  type SidebarPublicationRow,
} from "@/lib/publicationProjectionClient";
import {
  countUnreadCachedEntries,
  getCachedEntriesForPublication,
} from "@/lib/unreadCounts";

function clampUnreadCount(count: number): number {
  return Math.max(0, count);
}

function applyDeltaToCount(current: number | undefined, delta: number): number {
  return clampUnreadCount((current ?? 0) + delta);
}

function optimisticUnreadCountsGeneration(
  projection: PublicationSidebarProjection
): number {
  return Math.max(Date.now(), (projection.unreadCountsGeneration ?? 0) + 1);
}

export function countCachedUnreadForPublication(
  queryClient: QueryClient,
  viewerDid: string,
  publicationId: string,
  isEntryRead: (entryId: string) => boolean
): number {
  return countUnreadCachedEntries(
    getCachedEntriesForPublication(queryClient, viewerDid, publicationId),
    isEntryRead
  );
}

function publicationIdsMatch(a: string, b: string): boolean {
  return normalizeAtRepoParam(a) === normalizeAtRepoParam(b);
}

function patchSidebarRowUnreadCount(
  row: SidebarPublicationRow,
  normalizedPublicationId: string,
  delta: number
): SidebarPublicationRow {
  if (!publicationIdsMatch(row.publicationId, normalizedPublicationId)) {
    return row;
  }
  if (row.unreadCount == null && delta === 0) {
    return row;
  }
  return {
    ...row,
    unreadCount: applyDeltaToCount(row.unreadCount, delta),
  };
}

function patchProjectionPublicationRows(
  projection: PublicationSidebarProjection,
  normalizedPublicationId: string,
  delta: number
): Pick<
  PublicationSidebarProjection,
  | "allPublicationRows"
  | "subscribedUnfoldered"
  | "followingTabPublications"
  | "myPublications"
  | "folderSections"
> {
  const patchRows = (rows: SidebarPublicationRow[]) =>
    rows.map((row) =>
      patchSidebarRowUnreadCount(row, normalizedPublicationId, delta)
    );

  return {
    allPublicationRows: patchRows(projection.allPublicationRows ?? []),
    subscribedUnfoldered: patchRows(projection.subscribedUnfoldered ?? []),
    followingTabPublications: patchRows(
      projection.followingTabPublications ?? []
    ),
    myPublications: patchRows(projection.myPublications ?? []),
    folderSections: projection.folderSections?.map((section) => ({
      ...section,
      publications: patchRows(section.publications),
    })),
  };
}

export function applyPublicationUnreadCountDelta(
  queryClient: QueryClient,
  viewerDid: string,
  publicationId: string,
  delta: number
): void {
  if (!viewerDid || !publicationId || delta === 0) return;
  const normalizedPublicationId = normalizeAtRepoParam(publicationId);

  queryClient.setQueryData<PublicationSidebarProjection>(
    PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(viewerDid),
    (old) => {
      if (!old) return old;

      const unreadCountsByPublicationId = old.unreadCountsByPublicationId
        ? { ...old.unreadCountsByPublicationId }
        : undefined;

      if (unreadCountsByPublicationId) {
        const existingKey = Object.keys(unreadCountsByPublicationId).find(
          (key) => publicationIdsMatch(key, normalizedPublicationId)
        );
        const updated = applyDeltaToCount(
          existingKey
            ? unreadCountsByPublicationId[existingKey]
            : unreadCountsByPublicationId[normalizedPublicationId],
          delta
        );
        if (existingKey) delete unreadCountsByPublicationId[existingKey];
        if (updated === 0) {
          delete unreadCountsByPublicationId[normalizedPublicationId];
        } else {
          unreadCountsByPublicationId[normalizedPublicationId] = updated;
        }
      }

      return {
        ...old,
        ...patchProjectionPublicationRows(old, normalizedPublicationId, delta),
        unreadCountsByPublicationId,
        unreadCountsGeneration: optimisticUnreadCountsGeneration(old),
        unreadCountsAccuracy: "estimated",
        unreadCountsCountedAt: new Date().toISOString(),
      };
    }
  );
}

/** Carry settled gestures into the current sidebar baseline until AppView recounts.
 * Leave unknown totals unknown and never advance the server generation locally. */
export function applyConfirmedUnreadDeltas(
  client: QueryClient,
  viewer: string,
  transitions: readonly { publicationId: string; delta: number; startedAt: number }[],
) {
  if (!transitions.length) return;
  const key = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(viewer);
  client.setQueryData<PublicationSidebarProjection>(key, current => {
    if (!current) return;
    const counts = new Map<string, number>();
    for (const [id, count] of unreadCountsMapFromProjection(current)) {
      counts.set(normalizeAtRepoParam(id), count);
    }
    const next: Record<string, number> = {};
    for (const { publicationId, delta, startedAt } of transitions) {
      const count = next[publicationId] ?? counts.get(publicationId);
      if (count == null) continue;
      const freshness = current.unreadCountsFreshnessByPublicationId?.[publicationId];
      const countedAt = freshness?.countedAt ?? current.unreadCountsCountedAt;
      if (countedAt && Date.parse(countedAt) >= startedAt) continue;
      next[publicationId] = Math.max(0, count + delta);
    }
    return applyUnreadCountsEvent(current, next, { accuracy: "estimated" });
  });
}

/** Clears sidebar unread badges for publications (mark-all-read marks the full AppView scope). */
export function clearPublicationUnreadCounts(
  queryClient: QueryClient,
  viewerDid: string,
  publications: DiscoveredPublication[]
): void {
  if (!viewerDid || publications.length === 0) return;

  const projection = queryClient.getQueryData<PublicationSidebarProjection>(
    PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(viewerDid)
  );
  if (!projection) return;

  const countsMap = unreadCountsMapFromProjection(projection);
  for (const pub of publications) {
    const normalized = normalizeAtRepoParam(pub.publicationId);
    let current = 0;
    for (const [key, count] of countsMap) {
      if (publicationIdsMatch(key, normalized)) {
        current = count;
        break;
      }
    }
    if (current > 0) {
      applyPublicationUnreadCountDelta(
        queryClient,
        viewerDid,
        pub.publicationId,
        -current
      );
    }
  }
}

export function bulkReadDeltasForPublications(
  queryClient: QueryClient,
  viewerDid: string,
  publications: DiscoveredPublication[],
  isEntryRead: (entryId: string) => boolean
): Map<string, number> {
  const deltas = new Map<string, number>();
  for (const pub of publications) {
    const unread = countCachedUnreadForPublication(
      queryClient,
      viewerDid,
      pub.publicationId,
      isEntryRead
    );
    if (unread > 0) {
      deltas.set(pub.publicationId, -unread);
    }
  }
  return deltas;
}
