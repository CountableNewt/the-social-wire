import { describe, expect, it } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { composeBlueskyPostLink, parseBlueskyPostLink, resolveBlueskyPostLink } from "@/lib/blueskyPostLink";

const did = "did:plc:z72i7hdynmk6r22z27h6tvur";
const rkey = "3l2abc456def7";

describe("Bluesky post link parsing across clients", () => {
  it("parses standard /profile/{actor}/post/{rkey} links from any Bluesky client", () => {
    const urls = [
      `https://bsky.app/profile/alice.bsky.social/post/${rkey}`,
      `https://bsky.app/profile/Alice.Bsky.Social/post/${rkey}/?ref_src=embed`,
      `https://deer.social/profile/alice.bsky.social/post/${rkey}`,
      `https://blacksky.community/profile/alice.bsky.social/post/${rkey}`,
      `https://witchsky.app/profile/alice.bsky.social/post/${rkey}`,
      `https://catsky.social/profile/alice.bsky.social/post/${rkey}`,
      `https://reddwarf.app/profile/alice.bsky.social/post/${rkey}`,
      `https://tokimeki.blue/profile/alice.bsky.social/post/${rkey}`,
      `https://fxbsky.app/profile/alice.bsky.social/post/${rkey}`,
      `https://custom-selfhosted.example/profile/alice.bsky.social/post/${rkey}#section`,
    ];
    for (const url of urls) {
      expect(parseBlueskyPostLink(url)).toEqual({
        url: new URL(url).href,
        actor: "alice.bsky.social",
        rkey,
      });
    }
  });

  it("parses DID actors, encoded DIDs, hash-routed clients, Ouranos, Klearsky, Social Wire, PDSls, Skyview, and raw at:// URIs", () => {
    expect(parseBlueskyPostLink(`https://bsky.app/profile/${did}/post/${rkey}`)).toMatchObject({ actor: did, rkey });
    expect(parseBlueskyPostLink(`https://deer.social/profile/${encodeURIComponent(did)}/post/${rkey}`)).toMatchObject({ actor: did, rkey });
    expect(parseBlueskyPostLink(`https://deck.blue/#/profile/alice.test/post/${rkey}`)).toMatchObject({ actor: "alice.test", rkey });
    expect(parseBlueskyPostLink(`https://useouranos.app/dashboard/user/alice.test/post/${rkey}`)).toMatchObject({ actor: "alice.test", rkey });
    expect(parseBlueskyPostLink(`https://klearsky.pages.dev/#/post?uri=at://${did}/app.bsky.feed.post/${rkey}`)).toMatchObject({ actor: did, rkey });
    expect(parseBlueskyPostLink(`https://thesocialwire.app/social/post?uri=${encodeURIComponent(`at://${did}/app.bsky.feed.post/${rkey}`)}`)).toMatchObject({ actor: did, rkey });
    expect(parseBlueskyPostLink(`https://pdsls.dev/at://${did}/app.bsky.feed.post/${rkey}`)).toMatchObject({ actor: did, rkey });
    expect(parseBlueskyPostLink(`https://pdsls.dev/at:/${did}/app.bsky.feed.post/${rkey}`)).toMatchObject({ actor: did, rkey });
    expect(parseBlueskyPostLink(`https://pdsls.dev/at/${did}/app.bsky.feed.post/${rkey}`)).toMatchObject({ actor: did, rkey });
    expect(parseBlueskyPostLink(`https://skyview.social/?url=${encodeURIComponent(`https://bsky.app/profile/alice.test/post/${rkey}`)}`)).toMatchObject({ actor: "alice.test", rkey });
    expect(parseBlueskyPostLink(`at://${did}/app.bsky.feed.post/${rkey}`)).toEqual({
      url: `at://${did}/app.bsky.feed.post/${rkey}`,
      actor: did,
      rkey,
    });
    expect(parseBlueskyPostLink(`at://Alice.Test/app.bsky.feed.post/${rkey}`)).toEqual({
      url: `at://Alice.Test/app.bsky.feed.post/${rkey}`,
      actor: "alice.test",
      rkey,
    });
  });

  it("rejects non-post URLs, subpaths, non-handle usernames, credentials, and unsafe schemes", () => {
    const invalid = [
      "https://bsky.app/profile/alice.bsky.social",
      `https://bsky.app/profile/alice.bsky.social/post/${rkey}/liked-by`,
      `https://bsky.app/profile/alice.bsky.social/post/${rkey}/quotes`,
      `https://example.com/profile/alice/post/${rkey}`,
      `https://user:pass@bsky.app/profile/alice.bsky.social/post/${rkey}`,
      "javascript:alert(1)",
      "https://bsky.app/profile/alice.bsky.social/post/%2Funsafe",
      "https://bsky.app/profile/alice.bsky.social/post/..",
      `https://pdsls.dev/at://${did}/app.bsky.feed.like/${rkey}`,
      `at://${did}/app.bsky.feed.like/${rkey}`,
      "https://example.com/article/hello-world",
    ];
    for (const url of invalid) {
      expect(parseBlueskyPostLink(url)).toBeUndefined();
    }
  });

  it("extracts links from composer text while ignoring code spans and code fences", () => {
    expect(composeBlueskyPostLink(`\`https://bsky.app/profile/alice.test/post/${rkey}\``)).toBeUndefined();
    expect(composeBlueskyPostLink(`\`\`\`\nhttps://deer.social/profile/alice.test/post/${rkey}\n\`\`\``)).toBeUndefined();
    expect(composeBlueskyPostLink(`Check (https://deer.social/profile/alice.test/post/${rkey}).`)).toEqual({
      url: `https://deer.social/profile/alice.test/post/${rkey}`,
      actor: "alice.test",
      rkey,
    });
    expect(composeBlueskyPostLink(`Read [this post](https://blacksky.community/profile/alice.test/post/${rkey})`)).toEqual({
      url: `https://blacksky.community/profile/alice.test/post/${rkey}`,
      actor: "alice.test",
      rkey,
    });
    expect(composeBlueskyPostLink(`Look at at://${did}/app.bsky.feed.post/${rkey}!`)).toEqual({
      url: `at://${did}/app.bsky.feed.post/${rkey}`,
      actor: did,
      rkey,
    });
  });

  it("resolves handles and fetches embeddable posts while skipping disabled quotes", async () => {
    const uri = `at://${did}/app.bsky.feed.post/${rkey}`;
    const validPost = {
      uri,
      cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
      author: { did, handle: "alice.test" },
      record: { $type: "app.bsky.feed.post", text: "Hello from Deer", createdAt: "2026-12-27T00:00:00Z" },
      indexedAt: "2026-12-27T00:00:00Z",
    };

    const methods: string[] = [];
    const session = {
      did: "did:plc:viewer",
      fetchHandler: async (path: string) => {
        const url = new URL(path, "https://viewer.pds.example");
        const method = url.pathname.split("/").at(-1)!;
        methods.push(method);
        if (method === "com.atproto.identity.resolveHandle") return Response.json({ did });
        if (method === "app.bsky.feed.getPosts") return Response.json({ posts: [validPost] });
        return Response.json({}, { status: 404 });
      },
    } as unknown as OAuthSession;

    const resolved = await resolveBlueskyPostLink(session, {
      url: `https://deer.social/profile/alice.test/post/${rkey}`,
      actor: "alice.test",
      rkey,
    });
    expect(resolved?.uri).toBe(uri);
    expect(methods).toEqual(["com.atproto.identity.resolveHandle", "app.bsky.feed.getPosts"]);

    const disabledSession = {
      did: "did:plc:viewer",
      fetchHandler: async () => Response.json({ posts: [{ ...validPost, viewer: { embeddingDisabled: true } }] }),
    } as unknown as OAuthSession;
    const disabled = await resolveBlueskyPostLink(disabledSession, {
      url: `https://bsky.app/profile/${did}/post/${rkey}`,
      actor: did,
      rkey,
    });
    expect(disabled).toBeNull();
  });
});
