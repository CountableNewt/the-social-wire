"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import type { AppBskyActorDefs } from "@atproto/api";

type Props = {
  actor: Pick<AppBskyActorDefs.ProfileViewBasic, "did" | "viewer">;
  viewerDid?: string;
  inheritColor?: boolean;
  profileFollowing?: boolean;
};

export function SocialRelationshipBadge({ actor, viewerDid, profileFollowing, inheritColor }: Props) {
  const terms = useSocialTerminology();
  const { viewer } = actor;
  if (!viewerDid || actor.did === viewerDid || !viewer?.followedBy || viewer.blocking || viewer.blockedBy) return null;

  const mutual = profileFollowing ?? !!viewer.following;
  if (!mutual && profileFollowing === undefined) return null;

  const colors = inheritColor
    ? "border-inherit bg-current/10 text-inherit"
    : "border-(--purple-border) bg-(--purple-surface) text-(--purple-foreground)";

  return (
    <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${colors}`}>
      {mutual ? terms.mutuals : "Follows You"}
    </span>
  );
}
