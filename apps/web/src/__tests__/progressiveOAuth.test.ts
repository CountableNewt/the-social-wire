import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { type OAuthSession } from "@atproto/oauth-client-browser";
import { atprotoLoopbackClientMetadata, buildAtprotoLoopbackClientId } from "@atproto/oauth-types";
import { indexedDB } from "fake-indexeddb";
import { BrandAwareOAuthClient } from "@/lib/brandAccounts/BrandAwareOAuthClient";
import { READER_OAUTH_SCOPES, OAUTH_FEATURE_SCOPES, coversOAuthScope, unionOAuthScopes, OAUTH_FEATURE_LABELS } from "@/lib/progressiveOAuthScopes";
import { PERSONAL_SPACE_SCOPE } from "@/lib/personalSpaceClient";
import { observeOAuthScopeErrors, SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { saveProgressiveOAuthIntent, readProgressiveOAuthIntent, clearProgressiveOAuthIntent, PROGRESSIVE_OAUTH_STATE_PREFIX, permissionCallbackErrorPath } from "@/lib/progressiveOAuthIntent";
const owner = "did:plc:owner", other = "did:plc:other";
const clients: BrandAwareOAuthClient[] = [];
const cleanups: (() => void)[] = [];
beforeEach(() => { window.sessionStorage.clear(); for (const [key, value] of Object.entries({ sessionStorage: window.sessionStorage, indexedDB })) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  cleanups.push(() => { if (prior)
    Object.defineProperty(globalThis, key, prior);
  else
    Reflect.deleteProperty(globalThis, key); });
} });
afterEach(async () => { for (const client of clients.splice(0))
  await client[Symbol.asyncDispose](); cleanups.splice(0).reverse().forEach(fn => fn()); window.sessionStorage.clear(); });
function fixture(sub = owner, scope = unionOAuthScopes(READER_OAUTH_SCOPES, OAUTH_FEATURE_SCOPES.feedback)) {
  let active = owner;
  const intent = { nonce: "flow", did: owner, scope: unionOAuthScopes(READER_OAUTH_SCOPES, OAUTH_FEATURE_SCOPES.feedback), returnPath: "/read?entry=draft#editor", createdAt: Date.now() };
  saveProgressiveOAuthIntent(intent);
  const client = new BrandAwareOAuthClient({ handleResolver: "https://bsky.social", clientMetadata: atprotoLoopbackClientMetadata(buildAtprotoLoopbackClientId({ redirect_uris: ["http://127.0.0.1:3016/callback"], scope: "atproto" })) }, () => active);
  clients.push(client);
  Object.defineProperty(client, "stateStore", { value: { get: async () => ({ appState: PROGRESSIVE_OAUTH_STATE_PREFIX + intent.nonce, iss: "https://pds.example.com", authMethod: "none", verifier: "verifier", dpopKey: {} }), del: async () => { } } });
  const revoke = mock(async (_token: string) => { void _token; });
  const exchange = mock(async () => ({ sub, scope, iss: "https://pds.example.com", access_token: "new-access", refresh_token: "new-refresh" }));
  Object.defineProperty(client, "serverFactory", { value: { fromIssuer: async () => ({ issuer: "https://pds.example.com", serverMetadata: { authorization_response_iss_parameter_supported: true }, clientMetadata: client.clientMetadata, authMethod: "none", exchangeCode: exchange, revoke }) } });
  let record: unknown = { dpopKey: {}, authMethod: "none", tokenSet: { iss: "https://pds.example.com", sub: owner, scope: READER_OAUTH_SCOPES, refresh_token: "old-refresh", access_token: "old-access" } };
  const deleted = mock(async () => { record = undefined; });
  const stored = mock(async (_did: string, value: unknown) => { record = value; });
  const readStored = mock(async () => record);
  Object.defineProperty(client, "sessionGetter", { value: { getStored: readStored, setStored: stored, delStored: deleted } });
  const revokeAccount = spyOn(client, "revoke").mockResolvedValue(undefined);
  cleanups.push(() => revokeAccount.mockRestore());
  const create = spyOn(client as unknown as {
    createSession: () => OAuthSession;
  }, "createSession").mockReturnValue({ did: sub } as OAuthSession);
  cleanups.push(() => create.mockRestore());
  return { client, stored, deleted, readStored, getRecord: () => record, setRecord: (value: unknown) => { record = value; }, revoke, exchange, revokeAccount, intent, setActive: (did: string) => { active = did; }, params: new URLSearchParams({ state: "opaque-sdk-state", code: "code", iss: "https://pds.example.com" }) };
}
test("reader-only authorization and feature union never request unrelated posting powers", () => {
  expect(READER_OAUTH_SCOPES).not.toContain("app.bsky.feed.post");
  expect(READER_OAUTH_SCOPES).not.toContain("network.cosmik");
  const upgraded = unionOAuthScopes(READER_OAUTH_SCOPES, OAUTH_FEATURE_SCOPES.feedback);
  expect(upgraded).toContain(OAUTH_FEATURE_SCOPES.feedback[0]);
  expect(coversOAuthScope("repo:network.cosmik.connection?action=delete&action=create&action=update", "repo:network.cosmik.connection?action=create&action=update")).toBe(true);
  expect(coversOAuthScope("repo:*", "repo:network.cosmik.connection?action=delete")).toBe(true);
});

