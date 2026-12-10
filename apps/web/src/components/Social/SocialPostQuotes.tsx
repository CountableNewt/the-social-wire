"use client";

import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { useEffect } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { getBlueskyPostQuotes } from "@/lib/blueskyPostClient";
import { flattenSocialPages, nextSocialCursor, socialErrorMessage } from "@/lib/blueskySocialClient";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { isSocialInteractionHidden } from "@/lib/socialInteractionModeration";
import { socialLabelerDids } from "@/lib/socialQueryScope";
import { moderateSocialPost } from "./socialModeration";
import { SocialPostActions } from "./SocialPostActions";
import { SocialPostCard } from "./SocialPostCard";

export function SocialPostQuotes({ uri, moderation, onOpenPost, onReady }: { uri: string; moderation: ModerationOpts; onOpenPost: (post: AppBskyFeedDefs.PostView) => void; onReady: () => void }) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const query = useInfiniteQuery({
    queryKey: ["blueskySocial", session?.did, "quotes", oauthSessionReloadSeq, uri, socialLabelerDids(moderation)],
    enabled: !!session && session.did === moderation.userDid,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => {
      const oauth = getOAuthSession();
      if (!oauth) throw new Error(SCOPE_RECOVERY_MESSAGE);
      return getBlueskyPostQuotes({ session: oauth, uri, moderation, cursor: pageParam, signal });
    },
    getNextPageParam: (lastPage, _pages, _lastParam, pageParams) => nextSocialCursor(lastPage, pageParams),
    staleTime: 30_000,
    retry: false,
  });
  useEffect(() => {
    if (!query.isPending) onReady();
  }, [query.isPending, onReady]);
  const items = flattenSocialPages(query.data?.pages ?? []).filter(item =>
    !isSocialInteractionHidden(item, moderation) && !moderateSocialPost(item.post, moderation).ui("contentList").filter);
  return <section aria-label="Quotes" className="flex flex-col gap-3">
    {query.isPending ? <p role="status">Loading quotes…</p> : null}
    {query.isSuccess && !items.length && !query.hasNextPage ? <p className="text-sm text-muted-foreground">No quotes to show.</p> : null}
    {items.map(item => <div key={item.post.uri} data-thread-post-uri={item.post.uri}>
      <SocialPostCard item={item} moderation={moderation} onOpen={() => onOpenPost(item.post)} onOpenPost={onOpenPost} actions={<SocialPostActions post={item.post} moderation={moderation} />} />
    </div>)}
    {query.isError ? <div role="alert"><p>{socialErrorMessage(query.error)}</p>
      <Button variant="outline" onClick={() => { if (query.isFetchNextPageError) void query.fetchNextPage(); else void query.refetch(); }}>Retry</Button>
    </div> : query.hasNextPage ? <Button variant="outline" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>Load More Quotes</Button> : null}
  </section>;
}
