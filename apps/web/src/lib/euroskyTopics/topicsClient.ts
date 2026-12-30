import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { createAuthenticatedAppViewAgent } from "@/lib/blueskySocialClient";
import { euroskyTopicKey, utf8Length } from "./topicTag";

export const DEFAULT_EUROSKY_TOPICS_URL = "https://topics.eurosky.tech";
export const EUROSKY_TOPIC_SUGGESTION_LIMIT = 8;
export const EUROSKY_TOPIC_POSTS_PAGE_SIZE = 25;
const SEARCH_MAX_BYTES = 100;

export type EuroskyTopicView = {
  topic: string;
  displayName: string;
  tag: string;
  postCount: number;
  authorCount: number;
  topicPostCount: number;
  feed?: string;
};

export type EuroskyTrendView = {
  topic: string;
  displayName: string;
  postCount: number;
  authorCount: number;
  startedAt: string;
  status?: string;
  feed?: string;
  link: string;
};

export type EuroskyTrendsResponse = {
  lang: string;
  trends: EuroskyTrendView[];
};

export type EuroskyTopicPostsPage = {
  posts: AppBskyFeedDefs.PostView[];
  cursor?: string;
};

export function getEuroskyTopicsServiceUrl(): string {
  const configured = process.env.NEXT_PUBLIC_EUROSKY_TOPICS_URL?.trim();
  if (!configured) return DEFAULT_EUROSKY_TOPICS_URL;
  try {
    const url = new URL(configured);
    if (url.protocol === "https:" && !url.username && !url.password && url.pathname === "/") {
      return url.origin;
    }
  } catch { /* Fall back to default public Eurosky Topics origin. */ }
  return DEFAULT_EUROSKY_TOPICS_URL;
}

class EuroskyTopicsHttpError extends Error {
  readonly status: number;
  readonly errorCode?: string;

  constructor(status: number, message: string, errorCode?: string) {
    super(message);
    this.status = status;
    this.errorCode = errorCode;
  }
}

async function fetchEuroskyTopicsXrpc<T>(
  nsid: string,
  params: Record<string, string | number | undefined>,
  signal?: AbortSignal,
): Promise<T> {
  const url = new URL(`/xrpc/${nsid}`, getEuroskyTopicsServiceUrl());
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }
  const response = await fetch(url.toString(), {
    method: "GET",
    headers: { Accept: "application/json" },
    signal,
  });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    const record = body && typeof body === "object" ? body as { error?: unknown; message?: unknown } : undefined;
    const errorCode = typeof record?.error === "string" ? record.error : undefined;
    const message = typeof record?.message === "string" ? record.message : `Topics request failed (${response.status}).`;
    throw new EuroskyTopicsHttpError(response.status, message, errorCode);
  }
  return body as T;
}

export function isFeedGeneratorUri(uri: string | undefined): uri is string {
  if (!uri || !uri.startsWith("at://")) return false;
  const parts = uri.slice("at://".length).split("/");
  return parts.length === 3 && parts[0] !== "" && parts[1] === "app.bsky.feed.generator" && parts[2] !== "";
}

/** Cuts typed input to what `searchTopics` accepts, returning undefined if there is no topic key. */
export function searchEuroskyTopicQuery(typed: string): string | undefined {
  let query = typed.trim();
  if (!euroskyTopicKey(query)) return undefined;
  while (utf8Length(query) > SEARCH_MAX_BYTES) {
    query = Array.from(query).slice(0, -1).join("");
  }
  return query || undefined;
}

export async function searchEuroskyTopics(
  typed: string,
  limit = EUROSKY_TOPIC_SUGGESTION_LIMIT,
  signal?: AbortSignal,
): Promise<EuroskyTopicView[]> {
  const q = searchEuroskyTopicQuery(typed);
  if (!q) return [];
  const data = await fetchEuroskyTopicsXrpc<{ topics?: EuroskyTopicView[] }>(
    "social.eurosky.topic.searchTopics",
    { q, limit },
    signal,
  );
  return Array.isArray(data?.topics) ? data.topics : [];
}

export async function getEuroskyTopic(topic: string, signal?: AbortSignal): Promise<EuroskyTopicView | null> {
  if (!euroskyTopicKey(topic)) return null;
  try {
    const data = await fetchEuroskyTopicsXrpc<{ topic?: EuroskyTopicView }>(
      "social.eurosky.topic.getTopic",
      { topic },
      signal,
    );
    return data?.topic ?? null;
  } catch (error) {
    if (error instanceof EuroskyTopicsHttpError && error.errorCode === "TopicNotFound") return null;
    throw error;
  }
}

export async function getEuroskyTopicOfFeed(feed: string, signal?: AbortSignal): Promise<EuroskyTopicView | null> {
  if (!isFeedGeneratorUri(feed)) return null;
  try {
    const data = await fetchEuroskyTopicsXrpc<{ topic?: EuroskyTopicView }>(
      "social.eurosky.topic.getTopic",
      { feed },
      signal,
    );
    return data?.topic ?? null;
  } catch (error) {
    if (error instanceof EuroskyTopicsHttpError && error.errorCode === "TopicNotFound") return null;
    throw error;
  }
}

export async function getEuroskyTopicTrends({
  lang,
  limit = 10,
  signal,
}: {
  lang?: string;
  limit?: number;
  signal?: AbortSignal;
} = {}): Promise<EuroskyTrendsResponse> {
  const data = await fetchEuroskyTopicsXrpc<Partial<EuroskyTrendsResponse>>(
    "social.eurosky.topic.getTrends",
    { lang, limit },
    signal,
  );
  return {
    lang: typeof data?.lang === "string" ? data.lang : "all",
    trends: Array.isArray(data?.trends) ? data.trends : [],
  };
}

export async function getEuroskyTopicPostsPage({
  session,
  moderation,
  topic,
  cursor,
  limit = EUROSKY_TOPIC_POSTS_PAGE_SIZE,
  signal,
}: {
  session: OAuthSession;
  moderation: ModerationOpts;
  topic: string;
  cursor?: string;
  limit?: number;
  signal?: AbortSignal;
}): Promise<EuroskyTopicPostsPage> {
  if (moderation.userDid !== session.did) {
    throw new Error("Your account changed. Please reload this page.");
  }
  const skeleton = await fetchEuroskyTopicsXrpc<{
    cursor?: string;
    feed?: { post?: string }[];
  }>(
    "social.eurosky.topic.getTopicPosts",
    { topic, limit: Math.min(Math.max(limit, 1), EUROSKY_TOPIC_POSTS_PAGE_SIZE), cursor },
    signal,
  );
  const uris = Array.from(
    new Set((skeleton?.feed ?? []).map(item => item.post).filter((uri): uri is string => typeof uri === "string" && uri.startsWith("at://"))),
  );
  if (!uris.length) return { posts: [], cursor: undefined };
  const agent = createAuthenticatedAppViewAgent(session);
  agent.configureLabelers(moderation.prefs.labelers.map(labeler => labeler.did));
  const { data } = await agent.app.bsky.feed.getPosts({ uris }, { signal });
  const byUri = new Map(data.posts.map(post => [post.uri, post]));
  return {
    posts: uris.flatMap(uri => {
      const post = byUri.get(uri);
      return post ? [post] : [];
    }),
    cursor: skeleton.cursor,
  };
}
