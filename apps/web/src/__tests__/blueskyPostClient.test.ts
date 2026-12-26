import { describe, expect, it } from "bun:test";
import type { ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { getBlueskyPostQuotes, getBlueskyPostThread, setBlueskyPostEngagement } from "@/lib/blueskyPostClient";
const did = "did:plc:alice";
const uri = "at://did:plc:bob/app.bsky.feed.post/post";
const cid = "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";
const moderation = { userDid: did, prefs: { labelers: [{ did: "did:web:labeler.test" }] } } as ModerationOpts;
describe("post actions transport", () => {
  it("reads threads via authenticated AppView with moderation subscriptions and cancellation", async () => {
    const signal = new AbortController().signal;
    const session = { did, fetchHandler: async (path: string, init?: RequestInit) => {
      const url = new URL(path, "https://pds.test");
      expect(url.pathname).toBe("/xrpc/app.bsky.feed.getPostThread");
      expect(url.searchParams.get("uri")).toBe(uri);
      expect(new Headers(init?.headers).get("atproto-proxy")).toBe("did:web:api.bsky.app#bsky_appview");
      expect(new Headers(init?.headers).get("atproto-accept-labelers")).toContain("did:web:labeler.test");
      expect(init?.signal).toBe(signal);
      return Response.json({ thread: { $type: "app.bsky.feed.defs#notFoundPost", uri, notFound: true } });
    } } as unknown as OAuthSession;
    expect((await getBlueskyPostThread({ session, uri, moderation, signal })).thread).toMatchObject({ notFound: true });
  });
  it("recovers omitted ancestry and replies with bounded directional reads", async () => {
    const parent = uri + "parent";
    const createdAt = "2026-10-11T00:00:00Z";
    const node = (target: string) => ({ $type: "app.bsky.feed.defs#threadViewPost", post: {
      uri: target, cid, author: { did: "did:plc:bob", handle: "bob.test" }, indexedAt: createdAt,
      record: { $type: "app.bsky.feed.post", text: "test", createdAt },
    } });
    const calls: string[] = [];
    const session = { did, fetchHandler: async (path: string) => {
      const params = new URL(path, "https://pds.test").searchParams;
      calls.push([params.get("depth"), params.get("parentHeight")].join("/"));
      const thread = node(uri);
      if (params.get("uri") === parent) return Response.json({ thread: node(parent) });
      if (params.get("parentHeight") === "0") return Response.json({ thread: { ...thread, replies: [node(uri + "child")] } });
      const ref = { uri: parent, cid };
      return Response.json({ thread: { ...thread, post: { ...thread.post, replyCount: 1,
        record: { ...thread.post.record, reply: { parent: ref, root: ref } } } } });
    } } as unknown as OAuthSession;
    const result = await getBlueskyPostThread({ session, uri, moderation });
    expect(result.thread).toMatchObject({ parent: { post: { uri: parent } }, replies: [{ post: { uri: uri + "child" } }] });
    expect(calls.sort()).toEqual(["0/79", "6/0", "6/80"]);
  });
  it("loads a quote page through the viewer PDS with the configured labelers and cursor", async () => {
    const signal = new AbortController().signal;
    const session = { did, fetchHandler: async (path: string, init?: RequestInit) => {
      const url = new URL(path, "https://pds.test");
      expect(url.pathname).toBe("/xrpc/app.bsky.feed.getQuotes");
      expect(url.searchParams.get("uri")).toBe(uri);
      expect(url.searchParams.get("cursor")).toBe("page2");
      expect(new Headers(init?.headers).get("atproto-proxy")).toBe("did:web:api.bsky.app#bsky_appview");
      expect(new Headers(init?.headers).get("atproto-accept-labelers")).toContain("did:web:labeler.test");
      expect(init?.signal).toBe(signal);
      return Response.json({ uri, cid, posts: [], cursor: "page3" });
    } } as unknown as OAuthSession;
    expect(await getBlueskyPostQuotes({ session, uri, moderation, cursor: "page2", signal })).toEqual({ feed: [], cursor: "page3" });
  });
  it("creates and deletes likes and reposts directly on the viewer PDS with actual strong references", async () => {
    const calls: { path: string; body: Record<string, unknown> }[] = [];
    const session = { did, fetchHandler: async (path: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("atproto-proxy")).toBeNull();
      const body = JSON.parse(await new Response(init?.body).text()); calls.push({ path, body });
      expect(body.repo).toBe(did);
      return Response.json(path.includes("createRecord") ? { uri: `at://${did}/${body.collection}/interaction`, cid } : {});
    } } as unknown as OAuthSession;
    for (const kind of ["like", "repost"] as const) {
      const created = await setBlueskyPostEngagement({ session, moderation, kind, uri, cid });
      expect(created).toBe(`at://${did}/app.bsky.feed.${kind}/interaction`);
      await setBlueskyPostEngagement({ session, moderation, kind, uri, cid, existingUri: created });
    }
    expect(calls.map(call => call.path)).toEqual(["/xrpc/com.atproto.repo.createRecord", "/xrpc/com.atproto.repo.deleteRecord", "/xrpc/com.atproto.repo.createRecord", "/xrpc/com.atproto.repo.deleteRecord"]);
    expect(calls[0]!.body.record).toMatchObject({ $type: "app.bsky.feed.like", subject: { uri, cid } });
    expect(calls[2]!.body.record).toMatchObject({ $type: "app.bsky.feed.repost", subject: { uri, cid } });
    expect(calls[1]!.body).toMatchObject({ collection: "app.bsky.feed.like", rkey: "interaction" });
  });
  it("refuses foreign interaction deletion, wrong collections, and stale moderation before transport", async () => {
    const session = { did, fetchHandler: async () => { throw new Error("unexpected transport"); } } as unknown as OAuthSession;
    for (const existingUri of ["at://did:plc:bob/app.bsky.feed.like/interaction", `at://${did}/app.bsky.feed.post/interaction`]) {
      await expect(setBlueskyPostEngagement({ session, moderation, kind: "like", uri, cid, existingUri })).rejects.toThrow("invalid record reference");
    }
    await expect(setBlueskyPostEngagement({ session, moderation, kind: "like", uri, cid: "invalid" })).rejects.toThrow("valid content reference");
    await expect(getBlueskyPostThread({ session, moderation: { ...moderation, userDid: "did:plc:bob" }, uri })).rejects.toThrow("account changed");
  });
});
