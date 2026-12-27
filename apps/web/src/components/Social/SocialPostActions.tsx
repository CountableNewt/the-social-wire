"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useState, type MouseEvent } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useBrandAccounts } from "@/hooks/useBrandAccounts";
import { SocialActionAccountDialog, type AccountAction } from "./SocialActionAccountDialog";
import { SocialPostComposeDialog } from "./SocialPostComposeDialog";
import { Heart } from "lucide-react";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { useBlueskyBookmark } from "@/hooks/useBlueskyBookmarks";
import { useBlueskyPostEngagement } from "@/hooks/useBlueskyPostEngagement";
import { socialErrorMessage } from "@/lib/blueskySocialClient";
import { toast } from "@/lib/toast";
import { formatSocialEngagementCount } from "@/lib/formatSocialEngagementCount";
import { SocialReplyButton } from "./SocialReplyButton";
import { SocialPostMenu } from "./SocialPostMenu";
import { SocialRepostButton } from "./SocialRepostButton";
import { socialActionError } from "./socialActionError";
import { useManagedSocialPost } from "@/hooks/useManagedSocialPost";

export function SocialPostActions({ post: source, moderation }: { post: AppBskyFeedDefs.PostView; moderation: ModerationOpts }) {
  const post = useManagedSocialPost(source, moderation.userDid);
  return post ? <ManagedSocialPostActions key={JSON.stringify([moderation.userDid, post.uri, post.cid])} post={post} moderation={moderation} /> : null;
}

function ManagedSocialPostActions({ post, moderation }: { post: AppBskyFeedDefs.PostView; moderation: ModerationOpts }) {
  const terms = useSocialTerminology();
  const toastId = `post-action-${post.uri}`;
  function reportError(error: Error, kind: "like" | "repost" | "bookmark") {
    const title = kind === "like" ? "Could Not Update Like" : kind === "repost" ? "Could Not Update Repost" : "Could Not Update Bookmark";
    toast.error(title, { id: toastId, description: socialActionError(socialErrorMessage(error)) });
  }
  const { engagement, isPending, ...engagementActions } = useBlueskyPostEngagement(post, moderation, reportError);
  const bookmarkState = useBlueskyBookmark(post, moderation, error => reportError(error, "bookmark"));
  function retrying(toggle: () => void) {
    return () => { toast.close(toastId); toggle(); };
  }
  const toggleLike = retrying(engagementActions.toggleLike);
  const toggleRepost = retrying(engagementActions.toggleRepost);
  const bookmark = { ...bookmarkState, toggle: retrying(bookmarkState.toggle) };
  const { session } = useAuth();
  const ownerDid = session?.did === moderation.userDid ? session?.did ?? "" : "";
  const accounts = useBrandAccounts(ownerDid);
  const [action, setAction] = useState<AccountAction>();
  const [composer, setComposer] = useState<{ mode: "reply" | "quote"; actor: string }>();
  function chooseAccount(event: MouseEvent) {
    if (!accounts.length || !(event.target instanceof Element)) return;
    const target = event.target.closest<HTMLElement>("[data-social-action], [data-actor-action]");
    if (!target || target.matches(":disabled, [aria-disabled=true], [data-disabled]")) return;
    const kind = target.dataset.actorAction ?? target.dataset.socialAction;
    if (kind !== "like" && kind !== "reply" && kind !== "repost" && kind !== "quote" && kind !== "bookmark") return;
    event.preventDefault();
    event.stopPropagation();
    setAction(kind);
  }
  const button = "inline-flex min-h-8 min-w-8 items-center justify-center gap-2 rounded-lg px-1 transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50";
  return <div>
    <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1 text-sm text-muted-foreground" onContextMenu={chooseAccount} aria-label={`${terms.post} Actions`}>
      <div className="flex flex-wrap items-center gap-1 sm:gap-4">
        <SocialReplyButton post={post} className={`${button} hover:bg-blue-500/15`} moderation={moderation} />
        <SocialRepostButton post={post} moderation={moderation} className={`${button} hover:bg-green-500/15 ${engagement.repost ? "text-green-600 dark:text-green-400" : ""}`} reposted={!!engagement.repost} repostCount={engagement.repostCount} pending={isPending} onRepost={toggleRepost} />
        <button data-social-action="like" className={`${button} hover:bg-pink-500/15 ${engagement.like ? "text-rose-600 dark:text-rose-400" : ""}`} title={`${engagement.likeCount} Likes`} aria-label={`Like (${engagement.likeCount})`} aria-pressed={!!engagement.like} disabled={isPending} onClick={toggleLike}><Heart className={`size-4 ${engagement.like ? "fill-current" : ""}`} /><span>{formatSocialEngagementCount(engagement.likeCount)}</span></button>
      </div>
      <SocialPostMenu uri={post.uri} post={post} moderation={moderation} bookmark={bookmark} onActAs={ownerDid && accounts.length > 0 ? setAction : undefined} className={`${button} hover:bg-accent`} />
    </div>
    {action && ownerDid && accounts.length > 0 ? <SocialActionAccountDialog
      action={action} ownerDid={ownerDid} accounts={accounts} post={post}
      personalActive={action === "bookmark" ? bookmark.saved : action === "like" ? !!engagement.like : !!engagement.repost}
      personalPending={action === "bookmark" ? bookmark.isPending : isPending}
      onPersonal={action === "bookmark" ? bookmark.toggle : action === "like" ? toggleLike : toggleRepost}
      onCompose={(mode, actor) => setComposer({ mode, actor })}
      onClose={() => setAction(undefined)}
    /> : null}
    {composer && ownerDid ? <SocialPostComposeDialog mode={composer.mode} initialActor={composer.actor}
      post={post} moderation={moderation} onClose={() => setComposer(undefined)} /> : null}
  </div>;
}
