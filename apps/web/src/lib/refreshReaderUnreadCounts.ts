import type { OAuthSession } from "@atproto/oauth-client-browser";
import type { QueryClient } from "@tanstack/react-query";
import { readFeedRefreshRevision } from "@/lib/feedRefreshCoordinator";
import { applyUnreadCountsEvent } from "@/lib/bootstrapStreamState";
import { awaitWithAbort } from "@/lib/awaitWithAbort";
import type { PublicationSidebarProjection } from "@/lib/publicationProjectionClient";
import { PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY } from "@/lib/sidebarQueryKeys";
import { fetchAppViewUnreadCounts } from "@/lib/thinAppViewClient";

/** Ingestion changes badge totals after bootstrap's count snapshot has already arrived. */
export async function refreshReaderUnreadCounts(args: {
  queryClient: QueryClient;
  viewerDid: string;
  oauthSession: OAuthSession;
  publicationIds: string[];
  signal: AbortSignal;
  isCurrentSession?: () => boolean;
}): Promise<"estimated" | undefined> {
  const revision = readFeedRefreshRevision(args.queryClient, args.oauthSession);
  const ids = [...new Set(args.publicationIds)];
  if (!ids.length) return;
  const lifetime = new AbortController();
  const signal = AbortSignal.any([args.signal, lifetime.signal, AbortSignal.timeout(30_000)]);
  const batches = Array.from({ length: Math.ceil(ids.length / 50) }, (_, index) => ids.slice(index * 50, (index + 1) * 50));
  const snapshots: Awaited<ReturnType<typeof fetchAppViewUnreadCounts>>[] = new Array(batches.length);
  let next = 0;
  // Bound database pressure while avoiding a serial waterfall for large libraries.
  const workers = Array.from({ length: Math.min(2, batches.length) }, async () => {
    while (next < batches.length) {
      signal.throwIfAborted();
      const index = next++;
      snapshots[index] = await awaitWithAbort(fetchAppViewUnreadCounts(args.oauthSession, batches[index], signal), signal);
    }
  });
  try { await Promise.all(workers); } catch (error) {
    lifetime.abort();
    await Promise.allSettled(workers);
    args.signal.throwIfAborted();
    if (args.isCurrentSession && !args.isCurrentSession()) throw new DOMException("Account changed", "AbortError");
    // Read gestures intentionally retire shared count transports. Preserve the
    // newer optimistic counts without reporting the article refresh as failed.
    if (error instanceof DOMException && error.name === "AbortError"
      && readFeedRefreshRevision(args.queryClient, args.oauthSession) !== revision) return;
    throw error;
  }
  signal.throwIfAborted();
  if (args.isCurrentSession && !args.isCurrentSession()) throw new DOMException("Account changed", "AbortError");
  if (readFeedRefreshRevision(args.queryClient, args.oauthSession) !== revision) return;
  // Apply only complete results, retaining each batch's own generation evidence.
  args.queryClient.setQueryData<PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(args.viewerDid), current => {
    if (!current || current.viewerDid !== args.viewerDid) return current;
    return snapshots.reduce((projection, snapshot, index) => applyUnreadCountsEvent(projection, snapshot.counts, {
      replacePublicationIds: batches[index], generation: snapshot.generation,
      accuracy: snapshot.accuracy, countedAt: snapshot.countedAt,
    }), current);
  });
  return snapshots.some(snapshot => snapshot.accuracy === "estimated") ? "estimated" : undefined;
}
