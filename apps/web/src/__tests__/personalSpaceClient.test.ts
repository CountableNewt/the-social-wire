import { describe, expect, it, mock } from "bun:test";
import { PersonalSpaceClient, PERSONAL_SPACE_TYPE, ownsPreferenceRecord } from "@/lib/personalSpaceClient";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { mergePrivateFeedPosition } from "@/lib/feedPositionSync";
import { observeOAuthScopeErrors } from "@/lib/oauthScopeRecovery";
const did = "did:plc:viewer", space = `at:space/${did}/${PERSONAL_SPACE_TYPE}/self`, collection = "app.thesocialwire.preferences";
const value = { $type: collection, createdAt: "2026-12-04T00:00:00Z", updatedAt: "2026-12-04T00:00:00Z", visibleFeeds: [] };
const record = (input: Record<string, unknown> = value) => ({ uri: `${space}/${did}/${collection}/self`, cid: "bafy-record", value: input, space });
const legacy = { uri: `at://${did}/${collection}/self`, cid: "bafylegacy", value };
const ok = (body: unknown) => new Response(JSON.stringify(body));
const fail = (error: string, status = 400) => new Response(JSON.stringify({ error }), { status });
const policy = () => ok({ space, policy: { $type: "com.atproto.personalspace.policy" } });
function harness(responses: Response[], observed = false) {
  const calls: { url: string; body?: Record<string, unknown> }[] = [];
  const inspect = mock(async () => { throw new Error("Must not inspect cleanup scopes"); });
  const session = { did, getTokenInfo: inspect, fetchHandler: async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const response = responses.shift(); if (!response) throw new Error("Unexpected request"); return response;
  } };
  return { calls, inspect, client: new PersonalSpaceClient((observed ? observeOAuthScopeErrors(session as unknown as OAuthSession) : session) as unknown as ConstructorParameters<typeof PersonalSpaceClient>[0]) };
}
describe("personal Space preferences", () => {
  it("writes a new reading position only to the viewer's private preferences", async () => {
    const anchor = { entryId: "story", publishedAt: value.createdAt, updatedAt: value.updatedAt };
    const { client, calls } = harness([policy(), fail("RecordNotFound"), ok(record())]);
    await mergePrivateFeedPosition(client, "followingUnread", anchor, () => true);
    expect(calls.map(call => call.url.split("?")[0])).toEqual([
      "/xrpc/com.atproto.space.getSpace", "/xrpc/com.atproto.space.getRecord", "/xrpc/com.atproto.space.createRecord",
    ]);
    expect(calls[2].body).toMatchObject({
      space, collection, repo: did, rkey: "self", record: { feedPositions: { followingUnread: anchor } },
    });
  });

  it("validates private scope and author identity without public URI aliases", () => {
    expect(ownsPreferenceRecord(record(), did)).toBe(true);
    expect(ownsPreferenceRecord(record(), "did:plc:other")).toBe(false);
    expect(ownsPreferenceRecord({ ...record(), space: "at:space/other/type/self" }, did)).toBe(false);
    expect(ownsPreferenceRecord({ uri: record().uri }, did)).toBe(false);
    expect(ownsPreferenceRecord({ uri: `at://${did}/${collection}/self` }, did)).toBe(true);
  });
  it("automatically creates a personal Space and verifies the legacy copy", async () => {
    const { client, calls } = harness([fail("SpaceNotFound"), ok({ space }), policy(), fail("RecordNotFound"), ok(legacy), ok(record()), ok(record()), ok({})]);
    expect(await client.getMigratedRecord(collection, "self")).toEqual(record());
    expect(calls[1]!.body).toEqual({ spaceType: PERSONAL_SPACE_TYPE, skey: "self", policy: { $type: "com.atproto.personalspace.policy" } });
    expect(calls[5]!.body?.record).toEqual(value);
    expect(calls.at(-1)?.body?.swapRecord).toBe(legacy.cid);
  });
  it("keeps the private destination after confirming the public source is absent", async () => {
    const { client, calls } = harness([policy(), ok(record()), fail("RecordNotFound")]);
    expect(await client.getMigratedRecord(collection, "self")).toEqual(record()); expect(calls).toHaveLength(3);
  });
  it("preserves a destination created concurrently", async () => {
    const newer = { ...value, automaticallyMarkAsRead: false };
    const archiveValue = { $type: "app.thesocialwire.migrationRecord", source: { uri: legacy.uri, cid: legacy.cid }, value };
    const archiveKey = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${legacy.uri}\n${legacy.cid}`))), byte => byte.toString(16).padStart(2,"0")).join("");
    const archive = { uri: `${space}/${did}/app.thesocialwire.migrationRecord/${archiveKey}`, cid: "archive", value: archiveValue };
    const { client } = harness([policy(), fail("RecordNotFound"), ok(legacy), fail("RecordAlreadyExists"), ok(record(newer)), ok({}), ok(archive), ok({})]);
    expect((await client.getMigratedRecord(collection, "self"))?.value).toEqual(newer);
  });
  it("falls back only for explicitly unsupported PDS and retries upgrades", async () => {
    const { client } = harness([fail("MethodNotImplemented", 501), policy(), ok(record()), fail("RecordNotFound")]);
    expect(await client.getMigratedRecord(collection, "self")).toBeUndefined();
    expect(await client.getMigratedRecord(collection, "self")).toEqual(record());
  });
  for (const [code, status] of [["AuthRequired", 401], ["InsufficientScope", 403], ["InternalServerError", 500], ["NotFound", 404]] as const) {
    it(`does not fall back after ${code}`, async () => {
      const { client, calls } = harness([fail(code, status)]);
      await expect(client.getMigratedRecord(collection, "self")).rejects.toThrow(code); expect(calls).toHaveLength(1);
    });
  }
  it("rejects shared policies before reading configuration", async () => {
    const { client, calls } = harness([ok({ space, policy: { $type: "com.atproto.memberspace.policy" } })]);
    await expect(client.getMigratedRecord(collection, "self")).rejects.toThrow("account-only"); expect(calls).toHaveLength(1);
  });
  it("fails verification when copied content differs", async () => {
    const { client } = harness([policy(), fail("RecordNotFound"), ok(legacy), ok(record()), ok(record({ ...value, visibleFeeds: ["subscribed"] }))]);
    await expect(client.getMigratedRecord(collection, "self")).rejects.toThrow("could not be verified");
  });
  it("accepts an empty new Space repo without treating it as unsupported", async () => {
    const { client } = harness([policy(), fail("RepoNotFound"), fail("RecordNotFound")]);
    expect(await client.getMigratedRecord(collection, "self")).toBeNull();
  });
  it("gets a viewer-authorized Space delegation token", async () => {
    const { client, calls } = harness([policy(), ok({ token: "delegation-token" })]);
    expect(await client.getDelegationToken()).toBe("delegation-token");
    expect(calls[1]!.url).toContain("com.atproto.space.getDelegationToken?space=");
  });
  it("issues distinct single-use delegation tokens for simultaneous requests", async () => {
    const { client, calls } = harness([policy(), ok({ token: "first" }), ok({ token: "second" }), ok({ token: "next" })]);
    expect(await Promise.all([client.getDelegationToken(), client.getDelegationToken()])).toEqual(["first", "second"]);
    expect(await client.getDelegationToken()).toBe("next");
    expect(calls).toHaveLength(4);
  });
  it("accepts an empty 200 response from com.atproto.space.deleteRecord", async () => {
    const { client, calls } = harness([policy(), new Response(null, { status: 200 })]);
    await expect(client.deleteRecord("site.standard.graph.subscription", "sub1")).resolves.toBeUndefined();
    expect(calls[1]?.url).toContain("com.atproto.space.deleteRecord");
  });
  it("lists private records without inventing a public URI", async () => {
    const { client } = harness([policy(), ok({ records: [{ collection, rkey: "self", cid: "bafy-record", value }], cursor: "next" })]);
    expect(await client.listRecords(collection)).toEqual({ records: [record()], cursor: "next" });
  });
  it("propagates create-only collisions for immutable journal verification", async () => {
    const { client } = harness([policy(), fail("RecordAlreadyExists")]);
    await expect(client.createRecord(collection, "self", value)).rejects.toThrow("RecordAlreadyExists");
  });
  it("writes preferences into the private repo", async () => {
    const { client, calls } = harness([policy(), ok({ uri: record().uri, cid: record().cid })]);
    expect(await client.putRecord<unknown>(collection, "self", value)).toEqual(record());
    expect(calls[1]!.body).toEqual({ space, repo: did, collection, rkey: "self", record: value });
  });
});


for (const observed of [false, true]) {
  it(`keeps verified private data usable when the PDS denies legacy deletion (${observed ? "observed" : "raw"})`, async () => {
    const { client, calls, inspect } = harness([policy(), fail("RecordNotFound"), ok(legacy), ok(record()), ok(record()), fail("InsufficientScope", 403)], observed);
    expect(await client.getMigratedRecord(collection, "self")).toEqual(record());
    expect(client.pendingCleanupCollections.has(collection)).toBe(true);
    expect(calls.filter(call => call.url.includes("com.atproto.repo.deleteRecord"))).toHaveLength(1);
    expect(calls.at(-1)?.body?.swapRecord).toBe(legacy.cid);
    expect(inspect).not.toHaveBeenCalled();
  });
}
it("does not swallow a legacy cleanup CID conflict after verifying the private copy", async () => {
  const { client } = harness([policy(), fail("RecordNotFound"), ok(legacy), ok(record()), ok(record()), fail("InvalidSwap", 409)], true);
  await expect(client.getMigratedRecord(collection, "self")).rejects.toMatchObject({ status: 409, code: "InvalidSwap" });
  expect(client.pendingCleanupCollections.has(collection)).toBe(false);
});

it("keeps non-permission cleanup failures visible after verifying private data", async () => {
  const { client } = harness([policy(), fail("RecordNotFound"), ok(legacy), ok(record()), ok(record()), fail("Unavailable", 503)], true);
  await expect(client.getMigratedRecord(collection, "self")).rejects.toMatchObject({ status: 503, code: "Unavailable" });
  expect(client.pendingCleanupCollections.has(collection)).toBe(false);
});
