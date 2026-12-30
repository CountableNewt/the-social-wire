"use client";

import { EnsureSocialHomeAccountProvider, useSocialHomeAccount } from "@/contexts/SocialHomeAccountContext";
import { useSocialPaneFeed } from "@/contexts/SocialPaneFeedContext";
import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { SocialModerationRecovery } from "./SocialModerationRecovery";
import { useSocialNavigationTiming } from "@/hooks/useSocialNavigationTiming";
import { useFeedFirstContentTiming } from "@/hooks/useFeedFirstContentTiming";

import { RefreshCw } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { Button } from "@/components/ui/button";
import { useKeyboardShortcutHandlers } from "@/contexts/KeyboardShortcutsContext";
import { findElementByDataAttribute } from "@/lib/keyboardShortcuts";
import { useAuth } from "@/hooks/useAuth";
import { useSelectedAppView } from "@/hooks/useSelectedAppView";
import { BLUESKY_APPVIEW, setSelectedAppView } from "@/lib/appViewSelection";
import { useBlueskySocialCatalog } from "@/hooks/useBlueskySocialCatalog";
import { useBlueskySocialTimeline } from "@/hooks/useBlueskySocialTimeline";
import { useSavedFeedCandidates } from "@/hooks/useSavedFeedCandidates";
import { useSavedFeedPosts } from "@/hooks/useSavedFeedPosts";
import { interleaveSavedFeedPosts } from "@/lib/interleaveSavedFeedPosts";
import { useSocialFeedScroll } from "@/hooks/useSocialFeedScroll";
import { useSocialPostNavigation } from "@/hooks/useSocialPostNavigation";
import { flattenSocialPages, SOCIAL_FOLLOWING_FEED, socialErrorMessage, socialFeedFromSearchParams, socialPostIdentity } from "@/lib/blueskySocialClient";
import { GroupedSocialFeedPosts } from "./SocialFeedPosts";
import { SOCIAL_POST_SHORTCUT_EVENT } from "./SocialRepostButton";
import { SocialTimelineSkeleton } from "./SocialTimelineSkeleton";
import { moderateSocialPost } from "./socialModeration";
import { SocialFeedsSheet } from "./SocialFeedsSheet";
import { SocialHomeAccountSwitcher } from "./SocialHomeAccountSwitcher";
import { SocialComposeButton } from "./SocialComposeButton";
import { consumeSocialHomeRefresh, SOCIAL_HOME_REFRESH_EVENT } from "@/lib/socialHomeRefresh";
import { groupSocialFeedItems } from "@/lib/socialFeedGrouping";
import { resetSocialFeedViewport, SocialFeedViewportBoundary } from "./SocialFeedViewportBoundary";

export function SocialTimeline() {
  return <EnsureSocialHomeAccountProvider><SocialTimelineContent /></EnsureSocialHomeAccountProvider>;
}