test("permission callback persists verified same-account union before retiring only old token", async () => { const f = fixture(); await f.client.callback(f.params); expect(f.stored).toHaveBeenCalledTimes(1); expect(f.stored.mock.calls[0]![0]).toBe(owner); expect(f.revoke).toHaveBeenCalledWith("old-refresh"); expect(f.revokeAccount).not.toHaveBeenCalled(); });
test("wrong account never replaces or revokes the old grant", async () => { const f = fixture(other); await expect(f.client.callback(f.params)).rejects.toThrow("Different Account"); expect(f.stored).not.toHaveBeenCalled(); expect(f.revoke).toHaveBeenCalledWith("new-refresh"); expect(f.revoke).not.toHaveBeenCalledWith("old-refresh"); });
test("a successful SDK callback accepts its granted scopes without application scope gating", async () => { const f = fixture(owner, READER_OAUTH_SCOPES); expect((await f.client.callback(f.params)).session.did).toBe(owner); expect(f.stored).toHaveBeenCalled(); expect(f.revoke).toHaveBeenCalledWith("old-refresh"); });
test("provider cancellation preserves the old session without exchanging tokens", async () => { const f = fixture(); f.params.delete("code"); f.params.set("error", "access_denied"); await expect(f.client.callback(f.params)).rejects.toThrow(); expect(f.exchange).not.toHaveBeenCalled(); expect(f.stored).not.toHaveBeenCalled(); expect(f.revoke).not.toHaveBeenCalled(); });
test("storage failure does not retire the previous grant", async () => { const f = fixture(); f.stored.mockRejectedValueOnce(new Error("storage unavailable")); await expect(f.client.callback(f.params)).rejects.toThrow("storage unavailable"); expect(f.revoke).toHaveBeenCalledWith("new-refresh"); expect(f.revoke).not.toHaveBeenCalledWith("old-refresh"); });
test("old-token retirement failure preserves the persisted replacement", async () => { const f = fixture(); f.revoke.mockRejectedValueOnce(new Error("offline")); const result = await f.client.callback(f.params); expect(result.session.did).toBe(owner); expect(f.stored).toHaveBeenCalledTimes(1); expect(f.revoke).not.toHaveBeenCalledWith("new-refresh"); });
test("an account change before exchange cannot replace credentials", async () => { const f = fixture(); f.setActive(other); await expect(f.client.callback(f.params)).rejects.toThrow("Account Changed"); expect(f.exchange).not.toHaveBeenCalled(); expect(f.stored).not.toHaveBeenCalled(); });
test("callback errors preserve route query/fragment and older cleanup cannot erase a newer intent", () => { expect(permissionCallbackErrorPath("/read?draft=one#editor")).toBe("/read?draft=one&error=permission_approval_cancelled#editor"); expect(permissionCallbackErrorPath("//evil.example")).toBe("/read?error=permission_approval_cancelled"); const f = fixture(); clearProgressiveOAuthIntent("older-flow"); expect(readProgressiveOAuthIntent()?.nonce).toBe(f.intent.nonce); });
test("published standard.site social bundle covers only subscription/recommend record actions", () => {
  const grant = "atproto include:site.standard.authSocial";
  expect(coversOAuthScope(grant, "repo:site.standard.graph.subscription?action=create&action=delete")).toBe(true);
  expect(coversOAuthScope(grant, "repo:site.standard.graph.recommend?action=update")).toBe(true);
  expect(coversOAuthScope(grant, "repo:site.standard.document?action=create")).toBe(false);
  expect(coversOAuthScope(grant, "repo:app.bsky.feed.post?action=create")).toBe(false);
  expect(coversOAuthScope("repo:site.standard.graph.subscription repo:site.standard.graph.recommend", "include:site.standard.authSocial")).toBe(true);
});
test("account switch during persistence removes and revokes only this flow replacement", async () => {
  const f = fixture();
  f.stored.mockImplementationOnce(async (_did, value) => { f.setRecord(value); f.setActive(other); });
  await expect(f.client.callback(f.params)).rejects.toThrow("Account Changed");
  expect(f.deleted).toHaveBeenCalledTimes(1);
  expect(f.revoke).toHaveBeenCalledWith("new-refresh");
});

