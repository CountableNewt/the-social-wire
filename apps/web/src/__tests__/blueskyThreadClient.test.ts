import { expect, it } from "bun:test";
import { AppBskyFeedPost } from "@atproto/api";
import { cidForLex } from "@atproto/lex-cbor";
import { lexParse } from "@atproto/lex-json";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { newThreadPublication, publishBlueskyThread } from "@/lib/blueskyThreadClient";

const did = "did:plc:alice";
function pds(handler: (method: string, body: Record<string, unknown> | undefined, query: URLSearchParams) => Promise<unknown> | unknown) {
  return { did, fetchHandler: async (path: string, init?: RequestInit) => {
    const url = new URL(path, "https://pds.example");
    const body = init?.body ? await new Response(init.body).json() : undefined;
    const result = await handler(url.pathname.split("/").at(-1)!, body, url.searchParams);
    return result instanceof Response ? result : Response.json(result);
  } } as unknown as OAuthSession;
}
const draft = () => [{ id: "a", text: "First #one" }, { id: "b", text: "Second https://example.com" }, { id: "c", text: "Third #three" }];
async function reference(rkey: string, record: unknown) {
  return { uri: `at://${did}/app.bsky.feed.post/${rkey}`, cid: (await cidForLex(lexParse(JSON.stringify(record), { strict: true }))).toString() };
}
it("validates every segment before writes and assigns stable native record keys", () => {
  expect(() => newThreadPublication(did, [...draft(), { id: "bad", text: "" }])).toThrow();
  expect(() => newThreadPublication(did, [{ id: "bad", text: "👩‍👩‍👧‍👦".repeat(300) }])).toThrow();
  const publication = newThreadPublication(did, draft());
  expect(new Set(publication.segments.map(segment => segment.rkey)).size).toBe(3);
  for (const segment of publication.segments) expect(segment.rkey).toMatch(/^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/);
});
it("posts sequential native replies with independent facets and root ancestry", async () => {
  const writes: Record<string, unknown>[] = [];
  const results: { uri: string; cid: string }[] = [];
  const session = pds(async (method, body) => {
    expect(method).toBe("com.atproto.repo.createRecord");
    const record = body!.record as AppBskyFeedPost.Record;
    expect(AppBskyFeedPost.validateRecord(record).success).toBe(true);
    writes.push(body!);
    if (results.length) expect(record.reply).toEqual({ root: results[0], parent: results.at(-1)! });
    else expect(record.reply).toBeUndefined();
    const result = await reference(body!.rkey as string, record);
    results.push(result);
    return result;
  });
  const progress: number[] = [];
  const publication = newThreadPublication(did, draft());
  expect(await publishBlueskyThread({ session, publication, assertCurrentAccount: () => {}, onProgress: completed => progress.push(completed) })).toEqual(results);
  expect(progress).toEqual([1, 2, 3]);
  expect((writes[0].record as AppBskyFeedPost.Record).facets![0].features[0]).toMatchObject({ tag: "one" });
  expect((writes[1].record as AppBskyFeedPost.Record).facets![0].features[0]).toMatchObject({ uri: "https://example.com" });
});
it("keeps the existing root when publishing a multi-post reply", async () => {
  const rootRecord = { $type: "app.bsky.feed.post", text: "Root", createdAt: "2026-10-11T12:00:00Z" };
  const root = await reference("root", rootRecord);
  const parentRecord = { ...rootRecord, text: "Parent", reply: { root, parent: root } };
  const parent = await reference("parent", parentRecord);
  const [first, ...rest] = draft();
  const publication = newThreadPublication(did, [{
    ...first,
    replyTo: {
      ...parent,
      author: { did, handle: "alice.test" },
      record: parentRecord,
      indexedAt: parentRecord.createdAt,
    },
  }, ...rest]);
  const replies: (AppBskyFeedPost.ReplyRef | undefined)[] = [];
  const session = pds(async (method, body) => {
    expect(method).toBe("com.atproto.repo.createRecord");
    const record = body!.record as AppBskyFeedPost.Record;
    replies.push(record.reply);
    return reference(body!.rkey as string, record);
  });

  const results = await publishBlueskyThread({ session, publication, assertCurrentAccount: () => {} });
  expect(replies).toEqual([
    { root, parent },
    { root, parent: results[0] },
    { root, parent: results[1] },
  ]);
});
it("reconciles an ambiguous committed write on retry without duplicating posts", async () => {
  const records = new Map<string, { uri: string; cid: string; value: unknown }>();
  let fail = true;
  let writes = 0;
  const session = pds(async (method, body, query) => {
    if (method.endsWith("getRecord")) return records.get(query.get("rkey")!);
    writes++;
    const record = body!.record;
    const result = await reference(body!.rkey as string, record);
    records.set(body!.rkey as string, { ...result, value: record });
    if (records.size === 2 && fail) { fail = false; throw new Error("Connection Lost After Commit"); }
    return result;
  });
  const publication = newThreadPublication(did, draft());
  await expect(publishBlueskyThread({ session, publication, assertCurrentAccount: () => {} })).rejects.toThrow();
  expect(publication.segments.filter(segment => segment.result)).toHaveLength(1);
  await publishBlueskyThread({ session, publication, assertCurrentAccount: () => {} });
  expect(writes).toBe(3);
  expect(records.size).toBe(3);
});
it("retries the same key only after confirmed absence and stops on lookup failure", async () => {
  const publication = newThreadPublication(did, draft());
  let reads = 0;
  let writes = 0;
  const session = pds(async (method, body) => {
    if (method.endsWith("getRecord")) {
      reads++;
      if (reads === 1) return Response.json({ error: "Unavailable" }, { status: 503 });
      return Response.json({ error: "RecordNotFound" }, { status: 400 });
    }
    writes++;
    if (writes === 1) throw new Error("Failed Before Commit");
    return reference(body!.rkey as string, body!.record);
  });
  await expect(publishBlueskyThread({ session, publication, assertCurrentAccount: () => {} })).rejects.toThrow();
  await expect(publishBlueskyThread({ session, publication, assertCurrentAccount: () => {} })).rejects.toThrow();
  expect(writes).toBe(1);
  await publishBlueskyThread({ session, publication, assertCurrentAccount: () => {} });
  expect(writes).toBe(4);
});
it("fails closed if a previously attempted record was changed", async () => {
  const publication = newThreadPublication(did, draft());
  let writes = 0;
  const session = pds(method => {
    if (method.endsWith("getRecord")) return { uri: `at://${did}/app.bsky.feed.post/${publication.segments[0].rkey}`, cid: "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku", value: {} };
    writes++;
    throw new Error("Ambiguous Failure");
  });
  await expect(publishBlueskyThread({ session, publication, assertCurrentAccount: () => {} })).rejects.toThrow();
  await expect(publishBlueskyThread({ session, publication, assertCurrentAccount: () => {} })).rejects.toThrow("Changed on Your PDS");
  expect(writes).toBe(1);
});
it("guards account identity before resolving or writing a thread", async () => {
  let calls = 0;
  const session = pds(() => { calls++; return {}; });
  const publication = newThreadPublication(did, draft());
  await expect(publishBlueskyThread({ session, publication, assertCurrentAccount: () => { throw new Error("Account Changed"); } })).rejects.toThrow();
  await expect(publishBlueskyThread({ session, publication: { ...publication, did: "did:plc:other" }, assertCurrentAccount: () => {} })).rejects.toThrow();
  expect(calls).toBe(0);
});

