"use client";

import { PublicationSourceRefreshError } from "@/lib/publicationSourceRefreshError";
import { ReaderRefreshWarning } from "@/lib/readerRefreshWarning";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  useIsRestoring,
  type InfiniteData,
} from "@tanstack/react-query";
import { mergeStandardReaderListsPage, standardReaderListsQueryKey } from "@/lib/standardReaderListsClient";
import { useAuth } from "@/hooks/useAuth";
import { ENTRIES_QUERY_KEY, type EntriesPage } from "@/hooks/useEntries";
import { queueBootstrapFeedRefresh } from "@/hooks/useProactiveFeedRefresh";
import { consumeBootstrapStream } from "@/lib/bootstrapStreamClient";
import { captureFeedRefreshRevisions, getViewerReadStateRevision, readFeedRefreshRevision } from "@/lib/feedRefreshCoordinator";
import {
  markBootstrapPerf,
  resetBootstrapPerf,
} from "@/lib/bootstrapStreamPerf";
import {
  applyBootstrapStreamEvent,
  applyUnreadCountsEvent,
  writeStreamedEntriesPage,
} from "@/lib/bootstrapStreamState";
import { prefetchCachedImages } from "@/lib/imageBlobCache";
import { normalizeAtRepoParam } from "@/lib/atprotoClient";
import {
  refreshPublicationSidebar,
  sidebarPublicationRows,
  unreadCountsMapFromProjection,
  type PublicationSidebarProjection,
} from "@/lib/publicationProjectionClient";
import { PDS_READ_STATE_SYNC_EVENT } from "@/lib/pdsReadStateRuntime";
import { PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY } from "@/lib/sidebarQueryKeys";
import {
  projectionToSidebarState,
  sidebarListShowsSkeleton,
  type SidebarProjectionState,
} from "@/lib/sidebarProjectionState";
import { awaitWithAbort } from "@/lib/awaitWithAbort";
import { useRecoverMissingUnreadCounts } from "@/hooks/useRecoverMissingUnreadCounts";
import { refreshReaderUnreadCounts } from "@/lib/refreshReaderUnreadCounts";
import { refreshReaderFeeds } from "@/lib/refreshReaderFeeds";
import { readerRefreshRows, readerRefreshSelectors, readerRefreshSourcesKey, refreshPublicationSources } from "@/lib/refreshPublicationSources";
import { fetchAppViewUnreadCounts } from "@/lib/thinAppViewClient";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { toast } from "@/lib/toast";

const REFRESH_TOAST = "refresh-publications";

export type SidebarBootstrapState = {
  streamSelectedPublicationId: string | null;
  sidebarFetching: boolean;
  bootstrapStreamComplete: boolean;
  folderPublicationsLoading: boolean;
  hasSidebarSnapshot: boolean;
  sidebarListsLoading: boolean;
  foldersListLoading: boolean;
  subscribedPublicationsLoading: boolean;
  followingPublicationsLoading: boolean;
  folderPublicationsListLoading: boolean;
  projectionError: Error | null;
  refreshMessage: string;
  refresh: ReturnType<typeof useMutation<void, Error, void>>;
  refreshUnreadCountsFromAppView: (options?: { force?: boolean }) => Promise<void>;
  viewerDid: string | undefined;
};

type PublicationSidebarContextValue = {
  mergedProjection: PublicationSidebarProjection | undefined;
  cachedProjection: PublicationSidebarProjection | undefined;
  projectionState: SidebarProjectionState | null;
  unreadCountsByPublicationId: Map<string, number>;
  bootstrap: SidebarBootstrapState;
};

const PublicationSidebarContext =
  createContext<PublicationSidebarContextValue | null>(null);
const EMPTY_PUBLICATION_ROWS: SidebarProjectionState["allPublicationRows"] = [];

const RECENT_BOOTSTRAP_REUSE_MS = 30_000;
export const MANUAL_SIDEBAR_REFRESH_TIMEOUT_MS = 30_000;
const bootstrapCompletedAtByDid = new Map<string, number>();

export function PublicationSidebarProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const did = auth.session?.did ?? "";

  return (
    <PublicationSidebarProviderInner key={did} auth={auth}>
      {children}
    </PublicationSidebarProviderInner>
  );
}

