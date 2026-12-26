"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { validateSocialPostRecord } from "@/lib/socialPostRecord";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppBskyFeedDefs } from "@atproto/api";
import { ArrowLeft } from "lucide-react";
import { FeedHeader } from "@/components/FeedHeader/FeedHeader";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useBlueskySocialCatalog } from "@/hooks/useBlueskySocialCatalog";
import { useBlueskyPostThread } from "@/hooks/useBlueskyPostThread";
import { useSocialThreadNavigation } from "@/hooks/useSocialThreadNavigation";
import { isSocialPostUri } from "@/lib/socialPostNavigation";
import { socialErrorMessage } from "@/lib/blueskySocialClient";
import { socialReplyMetadata } from "@/lib/socialReplyMetadata";
import { collectSocialThreadReplies, socialThreadReplyIndent } from "@/lib/socialThreadReplies";
import { SocialPostQuotes } from "./SocialPostQuotes";
import { SocialPostCard } from "./SocialPostCard";
import { SocialAuthorThreadIndicator } from "./SocialAuthorThreadIndicator";
import { socialAuthorThreadRoot } from "@/lib/socialAuthorThread";
import { SocialPostActions } from "./SocialPostActions";
import { moderateSocialPost } from "./socialModeration";
import { isSocialInteractionHidden } from "@/lib/socialInteractionModeration";

export function SocialPostPage() {
  const { session } = useAuth();
  const params = useSearchParams();
  const uri = params?.get("uri");
  return <SocialPostViewer key={`${session?.did ?? ""}:${uri}`} uri={uri} />;
}

