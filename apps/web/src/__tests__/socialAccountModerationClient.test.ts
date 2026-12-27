import { afterEach, describe, expect, it, spyOn } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Network from "@/lib/atprotoNetwork";
import { getModeratedAccounts, performSocialModerationAction, type SocialModerationAction } from "@/lib/socialAccountModerationClient";

const did = `did:plc:${"a".repeat(24)}`;
const peer = `did:plc:${"b".repeat(24)}`;
const rootUri = `at://${peer}/app.bsky.feed.post/root`;
const cid = "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";
const restores: (() => void)[] = [];
afterEach(() => { restores.splice(0).forEach(restore => restore()); });

type Call = { method: string; proxy: string | null; body: unknown };
function fixture(respond: (method: string) => unknown = () => ({})) {
  const calls: Call[] = [];
  const session = { did, fetchHandler: async (path: string, init?: RequestInit) => {
    const url = new URL(path, "https://pds.test");
    const method = url.pathname.split("/").at(-1)!;
    const text = init?.body ? await new Response(init.body).text() : "";
    calls.push({ method, proxy: new Headers(init?.headers).get("atproto-proxy"), body: text ? JSON.parse(text) : Object.fromEntries(url.searchParams) });
    const value = respond(method);
    return value === undefined ? new Response(null, { status: 200 }) : Response.json(value);
  } } as unknown as OAuthSession;
  return { calls, session };
}

describe("performSocialModerationAction", () => {
  it("sends account and thread mutes to the AppView, never the public repo", async () => {
    const { calls, session } = fixture(() => undefined);
    for (const action of [
      { kind: "muteAccount", did: peer }, { kind: "unmuteAccount", did: peer },
      { kind: "muteThread", rootUri }, { kind: "unmuteThread", rootUri },
    ] satisfies SocialModerationAction[]) await performSocialModerationAction(session, action);
    expect(calls.map(({ method, body }) => [method, body])).toEqual([
      ["app.bsky.graph.muteActor", { actor: peer }], ["app.bsky.graph.unmuteActor", { actor: peer }],
      ["app.bsky.graph.muteThread", { root: rootUri }], ["app.bsky.graph.unmuteThread", { root: rootUri }],
    ]);
    expect(calls.every(call => call.proxy?.endsWith("#bsky_appview"))).toBe(true);
  });

  it("writes blocks to the viewer PDS and deletes only the viewer's own record", async () => {
    const blockingUri = `at://${did}/app.bsky.graph.block/one`;
    const { calls, session } = fixture(method => method === "com.atproto.repo.createRecord" ? { uri: blockingUri, cid } : {});
    expect(await performSocialModerationAction(session, { kind: "blockAccount", did: peer })).toEqual({ blockingUri });
    await performSocialModerationAction(session, { kind: "unblockAccount", did: peer, blockingUri });
    expect(calls.map(call => call.proxy)).toEqual([null, null]);
    expect(calls[0]!.body).toMatchObject({ repo: did, collection: "app.bsky.graph.block", record: { subject: peer } });
    expect(calls[1]!.body).toEqual({ repo: did, collection: "app.bsky.graph.block", rkey: "one" });
    await expect(performSocialModerationAction(session, { kind: "unblockAccount", did: peer, blockingUri: `at://${peer}/app.bsky.graph.block/one` })).rejects.toThrow("does not belong");
    expect(calls).toHaveLength(2);
  });

  it("reports posts and accounts to Bluesky Moderation", async () => {
    const { calls, session } = fixture(() => ({ id: 1, reasonType: "com.atproto.moderation.defs#reasonSpam", subject: { $type: "com.atproto.admin.defs#repoRef", did: peer }, reportedBy: did, createdAt: "2026-12-24T00:00:00Z" }));
    const reasonType = "com.atproto.moderation.defs#reasonSpam";
    await performSocialModerationAction(session, { kind: "report", subject: { uri: rootUri, cid }, reasonType, reason: " Spam " });
    await performSocialModerationAction(session, { kind: "report", subject: { did: peer }, reasonType });
    expect(calls.map(call => call.proxy)).toEqual(Array(2).fill("did:plc:ar7c4by46qjdydhdevvrndac#atproto_labeler"));
    expect(calls[0]!.body).toEqual({ reasonType, reason: "Spam", subject: { $type: "com.atproto.repo.strongRef", uri: rootUri, cid } });
    expect(calls[1]!.body).toEqual({ reasonType, subject: { $type: "com.atproto.admin.defs#repoRef", did: peer } });
  });

  it("never sends reports from an isolated network", async () => {
    const network = Network.getAtprotoNetwork();
    const spy = spyOn(Network, "getAtprotoNetwork").mockReturnValue({ ...network, chatServiceDid: "did:web:chat.local.test" });
    restores.push(() => spy.mockRestore());
    const { calls, session } = fixture();
    await expect(performSocialModerationAction(session, { kind: "report", subject: { did: peer }, reasonType: "com.atproto.moderation.defs#reasonSpam" })).rejects.toThrow("no moderation service");
    expect(calls).toHaveLength(0);
  });

  it("rejects the viewer's own account and malformed threads before any request", async () => {
    const { calls, session } = fixture();
    for (const kind of ["muteAccount", "blockAccount"] as const) await expect(performSocialModerationAction(session, { kind, did })).rejects.toThrow("Select a valid account");
    await expect(performSocialModerationAction(session, { kind: "muteThread", rootUri: "https://example.com" })).rejects.toThrow("valid conversation");
    expect(calls).toHaveLength(0);
  });
});

it("loads muted and blocked accounts with their cursors", async () => {
  const account = { did: peer, handle: "peer.test" };
  const { calls, session } = fixture(method => method.endsWith("getMutes") ? { mutes: [account], cursor: "next" } : { blocks: [account] });
  expect(await getModeratedAccounts(session, "muted")).toMatchObject({ accounts: [account], cursor: "next" });
  expect((await getModeratedAccounts(session, "blocked", "page")).accounts).toHaveLength(1);
  expect(calls[1]!.body).toMatchObject({ cursor: "page" });
});