function PublicationSidebarProviderInner({
  auth,
  children,
}: {
  auth: ReturnType<typeof useAuth>;
  children: ReactNode;
}) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = auth;
  const qc = useQueryClient();
  const isRestoring = useIsRestoring();
  const did = session?.did ?? "";

  const [streamSelectedPublicationId, setStreamSelectedPublicationId] = useState<
    string | null
  >(null);
  const [sidebarFetching, setSidebarFetching] = useState(false);
  const [bootstrapStreamComplete, setBootstrapStreamComplete] = useState(false);
  const [folderPublicationsLoading, setFolderPublicationsLoading] =
    useState(false);
  const [projectionError, setProjectionError] = useState<Error | null>(null);
  const streamGenerationRef = useRef(0);
  const streamSawSidebarSectionRef = useRef(false);
  const pendingAutoSelectPublicationIdRef = useRef<string | null>(null);
  const bootstrapFeedPublicationIdRef = useRef<string | null>(null);
  const bootstrapCompletedAtRef = useRef<{
    did: string;
    completedAt: number;
  } | null>(null);
  const [refreshMessage, setRefreshMessage] = useState("");
  const manualRefreshRef = useRef<{ controller: AbortController; task: Promise<void> } | null>(null);
  useEffect(() => () => manualRefreshRef.current?.controller.abort(), [did, oauthSessionReloadSeq]);

  const unreadRefreshRef = useRef<{ oauth: OAuthSession; revision: number; force: boolean; controller: AbortController;
    task: Promise<void>; timer: ReturnType<typeof setTimeout> | null; start: () => void } | null>(null);

  const cachedProjection = useQuery({
    queryKey: PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did),
    enabled: Boolean(did),
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: () =>
      qc.getQueryData<PublicationSidebarProjection>(
        PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did)
      ) ?? null,
  }).data;

  const [streamProjection, setStreamProjection] = useState<
    PublicationSidebarProjection | undefined
  >(undefined);

  const mergedProjection =
    streamProjection ?? cachedProjection ?? undefined;


  const runBootstrapStream = useCallback(
    async (
      controller: AbortController,
      options: { force?: boolean } = {}
    ) => {
      const oauth = getOAuthSession();
      if (!oauth || !did) return;
      controller.signal.throwIfAborted();

      resetBootstrapPerf();
      const queryKey = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did);
      const hadSidebarSnapshot = Boolean(
        qc.getQueryData<PublicationSidebarProjection>(queryKey)
      );
      if (hadSidebarSnapshot) {
        markBootstrapPerf("cachedSidebarPaint");
      }

      const recentCompletedAt = bootstrapCompletedAtByDid.get(did);
      if (
        !options.force &&
        hadSidebarSnapshot &&
        recentCompletedAt != null &&
        Date.now() - recentCompletedAt < RECENT_BOOTSTRAP_REUSE_MS
      ) {
        setSidebarFetching(false);
        setFolderPublicationsLoading(false);
        setBootstrapStreamComplete(true);
        bootstrapCompletedAtRef.current = {
          did,
          completedAt: recentCompletedAt,
        };
        return;
      }

      const generation = ++streamGenerationRef.current;
      const feedRevisions = captureFeedRefreshRevisions(qc);
      const readStateRevision = getViewerReadStateRevision(qc, did);
      const readRevision = readFeedRefreshRevision(qc, oauth);
      streamSawSidebarSectionRef.current = false;
      pendingAutoSelectPublicationIdRef.current = null;
      bootstrapFeedPublicationIdRef.current = null;

      setSidebarFetching(true);
      setBootstrapStreamComplete(false);
      setProjectionError(null);
      setFolderPublicationsLoading(!hadSidebarSnapshot);

      let streamFailure: Error | null = null;
      let sawDone = false;
      try {
        await consumeBootstrapStream({
          oauthSession: oauth,
          signal: controller.signal,
          handlers: {
            onEvent: (event) => {
              if (generation !== streamGenerationRef.current || controller.signal.aborted || getOAuthSession() !== oauth) return;
              if (event.kind === "error" || event.kind === "warning") streamFailure = new Error(event.payload.message);
              if (event.kind === "done") sawDone = true;
              if (event.kind === "lists") {
                const listsKey = standardReaderListsQueryKey(did, oauthSessionReloadSeq);
                qc.setQueryData(listsKey, mergeStandardReaderListsPage(qc.getQueryData(listsKey), event.payload));
                return;
              }

              if (event.kind === "sidebarPriority") {
                markBootstrapPerf("sidebarPriority");
                setSidebarFetching(false);
              }
              if (event.kind === "unreadCounts") {
                markBootstrapPerf("unreadCounts");
              }
              if (event.kind === "sidebarSection") {
                streamSawSidebarSectionRef.current = true;
                markBootstrapPerf("sidebarSection");
              }
              if (event.kind === "entriesPage") {
                markBootstrapPerf("entriesPage");
              }
              if (event.kind === "sidebarFolders") {
                markBootstrapPerf("sidebarFolders");
              }
              if (event.kind === "done") {
                markBootstrapPerf("done");
              }

              if (event.kind === "sidebarPriority" && !hadSidebarSnapshot) {
                setFolderPublicationsLoading(true);
              }
              if (event.kind === "sidebarSection") {
                setFolderPublicationsLoading(false);
              }
              if (event.kind === "sidebarFolders") {
                setFolderPublicationsLoading(false);
              }
              if (event.kind === "selectedPublication" && !options.force) {
                pendingAutoSelectPublicationIdRef.current =
                  event.payload.publicationId;
                bootstrapFeedPublicationIdRef.current =
                  event.payload.publicationId;
              }
              if (event.kind === "entriesPage" && !options.force) {
                writeStreamedEntriesPage(qc, did, event.payload, "all", feedRevisions, readStateRevision, { session: oauth, revision: readRevision });
                bootstrapFeedPublicationIdRef.current =
                  event.payload.publicationId;
                if (
                  pendingAutoSelectPublicationIdRef.current ===
                  event.payload.publicationId
                ) {
                  setStreamSelectedPublicationId(event.payload.publicationId);
                  pendingAutoSelectPublicationIdRef.current = null;
                }
                if (event.payload.entries.length === 0) {
                  queueBootstrapFeedRefresh({
                    queryClient: qc,
                    publicationKey: normalizeAtRepoParam(
                      event.payload.publicationId
                    ),
                    oauthSession: oauth,
                    viewerDid: did,
                  });
                }
              }
              if (event.kind === "done") {
                setBootstrapStreamComplete(true);
                bootstrapCompletedAtRef.current = {
                  did,
                  completedAt: Date.now(),
                };
                bootstrapCompletedAtByDid.set(
                  did,
                  bootstrapCompletedAtRef.current.completedAt
                );
                if (pendingAutoSelectPublicationIdRef.current) {
                  setStreamSelectedPublicationId(
                    pendingAutoSelectPublicationIdRef.current
                  );
                  bootstrapFeedPublicationIdRef.current =
                    bootstrapFeedPublicationIdRef.current ??
                    pendingAutoSelectPublicationIdRef.current;
                  pendingAutoSelectPublicationIdRef.current = null;
                }
                if (bootstrapFeedPublicationIdRef.current && !qc.getQueryData<InfiniteData<EntriesPage>>([
                  ...ENTRIES_QUERY_KEY(did, normalizeAtRepoParam(bootstrapFeedPublicationIdRef.current)), "all",
                ])?.pages.some(page => page.entries.length > 0)) {
                  queueBootstrapFeedRefresh({
                    queryClient: qc,
                    publicationKey: normalizeAtRepoParam(
                      bootstrapFeedPublicationIdRef.current
                    ),
                    oauthSession: oauth,
                    viewerDid: did,
                  });
                }
              }

              const skipLegacySidebarFolders =
                event.kind === "sidebarFolders" &&
                streamSawSidebarSectionRef.current;

              setStreamProjection((currentStream) => {
                if (controller.signal.aborted || generation !== streamGenerationRef.current || getOAuthSession() !== oauth) return currentStream;
                if (skipLegacySidebarFolders) return currentStream;
                const baseline =
                  qc.getQueryData<PublicationSidebarProjection>(
                    queryKey
                  ) ?? currentStream;
                const applied = applyBootstrapStreamEvent({
                  projection: baseline,
                  event,
                });
                if (applied.streamError) {
                  setProjectionError(new Error(applied.streamError));
                }
                if (applied.projection) {
                  qc.setQueryData(
                    queryKey,
                    applied.projection
                  );
                  if (event.kind === "done") {
                    return undefined;
                  }
                  return applied.projection;
                }
                return currentStream;
              });
            },
            onError: (error) => {
              if (controller.signal.aborted || generation !== streamGenerationRef.current || getOAuthSession() !== oauth) return;
              streamFailure = error;
              setProjectionError(error);
            },
          },
        });
        if (options.force) {
          controller.signal.throwIfAborted();
          if (streamFailure) throw streamFailure;
          if (!sawDone) throw new Error("Publication refresh ended before completion. Try Refresh again.");
        }
      } catch (error) {
        if (controller.signal.aborted || generation !== streamGenerationRef.current || getOAuthSession() !== oauth) return;
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          setProjectionError(
            error instanceof Error ? error : new Error(String(error))
          );
        }
        if (options.force) throw error;
      } finally {
        if (generation === streamGenerationRef.current) {
          // Every streamed slice is already in the shared cache. Stop shadowing
          // later count recovery with a partial snapshot after a failed stream.
          setStreamProjection(undefined);
          setSidebarFetching(false);
          setFolderPublicationsLoading(false);
        }
      }
    },
    [did, getOAuthSession, oauthSessionReloadSeq, qc]
  );

  useEffect(() => {

    if (!session) return;
    const oauth = getOAuthSession();
    if (!oauth) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      void runBootstrapStream(controller);
    });
    return () => {
      controller.abort();
      streamGenerationRef.current += 1;
    };
  }, [

    session,
    oauthSessionReloadSeq,
    runBootstrapStream,
    getOAuthSession,
  ]);

  useEffect(() => {
    if (!mergedProjection) return;
    prefetchCachedImages(
      mergedProjection.allPublicationRows.flatMap((row) => [
        row.iconUrl,
        row.avatarUrl,
      ])
    );
  }, [mergedProjection]);

  const hasSidebarSnapshot = mergedProjection != null;
  const sidebarListsLoading =
    !hasSidebarSnapshot && !isRestoring && sidebarFetching;

  const projectionState = useMemo(() => {
    if (!mergedProjection) return null;
    return projectionToSidebarState(mergedProjection);
  }, [mergedProjection]);

  const unreadCountsByPublicationId = useMemo(
    () => unreadCountsMapFromProjection(mergedProjection ?? undefined),
    [mergedProjection]
  );

  const folders = projectionState?.folders ?? [];
  const unfolderedPubs = projectionState?.unfolderedPubs ?? [];
  const followingTabPublications =
    projectionState?.followingTabPublications ?? [];

  const foldersListLoading = sidebarListShowsSkeleton({
    hasSidebarSnapshot,
    isRestoring,
    sidebarFetching: sidebarFetching,
    itemCount: folders.length,
  });
  const subscribedPublicationsLoading = sidebarListShowsSkeleton({
    hasSidebarSnapshot,
    isRestoring,
    sidebarFetching: sidebarFetching,
    itemCount: unfolderedPubs.length,
  });
  const followingPublicationsLoading = sidebarListShowsSkeleton({
    hasSidebarSnapshot,
    isRestoring,
    sidebarFetching: sidebarFetching,
    itemCount: followingTabPublications.length,
  });
  const folderPublicationsListLoading =
    !hasSidebarSnapshot &&
    !isRestoring &&
    folderPublicationsLoading;

  const refresh = useMutation<void, Error, void>({
    mutationFn: () => {
      if (manualRefreshRef.current) return manualRefreshRef.current.task;
      const controller = new AbortController();
      const task = (async () => {

        const oauth = getOAuthSession();
        if (!oauth) throw new Error("OAuth session required");
        const signal = controller.signal;
        const assertSession = () => {
          signal.throwIfAborted();
          if (getOAuthSession() !== oauth) throw new DOMException("Account changed", "AbortError");
        };
        const readRevision = readFeedRefreshRevision(qc, oauth);
        setRefreshMessage("Checking Publications…");
        toast.close(REFRESH_TOAST);
        // Remember the operation's starting rows too: an old Unread row can
        // disappear during one paint and resurface later without being new.
        const startingArticleIds = new Set(qc.getQueryCache().findAll({
          predicate: query => query.queryKey[1] === did && (query.queryKey[0] === "entries" || query.queryKey[0] === "aggregateEntries"),
        }).flatMap(query => (query.state.data as InfiniteData<EntriesPage> | undefined)?.pages.flatMap(page => page.entries.map(entry => entry.entryId)) ?? []));
        const newArticleIds = new Set<string>();
        let privateRSSPartial = false;
        const updateArticles = async () => {
          assertSession();
          const refreshed = await refreshReaderFeeds({
            queryClient: qc, viewerDid: did, oauthSession: oauth, signal,
            isCurrentSession: () => getOAuthSession() === oauth,
            onNewArticleIds: ids => {
              assertSession();
              for (const id of ids) if (!startingArticleIds.has(id)) newArticleIds.add(id);
            },
          });
          assertSession();
          // The authoritative final read supersedes any interim paint.
          privateRSSPartial = !!refreshed.privateRSSPartial;
        };
        const queryKey = PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did);
        const cached = qc.getQueryData<PublicationSidebarProjection>(queryKey);
        const cachedRows = cached?.viewerDid === did ? readerRefreshRows(qc, did, cached) : [];
        const seedRows = cachedRows.length && readerRefreshSourcesKey(cachedRows).sources.length ? cachedRows : undefined;
        let authoritativeApplied = false;
        let releaseAuthority!: () => void;
        const authorityReady = new Promise<void>(resolve => { releaseAuthority = resolve; });
        const checkSources = (rows: typeof cachedRows) => refreshPublicationSources({
          oauthSession: oauth, rows, selectors: readerRefreshSelectors(qc, did), signal,
          onProgress: (completed, total) => {
            assertSession();
            setRefreshMessage(total === 0 ? "Checking Publications…"
              : authoritativeApplied && completed === total ? "Updating Articles…"
              : `Checking ${completed} of ${total} ${total === 1 ? "Publication" : "Publications"}…`);
          },
          onBatch: async () => {
            // Ingestion may start from cached sources, but every paint must read
            // only after the POST has applied authoritative membership/scopes.
            await awaitWithAbort(authorityReady, signal);
            await updateArticles();
          },
        });
        let seed: Promise<{ error: unknown }> | undefined;
        try {
          const sidebarSignal = AbortSignal.any([signal, AbortSignal.timeout(MANUAL_SIDEBAR_REFRESH_TIMEOUT_MS)]);
          // Queue authority first: seed enrollment shares the Gateway nonce lane
          // and can otherwise consume the POST's deadline before it starts.
          const sidebarRequest = awaitWithAbort(refreshPublicationSidebar(oauth, sidebarSignal), sidebarSignal);
          // Observe errors immediately while the POST is pending. Only the
          // authoritative source set can decide whether a seed failure is relevant.
          seed = seedRows ? checkSources(seedRows).then(
            () => ({ error: undefined as unknown }), error => ({ error })
          ) : undefined;
          const response = await sidebarRequest;
          assertSession();
          if (response.viewerDid !== did) throw new Error("Publication details are unavailable. Try Refresh again.");
          // The POST returns the complete authoritative sidebar. Supersede any
          // older initial stream without selecting an article or replacing history.
          streamGenerationRef.current += 1;
          const previousSnapshot = qc.getQueryData<PublicationSidebarProjection>(queryKey);
          const previous = previousSnapshot?.viewerDid === did ? previousSnapshot : undefined;
          const retainedFollowingIds = new Set(response.retainedFollowingPublicationIds ?? []);
          const following = new Map(response.followingTabPublications.map(row => [row.publicationId, row]));
          for (const row of previous?.followingTabPublications ?? []) {
            if (retainedFollowingIds.has(row.publicationId) && !following.has(row.publicationId)) following.set(row.publicationId, row);
          }
          const allRows = new Map(response.allPublicationRows.map(row => [row.publicationId, row]));
          for (const row of following.values()) if (!allRows.has(row.publicationId)) allRows.set(row.publicationId, row);
          const projection = { ...response, followingTabPublications: [...following.values()], allPublicationRows: [...allRows.values()] };
          const readChanged = readFeedRefreshRevision(qc, oauth) !== readRevision;
          if (readChanged || projection.unreadCountsByPublicationId == null) {
            // The membership response does not recount. Preserve the count map
            // and its per-publication evidence as one snapshot.
            projection.unreadCountsByPublicationId = previous?.unreadCountsByPublicationId;
            projection.unreadCountsFreshnessByPublicationId = previous?.unreadCountsFreshnessByPublicationId;
            projection.unreadCountsGeneration = previous?.unreadCountsGeneration;
            projection.unreadCountsAccuracy = previous?.unreadCountsAccuracy;
            projection.unreadCountsCountedAt = previous?.unreadCountsCountedAt;
          }
          qc.setQueryData(queryKey, projection);
          setStreamProjection(undefined);
          setProjectionError(null);
          setSidebarFetching(false);
          setFolderPublicationsLoading(false);
          setBootstrapStreamComplete(true);
          authoritativeApplied = true;
          releaseAuthority();
          const outcome = await seed;
          assertSession();
          const currentRows = () => readerRefreshRows(qc, did, qc.getQueryData<PublicationSidebarProjection>(queryKey) ?? projection);
          const rows = currentRows();
          let sourceFailure: unknown;
          if (seed) {
            const cachedKey = readerRefreshSourcesKey(seedRows!);
            const authoritativeKey = readerRefreshSourcesKey(rows);
            if (JSON.stringify(cachedKey) === JSON.stringify(authoritativeKey)) {
              sourceFailure = outcome?.error;
            } else {
              // Removed sources cannot fail the current scope. Every seed worker
              // has settled before rechecking the authoritative source set.
              try { await checkSources(rows); } catch (error) {
                assertSession();
                sourceFailure = error;
              }
            }
          } else {
            try { await checkSources(rows); } catch (error) {
              assertSession();
              sourceFailure = error;
            }
          }
          assertSession();
          if (privateRSSPartial && !sourceFailure) {
            sourceFailure = new ReaderRefreshWarning("Some Sources Unavailable",
              "Some private feeds could not be checked. Previously loaded articles are still available.");
          }
          setRefreshMessage("Updating Unread Counts…");
          let countAccuracy;
          try {
            countAccuracy = await refreshReaderUnreadCounts({ queryClient: qc, viewerDid: did, oauthSession: oauth, publicationIds: currentRows().map(row => row.publicationId), signal, isCurrentSession: () => getOAuthSession() === oauth });
          } catch (error) {
            assertSession();
            if (error instanceof DOMException && error.name === "AbortError") throw error;
            const timedOut = error instanceof DOMException && error.name === "TimeoutError";
            const detail = timedOut ? "took too long to update" : "could not be updated";
            if (sourceFailure) {
              const cause = new AggregateError([sourceFailure, error]);
              const message = `Unread counts also ${detail}. ${sourceFailure instanceof Error ? sourceFailure.message : ""}`;
              if (sourceFailure instanceof PublicationSourceRefreshError || sourceFailure instanceof ReaderRefreshWarning) {
                throw new ReaderRefreshWarning("Sources and Unread Counts Unavailable", message, { cause },
                  sourceFailure instanceof PublicationSourceRefreshError ? sourceFailure : undefined);
              }
              throw new Error(message, { cause });
            }
            throw new ReaderRefreshWarning("Articles Updated — Unread Counts Unavailable",
              `Unread counts ${detail}. Try Refresh again.`, { cause: error });
          }
          assertSession();
          if (sourceFailure) throw sourceFailure;
          const newArticleCount = newArticleIds.size;
          const articleStatus = newArticleCount > 0 ? `${newArticleCount} New ${newArticleCount === 1 ? "Article" : "Articles"} Loaded` : "Refresh Complete";
          setRefreshMessage(countAccuracy === "estimated" ? `${articleStatus} — Unread Counts Estimated` : articleStatus);
          toast.success(articleStatus, { id: REFRESH_TOAST, description: countAccuracy === "estimated" ? "Unread counts are estimated." : undefined });
        } finally {
          // POST failure, cancellation, and account changes own the seed too.
          // Its helper drains any in-flight paint before this refresh settles.
          controller.abort();
          await seed;
        }
      })().finally(() => {
        if (manualRefreshRef.current?.controller === controller) manualRefreshRef.current = null;
      });
      manualRefreshRef.current = { controller, task };
      return task;
    },
  });

  // Explicit refresh owns its count requests; do not compete for its auth lane.
  useRecoverMissingUnreadCounts(mergedProjection, !refresh.isPending && (bootstrapStreamComplete || projectionError != null));

  const refreshUnreadCountsFromAppViewImpl = useCallback(async (oauth: OAuthSession, signal: AbortSignal, revision: number, force = false) => {
    if (getOAuthSession() !== oauth || oauth.did !== did || signal.aborted) return;

    const completed = bootstrapCompletedAtRef.current;
    if (
      !force &&
      completed?.did === did &&
      Date.now() - completed.completedAt < 5000
    ) {
      return;
    }

    const projection = qc.getQueryData<PublicationSidebarProjection>(
      PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did)
    );
    if (!projection) return;

    const publicationIds = [
      ...new Set(sidebarPublicationRows(projection).map((row) => row.publicationId)),
    ];
    if (publicationIds.length === 0) return;

    try {
      const countSnapshot = await fetchAppViewUnreadCounts(oauth, publicationIds, signal);
      if (signal.aborted || getOAuthSession() !== oauth || readFeedRefreshRevision(qc, oauth) !== revision) return;
      qc.setQueryData<PublicationSidebarProjection>(
        PUBLICATION_SIDEBAR_PROJECTION_QUERY_KEY(did),
        (current) =>
          current && readFeedRefreshRevision(qc, oauth) === revision
            ? applyUnreadCountsEvent(current, countSnapshot.counts, {
                replacePublicationIds: publicationIds,
                generation: countSnapshot.generation,
                accuracy: countSnapshot.accuracy,
                countedAt: countSnapshot.countedAt,
              })
            : current
      );
    } catch {
      /* best-effort cross-client sync */
    }
  }, [did, getOAuthSession, qc]);

  const refreshUnreadCountsFromAppView = useCallback((options?: { force?: boolean }) => {
    const oauth = getOAuthSession();
    if (!oauth || oauth.did !== did) return Promise.resolve();
    const force = options?.force === true;
    const delayMs = force ? 50 : 300;
    const revision = readFeedRefreshRevision(qc, oauth);
    const existing = unreadRefreshRef.current;
    if (existing?.oauth === oauth && existing.revision === revision && (!force || existing.timer != null)) {
      if (existing.timer != null) {
        existing.force = existing.force || force;
        clearTimeout(existing.timer);
        existing.timer = setTimeout(existing.start, delayMs);
      }
      return existing.task;
    }
    existing?.controller.abort();
    const controller = new AbortController();
    let resolve!: () => void;
    const task = new Promise<void>(done => { resolve = done; });
    const pending = { oauth, revision, force, controller, task, timer: null as ReturnType<typeof setTimeout> | null, start: () => {} };
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      if (pending.timer != null) clearTimeout(pending.timer);
      controller.signal.removeEventListener("abort", settle);
      if (unreadRefreshRef.current === pending) unreadRefreshRef.current = null;
      resolve();
    };
    pending.start = () => {
      pending.timer = null;
      const startRevision = pending.force ? readFeedRefreshRevision(qc, oauth) : pending.revision;
      pending.revision = startRevision;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
      void refreshUnreadCountsFromAppViewImpl(oauth, signal, startRevision, pending.force).finally(settle);
    };
    unreadRefreshRef.current = pending;
    controller.signal.addEventListener("abort", settle, { once: true });
    pending.timer = setTimeout(pending.start, delayMs);
    return task;
  }, [did, getOAuthSession, qc, refreshUnreadCountsFromAppViewImpl]);

  // Confirmed PDS/Space read-state syncs update AppView's materialized read marks
  // asynchronously; fetch fresh unread counts because invalidating the cached
  // sidebar projection query alone only returns the local snapshot.
  useEffect(() => {
    if (!did) return;
    const onConfirmed = (event: Event) => {
      const detail = (event as CustomEvent<{ viewerDid?: string; kind?: string }>).detail;
      if (detail?.viewerDid !== did || detail.kind !== "confirmed") return;
      void refreshUnreadCountsFromAppView({ force: true });
    };
    window.addEventListener(PDS_READ_STATE_SYNC_EVENT, onConfirmed);
    return () => window.removeEventListener(PDS_READ_STATE_SYNC_EVENT, onConfirmed);
  }, [did, refreshUnreadCountsFromAppView]);

  useEffect(() => {
    return () => {
      unreadRefreshRef.current?.controller.abort();
    };
  }, [did, getOAuthSession, oauthSessionReloadSeq]);

  const bootstrap: SidebarBootstrapState = useMemo(
    () => ({
      streamSelectedPublicationId,
      sidebarFetching,
      bootstrapStreamComplete,
      folderPublicationsLoading,
      hasSidebarSnapshot,
      sidebarListsLoading,
      foldersListLoading,
      subscribedPublicationsLoading,
      followingPublicationsLoading,
      folderPublicationsListLoading,
      projectionError,
      refresh,
      refreshMessage,
      refreshUnreadCountsFromAppView,
      viewerDid: session?.did,
    }),
    [
      streamSelectedPublicationId,
      sidebarFetching,
      bootstrapStreamComplete,
      folderPublicationsLoading,
      hasSidebarSnapshot,
      sidebarListsLoading,
      foldersListLoading,
      subscribedPublicationsLoading,
      followingPublicationsLoading,
      folderPublicationsListLoading,
      projectionError,
      refresh,
      refreshMessage,
      refreshUnreadCountsFromAppView,
      session?.did,
    ]
  );

  const normalizedCachedProjection = cachedProjection ?? undefined;

  const value = useMemo(
    (): PublicationSidebarContextValue => ({
      mergedProjection,
      cachedProjection: normalizedCachedProjection,
      projectionState,
      unreadCountsByPublicationId,
      bootstrap,
    }),
    [
      mergedProjection,
      normalizedCachedProjection,
      projectionState,
      unreadCountsByPublicationId,
      bootstrap,
    ]
  );

  return (
    <PublicationSidebarContext.Provider value={value}>
      {children}
    </PublicationSidebarContext.Provider>
  );
}

