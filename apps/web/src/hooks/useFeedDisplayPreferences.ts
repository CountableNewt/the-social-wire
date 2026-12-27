"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  accountPreferencesQueryKey,
  useAccountPreferences,
} from "@/hooks/useReadLaterPreferences";
import { usePDSClient } from "@/hooks/usePDSClient";
import { useAuth } from "@/hooks/useAuth";
import type { PDSClient, PreferencesRecord, RepoRecord } from "@/lib/pdsClient";
import { ownsPreferenceRecord } from "@/lib/personalSpaceClient";
import type { NavigationID } from "@/lib/sidebarNavigation";
import type { SidebarToolID } from "@/lib/sidebarTools";
import { fetchSyncPreferences } from "@/lib/syncPreferencesClient";
import { toast } from "@/lib/toast";
import {
  DEFAULT_FEED_DISPLAY_PREFERENCES,
  TOP_LEVEL_FEEDS,
  loadCachedFeedDisplayPreferences,
  normalizeFeedDisplayPreferences,
  saveCachedFeedDisplayPreferences,
  type FeedDisplayPreferences,
  type TopLevelFeed,
} from "@/lib/feedPreferences";

const PREFERENCES_TOAST = "feed-display-preferences";

type ToolPreferenceUpdate = Pick<PreferencesRecord, "showToolsSection" | "hiddenTools">;

type PreferenceMutation = {
  toolUpdate?: ToolPreferenceUpdate;
  next: FeedDisplayPreferences;
  viewerDid?: string;
  oauth: ReturnType<ReturnType<typeof useAuth>["getOAuthSession"]>;
  client: PDSClient | null;
  previousPreferences: FeedDisplayPreferences;
  policyReady: boolean;
};

