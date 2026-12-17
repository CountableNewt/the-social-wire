"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useEffect, useRef } from "react";
import { Quote, Repeat2 } from "lucide-react";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { useAuth } from "@/hooks/useAuth";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { formatSocialEngagementCount } from "@/lib/formatSocialEngagementCount";
import { SocialPostComposeDialog } from "./SocialPostComposeDialog";

export const SOCIAL_POST_SHORTCUT_EVENT = "tsw:social-post-shortcut";

export function SocialRepostButton({ post, moderation, className, reposted, repostCount, pending, onRepost }: {
  post: AppBskyFeedDefs.PostView;
  moderation: ModerationOpts;
  className: string;
  reposted: boolean;
  repostCount: number;
  pending: boolean;
  onRepost: () => void;
}) {
  const { session } = useAuth();
  const disabled = pending || !session || moderation.userDid !== session.did;
  return <SocialPostComposeDialog post={post} moderation={moderation} mode="quote" trigger={(openComposer, quoteDisabled) =>
    <SocialRepostMenuTrigger
      className={className}
      reposted={reposted}
      repostCount={repostCount}
      pending={pending}
      disabled={disabled}
      quoteDisabled={quoteDisabled}
      onRepost={onRepost}
      onQuote={openComposer}
    />
  } />;
}

function SocialRepostMenuTrigger({
  className,
  reposted,
  repostCount,
  pending,
  disabled,
  quoteDisabled,
  onRepost,
  onQuote,
}: {
  className: string;
  reposted: boolean;
  repostCount: number;
  pending: boolean;
  disabled: boolean;
  quoteDisabled: boolean;
  onRepost: () => void;
  onQuote: () => void;
}) {
  const terms = useSocialTerminology();
  const hostRef = useRef<HTMLSpanElement>(null);
  const actionsRef = useRef({ onRepost, onQuote, disabled, quoteDisabled });
  useEffect(() => {
    actionsRef.current = { onRepost, onQuote, disabled, quoteDisabled };
  });

  useEffect(() => {
    const node = hostRef.current;
    if (!node) return;
    const handleShortcut = (event: Event) => {
      const action = (event as CustomEvent<{ action?: string }>).detail?.action;
      if (action === "repost" && !actionsRef.current.disabled) {
        actionsRef.current.onRepost();
      } else if (action === "quote" && !actionsRef.current.disabled && !actionsRef.current.quoteDisabled) {
        actionsRef.current.onQuote();
      }
    };
    node.addEventListener(SOCIAL_POST_SHORTCUT_EVENT, handleShortcut);
    return () => node.removeEventListener(SOCIAL_POST_SHORTCUT_EVENT, handleShortcut);
  }, []);

  return <span ref={hostRef} data-social-repost-host="" className="inline-flex">
    <DropdownMenu>
      <DropdownMenuTrigger data-actor-action="repost" className={className} title={`${repostCount} Reposts`} aria-label={`Repost (${repostCount})`} disabled={disabled}>
        <Repeat2 aria-hidden="true" className="size-4" /><span>{formatSocialEngagementCount(repostCount)}</span>
        {reposted ? <span className="sr-only">Reposted</span> : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-40" onClick={event => event.stopPropagation()}>
        <DropdownMenuGroup>
          <DropdownMenuItem data-actor-action="repost" disabled={pending} onClick={onRepost}><Repeat2 aria-hidden="true" />{reposted ? "Undo Repost" : "Repost"}</DropdownMenuItem>
          <DropdownMenuItem data-actor-action="quote" disabled={pending || quoteDisabled} onClick={onQuote}><Quote aria-hidden="true" />Quote {terms.post}</DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  </span>;
}
