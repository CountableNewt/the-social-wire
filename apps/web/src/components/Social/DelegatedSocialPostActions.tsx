"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { Heart, MessageCircle, Quote, Repeat2 } from "lucide-react";
import type { SocialActorScope } from "@/contexts/SocialHomeAccountContext";
import { useBrandAccounts } from "@/hooks/useBrandAccounts";
import { useManagedSocialPost } from "@/hooks/useManagedSocialPost";
import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { setBlueskyBookmark } from "@/lib/blueskyBookmarksClient";
import { setBlueskyPostEngagement, type SocialEngagementKind } from "@/lib/blueskyPostClient";
import { socialErrorMessage } from "@/lib/blueskySocialClient";
import { formatSocialEngagementCount } from "@/lib/formatSocialEngagementCount";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SocialActionAccountDialog, type AccountAction } from "./SocialActionAccountDialog";
import { SocialPostComposeDialog } from "./SocialPostComposeDialog";
import { SocialPostMenu } from "./SocialPostMenu";
import { SOCIAL_POST_SHORTCUT_EVENT } from "./SocialRepostButton";

export function DelegatedSocialPostActions({
  post: source,
  moderation,
  actor,
}: {
  post: AppBskyFeedDefs.PostView;
  moderation: ModerationOpts;
  actor: SocialActorScope;
}) {
  const post = useManagedSocialPost(source, moderation.userDid);
  return post ? (
    <ManagedDelegatedSocialPostActions
      key={`${actor.actorDid}:${post.uri}:${post.cid}`}
      post={post}
      moderation={moderation}
      actor={actor}
    />
  ) : null;
}

