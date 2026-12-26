"use client";

import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { acquireBulkRead, bulkReadPending, cancelViewerFeedRefreshes, readEntryMutationRevision, readFeedRefreshRevision, recordReadEntryMutations, releaseBulkRead, subscribeBulkReadPending } from "@/lib/feedRefreshCoordinator";
import { pdsReadStateEnabled } from "@/lib/pdsReadStateRuntime";
import { useAuth } from "@/hooks/useAuth";
import { useReadRoute } from "@/contexts/ReadRouteContext";
import {
  markAllReadOnGateway,
  markAllUnreadOnGateway,
  ReadHistoryNotReadyError,
  type GatewayMarkAllReadScope,
  type PublicationSidebarProjection,
} from "@/lib/publicationProjectionClient";
import { distinctCachedEntryIdsForPublications } from "@/lib/unreadCounts";
import { PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY } from "@/lib/sidebarQueryKeys";
import { applyUnreadCountsEvent } from "@/lib/bootstrapStreamState";
import { invalidateConfirmedReadStateQueries, patchReadFeedRows } from "@/lib/pendingReadStateOverlay";
import { normalizeAtRepoParam, type DiscoveredPublication } from "@/lib/atprotoClient";

function bulkFailureMessage(error: unknown, state: "read" | "unread") {
  if (error instanceof ReadHistoryNotReadyError) return "Wait for read history to finish syncing, then try again.";
  if (error instanceof Error && "status" in error) {
    if (error.status === 413) return "This selection is too large. Choose a smaller folder or publication.";
    if (error.status === 429) return "Too many requests. Wait before trying again.";
  }
  return `Stories could not be marked as ${state}. Please try again.`;
}

