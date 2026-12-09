"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useAuth } from "@/hooks/useAuth";
import { normalizeAtRepoParam } from "@/lib/atprotoClient";
import { awaitWithAbort } from "@/lib/awaitWithAbort";
import { applyUnreadCountsEvent } from "@/lib/bootstrapStreamState";
import { readFeedRefreshRevision } from "@/lib/feedRefreshCoordinator";
import { sidebarPublicationRows, type PublicationSidebarProjection } from "@/lib/publicationProjectionClient";
import { PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY } from "@/lib/sidebarQueryKeys";
import {
  AppViewRequestError,
  chunkUnreadCountPublicationIds,
  fetchAppViewUnreadCounts,
  type AppViewUnreadCountsResponse,
} from "@/lib/thinAppViewClient";

class SupersededUnreadRecovery extends Error {}

const TRANSIENT_RETRY_LIMIT = 4;
const RECOVERY_CHUNK_CONCURRENCY = 2;

function isTransientRecoveryFailure(error: unknown): boolean {
  if (error instanceof AppViewRequestError) {
    return [502, 503, 504].includes(error.status);
  }
  return error instanceof DOMException && error.name === "TimeoutError";
}

/** Missing evidence differs from an authoritative sparse zero-count snapshot. */
function missingPublicationIds(projection: PublicationSidebarProjection): string[] {
  const known = new Set<string>();
  for (const [id, count] of Object.entries(projection.unreadCountsByPublicationId ?? {})) {
    if (Number.isFinite(count) && count >= 0) known.add(normalizeAtRepoParam(id));
  }
  for (const [id, evidence] of Object.entries(projection.unreadCountsFreshnessByPublicationId ?? {})) {
    if (evidence.countedAt || evidence.accuracy || evidence.generation != null) known.add(normalizeAtRepoParam(id));
  }
  const rows = sidebarPublicationRows(projection);
  for (const row of rows) {
    if (row.unreadCount != null && Number.isFinite(row.unreadCount) && row.unreadCount >= 0) {
      known.add(normalizeAtRepoParam(row.publicationId));
    }
  }
  return [...new Set(rows.map(row => normalizeAtRepoParam(row.publicationId)))].filter(id => !known.has(id)).sort();
}

/** Recover full totals after bootstrap settles, independently of loaded article pages. */
export function useRecoverMissingUnreadCounts(projection: PublicationSidebarProjection | undefined, enabled: boolean): void {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const queryClient = useQueryClient();
  const viewer = session?.did;
  const currentProjection = projection?.viewerDid === viewer ? projection : undefined;
  const sourceKey = JSON.stringify(currentProjection
    ? [...new Set(sidebarPublicationRows(currentProjection).map(row => normalizeAtRepoParam(row.publicationId)))].sort()
    : []);
  const missing = currentProjection ? missingPublicationIds(currentProjection) : [];

  useQuery({
    queryKey: ["recoverMissingUnreadCounts", viewer, oauthSessionReloadSeq, sourceKey],
    enabled: enabled && Boolean(viewer) && missing.length > 0,
    staleTime: Infinity,
    retry: (attempt, error) => error instanceof SupersededUnreadRecovery
      ? attempt < 2
      : attempt < TRANSIENT_RETRY_LIMIT && isTransientRecoveryFailure(error),
    // Space authorization can fail for a whole burst of concurrent reads (bootstrap
    // prefetch). Back off past the burst instead of hiding totals for the visit.
    retryDelay: (attempt, error) => error instanceof SupersededUnreadRecovery ? 500 : Math.min(1_000 * 2 ** attempt, 8_000),
    retryOnMount: false,
    refetchOnMount: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    queryFn: async ({ signal }) => {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== viewer) return null;
      const current = queryClient.getQueryData<PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(oauth.did));
      const requestedIds = current?.viewerDid === oauth.did ? missingPublicationIds(current) : [];
      if (!requestedIds.length) return null;
      const revision = readFeedRefreshRevision(queryClient, oauth);
      const chunks = chunkUnreadCountPublicationIds(requestedIds);
      const applyChunk = (chunkIds: string[], snapshot: AppViewUnreadCountsResponse) => {
        const requested = new Set(chunkIds);
        const snapshotCounts = new Map(Object.entries(snapshot.counts).map(([id, count]) => [normalizeAtRepoParam(id), count]));
        queryClient.setQueryData<PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(oauth.did), current => {
          if (!current || current.viewerDid !== oauth.did || getOAuthSession() !== oauth
            || readFeedRefreshRevision(queryClient, oauth) !== revision) return current;
          // Bootstrap or a foreground refresh may have supplied totals while this
          // request was pending. Recovery only fills evidence that is still absent.
          const ids = missingPublicationIds(current).filter(id => requested.has(id));
          if (!ids.length) return current;
          const counts = Object.fromEntries(ids.flatMap(id => snapshotCounts.has(id) ? [[id, snapshotCounts.get(id)!]] : []));
          return applyUnreadCountsEvent(current, counts, { replacePublicationIds: ids,
            generation: snapshot.generation, accuracy: snapshot.accuracy, countedAt: snapshot.countedAt });
        });
      };

      const runChunk = async (chunkIds: string[]) => {
        signal.throwIfAborted();
        const lifetime = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
        let snapshot: AppViewUnreadCountsResponse;
        try {
          snapshot = await awaitWithAbort(fetchAppViewUnreadCounts(oauth, chunkIds, lifetime), lifetime);
        } catch (error) {
          // Read gestures also cancel the shared count transport. That cancellation
          // needs the same quiet retry as a stale response, unlike unmount/deadline.
          lifetime.throwIfAborted();
          if (getOAuthSession() === oauth && readFeedRefreshRevision(queryClient, oauth) !== revision) {
            throw new SupersededUnreadRecovery();
          }
          throw error;
        }
        lifetime.throwIfAborted();
        if (getOAuthSession() !== oauth) return;
        // A gesture retires this snapshot, but must not permanently mark missing
        // totals as recovered. Retry against the new revision after a quiet delay.
        if (readFeedRefreshRevision(queryClient, oauth) !== revision) throw new SupersededUnreadRecovery();
        applyChunk(chunkIds, snapshot);
      };

      if (chunks.length === 1) {
        await runChunk(chunks[0]!);
        return null;
      }

      let next = 0;
      let firstError: unknown;
      await Promise.all(
        Array.from({ length: Math.min(RECOVERY_CHUNK_CONCURRENCY, chunks.length) }, async () => {
          while (next < chunks.length) {
            if (signal.aborted || getOAuthSession() !== oauth) return;
            const chunkIds = chunks[next++]!;
            try {
              await runChunk(chunkIds);
            } catch (error) {
              if (signal.aborted) throw error;
              if (firstError === undefined || error instanceof SupersededUnreadRecovery) {
                firstError = error;
              }
            }
          }
        })
      );
      signal.throwIfAborted();
      if (firstError !== undefined) throw firstError;
      return null;
    },
  });
}
