import { describe, expect, it } from "bun:test";
import type { ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { BLACKSKY_APPVIEW, BLUESKY_APPVIEW, getSelectedAppView, setSelectedAppView } from "@/lib/appViewSelection";
import { loadTopicArticles } from "@/lib/topicArticles";

const did = "did:plc:reader";
const moderation: ModerationOpts = {
  userDid: did,
  prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] },
};
const indexedAt = "2026-12-12T12:00:00Z";
const story = "https://news.test/story";
const actor = (name: string) => ({ did: "did:plc:" + name, handle: name + ".test" });

function post(name: string, uri = story) {
  return {
    $type: "app.bsky.feed.defs#postView",
    uri: "at://" + actor(name).did + "/app.bsky.feed.post/story",
    cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
    author: actor(name),
    record: { $type: "app.bsky.feed.post", text: "Story", createdAt: indexedAt },
    embed: { $type: "app.bsky.embed.external#view", external: { uri, title: "Story", description: "A summary" } },
    indexedAt,
  };
}

function mockSession(respond: (url: URL, headers: Headers) => Response): OAuthSession {
  return {
    did,
    fetchHandler: async (path: string, init?: RequestInit) => respond(new URL(path, "https://pds.test"), new Headers(init?.headers)),
  } as unknown as OAuthSession;
}

describe("on-device topic articles", () => {
  for (const provider of [BLUESKY_APPVIEW, BLACKSKY_APPVIEW]) {
    it("uses the selected " + provider.label + " proxy for all three discovery feeds", async () => {
      const previous = getSelectedAppView();
      const calls: { url: URL; proxy: string | null }[] = [];
      const session = mockSession((url, headers) => {
        calls.push({ url, proxy: headers.get("atproto-proxy") });
        return Response.json({ feed: [{ post: post("news") }] });
      });
      try {
        setSelectedAppView(provider);
        for (const topic of ["wire", "sports", "finance"] as const) {
          const articles = await loadTopicArticles({ session, moderation, topic });
          expect(articles[0].url).toBe(story);
        }
      } finally {
        setSelectedAppView(previous);
      }
      expect(calls).toHaveLength(3);
      for (const { url, proxy } of calls) {
        expect(url.pathname).toBe("/xrpc/app.bsky.feed.getFeed");
        expect(url.searchParams.get("limit")).toBe("100");
        expect(proxy).toBe(provider.appViewDid + "#bsky_appview");
      }
      expect(calls.map(({ url }) => url.searchParams.get("feed")?.split("/").pop()))
        .toEqual(["aaahz2cdqtgo4", "aaanstr6k5dvo", "trending-finance"]);
    });
  }

  it("uses one bounded following timeline and counts each sharer once, including reposts", async () => {
    const requests: URL[] = [];
    const repost = { post: post("original"), reason: { $type: "app.bsky.feed.defs#reasonRepost", by: actor("friend"), indexedAt } };
    const session = mockSession(url => {
      requests.push(url);
      return Response.json({ cursor: "next", feed: [
        { post: { ...post("popular", story + "?id=2"), likeCount: 500 } },
        repost, repost, { post: post("another", story + "?utm_source=test#section") },
      ] });
    });
    const articles = await loadTopicArticles({ session, moderation, topic: "circle" });
    expect(requests).toHaveLength(1);
    expect(requests[0].pathname).toBe("/xrpc/app.bsky.feed.getTimeline");
    expect(requests[0].searchParams.get("limit")).toBe("100");
    expect(articles.map(a => [a.url, a.sharers])).toEqual([
      [story, ["friend.test", "another.test"]], [story + "?id=2", ["popular.test"]],
    ]);
  });

  it("omits hidden posts, muted accounts, unsafe destinations, and posts without link cards", async () => {
    const hidden = post("hidden");
    const session = mockSession(() => Response.json({ feed: [
      { post: hidden },
      { post: { ...post("muted"), author: { ...actor("muted"), viewer: { muted: true } } } },
      { post: post("unsafe", "javascript:alert(1)") },
      { post: post("credentials", "https://user:pass@news.test/story") },
      { post: { ...post("plain"), embed: undefined } },
      { post: post("safe") },
    ] }));
    const options = { ...moderation, prefs: { ...moderation.prefs, hiddenPosts: [hidden.uri] } };
    const articles = await loadTopicArticles({ session, moderation: options, topic: "circle" });
    expect(articles.map(a => a.sharers)).toEqual([["safe.test"]]);
  });

  it("rejects stale accounts or cancelled loads before making requests", async () => {
    let requests = 0;
    const session = mockSession(() => { requests++; return Response.json({ posts: [] }); });
    await expect(loadTopicArticles({ session, moderation: { ...moderation, userDid: "did:plc:old" }, topic: "sports" })).rejects.toThrow("account changed");
    await expect(loadTopicArticles({ session, moderation, topic: "wire", signal: AbortSignal.abort() })).rejects.toThrow();
    expect(requests).toBe(0);
  });
});

it("searches for a pick only on request and moderates the matching links", async () => {
  const calls: URL[] = [];
  const session = mockSession(url => {
    calls.push(url);
    return Response.json({ posts: [post("team"), post("other"), post("unsafe", "javascript:void(0)")] });
  });
  const result = await loadTopicArticles({ session, moderation, topic: "sports", search: "Chicago Bears" });
  expect(result.map(article => article.sharers)).toEqual([["team.test", "other.test"]]);
  expect(calls).toHaveLength(1);
  expect(calls[0].pathname).toEndWith("app.bsky.feed.searchPosts");
  expect(calls[0].searchParams.get("q")).toBe("Chicago Bears");
  expect(calls[0].searchParams.get("limit")).toBe("50");
});

it("retains the first safe thumbnail across shares of the same article", async () => {
  const first = post("one");
  const second = post("two");
  const thumb = "https://cdn.bsky.app/preview.jpg";
  const session = mockSession(() => Response.json({ feed: [
    { post: first },
    { post: { ...second, embed: { ...second.embed, external: { ...second.embed.external, thumb } } } },
  ] }));
  const articles = await loadTopicArticles({ session, moderation, topic: "circle" });
  expect(articles).toHaveLength(1);
  expect(articles[0].thumbnail).toBe(thumb);
  expect(articles[0].sharers).toEqual(["one.test", "two.test"]);
});
