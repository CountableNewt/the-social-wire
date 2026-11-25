import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { type OAuthSession } from "@atproto/oauth-client-browser";
import { atprotoLoopbackClientMetadata, buildAtprotoLoopbackClientId } from "@atproto/oauth-types";
import { indexedDB } from "fake-indexeddb";
import { BrandAwareOAuthClient } from "@/lib/brandAccounts/BrandAwareOAuthClient";
import { READER_OAUTH_SCOPES, OAUTH_FEATURE_SCOPES, hasFeatureScopes, coversOAuthScope, unionOAuthScopes, assertOAuthRequestPermissions } from "@/lib/progressiveOAuthScopes";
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
  const stored = mock(async (_did: string, _record: unknown) => { void _did; void _record; });
  Object.defineProperty(client, "sessionGetter", { value: { getStored: async () => ({ dpopKey: {}, authMethod: "none", tokenSet: { iss: "https://pds.example.com", sub: owner, scope: READER_OAUTH_SCOPES, refresh_token: "old-refresh", access_token: "old-access" } }), setStored: stored } });
  const revokeAccount = spyOn(client, "revoke").mockResolvedValue(undefined);
  cleanups.push(() => revokeAccount.mockRestore());
  const create = spyOn(client as unknown as {
    createSession: () => OAuthSession;
  }, "createSession").mockReturnValue({ did: sub } as OAuthSession);
  cleanups.push(() => create.mockRestore());
  return { client, stored, revoke, exchange, revokeAccount, intent, setActive: (did: string) => { active = did; }, params: new URLSearchParams({ state: "opaque-sdk-state", code: "code", iss: "https://pds.example.com" }) };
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
test("background feature reads reject without starting authorization", async () => {
  const session = { did: owner, getTokenInfo: async () => ({ scope: READER_OAUTH_SCOPES }) } as unknown as OAuthSession;
  await expect(assertOAuthRequestPermissions(session, "/xrpc/app.bsky.notification.listNotifications")).rejects.toThrow("Allow Social");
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
});
test("account switch during persistence never revokes the now-persisted replacement", async () => {
  const f = fixture();
  f.stored.mockImplementationOnce(async () => { f.setActive(other); });
  await expect(f.client.callback(f.params)).rejects.toThrow("Account Changed");
  expect(f.revoke).not.toHaveBeenCalled();
});