function usePublicationSidebarContext(): PublicationSidebarContextValue {
  const ctx = useContext(PublicationSidebarContext);
  if (!ctx) {
    throw new Error(
      "useSidebarProjection/useSidebarBootstrap requires PublicationSidebarProvider"
    );
  }
  return ctx;
}

/** Read-only sidebar projection and derived publication lists. */
export function useSidebarProjection() {
  const { mergedProjection, cachedProjection, projectionState, unreadCountsByPublicationId } =
    usePublicationSidebarContext();

  return useMemo(
    () => ({
      publicationSidebarProjection: mergedProjection,
      cachedProjection,
      folders: projectionState?.folders ?? [],
      prefsMap: projectionState?.prefsMap ?? new Map(),
      allPublicationRows: projectionState?.allPublicationRows ?? [],
      folderMap: projectionState?.folderMap ?? new Map(),
      myPublications: projectionState?.myPublications ?? [],
      unfolderedPubs: projectionState?.unfolderedPubs ?? [],
      followingTabPublications: projectionState?.followingTabPublications ?? [],
      sidebarRowsById: projectionState?.sidebarRowsById,
      enrollAuthorDids: projectionState?.enrollAuthorDids ?? [],
      unreadCountsByPublicationId,
      unreadCountsLoading: false,
    }),
    [
      mergedProjection,
      cachedProjection,
      projectionState,
      unreadCountsByPublicationId,
    ]
  );
}

/** Publication rows for components that may also render outside the reader shell. */
export function useOptionalSidebarPublicationRows() {
  const context = useContext(PublicationSidebarContext);
  return context?.projectionState?.allPublicationRows ?? EMPTY_PUBLICATION_ROWS;
}

/** Bootstrap stream lifecycle, loading flags, and refresh actions. */
export function useSidebarBootstrap(): SidebarBootstrapState {
  return usePublicationSidebarContext().bootstrap;
}
