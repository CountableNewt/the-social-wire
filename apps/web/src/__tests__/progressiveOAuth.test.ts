import { RepoPermission } from "@atproto/oauth-scopes";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { type OAuthSession } from "@atproto/oauth-client-browser";
import { atprotoLoopbackClientMetadata, buildAtprotoLoopbackClientId } from "@atproto/oauth-types";
import { indexedDB } from "fake-indexeddb";
import { BrandAwareOAuthClient } from "@/lib/brandAccounts/BrandAwareOAuthClient";
import { READER_OAUTH_SCOPES, OAUTH_FEATURE_SCOPES, hasFeatureScopes, coversOAuthScope, unionOAuthScopes, assertOAuthRequestPermissions, featureForOAuthRequest, oauthFeatureForPath, OAUTH_FEATURE_LABELS, MissingFeaturePermissions } from "@/lib/progressiveOAuthScopes";
import { PERSONAL_SPACE_SCOPE } from "@/lib/personalSpaceClient";
import { observeOAuthScopeErrors, onOAuthScopeRecovery, SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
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
  expect(hasFeatureScopes(upgraded, "reader")).toBe(true);
  expect(hasFeatureScopes(upgraded, "feedback")).toBe(true);
  expect(hasFeatureScopes(upgraded, "posting")).toBe(false);
  expect(coversOAuthScope("repo:network.cosmik.connection?action=delete&action=create&action=update", "repo:network.cosmik.connection?action=create&action=update")).toBe(true);
  expect(coversOAuthScope("repo:*", "repo:network.cosmik.connection?action=delete")).toBe(true);
});

test("post deletion and atomic editing require delete consent while create-only sessions can still post", async () => {
  const create = "repo:app.bsky.feed.post?action=create";
  const manage = `${create}&action=delete`;
  const createOnly = { did: owner, getTokenInfo: async () => ({ scope: `atproto ${create}` }) } as unknown as OAuthSession;
  const authorized = { did: owner, getTokenInfo: async () => ({ scope: `atproto ${manage}` }) } as unknown as OAuthSession;
  const deletion = { method: "POST", body: JSON.stringify({ collection: "app.bsky.feed.post" }) };
  const edit = { method: "POST", body: JSON.stringify({ writes: [
    { $type: "com.atproto.repo.applyWrites#delete", collection: "app.bsky.feed.post" },
    { $type: "com.atproto.repo.applyWrites#create", collection: "app.bsky.feed.post" },
  ] }) };
  expect(OAUTH_FEATURE_SCOPES.posting).toContain(manage);
  expect(coversOAuthScope(create, manage)).toBe(false);
  expect(coversOAuthScope(manage, "repo:app.bsky.feed.post?action=update")).toBe(false);
  await assertOAuthRequestPermissions(createOnly, "/xrpc/com.atproto.repo.createRecord", deletion);
  await expect(assertOAuthRequestPermissions(createOnly, "/xrpc/com.atproto.repo.deleteRecord", deletion)).rejects.toThrow("Sign In Again To Continue.");
  await expect(assertOAuthRequestPermissions(createOnly, "/xrpc/com.atproto.repo.applyWrites", edit)).rejects.toThrow("Sign In Again To Continue.");
  await assertOAuthRequestPermissions(authorized, "/xrpc/com.atproto.repo.deleteRecord", deletion);
  await assertOAuthRequestPermissions(authorized, "/xrpc/com.atproto.repo.applyWrites", edit);
});
test("background feature reads reject without starting authorization", async () => {
  const session = { did: owner, getTokenInfo: async () => ({ scope: READER_OAUTH_SCOPES }) } as unknown as OAuthSession;
  await expect(assertOAuthRequestPermissions(session, "/xrpc/app.bsky.notification.listNotifications")).rejects.toThrow("Sign In Again To Continue.");
  expect(readProgressiveOAuthIntent()).toBeNull();
});
test("permission callback persists verified same-account union before retiring only old token", async () => { const f = fixture(); await f.client.callback(f.params); expect(f.stored).toHaveBeenCalledTimes(1); expect(f.stored.mock.calls[0]![0]).toBe(owner); expect(f.revoke).toHaveBeenCalledWith("old-refresh"); expect(f.revokeAccount).not.toHaveBeenCalled(); });
test("wrong account never replaces or revokes the old grant", async () => { const f = fixture(other); await expect(f.client.callback(f.params)).rejects.toThrow("Different Account"); expect(f.stored).not.toHaveBeenCalled(); expect(f.revoke).toHaveBeenCalledWith("new-refresh"); expect(f.revoke).not.toHaveBeenCalledWith("old-refresh"); });
test("partial grant never replaces or revokes the old grant", async () => { const f = fixture(owner, READER_OAUTH_SCOPES); await expect(f.client.callback(f.params)).rejects.toThrow("Not Granted"); expect(f.stored).not.toHaveBeenCalled(); expect(f.revoke).not.toHaveBeenCalledWith("old-refresh"); });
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

