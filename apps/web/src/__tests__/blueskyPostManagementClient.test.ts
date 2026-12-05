import { cidForLex } from "@atproto/lex-cbor";
import { lexParse } from "@atproto/lex-json";
import { describe, expect, it, spyOn } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { deleteBlueskyPost, editBlueskyPost } from "@/lib/blueskyPostManagementClient";
const did = "did:plc:alice";
const uri = `at://${did}/app.bsky.feed.post/key`;
const cid = "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";
function fixture(changed = false) {
  const calls: { path: string; body?: Record<string, unknown> }[] = [];
  const record = { $type: "app.bsky.feed.post", text: "original", createdAt: new Date().toISOString(), langs: ["en"], custom: { retained: true }, reply: { root: { uri, cid }, parent: { uri, cid } }, labels: { $type: "com.atproto.label.defs#selfLabels", values: [{ val: "!warn" }] }, embed: { $type: "app.bsky.embed.external", external: { uri: "https://example.test", title: "Example", description: "" } } };
  const session = { did, fetchHandler: async (path: string, init?: RequestInit) => {
    const url = new URL(path, "https://pds.test");
    const body = init?.body ? JSON.parse(await new Response(init.body).text()) : undefined;
    calls.push({ path: url.pathname, body });
    if (url.pathname.endsWith("getLatestCommit")) return Response.json({ cid, rev: "3l3f4nvj2z22a" });
    if (url.pathname.endsWith("getRecord")) return Response.json({ uri, cid: changed ? "bafkreigh2akiscaildc5mqk5oxl6bh3x4y5z6xqznr5zj4g3r2k6q4e5ty" : cid, value: record });
    if (url.pathname.endsWith("getProfile")) return Response.json({ did, handle: "alice.test", createdAt: "2020-01-01T00:00:00Z" });
    if (url.pathname.endsWith("applyWrites")) return Response.json({ results: [{ $type: "com.atproto.repo.applyWrites#deleteResult" }, { $type: "com.atproto.repo.applyWrites#createResult", uri, cid }] });
    return Response.json({});
  } } as unknown as OAuthSession;
  return { session, calls, record };
}
describe("post management transport", () => {
  it("atomically deletes/recreates same key with commit guard and retained record data", async () => {
    const { session, calls, record } = fixture();
    const result = await editBlueskyPost({ session, uri, expectedCid: cid, text: "edited" });
    expect(calls.map(call => call.path.split(".").pop())).toEqual(["getLatestCommit", "getRecord", "getProfile", "applyWrites"]);
    const write = calls.at(-1)!.body!;
    expect(write.swapCommit).toBe(cid);
    expect(write.writes).toEqual([
      { $type: "com.atproto.repo.applyWrites#delete", collection: "app.bsky.feed.post", rkey: "key" },
      { $type: "com.atproto.repo.applyWrites#create", collection: "app.bsky.feed.post", rkey: "key", value: { ...record, text: "edited", facets: [], originalText: "original", updatedAt: result.record.updatedAt } },
    ]);
    expect(result.cid).toBe((await cidForLex(lexParse(JSON.stringify(result.record), { strict: true }))).toString());
  });
  it("refuses changed records, foreign owners and account changes before a write", async () => {
    const { session, calls } = fixture(true);
    await expect(editBlueskyPost({ session, uri, expectedCid: cid, text: "edited" })).rejects.toThrow("changed");
    expect(calls.some(call => call.path.endsWith("applyWrites"))).toBe(false);
    await expect(deleteBlueskyPost({ session, uri: uri.replace(did, "did:plc:bob") })).rejects.toThrow("own posts");
    await expect(deleteBlueskyPost({ session, uri, assertCurrentAccount: () => { throw new Error("account switched"); } })).rejects.toThrow("account switched");
  });
  it("rechecks the account after reads and never writes across an account switch", async () => {
    const { session, calls } = fixture();
    let current = true;
    const fetchHandler = session.fetchHandler;
    session.fetchHandler = (async (...args: Parameters<typeof fetchHandler>) => {
      const response = await fetchHandler(...args);
      if (String(args[0]).includes("getRecord")) current = false;
      return response;
    }) as typeof fetchHandler;
    await expect(editBlueskyPost({ session, uri, expectedCid: cid, text: "edited", assertCurrentAccount: () => {
      if (!current) throw new Error("account switched");
    } })).rejects.toThrow("account switched");
    expect(calls.some(call => call.path.endsWith("applyWrites"))).toBe(false);
  });
  it("updates an explicit Markdown destination instead of retaining the old label facet", async () => {
    const { session, record } = fixture();
    Object.assign(record, { text: "[original](https://old.test)", facets: [{ index: { byteStart: 1, byteEnd: 9 }, features: [{ $type: "app.bsky.richtext.facet#link", uri: "https://old.test/" }] }] });
    const result = await editBlueskyPost({ session, uri, expectedCid: cid, text: "[original](https://new.test)" });
    expect(result.record.text).toBe("[original](https://new.test)");
    expect(result.record.facets).toEqual([{ index: { byteStart: 1, byteEnd: 9 }, features: [{ $type: "app.bsky.richtext.facet#link", uri: "https://new.test/" }] }]);
  });
  it("returns the deterministic CID when a successful write omits optional results", async () => {
    const { session } = fixture();
    const fetchHandler = session.fetchHandler;
    session.fetchHandler = (async (...args: Parameters<typeof fetchHandler>) => String(args[0]).includes("applyWrites")
      ? Response.json({}) : fetchHandler(...args)) as typeof fetchHandler;
    const result = await editBlueskyPost({ session, uri, expectedCid: cid, text: "edited" });
    expect(result.cid).toBe((await cidForLex(lexParse(JSON.stringify(result.record), { strict: true }))).toString());
  });
  it("propagates atomic commit conflicts and failed writes without retrying or deleting separately", async () => {
    for (const error of ["InvalidSwap", "InternalServerError"]) {
      const { session, calls } = fixture();
      const fetchHandler = session.fetchHandler;
      session.fetchHandler = (async (...args: Parameters<typeof fetchHandler>) => {
        const response = await fetchHandler(...args);
        return String(args[0]).includes("applyWrites") ? Response.json({ error, message: error }, { status: error === "InvalidSwap" ? 400 : 500 }) : response;
      }) as typeof fetchHandler;
      await expect(editBlueskyPost({ session, uri, expectedCid: cid, text: "edited" })).rejects.toThrow(error);
      expect(calls.filter(call => call.path.endsWith("applyWrites"))).toHaveLength(1);
      expect(calls.some(call => call.path.endsWith("deleteRecord"))).toBe(false);
    }
  });
  it("rejects a post whose edit window expires while resolving a mention", async () => {
    const { session, calls } = fixture();
    let now = Date.now();
    const clock = spyOn(Date, "now").mockImplementation(() => now);
    const fetchHandler = session.fetchHandler;
    session.fetchHandler = (async (...args: Parameters<typeof fetchHandler>) => {
      if (String(args[0]).includes("resolveHandle")) {
        now += 301_000;
        return Response.json({ did: "did:plc:mentioned" });
      }
      return fetchHandler(...args);
    }) as typeof fetchHandler;
    try {
      await expect(editBlueskyPost({ session, uri, expectedCid: cid, text: "hello @alice.test" })).rejects.toThrow("no longer eligible");
      expect(calls.some(call => call.path.endsWith("applyWrites"))).toBe(false);
    } finally { clock.mockRestore(); }
  });
  it("deletes only the viewer's exact post and guards its version", async () => {
    const { session, calls } = fixture();
    await deleteBlueskyPost({ session, uri, expectedCid: cid });
    expect(calls[0]).toEqual({ path: "/xrpc/com.atproto.repo.deleteRecord", body: { repo: did, collection: "app.bsky.feed.post", rkey: "key", swapRecord: cid } });
  });
});
