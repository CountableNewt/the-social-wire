import { bridgedPostRecord } from "./bridgedPostRecord";
import { validateSocialPostRecord } from "@/lib/socialPostRecord";
import {
  moderatePost,
  type AppBskyFeedDefs,
  type ModerationOpts,
} from "@atproto/api";

/** Invalid post records still receive author, label, and hidden-post filtering. */
export function moderateSocialPost(
  post: AppBskyFeedDefs.PostView,
  options: ModerationOpts,
) {
  const record = validateSocialPostRecord(post.record);
  return moderatePost(
    record.success
      ? { ...post, record: bridgedPostRecord(record.value) }
      : {
          ...post,
          record: {
            $type: "app.bsky.feed.post",
            text: "",
            createdAt: post.indexedAt,
          },
        },
    options,
  );
}
