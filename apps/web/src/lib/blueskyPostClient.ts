import { socialReplyMetadata } from "./socialReplyMetadata";
import { isPendingSocialReplyPost } from "./pendingSocialReplyPost";
import { Agent, AppBskyFeedDefs, ComAtprotoRepoStrongRef, type ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { hydrateSocialReplies } from "@/lib/hydrateSocialReplies";
import { createAuthenticatedAppViewAgent } from "@/lib/blueskySocialClient";

export type SocialEngagementKind = "like" | "repost";
export type SocialPostEngagement = { like?: string; repost?: string; likeCount: number; repostCount: number };

function assertViewer(session: OAuthSession, moderation: ModerationOpts) {
  if (moderation.userDid !== session.did) throw new Error("Your account changed. Please reload this post.");
}

function assertRecordUri(uri: string, collection: string, owner?: string) {
  const match = /^at:\/\/(did:[^/?#]+)\/([^/?#]+)\/([^/?#]+)$/.exec(uri);
  if (!match || match[2] !== collection || (owner && match[1] !== owner)) throw new Error("This post action has an invalid record reference.");
}

export async function getBlueskyPostThread(args: { session: OAuthSession; uri: string; moderation: ModerationOpts; signal?: AbortSignal; depth?: number; parentHeight?: number }) {
  assertViewer(args.session, args.moderation);
  assertRecordUri(args.uri, "app.bsky.feed.post");
  const agent = createAuthenticatedAppViewAgent(args.session);
  agent.configureLabelers(args.moderation.prefs.labelers.map(labeler => labeler.did));
  const response = await agent.app.bsky.feed.getPostThread({ uri: args.uri, depth: args.depth ?? 6, parentHeight: args.parentHeight ?? 80 }, { signal: args.signal });
  const thread = response.data.thread;
  if (!AppBskyFeedDefs.isThreadViewPost(thread) || thread.post.uri !== args.uri) return response.data;

  // Some AppView responses contain only the selected post. Recover each missing
  // direction once, without replacing explicit blocked or deleted nodes.
  const ref = socialReplyMetadata({ post: thread.post })?.parent;
  const parentUri = !thread.parent && (args.parentHeight ?? 80) > 0 && isPendingSocialReplyPost(ref) ? ref.uri : undefined;
  const missingReplies = (args.depth ?? 6) > 0 && !thread.replies?.length && (thread.post.replyCount ?? 0) > 0;
  if (!parentUri && !missingReplies) return response.data;
  async function recover(uri: string, depth: number, parentHeight: number) {
    try {
      const { data } = await agent.app.bsky.feed.getPostThread({ uri, depth, parentHeight }, { signal: args.signal });
      return AppBskyFeedDefs.isThreadViewPost(data.thread) && data.thread.post.uri === uri ? data.thread : undefined;
    } catch {
      args.signal?.throwIfAborted();
      return undefined;
    }
  }
  const [ancestor, branch] = await Promise.all([
    parentUri ? recover(parentUri, 0, (args.parentHeight ?? 80) - 1) : undefined,
    missingReplies ? recover(args.uri, args.depth ?? 6, 0) : undefined,
  ]);
  return { ...response.data, thread: { ...thread, parent: thread.parent ?? ancestor, replies: branch?.replies ?? thread.replies } };
}

export async function getBlueskyPostQuotes(args: { session: OAuthSession; uri: string; moderation: ModerationOpts; cursor?: string; signal?: AbortSignal }) {
  assertViewer(args.session, args.moderation);
  assertRecordUri(args.uri, "app.bsky.feed.post");
  const agent = createAuthenticatedAppViewAgent(args.session);
  agent.configureLabelers(args.moderation.prefs.labelers.map(labeler => labeler.did));
  const { data } = await agent.app.bsky.feed.getQuotes({ uri: args.uri, cursor: args.cursor, limit: 25 }, { signal: args.signal });
  const feed = await hydrateSocialReplies(agent, data.posts.map(post => ({ post })), args.signal);
  return { feed, cursor: data.cursor };
}

/** Writes stay on the viewer's PDS; deletion requires that viewer's exact interaction URI. */
export async function setBlueskyPostEngagement(args: { session: OAuthSession; moderation: ModerationOpts; kind: SocialEngagementKind; uri: string; cid: string; existingUri?: string }) {
  assertViewer(args.session, args.moderation);
  assertRecordUri(args.uri, "app.bsky.feed.post");
  if (args.kind !== "like" && args.kind !== "repost") throw new Error("This post action is invalid.");
  if (!ComAtprotoRepoStrongRef.validateMain({ uri: args.uri, cid: args.cid }).success) throw new Error("This post action requires a valid content reference.");
  const agent = new Agent(args.session);
  if (args.existingUri) {
    assertRecordUri(args.existingUri, `app.bsky.feed.${args.kind}`, args.session.did);
    if (args.kind === "like") await agent.deleteLike(args.existingUri);
    else await agent.deleteRepost(args.existingUri);
    return undefined;
  }
  const result = args.kind === "like" ? await agent.like(args.uri, args.cid) : await agent.repost(args.uri, args.cid);
  assertRecordUri(result.uri, `app.bsky.feed.${args.kind}`, args.session.did);
  return result.uri;
}