test("image-only feature grants upload images without requesting posting or video", async()=>{
 const imageSession={did:owner,getTokenInfo:async()=>({scope:"atproto blob:image/*"})}as unknown as OAuthSession;
 await assertOAuthRequestPermissions(imageSession,"/xrpc/com.atproto.repo.uploadBlob",{method:"POST",headers:{"Content-Type":"image/png"}});
 await expect(assertOAuthRequestPermissions(imageSession,"/xrpc/com.atproto.repo.uploadBlob",{method:"POST",headers:{"Content-Type":"video/mp4"}})).rejects.toThrow("Sign In Again To Continue.");
});
test("mixed applyWrites checks every affected feature", async()=>{
 const grant=unionOAuthScopes(READER_OAUTH_SCOPES,OAUTH_FEATURE_SCOPES.profile);
 const mixed={did:owner,getTokenInfo:async()=>({scope:grant})}as unknown as OAuthSession;
 await expect(assertOAuthRequestPermissions(mixed,"/xrpc/com.atproto.repo.applyWrites",{method:"POST",body:JSON.stringify({writes:[{$type:"com.atproto.repo.applyWrites#update",collection:"app.bsky.actor.profile"},{$type:"com.atproto.repo.applyWrites#create",collection:"app.userinput.discussion"}]})})).rejects.toThrow("Sign In Again To Continue.");
});

