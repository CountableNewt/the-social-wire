"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { AppBskyFeedDefs, moderateProfile, type ModerationOpts } from "@atproto/api";
import { moderateSocialPost } from "./socialModeration";
import { SocialAttributionChip } from "./SocialAttributionChip";

export function SocialReplyLabel({ reply, moderation, onOpenPost }: {
  reply: NonNullable<AppBskyFeedDefs.FeedViewPost["reply"]>;
  moderation: ModerationOpts;
  onOpenPost?: (post: AppBskyFeedDefs.PostView) => void;
}) {
  const terms = useSocialTerminology();
  const parent = reply.parent;
  if (!AppBskyFeedDefs.isPostView(parent)) return <SocialAttributionChip reason="reply" moderation={moderation}
    label={AppBskyFeedDefs.isNotFoundPost(parent) && parent.notFound === true ? `Replying To an unavailable ${terms.post}` : "Reply"} />;
  const content = moderateSocialPost(parent, moderation).ui("contentList");
  const identity = moderateProfile(parent.author, moderation).ui("displayName");
  const withheld = [content, identity].some(ui => ui.filter || ui.blur || ui.noOverride);
  return <SocialAttributionChip reason="reply" label={withheld ? `Replying To a withheld ${terms.post}` : "Replying To"} moderation={moderation} author={withheld ? undefined : parent.author} post={withheld ? undefined : parent} onOpenPost={onOpenPost}>
    {!withheld && <strong>@{parent.author.handle}</strong>}
  </SocialAttributionChip>;
}