test("silent storage failure preserves and never revokes the existing grant", async () => {
 const f=fixture(); f.stored.mockImplementationOnce(async()=>{});
 await expect(f.client.callback(f.params)).rejects.toThrow("Could Not Be Saved");
 expect(f.revoke).not.toHaveBeenCalledWith("old-refresh");
 expect(f.revoke).toHaveBeenCalledWith("new-refresh");
});
test("stale-flow cleanup never deletes a newer grant", async()=>{
 const f=fixture(); f.stored.mockImplementationOnce(async()=>{f.setRecord({tokenSet:{access_token:"newer-access",refresh_token:"newer-refresh"}});f.setActive(other);});
 await expect(f.client.callback(f.params)).rejects.toThrow();
 expect(f.deleted).not.toHaveBeenCalled();
 expect(f.revoke).not.toHaveBeenCalledWith("newer-refresh");
});

test("logout during deferred persistence cleans only the newly stored grant", async()=>{
 const f=fixture(); let entered!:()=>void, release!:()=>void;
 const started=new Promise<void>(resolve=>{entered=resolve;});const finish=new Promise<void>(resolve=>{release=resolve;});
 f.stored.mockImplementationOnce(async(_did,value)=>{f.setRecord(value);entered();await finish;});
 const result=f.client.callback(f.params);await started;clearProgressiveOAuthIntent();f.setActive("");release();
 await expect(result).rejects.toThrow("Account Changed");
 expect(f.deleted).toHaveBeenCalledTimes(1);expect(f.revoke).toHaveBeenCalledWith("new-refresh");expect(f.revoke).not.toHaveBeenCalledWith("old-refresh");
});

test("a successful same-account SDK callback stores before retiring the latest prior token", async()=>{
 const f=fixture();
 const scope=unionOAuthScopes(READER_OAUTH_SCOPES,OAUTH_FEATURE_SCOPES.feedback);
 f.exchange.mockImplementationOnce(async()=>{
   f.setRecord({dpopKey:{},authMethod:"none",tokenSet:{sub:owner,iss:"https://pds.example.com",scope:unionOAuthScopes(scope,OAUTH_FEATURE_SCOPES.profile),access_token:"expanded-access",refresh_token:"expanded-refresh"}});
   return {sub:owner,scope,iss:"https://pds.example.com",access_token:"new-access",refresh_token:"new-refresh"};
 });
 expect((await f.client.callback(f.params)).session.did).toBe(owner);
 expect(f.stored).toHaveBeenCalled();expect(f.deleted).not.toHaveBeenCalled();expect(f.revoke).not.toHaveBeenCalledWith("new-refresh");expect(f.revoke).toHaveBeenCalledWith("expanded-refresh");
});