export function useFeedDisplayPreferences() {
  const { session, getOAuthSession } = useAuth();
  const client = usePDSClient();
  const queryClient = useQueryClient();
  const accountPreferences = useAccountPreferences();
  const viewerDid = session?.did;
  const auth = useRef({ viewerDid, getOAuthSession });
  useLayoutEffect(() => { auth.current = { viewerDid, getOAuthSession }; }, [viewerDid, getOAuthSession]);
  const [optimistic, setOptimistic] = useState<{ viewerDid?: string; value: FeedDisplayPreferences } | null>(null);
  const [cached, setCached] = useState<{ viewerDid: string; value: FeedDisplayPreferences } | null>(null);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const value = viewerDid && typeof window !== "undefined" ? loadCachedFeedDisplayPreferences(window.localStorage, viewerDid) : null;
      setCached(value && viewerDid ? { viewerDid, value } : null);
    });
    return () => { cancelled = true; };
  }, [viewerDid]);

  const serverRecord = accountPreferences.data;
  const serverPreferences = serverRecord && ownsPreferenceRecord(serverRecord, viewerDid) ? serverRecord.value : undefined;
  const currentOptimistic = optimistic && optimistic.viewerDid === viewerDid ? optimistic.value : null;
  const currentCached = cached && cached.viewerDid === viewerDid ? cached.value : null;
  const preferences = useMemo(
    () => currentOptimistic ?? (serverPreferences ? normalizeFeedDisplayPreferences(serverPreferences) : currentCached ?? DEFAULT_FEED_DISPLAY_PREFERENCES),
    [currentCached, currentOptimistic, serverPreferences],
  );
  const automaticReadReady = !viewerDid || currentOptimistic !== null || currentCached !== null || serverRecord === null || serverPreferences !== undefined;
  const isCurrentActor = (input: PreferenceMutation) => auth.current.viewerDid === input.viewerDid && auth.current.getOAuthSession() === input.oauth;

  useEffect(() => {
    if (!session || !serverPreferences || typeof window === "undefined") return;
    const normalized = normalizeFeedDisplayPreferences(serverPreferences);
    saveCachedFeedDisplayPreferences(
      window.localStorage,
      session.did,
      normalized,
    );
  }, [serverPreferences, session]);

  const mutation = useMutation({
    mutationFn: async (input: PreferenceMutation) => {
      const { next, viewerDid: actorDid, oauth, client: actorClient } = input;
      if (!isCurrentActor(input)) throw new Error("Your account changed. Reopen Settings.");
      if (!actorClient || !actorDid || !oauth || oauth.did !== actorDid) throw new Error("PDS session required");
      const existing = queryClient.getQueryData<RepoRecord<PreferencesRecord> | null>(accountPreferencesQueryKey(actorDid)) ?? null;
      const saved = await actorClient.upsertPreferences(
        input.toolUpdate ?? {
          visibleFeeds: next.visibleFeeds,
          showSocial: next.showSocial,
          showPodcasts: next.showPodcasts,
          feedsWithUnreadCounts: next.feedsWithUnreadCounts,
          rssArticleOpenMode: next.rssArticleOpenMode,
          automaticallyMarkAsRead: next.automaticallyMarkAsRead,
          showTopLevelFeedUnreadCounts:
            next.feedsWithUnreadCounts.length > 0,
        },
        existing,
      );
      // Reconcile the authoritative private record, or the legacy Gateway cache on unsupported PDSes.
      if (!ownsPreferenceRecord(saved, actorDid)) throw new Error("These preferences belong to another account.");
      if (isCurrentActor(input)) {
        try {
          await fetchSyncPreferences(oauth, actorDid, undefined, true);
        } catch {
          // A cache refresh failure cannot undo a successful PDS write.
        }
      }
      return saved;
    },
    onMutate: async (input) => {
      toast.close(PREFERENCES_TOAST);
      const key = accountPreferencesQueryKey(input.viewerDid);
      await queryClient.cancelQueries({ queryKey: key });
      if (!isCurrentActor(input)) throw new Error("Your account changed. Reopen Settings.");
      if (!input.policyReady) throw new Error("Wait for your preferences to load before changing settings.");
      const previous = queryClient.getQueryData<RepoRecord<PreferencesRecord> | null>(key);
      if (previous && !ownsPreferenceRecord(previous, input.viewerDid)) throw new Error("These preferences belong to another account.");
      const normalized = normalizeFeedDisplayPreferences(input.next);
      setOptimistic({ viewerDid: input.viewerDid, value: normalized });
      if (input.viewerDid && typeof window !== "undefined") {
        setCached({ viewerDid: input.viewerDid, value: normalized });
        saveCachedFeedDisplayPreferences(window.localStorage, input.viewerDid, normalized);
      }
      queryClient.setQueryData<RepoRecord<PreferencesRecord> | null>(key, old => old ? ({
        ...old,
        uri: old.uri,
        cid: old?.cid ?? "",
        value: {
          ...old.value,
          updatedAt: new Date().toISOString(),
          ...normalized,
          showTopLevelFeedUnreadCounts: normalized.feedsWithUnreadCounts.length > 0,
        },
      }) : old);
      return { previous, previousPreferences: input.previousPreferences, key };
    },
    onSuccess: (saved, input) => {
      if (saved) queryClient.setQueryData(accountPreferencesQueryKey(input.viewerDid), saved);
      setOptimistic(previous => previous?.viewerDid === input.viewerDid ? null : previous);
    },
    onError: (error, input, context) => {
      const currentDid = auth.current.getOAuthSession()?.did ?? auth.current.viewerDid;
      if (auth.current.viewerDid === input.viewerDid && currentDid === input.viewerDid) {
        toast.error("Could Not Save Settings", { id: PREFERENCES_TOAST, description: error.message });
      }
      setOptimistic(previous => previous?.viewerDid === input.viewerDid ? null : previous);
      if (context) {
        queryClient.setQueryData(context.key, context.previous ?? null);
        if (input.viewerDid && typeof window !== "undefined") {
          setCached(previous => auth.current.viewerDid === input.viewerDid ? { viewerDid: input.viewerDid!, value: context.previousPreferences } : previous);
          saveCachedFeedDisplayPreferences(window.localStorage, input.viewerDid, context.previousPreferences);
        }
      }
      void queryClient.invalidateQueries({ queryKey: accountPreferencesQueryKey(input.viewerDid) });
    },
  });
  const mutatePreferences = useCallback((next: FeedDisplayPreferences, toolUpdate?: ToolPreferenceUpdate) => mutation.mutate({ next, toolUpdate, viewerDid, oauth: getOAuthSession(), client, previousPreferences: preferences, policyReady: automaticReadReady }), [mutation, viewerDid, getOAuthSession, client, preferences, automaticReadReady]);

  const setFeedVisible = useCallback(
    (feed: TopLevelFeed, visible: boolean) => {
      const visibleFeeds = visible
        ? TOP_LEVEL_FEEDS.filter(
            (candidate) =>
              candidate === feed || preferences.visibleFeeds.includes(candidate),
          )
        : preferences.visibleFeeds.filter((candidate) => candidate !== feed);
      mutatePreferences({
        ...preferences,
        visibleFeeds,
        feedsWithUnreadCounts: visible
          ? preferences.feedsWithUnreadCounts
          : preferences.feedsWithUnreadCounts.filter(
              (candidate) => candidate !== feed,
            ),
      });
    },
    [mutatePreferences, preferences],
  );

  const setFeedUnreadCountVisible = useCallback(
    (feed: TopLevelFeed, show: boolean) => {
      if (!preferences.visibleFeeds.includes(feed)) return;
      const feedsWithUnreadCounts = show
        ? TOP_LEVEL_FEEDS.filter(
            (candidate) =>
              candidate === feed ||
              preferences.feedsWithUnreadCounts.includes(candidate),
          )
        : preferences.feedsWithUnreadCounts.filter(
            (candidate) => candidate !== feed,
          );
      mutatePreferences({
        ...preferences,
        feedsWithUnreadCounts,
      });
    },
    [mutatePreferences, preferences],
  );

  const setDiscoveryFeedVisible = useCallback(
    (feed: "social" | "podcasts", visible: boolean) => {
      mutatePreferences({
        ...preferences,
        ...(feed === "podcasts" ? { showPodcasts: visible } : { showSocial: visible }),
      });
    },
    [mutatePreferences, preferences],
  );

  const setRssArticleOpenInReader = useCallback(
    (openInReader: boolean) => {
      mutatePreferences({
        ...preferences,
        rssArticleOpenMode: openInReader ? "reader" : "original",
      });
    },
    [mutatePreferences, preferences],
  );

  const setNavigationVisible = (id: NavigationID | SidebarToolID, visible: boolean) => {
    if (visible === !preferences.hiddenTools.includes(id)) return;
    const hiddenTools = visible ? preferences.hiddenTools.filter(tool => tool !== id) : [...preferences.hiddenTools, id];
    mutatePreferences({ ...preferences, hiddenTools }, { hiddenTools });
  };

  return {
    preferences,
    setNavigationVisible: (id: NavigationID, visible: boolean) => setNavigationVisible(id, visible),
    automaticReadReady,
    setFeedVisible,
    setDiscoveryFeedVisible,
    setToolsSectionVisible: (showToolsSection: boolean) => mutatePreferences({ ...preferences, showToolsSection }, { showToolsSection }),
    setToolVisible: (id: SidebarToolID, visible: boolean) => {
      if (preferences.showToolsSection) setNavigationVisible(id, visible);
    },
    setFeedUnreadCountVisible,
    setRssArticleOpenInReader,
    setAutomaticallyMarkAsRead: (enabled: boolean) => mutatePreferences({ ...preferences, automaticallyMarkAsRead: enabled }),
    isLoading: accountPreferences.isLoading,
    isPending: !automaticReadReady || mutation.isPending && mutation.variables?.viewerDid === viewerDid,
    error: mutation.variables?.viewerDid === viewerDid ? mutation.error : null,
  };
}
