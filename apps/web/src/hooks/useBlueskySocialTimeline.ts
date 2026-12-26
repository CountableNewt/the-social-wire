"use client";

import { useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ModerationOpts } from "@atproto/api";
import type { SocialActorScope } from "@/contexts/SocialHomeAccountContext";
import { useAuth } from "@/hooks/useAuth";
import { getBlueskySocialPage, hydrateBlueskySocialPage, nextSocialCursor, type SocialFeed, type BlueskySocialPage } from "@/lib/blueskySocialClient";
import { coalesceFeedFirstPage } from "@/lib/feedRefreshCoordinator";
import { socialLabelerDids, socialModerationScope, socialTimelineKey } from "@/lib/socialQueryScope";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";

export function useBlueskySocialTimeline(feed: SocialFeed, moderation: ModerationOpts | undefined, actor?: SocialActorScope) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const client = useQueryClient();
  const delegated = !!actor?.isDelegated && !!actor.ownerDid && !!actor.actorDid;
  const targetDid = delegated ? actor.actorDid : (session?.did ?? "");
  const resolveOAuth = delegated ? actor.getOAuthSession : getOAuthSession;
  const sessionSeq = delegated ? actor.sessionGeneration : oauthSessionReloadSeq;
  const hasSession = delegated ? !!session && !!actor.getOAuthSession() : !!session;
  const catalogKey = delegated
    ? ["brandAccounts", actor.ownerDid, actor.actorDid, actor.sessionGeneration, "homeCatalog"]
    : ["blueskySocial", targetDid, "catalog", "cache-v1"];
  const timelineKey = (did: string, options: ModerationOpts | undefined) => {
    if (delegated) {
      return ["brandAccounts", actor.ownerDid, did, actor.sessionGeneration, "homeTimeline", feed.kind, feed.uri, socialLabelerDids(options)];
    }
    return socialTimelineKey(did, feed, options);
  };
  const key = timelineKey(targetDid, moderation);
  const moderationScope = socialModerationScope(moderation);
  const routeScope = JSON.stringify([targetDid, feed.kind, feed.uri, sessionSeq, delegated]);
  // Occurrence identity also retires work across A -> B -> A navigation.
  const route = useMemo(() => ({ scope: routeScope }), [routeScope]);
  const [safety, setSafety] = useState({ scope: moderationScope, generation: 0 });
  if (safety.scope !== moderationScope) setSafety({ scope: moderationScope, generation: safety.generation + 1 });
  const current = useRef({ route: route as object | undefined, safety, generation: 0 });
  useLayoutEffect(() => {
    current.current = { route, safety, generation: safety.generation };
  }, [route, safety]);
  useLayoutEffect(() => () => { current.current.route = undefined; }, []);
  type RefreshOwner = { route: object; generation: number; source: string; target?: string };
  const ownsRefresh = (owner: RefreshOwner) => current.current.route === owner.route && (
    (current.current.generation === owner.generation && current.current.safety.scope === owner.source)
    || (current.current.generation === owner.generation + 1 && current.current.safety.scope === owner.target)
  );
  const [refreshState, setRefreshState] = useState<{ owner: RefreshOwner; pending: boolean; error?: unknown }>();
  const query = useInfiniteQuery({
    queryKey: key,
    initialData: () => {
      if (delegated) return undefined;
      const legacy = client.getQueryCache().findAll({ queryKey: key.slice(0, 6) }).find(candidate => {
        const labelers = candidate.queryKey[6];
        return !!candidate.state.data && candidate.queryKey.length === key.length && Array.isArray(labelers) && labelers.every(did => typeof did === "string")
          && JSON.stringify([...new Set(labelers)].sort()) === JSON.stringify(key[6]);
      });
      return legacy?.state.data as InfiniteData<BlueskySocialPage, string | undefined> | undefined;
    },
    initialDataUpdatedAt: 1,
    enabled: hasSession && moderation?.userDid === targetDid,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => {
      actor?.assertCurrentActor?.();
      const oauth = resolveOAuth();
      if (!oauth) throw new Error(SCOPE_RECOVERY_MESSAGE);
      if (oauth.did !== targetDid || !moderation) throw new Error("Your account changed. Please reload this feed.");
      const fetchPage = async () => {
        const page = await getBlueskySocialPage({ session: oauth, feed, moderation, cursor: pageParam, signal, deferReplyHydration: true });
        actor?.assertCurrentActor?.();
        return page;
      };
      return pageParam === undefined ? coalesceFeedFirstPage(client, requestOwner(route, oauth), [...key, moderationScope, safety.generation], fetchPage, signal) : fetchPage();
    },
    getNextPageParam: (lastPage, _pages, _lastParam, pageParams) => nextSocialCursor(lastPage, pageParams),
    retry: false,
    staleTime: 30_000,
    gcTime: delegated ? 5 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000,
    // Returning to a post must restore the same loaded feed, even when stale.
    // New feed membership is loaded through refreshFirstPage / Home refresh.
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const pages = query.data?.pages;
  useEffect(() => {
    const oauth = resolveOAuth();
    if (!oauth || !moderation || moderation.userDid !== oauth.did || !pages?.length || pages.every(page => decoratedPages.has(page))) return;
    const controller = new AbortController();
    // Yield to the first content frame before optional upstream decoration.
    const timer = window.setTimeout(() => {
      void (async () => {
        const hydratedPages: BlueskySocialPage[] = [];
        for (const page of pages) {
          controller.signal.throwIfAborted();
          if (decoratedPages.has(page)) { hydratedPages.push(page); continue; }
          const hydrated = await hydrateBlueskySocialPage(oauth, page, controller.signal, moderation);
          decoratedPages.add(hydrated);
          hydratedPages.push(hydrated);
        }
        return hydratedPages;
      })().then(hydrated => {
        if (controller.signal.aborted || resolveOAuth() !== oauth) return;
        client.setQueryData<InfiniteData<BlueskySocialPage>>(key, current =>
          current?.pages === pages ? { ...current, pages: hydrated } : current);
      }).catch(() => { /* Keep moderated posts when optional reply context is unavailable. */ });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
    // The key follows the same pages; decoration must not restart on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, client, resolveOAuth, moderation]);
  const refreshFirstPage = async (loadModeration: ModerationOpts | (() => Promise<ModerationOpts>) | undefined = moderation) => {
    const oauth = resolveOAuth();
    const owner: RefreshOwner = { route, generation: current.current.generation, source: moderationScope };
    if (current.current.route !== route) return;
    setRefreshState({ owner, pending: true });
    try {
      const freshModeration = typeof loadModeration === "function" ? await loadModeration() : loadModeration;
      if (!oauth || !freshModeration || freshModeration.userDid !== oauth.did) throw new Error(SCOPE_RECOVERY_MESSAGE);
      owner.target = socialModerationScope(freshModeration);
      if (resolveOAuth() !== oauth || !ownsRefresh(owner)) return;
      const freshKey = timelineKey(oauth.did, freshModeration);
      const page = await coalesceFeedFirstPage(client, requestOwner(route, oauth), [...freshKey, owner.target, owner.generation + (owner.target === owner.source ? 0 : 1)], async () => {
        await client.cancelQueries({ queryKey: freshKey, exact: true });
        if (resolveOAuth() !== oauth || !ownsRefresh(owner)) throw new Error(SCOPE_RECOVERY_MESSAGE);
        actor?.assertCurrentActor?.();
        const fresh = await getBlueskySocialPage({ session: oauth, feed, moderation: freshModeration, deferReplyHydration: true });
        actor?.assertCurrentActor?.();
        return fresh;
      });
      // Allow the verified catalog target, but retire further settings changes.
      const catalogScope = socialModerationScope(client.getQueryData<{ moderation: ModerationOpts }>(catalogKey)?.moderation);
      const targetIsCurrent = current.current.safety.scope === owner.target
        || (typeof loadModeration === "function" && current.current.safety.scope === owner.source && catalogScope === owner.target);
      if (resolveOAuth() !== oauth || !ownsRefresh(owner) || !targetIsCurrent) return;
      client.setQueryData<InfiniteData<BlueskySocialPage>>(freshKey, { pages: [page], pageParams: [undefined] });
      setRefreshState({ owner, pending: false });
    } catch (error) {
      if (resolveOAuth() === oauth && ownsRefresh(owner)) setRefreshState({ owner, pending: false, error });
    }
  };
  const renderedGeneration = safety.generation;
  const activeRefresh = refreshState && refreshState.owner.route === route && (
    (refreshState.owner.generation === renderedGeneration && refreshState.owner.source === moderationScope)
    || (refreshState.owner.generation + 1 === renderedGeneration && refreshState.owner.target === moderationScope)
  ) ? refreshState : undefined;
  return { ...query, refreshFirstPage, refreshError: activeRefresh?.error, isRefreshing: activeRefresh?.pending ?? false };
}

const decoratedPages = new WeakSet<BlueskySocialPage>();

const requestOwners = new WeakMap<object, WeakMap<object, object>>();
/** A new visit or OAuth object cannot join a retired visit's page request. */
function requestOwner(route: object, oauth: object): object {
  let sessions = requestOwners.get(route);
  if (!sessions) { sessions = new WeakMap(); requestOwners.set(route, sessions); }
  let owner = sessions.get(oauth);
  if (!owner) { owner = {}; sessions.set(oauth, owner); }
  return owner;
}