it("reconciles a delegated write on its own PDS and preserves cross-account reply references", async () => {
  const brand = "did:plc:brand";
  const writes: string[] = [];
  const reads: string[] = [];
  const results: { uri: string; cid: string }[] = [];
  const replies: (AppBskyFeedPost.ReplyRef | undefined)[] = [];
  const stored = new Map<string, { uri: string; cid: string; value: unknown }>();
  function repository(actorDid: string) {
    const session = pds(async (method, body, query) => {
      if (method.endsWith("getRecord")) {
        expect(query.get("repo")).toBe(actorDid);
        reads.push(actorDid);
        return stored.get(query.get("rkey")!);
      }
      expect(body!.repo).toBe(actorDid);
      const record = body!.record as AppBskyFeedPost.Record;
      writes.push(actorDid);
      replies.push(record.reply);
      const rkey = String(body!.rkey);
      const result = { ...(await reference(rkey, record)), uri: `at://${actorDid}/app.bsky.feed.post/${rkey}` };
      stored.set(rkey, { ...result, value: record });
      results.push(result);
      if (actorDid === brand) throw new Error("Response Lost");
      return result;
    });
    return Object.assign(session, { did: actorDid });
  }
  const publication = newThreadPublication(did, draft().map((segment, index) => ({ ...segment, actorDid: index === 1 ? brand : did })));
  const brandSession = repository(brand);
  const args = { session: repository(did), publication, assertCurrentAccount: () => {}, resolveActor: async () => ({ session: brandSession, assertCurrentAccount: () => {} }) };
  await expect(publishBlueskyThread(args)).rejects.toThrow();
  expect(await publishBlueskyThread(args)).toEqual(results);
  expect(writes).toEqual([did, brand, did]);
  expect(reads).toEqual([brand]);
  expect(replies).toEqual([undefined, { root: results[0], parent: results[0] }, { root: results[0], parent: results[1] }]);
});

it("requires every selected identity before writing the first post", async () => {
  let writes = 0;
  const session = pds(() => { writes++; });
  const publication = newThreadPublication(did, draft().map((segment, i) => i ? { ...segment, actorDid: "did:plc:unlinked" } : segment));
  await expect(publishBlueskyThread({ session, publication, assertCurrentAccount: () => {} })).rejects.toThrow("Unavailable");
  expect(writes).toBe(0);
});
