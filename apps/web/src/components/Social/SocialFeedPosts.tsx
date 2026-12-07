"use client";

import { memo } from "react";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { groupSocialFeedItems } from "@/lib/socialFeedGrouping";
import { socialPostIdentity } from "@/lib/blueskySocialClient";
import { InteractiveSocialPost } from "./InteractiveSocialPost";

type FeedPostsProps = { items: readonly AppBskyFeedDefs.FeedViewPost[]; moderation: ModerationOpts };

export function SocialFeedPosts({ items, moderation }: FeedPostsProps) {
  return <GroupedSocialFeedPosts items={groupSocialFeedItems(items, moderation)} moderation={moderation} />;
}

export const GroupedSocialFeedPosts = memo(function GroupedSocialFeedPosts({ items, moderation }: FeedPostsProps) {
  return items.map(item => {
    const identity = socialPostIdentity(item);
    return <div key={`${moderation.userDid}:${identity}`} data-social-feed-row={identity} className="min-w-0 shrink-0">
      <InteractiveSocialPost item={item} moderation={moderation} />
    </div>;
  });
});
