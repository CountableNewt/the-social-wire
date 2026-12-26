import type { InfiniteData, QueryClient } from "@tanstack/react-query";

import { effectiveEntryReadState } from "@/lib/pendingReadStateOverlay";
import { ENTRIES_QUERY_KEY, type EntriesPage } from "@/hooks/useEntries";
import {
  normalizeAtRepoParam,
  type EntryListItem,
} from "@/lib/atprotoClient";

/**
 * Flattens paginated entry list cache into a single list (may contain duplicates
 * across pages if the cache merged oddly).
 */
export function flattenCachedInfiniteEntries(
  data: InfiniteData<EntriesPage> | undefined
): EntryListItem[] {
  if (!data?.pages?.length) return [];
  const out: EntryListItem[] = [];
  for (const page of data.pages) {
    out.push(...page.entries);
  }
  return out;
}

/**
 * Counts distinct entries that are not yet read. Duplicates by `entryId` are ignored.
 */
export function countUnreadCachedEntries(
  entries: EntryListItem[],
  isEntryRead: (entryId: string) => boolean,
  pendingEntryReadState?: (entryId: string) => boolean | undefined
): number {
  const seen = new Set<string>();
  let count = 0;
  for (const entry of entries) {
    if (seen.has(entry.entryId)) continue;
    seen.add(entry.entryId);
    const isRead = effectiveEntryReadState(entry.entryId, entry.isRead, isEntryRead, pendingEntryReadState);
    if (!isRead) count += 1;
  }
  return count;
}

/**
 * Counts net local read transitions against the cached server rows.
 * Pending intents remain optimistic until their complete manifest is confirmed.
 */
function cachedReadTransitions(
  entries: EntryListItem[],
  isEntryRead: (entryId: string) => boolean,
  pendingEntryReadState?: (entryId: string) => boolean | undefined,
  baseline?: { countedAt?: string; entryReadAt?: (entryId: string) => string | undefined }
) {
  let newlyUnread = 0;
  const countedAt = baseline?.countedAt ? Date.parse(baseline.countedAt) : NaN;
  const seen = new Set<string>();
  let count = 0;
  for (const entry of entries) {
    if (seen.has(entry.entryId)) continue;
    seen.add(entry.entryId);
    const pending = pendingEntryReadState?.(entry.entryId);
    // Pending reads may already have optimistically patched entry.isRead.
    // Acknowledged server reads are already excluded from the count baseline.
    if (pending === true) { count += 1; continue; }
    if (pending === false && entry.isRead === true) newlyUnread += 1;
    if (pending === false || entry.isRead === true || !isEntryRead(entry.entryId)) continue;
    // A read synced before the server counted is already in its baseline even when
    // this cached row predates it; subtracting it again makes the badge depend on
    // which rows happen to be cached.
    const readAt = baseline?.entryReadAt?.(entry.entryId);
    if (readAt && Number.isFinite(countedAt) && Date.parse(readAt) <= countedAt) continue;
    count += 1;
  }
  return { newlyRead: count, newlyUnread };
}

export type EffectivePublicationUnreadCountOptions = {
  /**
   * When true, an AppView baseline is never exceeded by partial cache (sidebar
   * prefetch). Local read marks newer than the baseline can still lower the badge.
   */
  capRaiseToServerCount?: boolean;
  pendingEntryReadState?: (entryId: string) => boolean | undefined;
  /** Normalized publication IDs with a pending bulk mark-all-read boundary. */
  pendingReadPublications?: ReadonlySet<string>;
  /** When the server baseline was counted; local reads at or before it are already included. */
  countedAt?: string;
  /** Local first-read timestamp, compared against {@link countedAt}. */
  entryReadAt?: (entryId: string) => string | undefined;
};

/**
 * Merges AppView unread baseline with local read state for cached feed rows.
 */
export function effectivePublicationUnreadCount(
  serverCount: number,
  queryClient: QueryClient,
  viewerDid: string,
  publicationId: string,
  isEntryRead: (entryId: string) => boolean,
  options?: EffectivePublicationUnreadCountOptions
): number {
  return reconcileCachedUnreadCount(serverCount, getCachedEntriesForPublication(queryClient, viewerDid, publicationId), isEntryRead, options);
}

function reconcileCachedUnreadCount(serverCount: number, cached: EntryListItem[],
  isEntryRead: (entryId: string) => boolean, options?: EffectivePublicationUnreadCountOptions): number {
  if (cached.length === 0) return serverCount;

  const cachedUnread = countUnreadCachedEntries(cached, isEntryRead, options?.pendingEntryReadState);
  const { newlyRead, newlyUnread } = cachedReadTransitions(cached, isEntryRead, options?.pendingEntryReadState,
    { countedAt: options?.countedAt, entryReadAt: options?.entryReadAt });
  const reconciled = Math.max(cachedUnread, serverCount - newlyRead + newlyUnread);
  if (options?.capRaiseToServerCount && serverCount > 0) {
    return Math.min(reconciled, serverCount + newlyUnread);
  }
  return reconciled;
}

