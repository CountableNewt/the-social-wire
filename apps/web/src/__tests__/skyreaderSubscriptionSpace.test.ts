import { describe, expect, it, spyOn } from "bun:test";
import { TID } from "@atproto/common-web";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { HISTORICAL_SUBSCRIPTION_SPACE, SkyreaderSubscriptionSpace, skyreaderSubscriptionDelegation } from "@/lib/skyreaderSubscriptionSpace";
import { SKYREADER_SPACE_SCOPE, SKYREADER_SPACE_TYPE, SKYREADER_SUBSCRIPTION, assertShareableFeedUrl, skyreaderRecordSource } from "@/lib/skyreaderSubscriptionScope";
import { PDSClient } from "@/lib/pdsClient";

const did = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";
const ref = `at:space/${did}/${SKYREADER_SPACE_TYPE}/self`;
const policy = {$type: "com.atproto.personalspace.policy"};
const feed = {$type: SKYREADER_SUBSCRIPTION, createdAt: "2026-12-07T00:00:00.000Z", feedUrl: "https://example.org/rss", category: "World", extra: "retain"} as const;
const uri = (key: string) => `${ref}/${did}/${SKYREADER_SUBSCRIPTION}/${key}`;
function setup(handle: (method: string, params: Record<string, string>) => Response, scope = SKYREADER_SPACE_SCOPE) {
  const calls: string[] = [];
  const session = {
    did,
    getTokenInfo: async () => ({scope}),
    fetchHandler: async (path: string, init?: RequestInit) => {
      const url = new URL(path, "https://pds.example.org");
      const method = url.pathname.split(".").at(-1)!;
      calls.push(method);
      return handle(method, init?.body ? JSON.parse(String(init.body)) : Object.fromEntries(url.searchParams));
    },
  } as unknown as OAuthSession;
  return {session, space: new SkyreaderSubscriptionSpace(session), calls};
}
function fail(code: string, status = 400) { return Response.json({error: code}, {status}); }

