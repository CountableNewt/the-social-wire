import { AppBskyEmbedExternal, AppBskyEmbedRecordWithMedia, AppBskyFeedDefs, moderateProfile, type ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { moderateSocialPost } from "@/components/Social/socialModeration";
import { socialHttpsUrl } from "@/components/Social/socialUrls";
import { createAuthenticatedAppViewAgent } from "./blueskySocialClient";
import { normalizeHttpUrlToHttps } from "./publicResourceUrl";
import { isSocialInteractionHidden } from "./socialInteractionModeration";
import { validateSocialPostRecord } from "./socialPostRecord";

export type Topic = "wire" | "circle" | "sports" | "finance";
export type TopicArticle = {
  url: string;
  title: string;
  description: string;
  sharers: string[];
  thumbnail?: string;
};

// Feed AT-URIs are portable across AppViews; only the viewer's selected proxy receives requests.
const topicFeeds = {
  wire: "at://did:plc:my3pekpwofgbgrpdfujffse5/app.bsky.feed.generator/aaahz2cdqtgo4",
  sports: "at://did:plc:lcn5zsz2e7kjwoe4ldf3chr5/app.bsky.feed.generator/aaanstr6k5dvo",
  finance: "at://did:plc:t26pw5zbvjkx5z5eo3axomoc/app.bsky.feed.generator/trending-finance",
};

function articleKey(href: string): string {
  const url = new URL(href);
  if (!url.hash.startsWith("#/")) url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.*|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

// Cards have no reveal controls, so withhold both warned media and hidden identities.
function visible(item: AppBskyFeedDefs.FeedViewPost, moderation: ModerationOpts): boolean {
  if (!validateSocialPostRecord(item.post.record).success || isSocialInteractionHidden(item, moderation)) return false;
  const post = moderateSocialPost(item.post, moderation);
  const author = moderateProfile(item.post.author, moderation);
  return [post.ui("contentList"), post.ui("contentMedia"), author.ui("profileList"), author.ui("displayName")]
    .every(ui => !ui.filter && !ui.blur && !ui.noOverride);
}

function rankArticles(items: AppBskyFeedDefs.FeedViewPost[], moderation: ModerationOpts): TopicArticle[] {
  const groups = new Map<string, { article: TopicArticle; identities: Set<string>; engagement: number; latest: number }>();
  for (const item of items) {
    const { post, reason } = item;
    const embed = AppBskyEmbedRecordWithMedia.isView(post.embed) ? post.embed.media : post.embed;
    const card = AppBskyEmbedExternal.validateView(embed);
    if (!card.success || !visible(item, moderation)) continue;
    const { uri, title, description, thumb } = card.value.external;
    const url = socialHttpsUrl(normalizeHttpUrlToHttps(uri));
    if (!url || !title.trim()) continue;
    const key = articleKey(url);
    const group = groups.get(key) ?? {
      article: { url, title: title.trim(), description, thumbnail: undefined, sharers: [] as string[] },
      identities: new Set<string>(), engagement: 0, latest: 0,
    };
    group.article.thumbnail ??= socialHttpsUrl(thumb);
    const repost = AppBskyFeedDefs.isReasonRepost(reason) ? reason : undefined;
    const sharer = repost?.by ?? post.author;
    if (!group.identities.has(sharer.did)) {
      group.identities.add(sharer.did);
      group.article.sharers.push(sharer.handle);
    }
    // A timeline can repeat one post for every repost. Count its engagement only once.
    group.engagement = Math.max(group.engagement, (post.likeCount ?? 0) + (post.repostCount ?? 0) + (post.replyCount ?? 0));
    group.latest = Math.max(group.latest, Date.parse(repost?.indexedAt ?? post.indexedAt) || 0);
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => b.identities.size - a.identities.size || b.engagement - a.engagement || b.latest - a.latest)
    .map(group => group.article);
}

/** One bounded request to the selected AppView via the viewer's authenticated PDS. */
export async function loadTopicArticles(args: {
  session: OAuthSession;
  moderation: ModerationOpts;
  topic: Topic;
  search?: string;
  signal?: AbortSignal;
}): Promise<TopicArticle[]> {
  const { session, moderation, topic, signal } = args;
  signal?.throwIfAborted();
  if (session.did !== moderation.userDid) throw new Error("Your account changed. Please reload this feed.");
  const agent = createAuthenticatedAppViewAgent(session);
  agent.configureLabelers(moderation.prefs.labelers.map(labeler => labeler.did));
  const q = args.search?.trim();
  if (q && (topic === "sports" || topic === "finance")) {
    const result = await agent.app.bsky.feed.searchPosts({ q, sort: "latest", limit: 50 }, { signal });
    signal?.throwIfAborted();
    return rankArticles(result.data.posts.map(post => ({ post })), moderation);
  }
  const response = topic === "circle"
    ? await agent.getTimeline({ limit: 100 }, { signal })
    : await agent.app.bsky.feed.getFeed({ feed: topicFeeds[topic], limit: 100 }, { signal });
  signal?.throwIfAborted();
  return rankArticles(response.data.feed, moderation);
}