/** Calculate all sidebar badges against one snapshot of this viewer's cached pages. */
export function sidebarPublicationUnreadCounts(
  queryClient: QueryClient,
  publications: ReadonlyArray<{ publicationId: string }>,
  serverCounts: Map<string, number> | undefined,
  viewerDid?: string,
  isEntryRead?: (entryId: string) => boolean,
  options?: Pick<EffectivePublicationUnreadCountOptions, "pendingEntryReadState" | "pendingReadPublications" | "entryReadAt"> & {
    unreadCountedAt?: (publicationId: string) => string | undefined;
  }
): Map<string, number> {
  const result = new Map<string, number>();
  if (!serverCounts?.size || !publications.length) return result;
  const counts = normalizedUnreadCounts(serverCounts);
  const cached = new Map<string, EntryListItem[]>();
  for (const { publicationId } of publications) {
    const key = normalizeAtRepoParam(publicationId);
    const count = counts.get(key);
    if (count == null) continue;
    result.set(publicationId, count);
    if (!cached.has(key)) cached.set(key, []);
  }
  const hasPendingBoundaries = Boolean(options?.pendingReadPublications?.size);
  if ((!viewerDid || !isEntryRead || !cached.size) && !hasPendingBoundaries) return result;

  if (viewerDid && cached.size) {
    // Preserve single-publication lookup precedence: publication-specific pages
    // precede aggregate pages when a cached row has contradictory read flags.
    for (const [key, data] of queryClient.getQueriesData<InfiniteData<EntriesPage>>({ queryKey: ["entries", viewerDid] })) {
      const rows = typeof key[2] === "string" ? cached.get(key[2]) : undefined;
      if (!rows) continue;
      for (const page of data?.pages ?? []) {
        for (const entry of page.entries) rows.push(entry);
      }
    }
    for (const [, data] of queryClient.getQueriesData<InfiniteData<EntriesPage>>({ queryKey: ["aggregateEntries", viewerDid] })) {
      for (const page of data?.pages ?? []) {
        for (const entry of page.entries) {
          if (entry.publicationId) cached.get(normalizeAtRepoParam(entry.publicationId))?.push(entry);
        }
      }
    }
  }
  for (const [id, count] of result) {
    const normalizedId = normalizeAtRepoParam(id);
    const rows = cached.get(normalizedId);
    if (options?.pendingReadPublications?.has(normalizedId)) {
      // A pending mark-all-read boundary clears the publication immediately while
      // preserving any newer explicit pending unread overrides on cached rows.
      let explicitUnread = 0;
      if (rows?.length && options.pendingEntryReadState) {
        const seen = new Set<string>();
        for (const entry of rows) {
          if (seen.has(entry.entryId)) continue;
          seen.add(entry.entryId);
          if (options.pendingEntryReadState(entry.entryId) === false) explicitUnread += 1;
        }
      }
      result.set(id, explicitUnread);
      continue;
    }
    if (!isEntryRead || !rows?.length) continue;
    result.set(id, reconcileCachedUnreadCount(count, rows, isEntryRead, {
      capRaiseToServerCount: true,
      pendingEntryReadState: options?.pendingEntryReadState,
      entryReadAt: options?.entryReadAt,
      countedAt: options?.unreadCountedAt?.(id),
    }));
  }
  return result;
}

/** Per-publication count timestamps, resolving publication ID aliases like the count map. */
export function unreadCountedAtLookup(
  freshness: Record<string, { countedAt?: string }> | undefined,
  fallbackCountedAt: string | undefined
): (publicationId: string) => string | undefined {
  const byKey = new Map<string, string>();
  for (const [publicationId, value] of Object.entries(freshness ?? {})) {
    if (value.countedAt) byKey.set(normalizeAtRepoParam(publicationId), value.countedAt);
  }
  return publicationId => byKey.get(normalizeAtRepoParam(publicationId)) ?? fallbackCountedAt;
}

export function findUnreadCountInMap(
  publicationUnreadCounts: Map<string, number>,
  publicationId: string
): number | undefined {
  const target = normalizeAtRepoParam(publicationId);
  for (const [key, count] of publicationUnreadCounts) {
    if (normalizeAtRepoParam(key) === target) return count;
  }
  return publicationUnreadCounts.get(publicationId);
}

/**
 * Sums per-publication unread totals for a list of publications (e.g. one folder).
 */
export function lookupUnreadCountInMap(
  publicationUnreadCounts: Map<string, number>,
  publicationId: string
): number {
  return findUnreadCountInMap(publicationUnreadCounts, publicationId) ?? 0;
}