test("same-account intent expiration after durable persistence keeps the accepted grant", async()=>{
 const f=fixture();f.stored.mockImplementationOnce(async(_did,value)=>{f.setRecord(value);clearProgressiveOAuthIntent();});
 const result=await f.client.callback(f.params);expect(result.session.did).toBe(owner);expect(f.deleted).not.toHaveBeenCalled();expect(f.revoke).not.toHaveBeenCalledWith("new-refresh");
});

test("transient readback failure restores and proves the previous grant before retiring the replacement", async()=>{
 const f=fixture();const previous=f.getRecord();
 f.readStored.mockResolvedValueOnce(previous).mockResolvedValueOnce(previous).mockRejectedValueOnce(new Error("temporary read failure"));
 await expect(f.client.callback(f.params)).rejects.toThrow("temporary read failure");
 expect(f.stored).toHaveBeenCalledTimes(2);expect(f.getRecord()).toBe(previous);
 expect(f.deleted).not.toHaveBeenCalled();expect(f.revoke).toHaveBeenCalledWith("new-refresh");expect(f.revoke).not.toHaveBeenCalledWith("old-refresh");
});

test("the published LATR bundle describes only bookmark metadata CRUD", async () => {
  const grant = "atproto include:link.latr.authFull";
  for (const action of ["create", "update", "delete"]) {
    expect(coversOAuthScope(grant, `repo:link.latr.bookmarks.metadata?action=${action}`)).toBe(true);
  }
  expect(coversOAuthScope(grant, "repo:community.lexicon.bookmarks.bookmark?action=create")).toBe(false);
  expect(coversOAuthScope(grant, "repo:app.bsky.feed.post?action=create")).toBe(false);
});

test("the static personal Space catalog remains separate from public reader scopes", () => {
  expect(OAUTH_FEATURE_SCOPES.personalSpace).toEqual([PERSONAL_SPACE_SCOPE]);
  expect(OAUTH_FEATURE_LABELS.personalSpace).toBe("Personal Data");
  expect(READER_OAUTH_SCOPES).not.toContain("space:");
});

test("an unsupported PDS capability probe remains reachable on an old reader-only session", async () => {
  const requests = mock(async () => Response.json({ error: "MethodNotImplemented" }, { status: 501 }));
  const session = { did: owner, getTokenInfo: async () => ({ scope: READER_OAUTH_SCOPES }), fetchHandler: requests } as unknown as OAuthSession;
  observeOAuthScopeErrors(session);
  const response = await session.fetchHandler("/xrpc/com.atproto.space.getSpace?space=unsupported");
  expect(response.status).toBe(501); expect(await response.json()).toEqual({ error: "MethodNotImplemented" });
  expect(requests).toHaveBeenCalledTimes(1);
});

test("actual insufficient Space responses remain server-authorized failures without local gating", async () => {
  const previous = process.env.NEXT_PUBLIC_APP_ENV;
  process.env.NEXT_PUBLIC_APP_ENV = "prod";
  const requests = mock(async () => Response.json({ error: "insufficient_scope" }, { status: 403 }));
  try {
    // The probe is allowed to reach the PDS despite the old reader-only grant.
    const session = { did: owner, getTokenInfo: async () => ({ scope: READER_OAUTH_SCOPES }), fetchHandler: requests } as unknown as OAuthSession;
    observeOAuthScopeErrors(session);
    await expect(session.fetchHandler("/xrpc/com.atproto.space.getSpace?space=personal")).rejects.toThrow(SCOPE_RECOVERY_MESSAGE);
    expect(requests).toHaveBeenCalledTimes(1);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_APP_ENV; else process.env.NEXT_PUBLIC_APP_ENV = previous;
  }
});