test("a concurrent grant expansion cannot be overwritten by an older approval", async()=>{
 const f=fixture();
 const scope=unionOAuthScopes(READER_OAUTH_SCOPES,OAUTH_FEATURE_SCOPES.feedback);
 f.exchange.mockImplementationOnce(async()=>{
   f.setRecord({dpopKey:{},authMethod:"none",tokenSet:{sub:owner,iss:"https://pds.example.com",scope:unionOAuthScopes(scope,OAUTH_FEATURE_SCOPES.profile),access_token:"expanded-access",refresh_token:"expanded-refresh"}});
   return {sub:owner,scope,iss:"https://pds.example.com",access_token:"new-access",refresh_token:"new-refresh"};
 });
 await expect(f.client.callback(f.params)).rejects.toThrow("Permissions Changed");
 expect(f.stored).not.toHaveBeenCalled();expect(f.deleted).not.toHaveBeenCalled();expect(f.revoke).toHaveBeenCalledWith("new-refresh");expect(f.revoke).not.toHaveBeenCalledWith("expanded-refresh");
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

function wireSession(scope: string): OAuthSession {
  return { did: owner, getTokenInfo: async () => ({ scope }) } as unknown as OAuthSession;
}
function recordOperation(_method: string, collection: string): RequestInit {
  void _method;
  return { method: "POST", body: JSON.stringify({ collection }) };
}

test("a delegated post-create grant does not require article publishing or unrelated feature permissions", async () => {
  const delegated = wireSession("atproto repo:app.bsky.feed.post?action=create");
  await assertOAuthRequestPermissions(delegated, "/xrpc/com.atproto.repo.createRecord", recordOperation("createRecord", "app.bsky.feed.post"));
  expect(hasFeatureScopes("atproto repo:app.bsky.feed.post?action=create", "posting")).toBe(false);
  await expect(assertOAuthRequestPermissions(wireSession(READER_OAUTH_SCOPES), "/xrpc/com.atproto.repo.createRecord", recordOperation("createRecord", "app.bsky.feed.post"))).rejects.toThrow("Sign In Again To Continue.");
});

test("standard.site recommendations use their actual bundle grant and recover the Posting feature", async () => {
  const request = recordOperation("createRecord", "site.standard.graph.recommend");
  expect(featureForOAuthRequest("/xrpc/com.atproto.repo.createRecord", request)).toBe("posting");
  await assertOAuthRequestPermissions(wireSession("atproto include:site.standard.authSocial"), "/xrpc/com.atproto.repo.createRecord", request);
  await assertOAuthRequestPermissions(wireSession("atproto repo:site.standard.graph.recommend?action=create"), "/xrpc/com.atproto.repo.createRecord", request);
  await expect(assertOAuthRequestPermissions(wireSession(READER_OAUTH_SCOPES), "/xrpc/com.atproto.repo.createRecord", request)).rejects.toThrow("Sign In Again To Continue.");
});

test("putRecord accepts either create or update while exact CRUD operations keep their action boundary", async () => {
  const collection = "network.cosmik.connection";
  for (const action of ["create", "update"]) {
    await assertOAuthRequestPermissions(wireSession(`atproto repo:${collection}?action=${action}`), "/xrpc/com.atproto.repo.putRecord", recordOperation("putRecord", collection));
  }
  const createOnly = wireSession(`atproto repo:${collection}?action=create`);
  await expect(assertOAuthRequestPermissions(createOnly, "/xrpc/com.atproto.repo.deleteRecord", recordOperation("deleteRecord", collection))).rejects.toThrow("Sign In Again To Continue.");
  await expect(assertOAuthRequestPermissions(wireSession(`atproto repo:${collection}?action=delete`), "/xrpc/com.atproto.repo.createRecord", recordOperation("createRecord", collection))).rejects.toThrow("Sign In Again To Continue.");
});

test("applyWrites checks each collection and exact action without requiring feature bundles", async () => {
  const request = { method: "POST", body: JSON.stringify({ writes: [
    { $type: "com.atproto.repo.applyWrites#create", collection: "app.bsky.feed.post" },
    { $type: "com.atproto.repo.applyWrites#delete", collection: "network.cosmik.connection" },
  ] }) };
  const allowed = "atproto repo:app.bsky.feed.post?action=create repo:network.cosmik.connection?action=delete";
  await assertOAuthRequestPermissions(wireSession(allowed), "/xrpc/com.atproto.repo.applyWrites", request);
  await expect(assertOAuthRequestPermissions(wireSession(allowed.replace("connection?action=delete", "connection?action=update")), "/xrpc/com.atproto.repo.applyWrites", request)).rejects.toThrow("Sign In Again To Continue.");
});

test("every explicitly declared write collection maps to an actual-operation grant", async () => {
  let checked = 0;
  for (const scopes of Object.values(OAUTH_FEATURE_SCOPES)) {
    for (const scope of scopes) {
      const repo = RepoPermission.fromString(scope);
      if (!repo) continue;
      for (const collection of repo.collection) {
        for (const action of repo.action) {
          const method = action === "create" ? "createRecord" : action === "update" ? "putRecord" : "deleteRecord";
          const request = recordOperation(method, collection);
          expect(featureForOAuthRequest(`/xrpc/com.atproto.repo.${method}`, request)).toBeDefined();
          await assertOAuthRequestPermissions(wireSession(`atproto repo:${collection}?action=${action}`), `/xrpc/com.atproto.repo.${method}`, request);
          checked++;
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(40);
});

test("RPC preflight requires only its catalog permission and the correct service audience", async () => {
  const method = "app.bsky.notification.listNotifications";
  const scope = OAUTH_FEATURE_SCOPES.socialRead.find(value => value.startsWith(`rpc:${method}?`))!;
  await assertOAuthRequestPermissions(wireSession(`atproto ${scope}`), `/xrpc/${method}`);
  await expect(assertOAuthRequestPermissions(wireSession(`atproto rpc:${method}?aud=did:web:wrong.example%23service`), `/xrpc/${method}`)).rejects.toThrow("Sign In Again To Continue.");
});

test("draft routes require Posting while the dedicated scheduling calendar remains reader-accessible", () => {
  expect(oauthFeatureForPath("/social/drafts")).toBe("posting");
  expect(oauthFeatureForPath("/social/drafts/one")).toBe("posting");
  expect(oauthFeatureForPath("/social/messages")).toBe("chat");
  expect(oauthFeatureForPath("/social")).toBe("socialRead");
  expect(oauthFeatureForPath("/content-calendar")).toBeNull();
});

test("the published LATR bundle grants only bookmark metadata CRUD and recovers Read Later", async () => {
  const grant = "atproto include:link.latr.authFull";
  for (const action of ["create", "update", "delete"]) {
    expect(coversOAuthScope(grant, `repo:link.latr.bookmarks.metadata?action=${action}`)).toBe(true);
  }
  expect(coversOAuthScope(grant, "repo:community.lexicon.bookmarks.bookmark?action=create")).toBe(false);
  expect(coversOAuthScope(grant, "repo:app.bsky.feed.post?action=create")).toBe(false);
  const request = recordOperation("deleteRecord", "link.latr.bookmarks.metadata");
  expect(featureForOAuthRequest("/xrpc/com.atproto.repo.deleteRecord", request)).toBe("readLater");
  await assertOAuthRequestPermissions(wireSession(grant), "/xrpc/com.atproto.repo.deleteRecord", request);
  await expect(assertOAuthRequestPermissions(wireSession(READER_OAUTH_SCOPES), "/xrpc/com.atproto.repo.deleteRecord", request)).rejects.toThrow("Sign In Again To Continue.");
});


test("Personal Data recovery requires its own Space grant without changing unsupported reader login", () => {
  expect(OAUTH_FEATURE_SCOPES.personalSpace).toEqual([PERSONAL_SPACE_SCOPE]);
  expect(OAUTH_FEATURE_LABELS.personalSpace).toBe("Personal Data");
  expect(READER_OAUTH_SCOPES).not.toContain("space:");
  expect(hasFeatureScopes(READER_OAUTH_SCOPES, "reader")).toBe(true);
  expect(hasFeatureScopes(READER_OAUTH_SCOPES, "personalSpace")).toBe(false);
  expect(hasFeatureScopes(unionOAuthScopes(READER_OAUTH_SCOPES, [PERSONAL_SPACE_SCOPE]), "personalSpace")).toBe(true);
});

test("Space capability probes reach the PDS without locally requiring permission", async () => {
  const getTokenInfo = mock(async () => { throw new Error("Probe must not inspect grants"); });
  const session = { did: owner, getTokenInfo } as unknown as OAuthSession;
  for (const method of ["getSpace", "listSpaces"]) {
    const path = `/xrpc/com.atproto.space.${method}?space=at%3Aspace%2Fself`;
    expect(featureForOAuthRequest(path)).toBe("personalSpace");
    await assertOAuthRequestPermissions(session, path);
  }
  expect(getTokenInfo).not.toHaveBeenCalled();
});

test("private Space reads and writes reject typed Personal Data permissions before network calls", async () => {
  for (const method of ["getRecord", "listRecords", "createSpace", "createRecord", "putRecord", "deleteRecord", "applyWrites", "getDelegationToken"]) {
    const path = `/xrpc/com.atproto.space.${method}`;
    expect(featureForOAuthRequest(path)).toBe("personalSpace");
    const failure = await assertOAuthRequestPermissions(wireSession(READER_OAUTH_SCOPES), path).catch(error => error);
    expect(failure).toBeInstanceOf(MissingFeaturePermissions);
    expect(failure.feature).toBe("personalSpace");
    expect(failure.message).toContain("Sign In Again To Continue.");
    await assertOAuthRequestPermissions(wireSession(`atproto ${PERSONAL_SPACE_SCOPE}`), path);
  }
  expect(readProgressiveOAuthIntent()).toBeNull();
});

test("an unsupported PDS capability probe remains reachable on an old reader-only session", async () => {
  const requests = mock(async () => Response.json({ error: "MethodNotImplemented" }, { status: 501 }));
  const session = { did: owner, getTokenInfo: async () => ({ scope: READER_OAUTH_SCOPES }), fetchHandler: requests } as unknown as OAuthSession;
  observeOAuthScopeErrors(session);
  const response = await session.fetchHandler("/xrpc/com.atproto.space.getSpace?space=unsupported");
  expect(response.status).toBe(501); expect(await response.json()).toEqual({ error: "MethodNotImplemented" });
  expect(requests).toHaveBeenCalledTimes(1);
});

test("actual insufficient Space scope responses recover Personal Data rather than Reader", async () => {
  const previous = process.env.NEXT_PUBLIC_APP_ENV;
  process.env.NEXT_PUBLIC_APP_ENV = "prod";
  const recovered: string[] = [], remove = onOAuthScopeRecovery((_did, feature) => { if (feature) recovered.push(feature); });
  const requests = mock(async () => Response.json({ error: "insufficient_scope" }, { status: 403 }));
  try {
    // The probe is allowed to reach the PDS despite the old reader-only grant.
    const session = { did: owner, getTokenInfo: async () => ({ scope: READER_OAUTH_SCOPES }), fetchHandler: requests } as unknown as OAuthSession;
    observeOAuthScopeErrors(session);
    await expect(session.fetchHandler("/xrpc/com.atproto.space.getSpace?space=personal")).rejects.toThrow(SCOPE_RECOVERY_MESSAGE);
    expect(recovered).toEqual(["personalSpace"]); expect(requests).toHaveBeenCalledTimes(1);
  } finally {
    remove(); if (previous === undefined) delete process.env.NEXT_PUBLIC_APP_ENV; else process.env.NEXT_PUBLIC_APP_ENV = previous;
  }
});


test("L@tr private records require Read Later rather than Social Wire Personal Data", async () => {
  const scope = OAUTH_FEATURE_SCOPES.readLater.find(value => value.startsWith("space:link.latr.personal"))!;
  expect(scope).toBeDefined();
  const space = "at:space/did:plc:viewer/link.latr.personal/self";
  const path = `/xrpc/com.atproto.space.listRecords?space=${encodeURIComponent(space)}`;
  expect(featureForOAuthRequest(path)).toBe("readLater");
  expect(featureForOAuthRequest("/xrpc/com.atproto.space.createSpace", { method: "POST", body: JSON.stringify({ spaceType: "link.latr.personal", skey: "self" }) })).toBe("readLater");
  const session = { getTokenInfo: async () => ({ scope: `atproto ${scope}` }) } as unknown as OAuthSession;
  await expect(assertOAuthRequestPermissions(session, path)).resolves.toBeUndefined();
  const withoutLatr = { getTokenInfo: async () => ({ scope: `atproto ${PERSONAL_SPACE_SCOPE}` }) } as unknown as OAuthSession;
  await expect(assertOAuthRequestPermissions(withoutLatr, path)).rejects.toMatchObject({ feature: "readLater" });
});
