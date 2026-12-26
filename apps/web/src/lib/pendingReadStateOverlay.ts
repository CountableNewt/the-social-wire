import type { EntriesPage } from "@/hooks/useEntries";
import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { normalizeAtRepoParam } from "@/lib/atprotoClient";
import { cancelViewerFeedRefreshes } from "@/lib/feedRefreshCoordinator";
import type { OutboxState } from "@samclemente/social-wire-read-state";

/** Local outbox order preserves user intent until its complete manifest is confirmed. */
export function pendingReadStateOverlay(snapshot: OutboxState | undefined, viewerDid?: string): ReadonlyMap<string, boolean> {
  const overlay = new Map<string, boolean>();
  if (!viewerDid || snapshot?.viewerDid !== viewerDid) return overlay;
  for (const entry of snapshot.entries) {
    // Boundary previews are validated by the server against the frozen selection.
    // Unknown entries keep their existing server state; clients never infer membership.
    const subjects = entry.intent.selection === "exact" ? entry.intent.subjectUris : entry.previewSubjectUris ?? [];
    for (const subject of subjects) overlay.set(subject, entry.intent.state === "read");
  }
  return overlay;
}

/** Normalized publication IDs covered by a pending bulk mark-all-read boundary. */
export function pendingReadBoundaryPublications(snapshot: OutboxState | undefined, viewerDid?: string): ReadonlySet<string> {
  const publications = new Set<string>();
  if (!viewerDid || snapshot?.viewerDid !== viewerDid) return publications;
  for (const entry of snapshot.entries) {
    if (entry.intent.selection !== "boundaries") continue;
    for (const boundary of entry.intent.boundaries) {
      if (boundary.scope.publicationId) {
        const id = normalizeAtRepoParam(boundary.scope.publicationId);
        if (entry.intent.state === "read") publications.add(id);
        else publications.delete(id);
      }
    }
  }
  return publications;
}

export function effectiveEntryReadState(entryId: string, serverIsRead: boolean | undefined,
  locallyRead: (entryId: string) => boolean, pending?: (entryId: string) => boolean | undefined): boolean {
  return pending?.(entryId) ?? (serverIsRead === true || locallyRead(entryId));
}

/** Inactive unread feeds opt out of mount refetch and must not survive confirmation. */
export async function invalidateConfirmedReadStateQueries(queryClient: QueryClient, viewerDid: string): Promise<void> {
  await cancelViewerFeedRefreshes(queryClient, viewerDid);
  const viewerFeed = ({ queryKey }: { queryKey: readonly unknown[] }) => queryKey[1] === viewerDid
    && ["entries", "aggregateEntries"].includes(String(queryKey[0]));
  queryClient.removeQueries({ type: "inactive", predicate: query => viewerFeed(query) && query.queryKey.at(-1) === "unread" });
  await queryClient.invalidateQueries({ predicate: query => viewerFeed(query)
    || (query.queryKey[0] === "publicationSidebarProjection" && query.queryKey.includes(viewerDid)) });
}

export const isViewerReadFeed = (key: readonly unknown[], viewer: string) =>
  key[1] === viewer && (key[0] === "entries" || key[0] === "aggregateEntries");

/** Patch only affected feeds so unrelated caches retain their freshness timestamps. */
export function patchReadFeedRows(client: QueryClient, viewer: string, states: ReadonlyMap<string, boolean>) {
  if (states.size === 0) return;
  client.setQueriesData<InfiniteData<EntriesPage>>({ predicate: query => isViewerReadFeed(query.queryKey, viewer) }, current => {
    if (!current) return undefined;
    let changed = false;
    const pages = current.pages.map(page => {
      let entries: EntriesPage["entries"] | undefined;
      page.entries.forEach((entry, index) => {
        const read = states.get(entry.entryId);
        if (read === undefined || read === entry.isRead) return;
        entries ??= page.entries.slice();
        entries[index] = { ...entry, isRead: read };
        changed = true;
      });
      return entries ? { ...page, entries } : page;
    });
    return changed ? { ...current, pages } : undefined;
  });
}