function ManagedDelegatedSocialPostActions({
  post,
  moderation,
  actor,
}: {
  post: AppBskyFeedDefs.PostView;
  moderation: ModerationOpts;
  actor: SocialActorScope;
}) {
  const terms = useSocialTerminology();
  const accounts = useBrandAccounts(actor.ownerDid);
  const [likeUri, setLikeUri] = useState<string | undefined>(post.viewer?.like);
  const [repostUri, setRepostUri] = useState<string | undefined>(post.viewer?.repost);
  const [bookmarked, setBookmarked] = useState<boolean>(!!post.viewer?.bookmarked);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [action, setAction] = useState<AccountAction>();
  const [composer, setComposer] = useState<{ mode: "reply" | "quote"; actor: string }>();
  const repostHostRef = useRef<HTMLSpanElement>(null);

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

  const shortcutRef = useRef({
    pending,
    quoteDisabled: !!post.viewer?.embeddingDisabled,
    onRepost: () => { void toggleEngagement("repost"); },
    onQuote: () => setComposer({ mode: "quote", actor: actor.actorDid }),
  });
  useEffect(() => {
    shortcutRef.current = {
      pending,
      quoteDisabled: !!post.viewer?.embeddingDisabled,
      onRepost: () => { void toggleEngagement("repost"); },
      onQuote: () => setComposer({ mode: "quote", actor: actor.actorDid }),
    };
  });
  useEffect(() => {
    const node = repostHostRef.current;
    if (!node) return;
    const handleShortcut = (event: Event) => {
      const shortcutAction = (event as CustomEvent<{ action?: string }>).detail?.action;
      if (shortcutAction === "repost" && !shortcutRef.current.pending) {
        shortcutRef.current.onRepost();
      } else if (shortcutAction === "quote" && !shortcutRef.current.pending && !shortcutRef.current.quoteDisabled) {
        shortcutRef.current.onQuote();
      }
    };
    node.addEventListener(SOCIAL_POST_SHORTCUT_EVENT, handleShortcut);
    return () => node.removeEventListener(SOCIAL_POST_SHORTCUT_EVENT, handleShortcut);
  }, []);

  const button =
    "inline-flex min-h-8 min-w-8 items-center justify-center gap-2 rounded-lg px-1 transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50";

  return (
    <div>
      <div
        className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1 text-sm text-muted-foreground"
        onContextMenu={chooseAccount}
        aria-label={`${terms.post} Actions`}
      >
        <div className="flex flex-wrap items-center gap-1 sm:gap-4">
          <button
            type="button"
            data-social-action="reply"
            className={`${button} hover:bg-blue-500/15`}
            disabled={pending || !!post.viewer?.replyDisabled}
            aria-label={`Reply (${post.replyCount ?? 0})`}
            onClick={() => setComposer({ mode: "reply", actor: actor.actorDid })}
          >
            <MessageCircle aria-hidden="true" className="size-4" />
            <span>{formatSocialEngagementCount(post.replyCount ?? 0)}</span>
          </button>
          <span ref={repostHostRef} data-social-repost-host="" className="inline-flex">
            <DropdownMenu>
              <DropdownMenuTrigger
                data-actor-action="repost"
                className={`${button} hover:bg-green-500/15 ${repostUri ? "text-green-600 dark:text-green-400" : ""}`}
                disabled={pending}
                title={`${repostCount} Reposts`}
                aria-label={`Repost (${repostCount})`}
              >
                <Repeat2 aria-hidden="true" className="size-4" />
                <span>{formatSocialEngagementCount(repostCount)}</span>
                {repostUri ? <span className="sr-only">Reposted</span> : null}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-40" onClick={event => event.stopPropagation()}>
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    data-actor-action="repost"
                    disabled={pending}
                    onClick={() => { void toggleEngagement("repost"); }}
                  >
                    <Repeat2 aria-hidden="true" />
                    {repostUri ? "Undo Repost" : "Repost"}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-actor-action="quote"
                    disabled={pending || !!post.viewer?.embeddingDisabled}
                    onClick={() => setComposer({ mode: "quote", actor: actor.actorDid })}
                  >
                    <Quote aria-hidden="true" />
                    Quote {terms.post}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
          <button
            type="button"
            data-social-action="like"
            className={`${button} hover:bg-pink-500/15 ${likeUri ? "text-rose-600 dark:text-rose-400" : ""}`}
            disabled={pending}
            aria-label={`Like (${likeCount})`}
            aria-pressed={!!likeUri}
            onClick={() => { void toggleEngagement("like"); }}
          >
            <Heart aria-hidden="true" className={`size-4 ${likeUri ? "fill-current" : ""}`} />
            <span>{formatSocialEngagementCount(likeCount)}</span>
          </button>
        </div>
        <SocialPostMenu
          uri={post.uri}
          post={post}
          moderation={moderation}
          actor={actor}
          bookmark={{ saved: bookmarked, isPending: pending, toggle: () => { void toggleBookmark(); } }}
          onActAs={accounts.length > 0 ? setAction : undefined}
          className={`${button} hover:bg-accent`}
        />
      </div>
      {action && actor.ownerDid && accounts.length > 0 ? (
        <SocialActionAccountDialog
          action={action}
          ownerDid={actor.ownerDid}
          accounts={accounts}
          post={post}
          currentActorDid={actor.actorDid}
          initialActorDid={actor.actorDid}
          personalActive={action === "bookmark" ? bookmarked : action === "like" ? !!likeUri : !!repostUri}
          personalPending={pending}
          onPersonal={
            action === "bookmark"
              ? () => { void toggleBookmark(); }
              : action === "like"
                ? () => { void toggleEngagement("like"); }
                : () => { void toggleEngagement("repost"); }
          }
          onCompose={(mode, actorDid) => setComposer({ mode, actor: actorDid })}
          onClose={() => setAction(undefined)}
        />
      ) : null}
      {composer ? (
        <SocialPostComposeDialog
          mode={composer.mode}
          initialActor={composer.actor}
          post={post}
          moderation={moderation}
          onClose={() => setComposer(undefined)}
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
