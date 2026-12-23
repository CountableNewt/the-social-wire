"use client";

import { useState } from "react";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { Bookmark, Heart, MessageCircle, Repeat2 } from "lucide-react";
import type { SocialActorScope } from "@/contexts/SocialHomeAccountContext";
import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { setBlueskyBookmark } from "@/lib/blueskyBookmarksClient";
import { setBlueskyPostEngagement, type SocialEngagementKind } from "@/lib/blueskyPostClient";
import { socialErrorMessage } from "@/lib/blueskySocialClient";
import { formatSocialEngagementCount } from "@/lib/formatSocialEngagementCount";
import { SocialPostComposeDialog } from "./SocialPostComposeDialog";

export function DelegatedSocialPostActions({
  post,
  moderation,
  actor,
}: {
  post: AppBskyFeedDefs.PostView;
  moderation: ModerationOpts;
  actor: SocialActorScope;
}) {
  const terms = useSocialTerminology();
  const [likeUri, setLikeUri] = useState<string | undefined>(post.viewer?.like);
  const [repostUri, setRepostUri] = useState<string | undefined>(post.viewer?.repost);
  const [bookmarked, setBookmarked] = useState<boolean>(!!post.viewer?.bookmarked);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [composerMode, setComposerMode] = useState<"reply" | "quote">();

  const likeDelta = Number(!!likeUri) - Number(!!post.viewer?.like);
  const repostDelta = Number(!!repostUri) - Number(!!post.viewer?.repost);
  const likeCount = Math.max(0, (post.likeCount ?? 0) + likeDelta);
  const repostCount = Math.max(0, (post.repostCount ?? 0) + repostDelta);

  async function toggleEngagement(kind: SocialEngagementKind) {
    if (pending) return;
    const oauth = actor.getOAuthSession();
    if (!oauth || oauth.did !== actor.actorDid) {
      setError("Account session unavailable. Refresh or reauthorize this account.");
      return;
    }
    setPending(true);
    setError(undefined);
    try {
      actor.assertCurrentActor?.();
      const existingUri = kind === "like" ? likeUri : repostUri;
      const nextUri = await setBlueskyPostEngagement({
        session: oauth,
        moderation,
        kind,
        uri: post.uri,
        cid: post.cid,
        existingUri,
      });
      actor.assertCurrentActor?.();
      if (kind === "like") setLikeUri(nextUri);
      else setRepostUri(nextUri);
    } catch (failure) {
      setError(socialErrorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  async function toggleBookmark() {
    if (pending) return;
    const oauth = actor.getOAuthSession();
    if (!oauth || oauth.did !== actor.actorDid) {
      setError("Account session unavailable. Refresh or reauthorize this account.");
      return;
    }
    setPending(true);
    setError(undefined);
    try {
      actor.assertCurrentActor?.();
      const nextSaved = !bookmarked;
      await setBlueskyBookmark({
        session: oauth,
        moderation,
        uri: post.uri,
        cid: post.cid,
        saved: nextSaved,
      });
      actor.assertCurrentActor?.();
      setBookmarked(nextSaved);
    } catch (failure) {
      setError(socialErrorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  const button =
    "inline-flex min-h-8 min-w-8 items-center justify-center gap-2 rounded-lg px-1 transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50";

  return (
    <div>
      <div
        className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1 text-sm text-muted-foreground"
        aria-label={`${terms.post} Actions`}
      >
        <div className="flex flex-wrap items-center gap-1 sm:gap-4">
          <button
            type="button"
            data-social-action="reply"
            className={button}
            disabled={pending}
            aria-label={`Reply (${post.replyCount ?? 0})`}
            onClick={() => setComposerMode("reply")}
          >
            <MessageCircle aria-hidden="true" className="size-4" />
            <span>{formatSocialEngagementCount(post.replyCount ?? 0)}</span>
          </button>
          <button
            type="button"
            data-social-action="repost"
            className={`${button} ${repostUri ? "text-green-600 dark:text-green-400" : ""}`}
            disabled={pending}
            aria-label={`Repost (${repostCount})`}
            aria-pressed={!!repostUri}
            onClick={() => { void toggleEngagement("repost"); }}
          >
            <Repeat2 aria-hidden="true" className="size-4" />
            <span>{formatSocialEngagementCount(repostCount)}</span>
          </button>
          <button
            type="button"
            data-social-action="like"
            className={`${button} ${likeUri ? "text-rose-600 dark:text-rose-400" : ""}`}
            disabled={pending}
            aria-label={`Like (${likeCount})`}
            aria-pressed={!!likeUri}
            onClick={() => { void toggleEngagement("like"); }}
          >
            <Heart aria-hidden="true" className={`size-4 ${likeUri ? "fill-current" : ""}`} />
            <span>{formatSocialEngagementCount(likeCount)}</span>
          </button>
        </div>
        <button
          type="button"
          data-social-action="bookmark"
          className={`${button} ${bookmarked ? "text-primary" : ""}`}
          disabled={pending}
          aria-label={bookmarked ? "Remove Bookmark" : "Bookmark"}
          aria-pressed={bookmarked}
          onClick={() => { void toggleBookmark(); }}
        >
          <Bookmark aria-hidden="true" className={`size-4 ${bookmarked ? "fill-current" : ""}`} />
        </button>
      </div>
      {composerMode ? (
        <SocialPostComposeDialog
          mode={composerMode}
          initialActor={actor.actorDid}
          post={post}
          moderation={moderation}
          onClose={() => setComposerMode(undefined)}
        />
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