describe("Skyreader subscriptions", () => {
  it("hydrates omitted values and retains both legacy keys and TIDs through the last page", async () => {
    const key = TID.nextStr();
    const {space, calls} = setup((method, params) => {
      if (method === "getSpace") return Response.json({space: ref, policy});
      expect(params.repo).toBe(did);
      expect(params.collection).toBe(SKYREADER_SUBSCRIPTION);
      if (method === "getRecord") return Response.json({uri: uri("old-key"), cid: "old", value: feed});
      expect(method).toBe("listRecords");
      return Response.json(params.cursor ? {records: [{collection: SKYREADER_SUBSCRIPTION, rkey: key, value: feed, cid: "new"}]}
        : {records: [{collection: SKYREADER_SUBSCRIPTION, rkey: "old-key", cid: "old"}], cursor: "page-two"});
    });
    expect((await space.list()).map(row => row.uri)).toEqual([uri("old-key"), uri(key)]);
    expect(calls).toEqual(["getSpace", "listRecords", "getRecord", "listRecords"]);
  });

  it("coalesces optional probes and backs off missing feed lists without sharing delegation tokens", async () => {
    let now = Date.now();
    const clock = spyOn(Date, "now").mockImplementation(() => now);
    try {
      let exists = false;
      let token = 0;
      const {session, space, calls} = setup(method => {
        if (method === "getSpace") return exists ? Response.json({space: ref, policy}) : fail("SpaceNotFound");
        expect(method).toBe("getDelegationToken");
        return Response.json({token: String(++token)});
      });
      const delegate = () => skyreaderSubscriptionDelegation(session);
      expect(await Promise.all([space.list(), delegate(), delegate()])).toEqual([[], undefined, undefined]);
      now += 60_000;
      expect(await delegate()).toBeUndefined();
      expect(calls).toEqual(["getSpace"]);
      exists = true;
      now += 240_000;
      expect((await Promise.all([delegate(), delegate()])).sort()).toEqual(["1", "2"]);
      expect(calls).toEqual(["getSpace", "getSpace", "getDelegationToken", "getDelegationToken"]);
    } finally { clock.mockRestore(); }
  });

  it("allows an explicit list refresh during delegation backoff and never caches outages", async () => {
    let status = 503;
    const {space, calls} = setup(() => fail("SpaceNotFound", status));
    await expect(space.delegation()).rejects.toThrow("503");
    status = 400;
    expect(await space.delegation()).toBeUndefined();
    const clock = spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    try {
      expect(await space.delegation()).toBeUndefined();
      expect(await space.list()).toEqual([]);
      expect(calls).toEqual(["getSpace", "getSpace", "getSpace"]);
    } finally { clock.mockRestore(); }
  });

  it("only provisions on a deliberate private create and verifies the policy after creation", async () => {
    let exists = false;
    const {session, space, calls} = setup((method, p) => {
      if (method === "getSpace") return exists ? Response.json({space: ref, policy}) : fail("SpaceNotFound");
      if (method === "createSpace") {
        expect(p).toMatchObject({spaceType: SKYREADER_SPACE_TYPE, skey: "self", policy});
        exists = true;
        return Response.json({space: ref});
      }
      expect(method).toBe("createRecord");
      expect(TID.is(p.rkey)).toBe(true);
      return Response.json({uri: uri(p.rkey), cid: "new"});
    });
    expect(await space.list()).toEqual([]);
    expect(await space.delegation()).toBeUndefined();
    const client = Object.assign(Object.create(PDSClient.prototype), {did, oauthSession: session}) as PDSClient;
    await client.createSkyreaderFeedSubscription({feedUrl: feed.feedUrl});
    expect(calls).toEqual(["getSpace", "getSpace", "createSpace", "getSpace", "createRecord"]);
  });

  it("preserves the source on edits and deletion, including unknown fields", async () => {
    const {session, calls} = setup((method, p) => {
      if (method === "getSpace") return Response.json({space: ref, policy});
      if (method === "getRecord") return Response.json({uri: uri("existing"), cid: "old", value: feed});
      if (method === "deleteRecord") return new Response(null, {status: 204});
      expect(method).toBe("putRecord");
      expect(p.record).toMatchObject({...feed, category: "Tech", customIconUrl: "https://site.example/icon"});
      return Response.json({uri: uri("existing"), cid: "updated"});
    });
    const client = Object.assign(Object.create(PDSClient.prototype), {did, oauthSession: session}) as PDSClient;
    await client.updateSkyreaderFeedSubscription({uri: uri("existing"), category: "Tech", customIconUrl: "https://site.example/icon"});
    await client.deleteSkyreaderFeedSubscription(uri("existing"));
    expect(calls).toEqual(["getSpace", "getRecord", "getSpace", "putRecord", "getSpace", "deleteRecord"]);
    await expect(client.deleteSkyreaderFeedSubscription(uri("existing").replace(did, "did:web:other.example"))).rejects.toThrow("this account");
  });

  it("uses a public repo only when explicitly selected, regardless of shared record keys", async () => {
    const {session, calls} = setup(() => { throw Error("private Space called"); }, "atproto");
    const repoCalls: string[] = [];
    const publicUri = `at://${did}/${SKYREADER_SUBSCRIPTION}/existing`;
    const repo = {
      createRecord: async (params: {rkey: string}) => {repoCalls.push("create"); expect(TID.is(params.rkey)).toBe(true); return {data: {uri: publicUri, cid: "new"}};},
      deleteRecord: async (params: {rkey: string}) => {repoCalls.push("delete"); expect(params.rkey).toBe("existing");},
    };
    const client = Object.assign(Object.create(PDSClient.prototype), {did, oauthSession: session, agent: {api: {com: {atproto: {repo}}}}}) as PDSClient;
    await expect(client.createSkyreaderFeedSubscription({feedUrl: feed.feedUrl})).rejects.toThrow("Reconnect");
    await expect(client.createSkyreaderFeedSubscription({feedUrl: feed.feedUrl, siteUrl: "https://example.org/rss?token=secret", destination: "public"})).rejects.toThrow("token-bearing");
    await client.createSkyreaderFeedSubscription({feedUrl: feed.feedUrl, destination: "public"});
    await client.deleteSkyreaderFeedSubscription(publicUri);
    expect(repoCalls).toEqual(["create", "delete"]);
    expect(calls).toEqual([]);
  });

  it("treats a declined grant as optional for reading and fails closed on PDS credential and policy errors", async () => {
    const declined = setup(() => { throw Error("unused"); }, "atproto");
    expect(await declined.space.list()).toEqual([]);
    expect(await declined.space.delegation()).toBeUndefined();
    for (const code of ["RepoNotFound", "NotAuthorized", "InsufficientScope"]) {
      const refused = setup(() => fail(code));
      await expect(refused.space.list()).rejects.toThrow("Reconnect");
      await expect(refused.space.write("create", TID.nextStr(), feed)).rejects.toThrow("Reconnect");
      expect(refused.calls).toEqual(["getSpace", "getSpace"]);
    }
    for (const result of [{space: ref, policy: {$type: "com.atproto.memberspace.policy"}}, {space: ref.replace(did, "did:web:someone.else"), policy}]) {
      const {space, calls} = setup(() => Response.json(result));
      await expect(space.write("create", TID.nextStr(), feed)).rejects.toThrow("account-only");
      expect(calls).toEqual(["getSpace"]);
    }
    const noManage = setup(() => fail("SpaceNotFound"), SKYREADER_SPACE_SCOPE.replace("&manage=create", ""));
    await expect(noManage.space.write("create", TID.nextStr(), feed)).rejects.toThrow("Reconnect");
    expect(noManage.calls).toEqual(["getSpace"]);
  });
  it("rejects credential-bearing feeds before writes and limits source URIs to the viewer and feed collection", () => {
    for (const url of ["https://u:p@example.org/rss", "https://example.org/rss?api_key=secret", "https://example.org/private/secret", "https://example.org/rss#token=secret"]) {
      expect(() => assertShareableFeedUrl(url)).toThrow("token-bearing");
    }
    expect(() => assertShareableFeedUrl("https://example.org/rss?format=atom")).not.toThrow();
    expect(skyreaderRecordSource(uri("existing"), did)?.source).toBe("private");
    expect(skyreaderRecordSource(uri("existing").replace(SKYREADER_SPACE_TYPE, "app.thesocialwire.personal"), did)?.source).toBe("historical");
    expect(skyreaderRecordSource(uri("../other"), did)).toBeNull();
  });
});

