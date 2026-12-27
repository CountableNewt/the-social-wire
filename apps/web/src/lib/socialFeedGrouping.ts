import type { SocialFeed } from "./blueskySocialClient";
import { validateSocialPostRecord } from "@/lib/socialPostRecord";
import { AppBskyFeedDefs, type ModerationOpts } from "@atproto/api";
import { moderateSocialPost } from "@/components/Social/socialModeration";
import { socialReplyMetadata } from "./socialReplyMetadata";
import { isSocialInteractionHidden } from "./socialInteractionModeration";

type Reposter = AppBskyFeedDefs.ReasonRepost["by"];
export type SocialFeedItem = AppBskyFeedDefs.FeedViewPost & {
  sourceFeed?: SocialFeed;
  repostedBy?: Reposter[];
};

/** Group only the current visible window, leaving the cached pages untouched. */
function groupLoadedReposts(items: SocialFeedItem[]): SocialFeedItem[] {
  const actors = new Map<string, Map<string, Reposter>>();
  for (const { post, reason } of items) {
    if (!AppBskyFeedDefs.isReasonRepost(reason)) continue;
    const byDid = actors.get(post.uri) ?? new Map<string, Reposter>();
    if (!byDid.has(reason.by.did)) byDid.set(reason.by.did, reason.by);
    actors.set(post.uri, byDid);
  }

  const emitted = new Set<string>();
  const result: SocialFeedItem[] = [];
  for (const item of items) {
    const uri = item.post.uri;
    const byDid = actors.get(uri);
    // Following rows precede candidates. Preserve pinned and reply rows in ordinary feeds.
    if ((item.sourceFeed || byDid) && emitted.has(uri)) continue;
    emitted.add(uri);
    if (byDid && (byDid.size > 1 || !AppBskyFeedDefs.isReasonRepost(item.reason))) {
      result.push({ ...item, repostedBy: Array.from(byDid.values()) });
    } else {
      result.push(item);
    }
  }
  return result;
}

/** Only full, visible parent content can replace a standalone feed row. */
export function displayedSocialReplyParent(item: AppBskyFeedDefs.FeedViewPost, moderation: ModerationOpts): AppBskyFeedDefs.PostView | undefined {
  const parent = item.reply?.parent;
  if (!AppBskyFeedDefs.isPostView(parent) || parent.uri === item.post.uri) return undefined;
  for (const post of [item.post, parent]) {
    if (!validateSocialPostRecord(post.record).success) return undefined;
    const content = moderateSocialPost(post, moderation).ui("contentList");
    if (content.filter || content.blur || content.noOverride) return undefined;
  }
  return parent;
}

/** Preserve source ordering and all reply/repost attribution across loaded pages. */
export function groupSocialFeedItems(items: readonly SocialFeedItem[], moderation: ModerationOpts): SocialFeedItem[] {
  const posts = new Map(items.map(item => [item.post.uri, item.post]));
  const addContextPost = (view: NonNullable<AppBskyFeedDefs.FeedViewPost["reply"]>["parent"] | undefined) => {
    if (AppBskyFeedDefs.isPostView(view) && !posts.has(view.uri)) posts.set(view.uri, view);
  };
  for (const item of items) {
    addContextPost(item.reply?.parent);
    addContextPost(item.reply?.root);
  }
  const resolved = items.map(item => {
    const reply = socialReplyMetadata(item, posts);
    return reply === item.reply ? item : { ...item, reply };
  });
  const visible = resolved.filter(item => !isSocialInteractionHidden(item, moderation));
  // Saved replies are candidates until the mixer assigns slots. They may never render.
  const contextualParents = new Set(visible.filter(item => !item.sourceFeed)
    .map(item => displayedSocialReplyParent(item, moderation)?.uri).filter(Boolean));
  return groupLoadedReposts(visible.filter(item => item.reply || item.reason || !contextualParents.has(item.post.uri)));
}
