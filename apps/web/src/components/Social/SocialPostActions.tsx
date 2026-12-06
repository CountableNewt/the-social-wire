"use client";

import { Bookmark, Heart } from "lucide-react";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { useBlueskyBookmark } from "@/hooks/useBlueskyBookmarks";
import { useBlueskyPostEngagement } from "@/hooks/useBlueskyPostEngagement";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { SocialPermissionRecovery } from "./SocialPermissionRecovery";
import { socialErrorMessage } from "@/lib/blueskySocialClient";
import { formatSocialEngagementCount } from "@/lib/formatSocialEngagementCount";
import { SocialReplyButton } from "./SocialReplyButton";
import { SocialPostMenu } from "./SocialPostMenu";
import { SocialRepostButton } from "./SocialRepostButton";
import { useManagedSocialPost } from "@/hooks/useManagedSocialPost";

export function SocialPostActions({ post: source, moderation }: { post: AppBskyFeedDefs.PostView; moderation: ModerationOpts }) {
  const post = useManagedSocialPost(source, moderation.userDid);
  return post ? <ManagedSocialPostActions post={post} moderation={moderation} /> : null;
}

function ManagedSocialPostActions({ post, moderation }: { post: AppBskyFeedDefs.PostView; moderation: ModerationOpts }) {
  const { engagement, toggleLike, toggleRepost, isPending, error } = useBlueskyPostEngagement(post, moderation);
  const bookmark = useBlueskyBookmark(post, moderation);
  const button = "inline-flex min-h-8 min-w-8 items-center justify-center gap-2 rounded-lg px-1 transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50";
  return <div>
    <div className="flex flex-wrap items-start justify-between gap-2 sm:gap-6 text-sm text-muted-foreground" aria-label="Post Actions">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:gap-6">
      <SocialReplyButton post={post} className={button} moderation={moderation} />
      <SocialRepostButton post={post} moderation={moderation} className={`${button} ${engagement.repost ? "text-green-600 dark:text-green-400" : ""}`} reposted={!!engagement.repost} repostCount={engagement.repostCount} pending={isPending} onRepost={toggleRepost} />
      <button className={`${button} ${engagement.like ? "text-rose-600 dark:text-rose-400" : ""}`} title={`${engagement.likeCount} Likes`} aria-label={`Like (${engagement.likeCount})`} aria-pressed={!!engagement.like} disabled={isPending} onClick={toggleLike}><Heart className={`size-4 ${engagement.like ? "fill-current" : ""}`} /><span>{formatSocialEngagementCount(engagement.likeCount)}</span></button>
      </div>
      <div className="grid shrink-0 grid-cols-2 items-center gap-2">
      <button className={`${button} ${bookmark.saved ? "text-primary" : ""}`} aria-label={bookmark.saved ? "Remove Bookmark" : "Bookmark Post"} aria-pressed={bookmark.saved} disabled={bookmark.isPending} onClick={bookmark.toggle}><Bookmark className={`size-4 ${bookmark.saved ? "fill-current" : ""}`} /></button>
      <SocialPostMenu uri={post.uri} post={post} moderation={moderation} className={button} />
      </div>
    </div>
    {error ? <p role="alert" className="mt-2 text-xs text-destructive">{socialErrorMessage(error)}</p> : null}
    {error && socialErrorMessage(error) === SCOPE_RECOVERY_MESSAGE ? <SocialPermissionRecovery /> : null}
    {bookmark.error ? <p role="alert" className="mt-2 text-xs text-destructive">{socialErrorMessage(bookmark.error)}</p> : null}
    {bookmark.error && socialErrorMessage(bookmark.error) === SCOPE_RECOVERY_MESSAGE ? <SocialPermissionRecovery feature="socialRead" /> : null}
  </div>;
}
