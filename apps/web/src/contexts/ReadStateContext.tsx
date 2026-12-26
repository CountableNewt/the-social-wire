"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { invalidateConfirmedReadStateQueries, pendingReadStateOverlay } from "@/lib/pendingReadStateOverlay";
import { usePendingPDSReadStateDetails } from "@/hooks/usePendingPDSReadState";
import { useAuth } from "@/hooks/useAuth";
import {
  loadReadState,
  READ_STATE_STORAGE_KEY,
  viewerReadStateStorageKey,
  saveReadState,
  type EntryReadStateV1,
} from "@/lib/entryReadStateStorage";
import { normalizeAtRepoParam, type DiscoveredPublication } from "@/lib/atprotoClient";
import {
  applyConfirmedUnreadDeltas,
  applyPublicationUnreadCountDelta,
  clearPublicationUnreadCounts,
} from "@/lib/optimisticUnreadCounts";
import {
  writeThroughReadMark,
  writeThroughReadMarkDelete,
  writeThroughReadStates,
} from "@/lib/thinAppViewClient";
import { publicationEntryIsCached } from "@/lib/unreadCounts";
import { PDS_READ_STATE_SYNC_EVENT, loadPDSReadStateSync, pdsReadStateEnabled, usesPDSReadState } from "@/lib/pdsReadStateRuntime";
import { PDSReadStateStatusProvider } from "@/contexts/PDSReadStateStatusContext";
import { PDSReadStateSyncNotice } from "@/components/Account/PDSReadStateSyncNotice";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { cancelViewerFeedRefreshes, invalidateReadFeedRefreshes, preparingReadPublications, recordReadEntryMutations, subscribeBulkReadPending } from "@/lib/feedRefreshCoordinator";
import type { EntriesPage } from "@/hooks/useEntries";
import { isViewerReadFeed, patchReadFeedRows } from "@/lib/readFeedRows";

type LocalReadAction = {
  publicationId?: string;
  originalRead: boolean;
  startedAt: number;
  oauth: OAuthSession;
  read: boolean;
  previousRead: boolean;
  previousReadAt?: string;
  phase: "saving" | "pds";
};

export type MarkEntryReadOptions = {
  publicationId?: string;
};

export type MarkEntriesReadOptions = {
  publications?: DiscoveredPublication[];
  /** When false, skip per-entry AppView writes; bulk mark-all-read uses the scoped AppView endpoint instead. */
  syncToAppView?: boolean;
};

export type ReadStateContextValue = {
  markEntryRead: (entryId: string, options?: MarkEntryReadOptions) => void;
  markEntryUnread: (entryId: string, options?: MarkEntryReadOptions) => void;
  markEntriesRead: (entryIds: string[], options?: MarkEntriesReadOptions) => void;
  markEntriesUnread: (entryIds: string[], options?: MarkEntriesReadOptions) => void;
  /** Returns whether the entry is marked read in local state. */
  isEntryRead: (entryId: string) => boolean;
  /** First-read timestamp in local state, if read. */
  entryReadAt: (entryId: string) => string | undefined;
  pendingEntryReadState: (entryId: string) => boolean | undefined;
  /** Normalized publication IDs covered by a pending bulk mark-all-read boundary. */
  pendingReadPublications?: ReadonlySet<string>;
  /** Bumps when readMap changes; use in unread memo deps. */
  readEpoch: number;
};

const ReadStateContext = createContext<ReadStateContextValue | null>(null);

