import type { AppBskyFeedDefs } from "@atproto/api";
import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type { BlueskySocialPage } from "./blueskySocialClient";

export type SocialPostOverride = { deleted: true } | { deleted: false; post: AppBskyFeedDefs.PostView };

export const socialPostManagementKey = (did: string, uri: string) => ["blueskySocial", did, "postManagement", "cache-v1", uri] as const;

/** Retain successful writes while stale AppView responses finish indexing. */
export function rememberSocialPostChange(
  cache: QueryClient,
  did: string,
  uri: string,
  change: SocialPostOverride,
  extraViewerDids: readonly string[] = [],
) {
  const viewerDids = [...new Set([did, ...extraViewerDids].filter(Boolean))];
  for (const viewerDid of viewerDids) {
    const key = socialPostManagementKey(viewerDid, uri);
    cache.setQueryDefaults(key, { gcTime: Infinity });
    cache.setQueryData(key, change);
    // Also patch loaded pages without refetching or moving the feed position.
    // Persistence retains a bounded overlay to cover late, stale responses.
    cache.setQueriesData<InfiniteData<BlueskySocialPage>>(
      { predicate: query => query.queryKey[0] === "blueskySocial" && query.queryKey[1] === viewerDid && query.queryKey[2] === "timeline" },
      data => {
        if (!data?.pages) return data;
        const pages = data.pages.map(page => updateSocialPostPage(page, uri, change));
        return pages.every((page, index) => page === data.pages[index]) ? data : { ...data, pages };
      },
    );
    // An earlier optimistic like/repost belongs to the deleted record CID.
    cache.setQueriesData(
      { predicate: query => query.queryKey[0] === "blueskySocial" && query.queryKey[1] === viewerDid && query.queryKey[2] === "engagement" && query.queryKey.at(-1) === uri },
      {},
    );
  }
  // Also patch loaded Delegated Accounts post pages (`["brandAccounts", ownerDid, brandDid, generation, "posts"]`).
  cache.setQueriesData<InfiniteData<BlueskySocialPage>>(
    { predicate: query => query.queryKey[0] === "brandAccounts" && query.queryKey[2] === did && query.queryKey[4] === "posts" },
    data => {
      if (!data?.pages) return data;
      const pages = data.pages.map(page => updateSocialPostPage(page, uri, change));
      return pages.every((page, index) => page === data.pages[index]) ? data : { ...data, pages };
    },
  );
}

export function updateSocialPostPage(page: BlueskySocialPage, uri: string, change: SocialPostOverride): BlueskySocialPage {
  let changed = false;
  const context = (post: NonNullable<AppBskyFeedDefs.FeedViewPost["reply"]>["parent"]): NonNullable<AppBskyFeedDefs.FeedViewPost["reply"]>["parent"] => {
    if (!("uri" in post) || post.uri !== uri) return post;
    if (!change.deleted && "cid" in post && post.cid === change.post.cid) return post;
    changed = true;
    return change.deleted ? { $type: "app.bsky.feed.defs#notFoundPost", uri, notFound: true } : { ...change.post, $type: "app.bsky.feed.defs#postView" };
  };
  const feed = page.feed.flatMap(row => {
    if (row.post.uri === uri && change.deleted) { changed = true; return []; }
    const post = row.post.uri === uri && !change.deleted ? managedSocialPost(row.post, change)! : row.post;
    const parent = row.reply && context(row.reply.parent);
    const root = row.reply && context(row.reply.root);
    if (post === row.post && parent === row.reply?.parent && root === row.reply?.root) return [row];
    changed = true;
    return [{ ...row, post, ...(row.reply ? { reply: { ...row.reply, parent: parent!, root: root! } } : {}) }];
  });
  return changed ? { ...page, feed } : page;
}

export function managedSocialPost(post: AppBskyFeedDefs.PostView, change?: SocialPostOverride) {
  if (change?.deleted) return undefined;
  // Once indexed, use fresh counts and viewer interactions from the AppView.
  return change && change.post.cid !== post.cid ? change.post : post;
}
