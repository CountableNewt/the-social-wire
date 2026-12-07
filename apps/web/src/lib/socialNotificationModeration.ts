import { moderateNotification, type AppBskyFeedDefs, type ModerationOpts } from "@atproto/api";
import { moderateSocialPost } from "@/components/Social/socialModeration";
import { notificationFeedItem, notificationPostUri, type SocialNotification } from "./blueskySocialDiscoveryClient";
import { isSocialInteractionHidden } from "./socialInteractionModeration";

export type SocialNotificationModeration = {
  /** False only when moderation filters the notification or its post outright. */
  visible: boolean;
  /** Content warning for the notification's post; withheld sources stay behind it. */
  warning: { filter: false; blur: boolean; noOverride: boolean };
  /** Hydrated post when it can render inline; withheld interactions link out instead. */
  item?: AppBskyFeedDefs.FeedViewPost;
};

/** Warnings cover a notification instead of removing it; only filters remove. */
export function moderateSocialNotification(
  notification: SocialNotification,
  posts: ReadonlyMap<string, AppBskyFeedDefs.PostView>,
  unavailablePosts: ReadonlySet<string>,
  moderation: ModerationOpts,
): SocialNotificationModeration {
  const decision = moderateNotification(notification, moderation).ui("contentList");
  const post = posts.get(notificationPostUri(notification) ?? "");
  const postFiltered = !!post && moderateSocialPost(post, moderation).ui("contentList").filter;
  const item = notificationFeedItem(notification, posts, unavailablePosts);
  const interactionHidden = !!item && isSocialInteractionHidden(item, moderation);
  return {
    visible: !decision.filter && !postFiltered,
    warning: { filter: false, blur: decision.blur || interactionHidden, noOverride: decision.noOverride },
    item: interactionHidden ? undefined : item,
  };
}