export function useCachedBulkReadActions(
  publications: DiscoveredPublication[],
  options?: { gatewayScopes?: GatewayMarkAllReadScope[] }
) {
  const queryClient = useQueryClient();
  const { session, getOAuthSession } = useAuth();
  const viewerDid = session?.did;
  const { markEntriesRead, markEntriesUnread } = useReadRoute();
  const oauthSession = getOAuthSession();
  const isMarkingRead = useSyncExternalStore(
    useCallback(listener => subscribeBulkReadPending(queryClient, listener), [queryClient]),
    useCallback(() => bulkReadPending(queryClient, oauthSession), [queryClient, oauthSession]),
    () => false,
  );
  const [error, setError] = useState<string | null>(null);
  const owner = useRef<object | null>(null);
  useLayoutEffect(() => {
    const scope = {};
    owner.current = scope;
    return () => { if (owner.current === scope) owner.current = null; };
  }, [viewerDid, oauthSession]);

  const bulkDisabled = isMarkingRead || (publications.length === 0 && (options?.gatewayScopes?.length ?? 0) === 0);

  const applyBulkState = useCallback(async (state: "read" | "unread"): Promise<boolean> => {
    const oauth = getOAuthSession();
    if (!oauth || !viewerDid || oauth.did !== viewerDid) {
      setError(`Sign in again to mark this feed as ${state}.`);
      return false;
    }
    const scopes = options?.gatewayScopes ?? publications.map((publication) => ({
      kind: "publication" as const,
      publicationId: publication.publicationId,
    }));
    if (scopes.length === 0) return false;
    const selectedEntryIds = distinctCachedEntryIdsForPublications(queryClient, viewerDid, publications);
    const preparing = state === "read"
      ? new Set(publications.map(pub => normalizeAtRepoParam(pub.publicationId)))
      : undefined;
    const operation = acquireBulkRead(queryClient, oauth, preparing);
    if (!operation) return false;
    const scopeOwner = owner.current;
    const sameSession = () => owner.current === scopeOwner && scopeOwner !== null && getOAuthSession() === oauth;
    const revision = recordReadEntryMutations(queryClient, oauth, selectedEntryIds);
    const stillOwnsEntry = (entryId: string) => readEntryMutationRevision(queryClient, oauth, entryId) <= revision;
    const countsAreCurrent = () => readFeedRefreshRevision(queryClient, oauth) === revision;
    setError(null);
    try {
      if (state === "unread") {
        // A section can span thousands of publications. Prepare one selection
        // and enqueue one journal action regardless of the number of cached rows.
        const publicationIds = [...new Set(scopes.flatMap(scope =>
          scope.kind === "publication" ? [scope.publicationId] : []))];
        if (scopes.length > 1 && scopes.some(scope => scope.kind !== "publication")) {
          setError("Choose one feed at a time to mark stories as unread.");
          return false;
        }
        const result = await markAllUnreadOnGateway(oauth,
          scopes.length === 1 ? scopes[0] : { kind: "publications", publicationIds },
          selectedEntryIds.slice(0, 1000));
        if (!sameSession()) return false;
        const validated = new Set(result.validatedEntryIds);
        const owned = selectedEntryIds.filter(id => validated.has(id) && stillOwnsEntry(id));
        if (owned.length) markEntriesUnread(owned, { syncToAppView: false });
        // The confirmed projection supplies the full count, including uncached
        // stories. Never derive an authoritative count from a bounded preview.
        return true;
      }
      // Settle every scope before allowing a retry; a rejected Promise.all can
      // otherwise leave old mutations running behind the next attempt.
      const results = await Promise.allSettled(scopes.map((scope) => pdsReadStateEnabled()
        ? markAllReadOnGateway(oauth, scope, selectedEntryIds.slice(0, 1000))
        : markAllReadOnGateway(oauth, scope)));
      if (!sameSession()) return false;
      const confirmations = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
      const failed = results.some(result => result.status === "rejected");
      // Do not roll back server mutations with per-entry unread writes or restore
      // old query snapshots over articles fetched while the request was running.
      if (failed) {
        void invalidateConfirmedReadStateQueries(queryClient, viewerDid).catch(() => undefined);
        setError("Some stories could not be marked as read. Please try again.");
        return false;
      }
      if (confirmations.some(confirmation => confirmation.pendingSync)) {
        const pendingReplaceIds = [...new Set([
          ...publications.map(publication => publication.publicationId),
          ...confirmations.flatMap(confirmation => (confirmation.boundaries ?? []).map(boundary => boundary.publicationId)),
        ])];
        const pendingConfirmedAt = confirmations.map(confirmation => confirmation.confirmedAt).filter(Boolean).sort().at(-1);
        if (countsAreCurrent() && pendingReplaceIds.length > 0) {
          queryClient.setQueryData<PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(viewerDid), current => current
            ? applyUnreadCountsEvent(current, {}, { replacePublicationIds: pendingReplaceIds, accuracy: "estimated", countedAt: pendingConfirmedAt })
            : current);
        }
        void cancelViewerFeedRefreshes(queryClient, viewerDid).catch(() => undefined);
        // Keep durable, server-selected rows read when the outbox clears before refetch.
        const validated = new Set(confirmations.flatMap(result => result.validatedEntryIds ?? []));
        patchReadFeedRows(queryClient, viewerDid, new Map(selectedEntryIds
          .filter(id => validated.has(id) && stillOwnsEntry(id))
          .map(id => [id, true])));
        return true;
      }

      const ownedEntryIds = selectedEntryIds.filter(stillOwnsEntry);
      markEntriesRead(ownedEntryIds, { publications: countsAreCurrent() ? publications : undefined, syncToAppView: false });
      patchReadFeedRows(queryClient, viewerDid, new Map(ownedEntryIds.map(id => [id, true])));

      const confirmedCounts = Object.assign({}, ...confirmations.map(confirmation => confirmation.unreadCounts ?? {})) as Record<string, number>;
      const replacePublicationIds = [...new Set([
        ...publications.map(publication => publication.publicationId),
        ...confirmations.flatMap(confirmation => (confirmation.boundaries ?? []).map(boundary => boundary.publicationId)),
        ...Object.keys(confirmedCounts),
      ])];
      const confirmedAt = confirmations.map(confirmation => confirmation.confirmedAt).filter(Boolean).sort().at(-1);
      if (countsAreCurrent()) queryClient.setQueryData<PublicationSidebarProjection>(PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(viewerDid), current => current
        ? applyUnreadCountsEvent(current, confirmedCounts, { replacePublicationIds, accuracy: "exact", countedAt: confirmedAt })
        : current);
      // Newly fetched rows need authoritative read state, including All feeds.
      // The server freezes membership using created_at, which publishedAt cannot
      // reconstruct; never mark every row arriving mid-flight locally read.
      void invalidateConfirmedReadStateQueries(queryClient, viewerDid).catch(() => undefined);
      return true;
    } catch (error) {
      if (sameSession()) setError(bulkFailureMessage(error, state));
      return false;
    } finally {
      releaseBulkRead(queryClient, oauth, operation);
    }
  }, [markEntriesRead, markEntriesUnread, publications, getOAuthSession, options?.gatewayScopes, queryClient, viewerDid]);

  const applyMarkAllRead = useCallback(() => applyBulkState("read"), [applyBulkState]);
  const applyMarkAllUnread = useCallback(() => applyBulkState("unread"), [applyBulkState]);

  return { bulkDisabled, isMarkingRead, error, applyMarkAllRead, applyMarkAllUnread };
}