function SocialTimelineContent() {
  const terms = useSocialTerminology();
  const params = useSearchParams();
  const paneFeed = useSocialPaneFeed();
  let feed = paneFeed?.feed ?? SOCIAL_FOLLOWING_FEED;
  let routeError: string | undefined;
  if (!paneFeed) {
    try { feed = socialFeedFromSearchParams(params); } catch (error) { routeError = socialErrorMessage(error); }
  }
  const { session } = useAuth();
  const homeAccount = useSocialHomeAccount();
  const activeDid = homeAccount?.actorDid || session?.did;
  const isDelegated = !!homeAccount?.isDelegated;
  const appView = useSelectedAppView();
  const navigation = useSocialPostNavigation();
  const [scrollReset, setScrollReset] = useState(0);
  const [focusedIdentity, setFocusedIdentity] = useState<string | null>(null);
  const catalog = useBlueskySocialCatalog({ actor: homeAccount?.actorScope });
  const cachedModeration = catalog.data?.moderation;
  const moderation = !routeError && cachedModeration?.userDid === activeDid ? cachedModeration : undefined;
  const timeline = useBlueskySocialTimeline(feed, moderation, homeAccount?.actorScope);
  const selected = catalog.data?.feeds.find(item => item.kind === feed.kind && item.uri === feed.uri) ?? feed;
  const pages = timeline.data?.pages;
  const { savedFeedPosts } = useSavedFeedPosts();
  const { items: candidates, refresh: refreshCandidates } = useSavedFeedCandidates(
    feed.kind === "following" && savedFeedPosts ? catalog.data?.feeds : undefined,
    moderation, pages?.length ?? 0, homeAccount?.actorScope,
  );
  const posts = useMemo(() => {
    if (!moderation || !pages) return [];
    const grouped = groupSocialFeedItems([...flattenSocialPages(pages), ...candidates], moderation)
      .filter(item => !moderateSocialPost(item.post, moderation).ui("contentList").filter);
    return interleaveSavedFeedPosts(grouped);
  }, [pages, moderation, candidates]);
  useSocialNavigationTiming(!!moderation && posts.length > 0);
  useFeedFirstContentTiming(`social:${activeDid}:${feed.kind}:${feed.uri ?? ""}`, !!moderation && posts.length > 0, !timeline.isFetchedAfterMount);
  const delegatedSessionError = isDelegated ? homeAccount?.sessionError : undefined;
  const backgroundError = !delegatedSessionError && moderation && timeline.data ? (catalog.isError ? socialErrorMessage(catalog.error) : timeline.isError && !timeline.isFetchNextPageError ? socialErrorMessage(timeline.error) : undefined) : undefined;
  const error = routeError || delegatedSessionError || (!backgroundError && catalog.isError ? socialErrorMessage(catalog.error) : !backgroundError && timeline.isError && !timeline.isFetchNextPageError ? socialErrorMessage(timeline.error) : undefined);
  const refreshError = backgroundError ?? (timeline.refreshError ? socialErrorMessage(timeline.refreshError) : undefined);
  const loading = !error && (!!homeAccount?.sessionLoading || catalog.isPending || timeline.isPending);
  const scrollContainer = useSocialFeedScroll(activeDid, `${feed.kind}:${feed.uri ?? ""}`, !loading && !error && !!moderation);

  const refetchSafety = catalog.refetchSafety;
  const refreshFirstPage = timeline.refreshFirstPage;
  const refresh = useCallback(async () => {
    setScrollReset(value => value + 1);
    resetSocialFeedViewport(scrollContainer.current);
    void refreshCandidates?.();
    await refreshFirstPage(async () => (await refetchSafety()).moderation);
  }, [refetchSafety, refreshFirstPage, refreshCandidates, scrollContainer]);

  const focusedPostIndex = useMemo(() => {
    if (!focusedIdentity) return -1;
    return posts.findIndex(item => socialPostIdentity(item) === focusedIdentity);
  }, [focusedIdentity, posts]);
  const focusedPost = focusedPostIndex >= 0 ? posts[focusedPostIndex] : undefined;

  const findFocusedRowElement = useCallback((): HTMLElement | null => {
    if (!focusedPost || !scrollContainer.current) return null;
    return findElementByDataAttribute(
      scrollContainer.current,
      "data-social-feed-row",
      socialPostIdentity(focusedPost),
    );
  }, [focusedPost, scrollContainer]);

  const focusPostAt = useCallback((index: number): boolean => {
    const target = posts[index];
    if (!target) return false;
    const id = socialPostIdentity(target);
    setFocusedIdentity(id);
    const node = findElementByDataAttribute(
      scrollContainer.current,
      "data-social-feed-row",
      id,
    );
    node?.scrollIntoView?.({ block: "nearest" });
    return true;
  }, [posts, scrollContainer]);

  const clickFocusedPostAction = useCallback((action: "like" | "reply" | "bookmark"): boolean => {
    const row = findFocusedRowElement();
    if (!row) return false;
    const buttons = row.querySelectorAll<HTMLButtonElement>(`[data-social-action="${action}"]`);
    const targetButton = buttons.item(buttons.length - 1);
    if (!targetButton || targetButton.disabled) return false;
    targetButton.click();
    return true;
  }, [findFocusedRowElement]);

  const dispatchFocusedRepostAction = useCallback((action: "repost" | "quote"): boolean => {
    const row = findFocusedRowElement();
    if (!row) return false;
    const hosts = row.querySelectorAll<HTMLElement>("[data-social-repost-host]");
    const host = hosts.item(hosts.length - 1);
    if (!host) return false;
    host.dispatchEvent(new CustomEvent(SOCIAL_POST_SHORTCUT_EVENT, { detail: { action } }));
    return true;
  }, [findFocusedRowElement]);

  useKeyboardShortcutHandlers({
    nextItem: () => {
      if (posts.length === 0) return false;
      const nextIndex = focusedPostIndex < 0 ? 0 : Math.min(posts.length - 1, focusedPostIndex + 1);
      return focusPostAt(nextIndex);
    },
    previousItem: () => {
      if (posts.length === 0) return false;
      const prevIndex = focusedPostIndex <= 0 ? 0 : focusedPostIndex - 1;
      return focusPostAt(prevIndex);
    },
    openItem: () => {
      if (!focusedPost) return false;
      navigation.openPost(focusedPost.post.uri);
      return true;
    },
    likeItem: () => clickFocusedPostAction("like"),
    replyItem: () => clickFocusedPostAction("reply"),
    bookmarkItem: () => clickFocusedPostAction("bookmark"),
    repostItem: () => dispatchFocusedRepostAction("repost"),
    quoteItem: () => dispatchFocusedRepostAction("quote"),
    refreshSocial: () => {
      if (routeError || timeline.isFetching || timeline.isRefreshing) return true;
      scrollContainer.current?.scrollTo?.({ top: 0 });
      void refresh();
      return true;
    },
  });

  useEffect(() => {
    const returnHome = () => {
      if (routeError || feed.kind !== "following" || !consumeSocialHomeRefresh()) return;
      if (scrollContainer.current) scrollContainer.current.scrollTop = 0;
      // The cold query already requests current moderation and the first page.
      // Home still refreshes cached results and retries a previously failed load.
      if (pages || catalog.isError || timeline.isError) void refresh();
    };
    window.addEventListener(SOCIAL_HOME_REFRESH_EVENT, returnHome);
    returnHome();
    return () => window.removeEventListener(SOCIAL_HOME_REFRESH_EVENT, returnHome);
  }, [refresh, routeError, feed.kind, scrollContainer, pages, catalog.isError, timeline.isError]);

  return <div className="relative flex min-h-0 w-full flex-1 flex-col">
    <FeedHeader title={selected.name} subtitle={appView.id === "bluesky" ? "Social" : `Social · ${appView.label}`}>
      <div className="flex w-full min-w-0 items-center justify-end gap-1.5 sm:w-auto sm:gap-2">
        <SocialHomeAccountSwitcher />
        <SocialFeedsSheet />
        <Button variant="ghost" size="icon" className="size-9 shrink-0" aria-label="Refresh Social Feed" disabled={!!routeError || !!delegatedSessionError || !!homeAccount?.sessionLoading || timeline.isFetching || timeline.isRefreshing} onClick={() => { void refresh(); }}>
          <RefreshCw data-icon="inline-start" />
        </Button>
      </div>
    </FeedHeader>
    <div ref={scrollContainer} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-24" key={`${activeDid}:${feed.kind}:${feed.uri}`}>
      {(error ?? refreshError)?.includes("moderation settings") ? <section aria-label="Moderation Recovery" className="mx-auto flex max-w-2xl flex-col items-start gap-3 p-6"><SocialModerationRecovery error={(error ?? refreshError)!} /></section> : null}
      {catalog.data?.metadataError ? <section role="status" className="mx-auto max-w-2xl p-3 text-sm text-muted-foreground">
        Saved Feed Details Unavailable. {catalog.data.metadataError}
      </section> : null}
      {refreshError && !error ? <section role="alert" className="mx-auto flex max-w-2xl flex-col items-start gap-3 p-6">
        <h2 className="text-lg font-semibold">Social Refresh Unavailable</h2><p className="text-sm text-muted-foreground">{refreshError}</p>
        <Button variant="outline" disabled={timeline.isRefreshing} onClick={() => { void refresh(); }}>Retry</Button>
      </section> : null}
      {error ? <section role="alert" className="mx-auto flex max-w-2xl flex-col items-start gap-3 p-6">
        <h2 className="text-lg font-semibold">Social Feed Unavailable</h2><p className="text-sm text-muted-foreground">{error}</p>
        <div className="flex flex-wrap gap-2">
          {delegatedSessionError ? <Button variant="outline" onClick={() => { homeAccount?.retrySession(); }}>Retry</Button> : !routeError ? <Button variant="outline" onClick={() => { void refresh(); }}>Retry</Button> : null}
          {isDelegated && session?.did ? <Button variant="outline" onClick={() => { homeAccount?.selectAccount(session.did); }}>Switch to Personal Account</Button> : null}
          {appView.id !== "bluesky" ? <Button variant="outline" onClick={() => { setSelectedAppView(BLUESKY_APPVIEW); window.location.reload(); }}>Switch to Bluesky</Button> : null}
        </div>
      </section> : loading ? <SocialTimelineSkeleton /> : moderation ? <div className="mx-auto flex max-w-2xl flex-col gap-4 p-3 sm:p-4">
        <SocialFeedViewportBoundary container={scrollContainer} scope={`${activeDid}:${feed.kind}:${feed.uri ?? ""}`} resetKey={scrollReset}>
          <GroupedSocialFeedPosts items={posts} moderation={moderation} focusedIdentity={focusedPost ? socialPostIdentity(focusedPost) : null} actor={homeAccount?.actorScope} />
        </SocialFeedViewportBoundary>
        {posts.length === 0 ? <section className="flex flex-col gap-2 px-2 py-10 text-center">
          <h2 className="text-lg font-semibold">No {terms.posts} to Show</h2>
          <p className="text-sm text-muted-foreground">{timeline.data?.pages.some(page => page.feed.length) ? `${terms.posts} on this page are hidden by your moderation settings.` : `New ${terms.posts} will appear here when this feed updates.`}</p>
        </section> : null}
        {timeline.isFetchNextPageError ? <p role="alert" className="px-2 text-sm text-destructive">Older {terms.posts} could not be loaded. {socialErrorMessage(timeline.error)} Use Load More to retry.</p> : null}
        {timeline.hasNextPage ? <Button variant="outline" disabled={timeline.isFetchingNextPage || timeline.isRefreshing} onClick={() => { void timeline.fetchNextPage(); }}>{timeline.isFetchingNextPage ? "Loading…" : "Load More"}</Button> : null}
      </div> : null}
    </div>
    <SocialComposeButton key={activeDid} defaultActorDid={activeDid} startedFromFeed={feed.kind === "feed" ? feed.uri : undefined} />
  </div>;
}