function SocialPostViewer({ uri }: { uri: string | null | undefined }) {
  const terms = useSocialTerminology();
  const { session } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const quotesSelected = params?.get("view") === "quotes";
  function selectQuotes(selected: boolean) {
    if (selected === quotesSelected) return;
    const next = new URLSearchParams(params?.toString());
    if (selected) next.set("view", "quotes");
    else next.delete("view");
    router.replace(`/social/post?${next}`, { scroll: false });
  }
  const threadNavigation = useSocialThreadNavigation();
  const restoreThread = threadNavigation.restore;
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(null);
  const restored = useRef(false);
  const catalog = useBlueskySocialCatalog();
  const moderation = !catalog.isError && catalog.data?.moderation.userDid === session?.did ? catalog.data?.moderation : undefined;
  const valid = isSocialPostUri(uri);
  const query = useBlueskyPostThread(valid ? uri : undefined, moderation);
  const thread = !query.isError && moderation ? query.data?.thread : undefined;
  const root: AppBskyFeedDefs.ThreadViewPost | undefined = AppBskyFeedDefs.isThreadViewPost(thread) ? thread as AppBskyFeedDefs.ThreadViewPost : undefined;
  const restorePosition = useCallback(() => {
    if (root && scrollContainer && !restored.current) restored.current = restoreThread(scrollContainer);
  }, [root, restoreThread, scrollContainer]);
  useEffect(() => {
    if (!quotesSelected) restorePosition();
  }, [quotesSelected, restorePosition]);
  const parents: AppBskyFeedDefs.PostView[] = [];
  const seen = new Set(root ? [root.post.uri] : []);
  let parent = root?.parent;
  while (AppBskyFeedDefs.isThreadViewPost(parent) && parents.length < 80 && !seen.has(parent.post.uri)) {
    seen.add(parent.post.uri); parents.unshift(parent.post); parent = parent.parent;
  }
  const ancestors = new Map(parents.map(post => [post.uri, post]));
  const replies = collectSocialThreadReplies(root, seen);
  const rootItem: AppBskyFeedDefs.FeedViewPost | undefined = root ? {
    post: root.post,
    reply: root.parent ? {
      root: { ...root.post, $type: "app.bsky.feed.defs#postView" },
      parent: AppBskyFeedDefs.isThreadViewPost(root.parent) ? { ...root.parent.post, $type: "app.bsky.feed.defs#postView" } : root.parent,
    } : undefined,
  } : undefined;
  const rootContent = root && moderation ? moderateSocialPost(root.post, moderation).ui("contentList") : undefined;
  const rootHidden = rootItem && moderation && (rootContent?.filter || isSocialInteractionHidden(rootItem, moderation));
  const showContext = root && !rootHidden && !rootContent?.blur && !rootContent?.noOverride && validateSocialPostRecord(root.post.record).success;
  const error = catalog.isError ? socialErrorMessage(catalog.error) : query.isError ? socialErrorMessage(query.error) : undefined;
  const openUri = (target: string) => {
    if (target !== uri) threadNavigation.openThread(target, scrollContainer);
  };
  const openPost = (post: AppBskyFeedDefs.PostView) => openUri(post.uri);
  return <div className="flex min-h-0 w-full flex-1 flex-col">
    <FeedHeader title={terms.post} subtitle="Conversation" leading={<Button variant="ghost" size="icon" aria-label="Back" title="Back" className="min-h-11 min-w-11" onClick={threadNavigation.back}><ArrowLeft aria-hidden="true" /></Button>} />
    <div ref={setScrollContainer} className="min-h-0 flex-1 overflow-y-auto overscroll-contain"><section aria-label={`${terms.post} Conversation`} className="relative mx-auto flex max-w-2xl flex-col gap-3 p-3 sm:p-4">
      {!valid ? <p role="alert">This {terms.post} link is invalid.</p> : error ? <div role="alert" className="flex flex-col items-start gap-3"><p>{error}</p><Button variant="outline" onClick={() => { if (catalog.isError) void catalog.refetch(); else void query.refetch(); }}>Retry</Button></div> : !moderation || query.isPending ? <p role="status">Loading conversation…</p> : !root || !rootItem || rootHidden ? <p>This conversation is unavailable.</p> : <>
        {showContext ? <SocialAuthorThreadIndicator item={rootItem} thread={socialAuthorThreadRoot(root)} moderation={moderation} onOpen={openUri} /> : null}
        {showContext ? parents.map(post => <SocialPostCard key={post.uri} item={{ post, reply: socialReplyMetadata({ post }, ancestors) }} moderation={moderation} onOpen={() => openPost(post)} onOpenPost={openPost} actions={<SocialPostActions post={post} moderation={moderation} />} />) : null}
        <SocialPostCard analyticsSurface="post-viewer" item={rootItem} moderation={moderation} detailedTimestamp onOpenPost={openPost} actions={<SocialPostActions post={root.post} moderation={moderation} />} />
        {showContext ? <>
        <div role="group" aria-label="Conversation Views" className="flex items-center gap-1 border-b pb-2">
          <Button size="sm" variant={quotesSelected ? "ghost" : "secondary"} aria-pressed={!quotesSelected} onClick={() => selectQuotes(false)}>Replies{root.post.replyCount !== undefined ? ` · ${root.post.replyCount}` : ""}</Button>
          <Button size="sm" variant={quotesSelected ? "secondary" : "ghost"} aria-pressed={quotesSelected} onClick={() => selectQuotes(true)}>Quotes{root.post.quoteCount !== undefined ? ` · ${root.post.quoteCount}` : ""}</Button>
        </div>
        {quotesSelected ? <SocialPostQuotes uri={root.post.uri} moderation={moderation} onOpenPost={openPost} onReady={restorePosition} /> : <section id="social-post-replies" aria-label="Replies" className="flex flex-col gap-3">
          <h2 className="sr-only">Replies</h2>
          {!replies.length && (root.post.replyCount ?? 0) > 0 ? <div className="text-sm text-muted-foreground">No visible replies returned. <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>Retry</Button></div> : !replies.length ? <p className="text-sm text-muted-foreground">No replies yet.</p> : replies.map(({ post, parent, depth, hasMore }) => {
            if (isSocialInteractionHidden({ post, reply: { root: { ...root.post, $type: "app.bsky.feed.defs#postView" }, parent: { ...parent, $type: "app.bsky.feed.defs#postView" } } }, moderation)) return null;
            const content = moderateSocialPost(post, moderation).ui("contentList");
            const showMore = hasMore && !content.filter && !content.blur && !content.noOverride && validateSocialPostRecord(post.record).success;
            return <div key={post.uri} data-thread-post-uri={post.uri} data-reply-depth={depth} className={`min-w-0 ${depth > 0 ? "border-l-2 border-border pl-2 sm:pl-3" : ""} ${socialThreadReplyIndent(depth)}`}>
              <SocialPostCard item={{ post, reply: { root: { ...root.post, $type: "app.bsky.feed.defs#postView" }, parent: { ...parent, $type: "app.bsky.feed.defs#postView" } } }} moderation={moderation} onOpen={() => openPost(post)} onOpenPost={openPost} actions={<SocialPostActions post={post} moderation={moderation} />} />
              {showMore ? <Button data-thread-show-more variant="ghost" className="mt-2 min-h-11 text-muted-foreground" onClick={() => threadNavigation.openThread(post.uri, scrollContainer)}>Show More</Button> : null}
            </div>;
          })}
        </section>}
        </> : null}
      </>}
    </section></div>
  </div>;
}