it("retries an older provider's invalid_scope PAR once while retaining every other requested permission", async () => {
  const {OAuthResponseError} = await import("@atproto/oauth-client-browser");
  const {redirectWithOptionalSkyreaderScope} = await import("@/lib/auth");
  const attempts: {scope: string; state?: string}[] = [];
  const client = {
    signInRedirect: async (_id: string, options: {scope: string; state?: string}) => {
      attempts.push(options);
      if (attempts.length === 1) throw new OAuthResponseError(new Response(null, {status: 400}), {error: "invalid_scope"});
    },
  };
  const base = "atproto space:app.thesocialwire.personal?manage=create";
  await redirectWithOptionalSkyreaderScope(client as never, "reader.example", base + " " + SKYREADER_SPACE_SCOPE, "linked");
  expect(attempts).toEqual([{scope: base + " " + SKYREADER_SPACE_SCOPE, state: "linked"}, {scope: base, state: "linked"}]);
});

function subscriptionClient(session: OAuthSession) {
  const repo = {listRecords: async () => ({data: {records: []}})};
  return Object.assign(Object.create(PDSClient.prototype), {did, oauthSession: session, agent: {api: {com: {atproto: {repo}}}}}) as PDSClient;
}
const historicalRef = `at:space/${did}/${HISTORICAL_SUBSCRIPTION_SPACE}/self`;
const bothGrants = SKYREADER_SPACE_SCOPE + ` space:${HISTORICAL_SUBSCRIPTION_SPACE}?manage=create`;

it("reads current Skyreader memberships without provisioning or requiring historical Social Wire access", async () => {
  for (const historicalStatus of ["no-grant", "SpaceNotFound", "InsufficientScope", "RepoNotFound"]) {
    const historicalMethods: string[] = [];
    const {session} = setup((method, params) => {
      if (params.space === historicalRef) {
        historicalMethods.push(method);
        return fail(historicalStatus, historicalStatus === "InsufficientScope" ? 403 : 400);
      }
      expect(params.space).toBe(ref);
      if (method === "getSpace") return Response.json({space: ref, policy});
      expect(method).toBe("listRecords");
      return Response.json({records: [{collection: SKYREADER_SUBSCRIPTION, rkey: "current", cid: "current", value: feed}]});
    }, historicalStatus === "no-grant" ? SKYREADER_SPACE_SCOPE : bothGrants);
    expect((await subscriptionClient(session).listSkyreaderFeedSubscriptions()).map(row => row.uri)).toEqual([uri("current")]);
    expect(historicalMethods).toEqual(historicalStatus === "no-grant" ? [] : ["getSpace"]);
    expect(await skyreaderSubscriptionDelegation(session, HISTORICAL_SUBSCRIPTION_SPACE)).toBeUndefined();
    expect(historicalMethods.every(method => method === "getSpace")).toBe(true);
  }
});

it("hydrates paginated historical rows strictly in their original Space and skips a missing current Space", async () => {
  const historicalUri = `${historicalRef}/${did}/${SKYREADER_SUBSCRIPTION}/old`;
  const {session, calls} = setup((method, params) => {
    if (params.space === ref) return fail("SpaceNotFound");
    expect(params.space).toBe(historicalRef);
    if (method === "getSpace") return Response.json({space: historicalRef, policy});
    if (method === "getDelegationToken") return Response.json({token: "historical-only"});
    if (method === "getRecord") {
      expect(params.rkey).toBe("old");
      return Response.json({uri: historicalUri, cid: "old", value: feed});
    }
    expect(method).toBe("listRecords");
    return Response.json(params.cursor ? {records: []} : {records: [{collection: SKYREADER_SUBSCRIPTION, rkey: "old", cid: "old"}], cursor: "two"});
  }, bothGrants);
  const rows = await subscriptionClient(session).listSkyreaderFeedSubscriptions();
  expect(rows).toEqual([{uri: historicalUri, cid: "old", value: feed}]);
  expect(await skyreaderSubscriptionDelegation(session, HISTORICAL_SUBSCRIPTION_SPACE)).toBe("historical-only");
  expect(calls.filter(method => method === "listRecords")).toHaveLength(2);
  expect(calls.includes("createSpace")).toBe(false);
});

it("blocks invalid historical policies and outages without creating a Space or credential", async () => {
  for (const response of [() => Response.json({space: ref, policy}), () => fail("NotAuthorized", 503)]) {
    const {session, calls} = setup(() => response(), `space:${HISTORICAL_SUBSCRIPTION_SPACE}?manage=create`);
    await expect(subscriptionClient(session).listSkyreaderFeedSubscriptions()).rejects.toThrow();
    await expect(skyreaderSubscriptionDelegation(session, HISTORICAL_SUBSCRIPTION_SPACE)).rejects.toThrow();
    expect(calls).toEqual(["getSpace", "getSpace"]);
  }
});