export function sumUnreadForPublications(
  publications: Array<{ publicationId: string }>,
  publicationUnreadCounts: Map<string, number>
): number {
  let sum = 0;
  const seen = new Set<string>();
  for (const pub of publications) {
    const key = normalizeAtRepoParam(pub.publicationId);
    if (seen.has(key)) continue;
    seen.add(key);
    sum += lookupUnreadCountInMap(publicationUnreadCounts, pub.publicationId);
  }
  return sum;
}

function normalizedUnreadCounts(publicationUnreadCounts: Map<string, number>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [id, count] of publicationUnreadCounts) {
    const key = normalizeAtRepoParam(id);
    if (!counts.has(key)) counts.set(key, count);
  }
  return counts;
}

/** A total is unknown while any publication lacks a complete count baseline. */
export function completeUnreadTotalForPublications(
  publications: Array<{ publicationId: string }>,
  publicationUnreadCounts: Map<string, number>
): number | undefined {
  const counts = normalizedUnreadCounts(publicationUnreadCounts);
  const seen = new Set<string>();
  let sum = 0;
  for (const pub of publications) {
    const key = normalizeAtRepoParam(pub.publicationId);
    if (seen.has(key)) continue;
    seen.add(key);
    const count = counts.get(key);
    if (count == null) return undefined;
    sum += count;
  }
  return sum;
}

/** True when the entry (or any row) is present in the TanStack entries cache. */
export function publicationEntryIsCached(
  queryClient: QueryClient,
  viewerDid: string,
  publicationId: string,
  entryId: string
): boolean {
  return getCachedEntriesForPublication(queryClient, viewerDid, publicationId).some(
    (entry) => entry.entryId === entryId
  );
}

/** Cached entry rows for a publication (any article-list filter variant). */
export function getCachedEntriesForPublication(
  queryClient: QueryClient,
  viewerDid: string,
  publicationId: string
): EntryListItem[] {
  const normalized = normalizeAtRepoParam(publicationId);
  const publicationQueries = queryClient.getQueriesData<InfiniteData<EntriesPage>>({
    queryKey: ENTRIES_QUERY_KEY(viewerDid, normalized),
  });
  const aggregateQueries = queryClient.getQueriesData<InfiniteData<EntriesPage>>({
    queryKey: ["aggregateEntries", viewerDid],
  });
  const seen = new Set<string>();
  const out: EntryListItem[] = [];
  for (const [, data] of publicationQueries) {
    for (const entry of flattenCachedInfiniteEntries(data)) {
      if (seen.has(entry.entryId)) continue;
      seen.add(entry.entryId);
      out.push(entry);
    }
  }
  for (const [, data] of aggregateQueries) {
    for (const entry of flattenCachedInfiniteEntries(data)) {
      if (
        !entry.publicationId ||
        normalizeAtRepoParam(entry.publicationId) !== normalized ||
        seen.has(entry.entryId)
      ) {
        continue;
      }
      seen.add(entry.entryId);
      out.push(entry);
    }
  }
  return out;
}

/**
 * Distinct entry AT-URIs present in the TanStack infinite-query cache for the given publications.
 */
export function distinctCachedEntryIdsForPublications(
  queryClient: QueryClient,
  viewerDid: string,
  publications: Array<{ publicationId: string }>,
  prioritizeActive = false,
): string[] {
  const publicationIds = new Set(publications.map(pub => normalizeAtRepoParam(pub.publicationId)));
  const seen = new Set<string>();
  // Scan aggregate pages once. Calling getCachedEntriesForPublication for every
  // subscription scans the entire aggregate feed once per publication.
  // The gateway validates only the first 1,000 IDs. An open feed should not lose
  // its preview to background publication pages that populated the cache earlier.
  const active = new Set<readonly unknown[]>();
  const queries = queryClient.getQueriesData<InfiniteData<EntriesPage>>({
    predicate: query => {
      const key = query.queryKey;
      if (key[1] !== viewerDid || (key[0] !== "entries" && key[0] !== "aggregateEntries")) return false;
      if (prioritizeActive && query.isActive()) active.add(key);
      return true;
    },
  });
  if (active.size) queries.sort(([a], [b]) => Number(active.has(b)) - Number(active.has(a)));
  for (const [key, data] of queries) {
    const publicationQuery = key[0] === "entries" && typeof key[2] === "string"
      && publicationIds.has(normalizeAtRepoParam(key[2]));
    if (key[0] === "entries" && !publicationQuery) continue;
    for (const entry of flattenCachedInfiniteEntries(data)) {
      if (publicationQuery || (entry.publicationId && publicationIds.has(normalizeAtRepoParam(entry.publicationId)))) {
        seen.add(entry.entryId);
      }
    }
  }
  return [...seen];
}
