"use client";

import { memo } from "react";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import { groupSocialFeedItems } from "@/lib/socialFeedGrouping";
import { socialPostIdentity } from "@/lib/blueskySocialClient";
import { InteractiveSocialPost } from "./InteractiveSocialPost";

type FeedPostsProps = {
  items: readonly AppBskyFeedDefs.FeedViewPost[];
  moderation: ModerationOpts;
  focusedIdentity?: string | null;
};

export function SocialFeedPosts({ items, moderation, focusedIdentity }: FeedPostsProps) {
  return <GroupedSocialFeedPosts items={groupSocialFeedItems(items, moderation)} moderation={moderation} focusedIdentity={focusedIdentity} />;
}

export const GroupedSocialFeedPosts = memo(function GroupedSocialFeedPosts({ items, moderation, focusedIdentity }: FeedPostsProps) {
  return items.map(item => {
    const identity = socialPostIdentity(item);
    const focused = focusedIdentity === identity;
    return <div
      key={`${moderation.userDid}:${identity}`}
      data-social-feed-row={identity}
      data-keyboard-focused={focused ? "true" : undefined}
      className={`min-w-0 shrink-0 ${focused ? "rounded-2xl ring-2 ring-primary/60 ring-offset-2 ring-offset-background" : ""}`}
    >
      <InteractiveSocialPost item={item} moderation={moderation} />
    </div>;
  });
});