export function ReadStateProvider({ children }: { children: ReactNode }) {
  const [readMaps, setReadMaps] = useState<Record<string, EntryReadStateV1>>({});
  const { pendingEntries: pendingReadStates, pendingReadPublications: queuedPublications } = usePendingPDSReadStateDetails();
  const [readEpoch, setReadEpoch] = useState(0);
  const actions = useRef(new Map<string, LocalReadAction>());
  const writes = useRef(new WeakMap<OAuthSession, Map<string, Promise<void>>>());
  const acceptedStates = useRef(new Map<string, { read: boolean; readAt?: string }>());
  const [mutationError, setMutationError] = useState<{ viewer: string; message: string }>();

  const bumpReadEpoch = useCallback(() => {
    setReadEpoch((e) => e + 1);
  }, []);

  const queryClient = useQueryClient();
  const { session, getOAuthSession } = useAuth();
  const viewerDid = session?.did;
  const oauthSession = getOAuthSession();
  const preparing = useSyncExternalStore(
    useCallback(listener => subscribeBulkReadPending(queryClient, listener), [queryClient]),
    useCallback(() => preparingReadPublications(queryClient, oauthSession), [queryClient, oauthSession]),
    () => undefined,
  );
  const pendingReadPublications = useMemo(() => preparing
    ? new Set([...queuedPublications, ...preparing])
    : queuedPublications, [preparing, queuedPublications]);
  const pendingEntryReadState = useCallback((entryId: string) => {
    void readEpoch;
    return actions.current.get(`${viewerDid}:${entryId}`)?.read ?? pendingReadStates.get(entryId);
  }, [pendingReadStates, readEpoch, viewerDid]);
  const storageKey = pdsReadStateEnabled() ? viewerReadStateStorageKey(viewerDid) : READ_STATE_STORAGE_KEY;
  const readMap = useMemo(() => readMaps[storageKey] ?? {}, [readMaps, storageKey]);
  const setReadMap = useCallback((update: EntryReadStateV1 | ((previous: EntryReadStateV1) => EntryReadStateV1)) => {
    setReadMaps(previous => ({ ...previous, [storageKey]: typeof update === "function" ? update(previous[storageKey] ?? {}) : update }));
  }, [storageKey]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    queueMicrotask(() => {
      setReadMap(loadReadState(window.localStorage, storageKey));
    });
  }, [setReadMap, storageKey]);

  const actionIsCurrent = useCallback((entryId: string, action: LocalReadAction) =>
    getOAuthSession() === action.oauth && actions.current.get(`${action.oauth.did}:${entryId}`) === action,
  [getOAuthSession]);

  /** Settles many entries with one cancellation, cache patch, and confirmation refresh. */
  const reconcileActions = useCallback(async (
    settled: ReadonlyArray<readonly [entryId: string, action: LocalReadAction]>,
    errors?: ReadonlyMap<string, unknown>,
  ) => {
    const current = () => settled.filter(([entryId, action]) => actionIsCurrent(entryId, action));
    const first = current()[0];
    if (!first) return false;
    const oauth = first[1].oauth;
    const viewer = oauth.did;
    invalidateReadFeedRefreshes(queryClient, oauth);
    await queryClient.cancelQueries({ predicate: query => isViewerReadFeed(query.queryKey, viewer) });
    const remaining = current();
    if (remaining.length === 0) return false;
    const states = new Map<string, boolean>();
    const transitions = [];
    const rollbacks = new Map<string, string | undefined>();
    for (const [entryId, action] of remaining) {
      const baseline = acceptedStates.current.get(`${viewer}:${entryId}`) ?? { read: action.previousRead, readAt: action.previousReadAt };
      const failed = errors?.has(entryId) ?? false;
      const read = failed ? baseline.read : action.read;
      states.set(entryId, read);
      if (action.publicationId && action.originalRead !== read) {
        transitions.push({ publicationId: action.publicationId, delta: read ? -1 : 1, startedAt: action.startedAt });
      }
      if (failed) rollbacks.set(entryId, baseline.readAt);
    }
    patchReadFeedRows(queryClient, viewer, states);
    applyConfirmedUnreadDeltas(queryClient, viewer, transitions);
    if (rollbacks.size > 0) {
      setReadMap(previous => {
        const next = { ...previous };
        for (const [entryId, readAt] of rollbacks) {
          if (readAt) next[entryId] = readAt;
          else delete next[entryId];
        }
        saveReadState(window.localStorage, next, storageKey);
        return next;
      });
      setMutationError({ viewer, message: "Could not confirm this read-state change. Please try again." });
    }
    for (const [entryId] of remaining) {
      actions.current.delete(`${viewer}:${entryId}`);
      acceptedStates.current.delete(`${viewer}:${entryId}`);
    }
    bumpReadEpoch();
    void invalidateConfirmedReadStateQueries(queryClient, viewer).catch(() => {});
    return true;
  }, [actionIsCurrent, bumpReadEpoch, queryClient, setReadMap, storageKey]);

  /** Records, paints, and writes one read state for many entries as a single batch. */
  const synchronizeEntryStates = useCallback((entryIds: readonly string[], read: boolean, readAt?: string) => {
    if (entryIds.length === 0) return;
    const oauth = getOAuthSession();
    if (!oauth) return;
    const targets = new Set(entryIds);
    const cachedRead = new Set<string>();
    const publications = new Map<string, string>();
    for (const [key, value] of queryClient.getQueriesData<InfiniteData<EntriesPage>>({ predicate: query => isViewerReadFeed(query.queryKey, oauth.did) })) {
      for (const page of value?.pages ?? []) {
        for (const entry of page.entries) {
          if (!targets.has(entry.entryId)) continue;
          if (entry.isRead) cachedRead.add(entry.entryId);
          const publication = key[0] === "entries" && typeof key[2] === "string" ? key[2] : entry.publicationId;
          if (publication && (key[0] === "entries" || !publications.has(entry.entryId))) {
            publications.set(entry.entryId, normalizeAtRepoParam(publication));
          }
        }
      }
    }
    let queue = writes.current.get(oauth);
    if (!queue) { queue = new Map(); writes.current.set(oauth, queue); }
    const batch: Array<readonly [string, LocalReadAction]> = [];
    const prior: Promise<void>[] = [];
    for (const entryId of targets) {
      const key = `${oauth.did}:${entryId}`;
      const previous = actions.current.get(key);
      const previousRead = previous?.read ?? pendingReadStates.get(entryId) ?? (Boolean(readMap[entryId]) || cachedRead.has(entryId));
      const action: LocalReadAction = {
        publicationId: previous?.publicationId ?? publications.get(entryId),
        originalRead: previous?.originalRead ?? previousRead,
        startedAt: previous?.startedAt ?? Date.now(),
        oauth, read, phase: "saving", previousReadAt: readMap[entryId],
        previousRead,
      };
      if (!acceptedStates.current.has(key)) acceptedStates.current.set(key, { read: action.previousRead, readAt: action.previousReadAt });
      actions.current.set(key, action);
      batch.push([entryId, action]);
      const pending = queue.get(entryId);
      if (pending) prior.push(pending.catch(() => {}));
    }
    setMutationError(undefined);
    bumpReadEpoch();
    recordReadEntryMutations(queryClient, oauth, [...targets]);
    // The pending overlay paints immediately. Keep the cached server flags intact
    // until settlement so an unread gesture can raise a partial-page badge once.
    const task = Promise.all(prior).then(async () => {
      const live = batch.filter(([entryId, action]) => actionIsCurrent(entryId, action));
      if (live.length === 0) return;
      let failures: Map<string, unknown>;
      try {
        if (live.length === 1) {
          // A single gesture keeps the per-entry write path; only real batches use the bulk writer.
          const [[entryId]] = live;
          if (read) await writeThroughReadMark(oauth, entryId, readAt ?? new Date().toISOString());
          else await writeThroughReadMarkDelete(oauth, entryId);
          failures = new Map();
        } else failures = await writeThroughReadStates(oauth, live.map(([entryId]) => entryId), read, readAt);
      } catch (error) {
        failures = new Map(live.map(([entryId]) => [entryId, error]));
      }
      const confirmed = live.filter(([entryId]) => !failures.has(entryId));
      if (getOAuthSession() === oauth) {
        for (const [entryId] of confirmed) acceptedStates.current.set(`${oauth.did}:${entryId}`, { read, readAt: read ? readAt : undefined });
      }
      const failed = live.filter(([entryId]) => failures.has(entryId));
      if (failed.length > 0) await reconcileActions(failed, failures);
      const settled = confirmed.filter(([entryId, action]) => actionIsCurrent(entryId, action));
      for (const [, action] of settled) action.phase = "pds";
      if (settled.length === 0) return;
      if (await usesPDSReadState(oauth)) {
        // The explicit gesture bridges the async enqueue and confirmation windows.
        // The durable outbox remains the source of retry and PDS authority rules.
        const snapshot = await (await loadPDSReadStateSync(oauth)).snapshot();
        const pending = pendingReadStateOverlay(snapshot, oauth.did);
        await reconcileActions(settled.filter(([entryId]) => !pending.has(entryId)));
      } else await reconcileActions(settled);
    }).catch(async error => {
      await reconcileActions(batch, new Map(batch.map(([entryId]) => [entryId, error])));
    });
    for (const [entryId] of batch) queue.set(entryId, task);
    void task.finally(() => {
      for (const [entryId] of batch) if (queue.get(entryId) === task) queue.delete(entryId);
    }).catch(() => {});
  }, [actionIsCurrent, bumpReadEpoch, getOAuthSession, pendingReadStates, queryClient, readMap, reconcileActions]);

  const synchronizeEntryState = useCallback((entryId: string, read: boolean, readAt?: string) => {
    synchronizeEntryStates([entryId], read, readAt);
  }, [synchronizeEntryStates]);

  const syncReadMarkToAppView = useCallback((entryId: string, readAt: string) => {
    synchronizeEntryState(entryId, true, readAt);
  }, [synchronizeEntryState]);
  const syncUnreadMarkToAppView = useCallback((entryId: string) => {
    synchronizeEntryState(entryId, false);
  }, [synchronizeEntryState]);

  useEffect(() => {
    const oauth = getOAuthSession();
    // A later account switch cannot revive a queued action from an old session.
    for (const [key, action] of actions.current) if (action.oauth !== oauth) {
      actions.current.delete(key); acceptedStates.current.delete(key);
    }
  }, [getOAuthSession, viewerDid]);

  useEffect(() => {
    const confirmed = (event: Event) => {
      const detail = (event as CustomEvent<{ viewerDid: string; kind: string }>).detail;
      if (detail?.viewerDid !== viewerDid || detail.kind !== "confirmed") return;
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== viewerDid) return;
      const candidates = [...actions.current].filter(([, action]) => action.oauth === oauth && action.phase === "pds");
      void loadPDSReadStateSync(oauth).then(runtime => runtime.snapshot()).then(async snapshot => {
        if (getOAuthSession() !== oauth) return;
        const pending = pendingReadStateOverlay(snapshot, oauth.did);
        const refreshed = await reconcileActions(candidates
          .map(([key, action]) => [key.slice(oauth.did.length + 1), action] as const)
          .filter(([entryId]) => !pending.has(entryId)));
        if (getOAuthSession() !== oauth) return;
        if (!refreshed) void invalidateConfirmedReadStateQueries(queryClient, oauth.did).catch(() => {});
        if (snapshot.entries.length !== 0 ||
          [...actions.current.values()].some(action => action.oauth === oauth)) return;
        setReadMap({}); saveReadState(window.localStorage, {}, storageKey); bumpReadEpoch();
      }).catch(() => {
        if (getOAuthSession() === oauth) void invalidateConfirmedReadStateQueries(queryClient, oauth.did).catch(() => {});
      });
    };
    window.addEventListener(PDS_READ_STATE_SYNC_EVENT, confirmed);
    return () => window.removeEventListener(PDS_READ_STATE_SYNC_EVENT, confirmed);
  }, [bumpReadEpoch, getOAuthSession, queryClient, reconcileActions, setReadMap, storageKey, viewerDid]);

  const markEntryRead = useCallback(
    (entryId: string, options?: MarkEntryReadOptions) => {
      const pending = pendingEntryReadState(entryId);
      if (pending === true || pending !== false && readMap[entryId]) return;
      if (viewerDid) void cancelViewerFeedRefreshes(queryClient, viewerDid);
      const readAt = new Date().toISOString();
      syncReadMarkToAppView(entryId, readAt);
      setReadMap((prev) => {
        if (prev[entryId]) return prev;
        const next = { ...prev, [entryId]: readAt };
        if (typeof window !== "undefined") {
          saveReadState(window.localStorage, next, storageKey);
        }
        if (viewerDid && options?.publicationId) {
          const publicationId = options.publicationId;
          queueMicrotask(() => {
            if (
              publicationEntryIsCached(queryClient, viewerDid, publicationId, entryId)
            ) {
              return;
            }
            applyPublicationUnreadCountDelta(
              queryClient,
              viewerDid,
              publicationId,
              -1
            );
          });
        }
        bumpReadEpoch();
        return next;
      });
    },
    [bumpReadEpoch, pendingEntryReadState, queryClient, readMap, setReadMap, storageKey, syncReadMarkToAppView, viewerDid]
  );

  const markEntryUnread = useCallback(
    (entryId: string, options?: MarkEntryReadOptions) => {
      if (viewerDid) void cancelViewerFeedRefreshes(queryClient, viewerDid);
      syncUnreadMarkToAppView(entryId);
      setReadMap((prev) => {
        if (!prev[entryId]) return prev;
        const next = { ...prev };
        delete next[entryId];
        if (typeof window !== "undefined") {
          saveReadState(window.localStorage, next, storageKey);
        }
        if (viewerDid && options?.publicationId) {
          const publicationId = options.publicationId;
          queueMicrotask(() => {
            if (
              publicationEntryIsCached(queryClient, viewerDid, publicationId, entryId)
            ) {
              return;
            }
            applyPublicationUnreadCountDelta(
              queryClient,
              viewerDid,
              publicationId,
              1
            );
          });
        }
        bumpReadEpoch();
        return next;
      });
    },
    [bumpReadEpoch, queryClient, setReadMap, storageKey, syncUnreadMarkToAppView, viewerDid]
  );

  const markEntriesRead = useCallback(
    (entryIds: string[], options?: MarkEntriesReadOptions) => {
      if (entryIds.length === 0) return;
      if (viewerDid) void cancelViewerFeedRefreshes(queryClient, viewerDid);
      const unique = [...new Set(entryIds)];
      let didMarkAny = false;
      setReadMap((prev) => {
        const readAt = new Date().toISOString();
        const next = { ...prev };
        const toSync: string[] = [];
        for (const id of unique) {
          if (!next[id]) {
            next[id] = readAt;
            toSync.push(id);
          }
        }
        if (toSync.length === 0) return prev;
        didMarkAny = true;
        if (typeof window !== "undefined") {
          saveReadState(window.localStorage, next, storageKey);
        }
        if (options?.syncToAppView !== false) {
          synchronizeEntryStates(toSync, true, readAt);
        }
        return next;
      });
      if (didMarkAny) {
        bumpReadEpoch();
      }
      if (didMarkAny && viewerDid && options?.publications?.length) {
        clearPublicationUnreadCounts(
          queryClient,
          viewerDid,
          options.publications
        );
      }
    },
    [bumpReadEpoch, queryClient, setReadMap, storageKey, synchronizeEntryStates, viewerDid]
  );

  const markEntriesUnread = useCallback(
    (entryIds: string[]) => {
      if (!entryIds.length) return;
      if (viewerDid) void cancelViewerFeedRefreshes(queryClient, viewerDid);
      const unique = [...new Set(entryIds)];
      synchronizeEntryStates(unique, false);
      setReadMap(prev => {
        if (!unique.some(id => prev[id])) return prev;
        const next = { ...prev };
        for (const id of unique) delete next[id];
        saveReadState(window.localStorage, next, storageKey);
        return next;
      });
    },
    [queryClient, setReadMap, storageKey, synchronizeEntryStates, viewerDid]
  );

  const isEntryRead = useCallback(
    (entryId: string) => pendingEntryReadState(entryId) ?? Boolean(readMap[entryId]),
    [readMap, pendingEntryReadState]
  );

  const entryReadAt = useCallback((entryId: string) => readMap[entryId] || undefined, [readMap]);

  const value = useMemo(
    (): ReadStateContextValue => ({
      isEntryRead,
      entryReadAt,
      pendingEntryReadState,
      pendingReadPublications,
      readEpoch,
      markEntryRead,
      markEntryUnread,
      markEntriesRead,
      markEntriesUnread,
    }),
    [
      isEntryRead,
      entryReadAt,
      pendingEntryReadState,
      pendingReadPublications,
      readEpoch,
      markEntryRead,
      markEntryUnread,
      markEntriesRead,
      markEntriesUnread,
    ]
  );

  return (
    <PDSReadStateStatusProvider>
      <ReadStateContext.Provider value={value}>
        {children}
        <div className="fixed bottom-4 right-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 [body:has([data-social-compose-trigger])_&]:bottom-auto [body:has([data-social-compose-trigger])_&]:top-[calc(var(--environment-banner-height,0px)+1rem)]">
          {mutationError && mutationError.viewer === viewerDid ? (
            <aside role="alert" className="rounded-xl border bg-background p-3 text-sm shadow-md">
              <p>{mutationError.message}</p>
              <button type="button" className="mt-1 underline" onClick={() => setMutationError(undefined)}>Dismiss</button>
            </aside>
          ) : null}
          <PDSReadStateSyncNotice />
        </div>
      </ReadStateContext.Provider>
    </PDSReadStateStatusProvider>
  );
}

export function useReadState(): ReadStateContextValue {
  const ctx = useContext(ReadStateContext);
  if (!ctx) {
    throw new Error("useReadState must be used within ReadStateProvider");
  }
  return ctx;
}

export function useReadStateOptional(): ReadStateContextValue | null {
  return useContext(ReadStateContext);
}
