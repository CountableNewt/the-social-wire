import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { BrowserOAuthClient, OAuthClient, type OAuthSession } from "@atproto/oauth-client-browser";
import { atprotoLoopbackClientMetadata, buildAtprotoLoopbackClientId } from "@atproto/oauth-types";
import { indexedDB } from "fake-indexeddb";
import * as Auth from "@/lib/auth";
import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import { atprotoScopesForNetwork } from "@/lib/atprotoNetwork";
import { BrandAwareOAuthClient } from "@/lib/brandAccounts/BrandAwareOAuthClient";
import { addBrandAccount, assertBrandAccountAvailable, BRAND_LINK_STATE_PREFIX, cancelBrandLinkIntent, completeBrandLinkIntent, createBrandLinkIntent, listBrandAccounts, onBrandAccountsChanged } from "@/lib/brandAccounts/brandAccountStorage";
import { linkBrandAccount, restoreBrandAccount, unlinkBrandAccount } from "@/lib/brandAccounts/brandAccountSessions";
const owner = "did:plc:owner", brand = "did:plc:brand", hint = "@@atproto/oauth-client-browser(sub)";
const restores: (() => void)[] = [];
const clients: BrandAwareOAuthClient[] = [];
beforeEach(() => {
  const flag = process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED; process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = "true"; restores.push(() => { if (flag === undefined) delete process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED; else process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = flag; });
  window.localStorage.clear(); window.sessionStorage.clear();
  for (const [key, value] of Object.entries({ localStorage: window.localStorage, sessionStorage: window.sessionStorage, indexedDB })) { const prior = Object.getOwnPropertyDescriptor(globalThis, key); Object.defineProperty(globalThis, key, { configurable: true, value }); restores.push(() => { if (prior) Object.defineProperty(globalThis, key, prior); else Reflect.deleteProperty(globalThis, key); }); }
  window.localStorage.setItem(hint, owner);
  const personal = spyOn(Auth, "getSession").mockResolvedValue({ did: owner } as unknown as OAuthSession);
  restores.push(() => personal.mockRestore());
});
afterEach(async () => { for (const client of clients.splice(0)) await client[Symbol.asyncDispose](); restores.splice(0).reverse().forEach(restore => restore()); window.localStorage.clear(); window.sessionStorage.clear(); });
function clientFixture(sub = brand, targetDid?: string, requiresPersonalSpace = false) {
  const client = new BrandAwareOAuthClient({ handleResolver: "https://bsky.social", clientMetadata: atprotoLoopbackClientMetadata(buildAtprotoLoopbackClientId({ redirect_uris: ["http://127.0.0.1:3016/callback"], scope: "atproto" })) }, () => Auth.getStoredOAuthDid()); clients.push(client);
  const intent = createBrandLinkIntent(owner, client.clientMetadata.client_id, targetDid, requiresPersonalSpace), state = BRAND_LINK_STATE_PREFIX + intent.nonce;
  const del = mock(async (_key: string) => { void _key; });
  Object.defineProperty(client, "stateStore", { value: { get: async () => ({ appState: state, iss: "https://pds.example.com", authMethod: "none", verifier: "verifier", dpopKey: {} }), del } });
  const revokeNew = mock(async (_token: string) => { void _token; }), exchange = mock(async (): Promise<{ sub: string; access_token: string; refresh_token: string; scope?: string }> => ({ sub, access_token: "new-test-token", refresh_token: "new-test-refresh" }));
  Object.defineProperty(client, "serverFactory", { value: { fromIssuer: async () => ({ issuer: "https://pds.example.com", serverMetadata: { authorization_response_iss_parameter_supported: true }, clientMetadata: client.clientMetadata, authMethod: "none", exchangeCode: exchange, revoke: revokeNew }) } });
  const previous = { tokenSet: { sub, iss: "https://pds.example.com", access_token: "old-access", refresh_token: "old-refresh" } };
  let saved: unknown = previous;
  const stored = mock(async (_did: string, value: unknown) => { saved = value; });
  const getStored = mock(async () => saved);
  Object.defineProperty(client, "sessionGetter", { value: { setStored: stored, getStored } });
  const revokeOld = spyOn(client, "revoke").mockResolvedValue(undefined); restores.push(() => revokeOld.mockRestore());
  const create = spyOn(client as unknown as { createSession: () => OAuthSession }, "createSession").mockReturnValue({ did: sub } as unknown as OAuthSession); restores.push(() => create.mockRestore());
  const restore = spyOn(OAuthClient.prototype, "restore").mockResolvedValue({ did: owner } as unknown as OAuthSession); restores.push(() => restore.mockRestore());
  return { client, intent, state, stored, previous, getStored, revokeNew, revokeOld, exchange, del, params: new URLSearchParams({ state: "opaque-sdk-state", code: "test-code", iss: "https://pds.example.com" }) };
}
test("validated additive callback stores only brand credentials without routing personal account", async () => {
  const f = clientFixture(); const result = await f.client.callback(f.params);
  expect(result.state).toBe(f.state); expect(f.stored).toHaveBeenCalledTimes(1); expect(f.stored.mock.calls[0]![0]).toBe(brand); expect(f.revokeOld).not.toHaveBeenCalled(); expect(f.revokeNew).toHaveBeenCalledWith("old-refresh"); expect(Auth.getStoredOAuthDid()).toBe(owner);
  expect(completeBrandLinkIntent(result.state, result.session.did, owner)).toBe(true); expect(listBrandAccounts(owner)).toEqual([brand]); expect(listBrandAccounts("did:plc:other")).toEqual([]);
});
test("restarting an abandoned link invalidates its nonce and preserves the newer attempt", async () => {
  const f = clientFixture();
  const next = createBrandLinkIntent(owner, f.client.clientMetadata.client_id, brand);
  cancelBrandLinkIntent(f.intent.nonce);
  await expect(f.client.callback(f.params)).rejects.toThrow("Expired");
  expect(f.exchange).not.toHaveBeenCalled();
  expect(completeBrandLinkIntent(BRAND_LINK_STATE_PREFIX + next.nonce, brand, owner)).toBe(true);
});

test("reauthorization rejects a different delegated DID without changing either stored grant", async () => {
  const f = clientFixture("did:plc:otherbrand", brand);
  await expect(f.client.callback(f.params)).rejects.toThrow("Different Account");
  expect(f.stored).not.toHaveBeenCalled();
  expect(f.revokeNew.mock.calls).toEqual([["new-test-refresh"]]);
  expect(Auth.getStoredOAuthDid()).toBe(owner);
});

test("failed replacement storage recovers the previous delegated grant", async () => {
  const f = clientFixture(brand, brand);
  f.stored.mockRejectedValueOnce(new Error("Quota exceeded"));
  f.getStored.mockResolvedValueOnce(f.previous).mockResolvedValueOnce(undefined);
  await expect(f.client.callback(f.params)).rejects.toThrow("Quota exceeded");
  expect(f.stored.mock.calls[1]).toEqual([brand, f.previous]);
  expect(f.revokeNew).not.toHaveBeenCalledWith("old-refresh");
  expect(Auth.getStoredOAuthDid()).toBe(owner);
});

test("provider selecting personal account never revokes or replaces its existing session", async () => {
  const f = clientFixture(owner); await expect(f.client.callback(f.params)).rejects.toThrow("Different Account");
  expect(f.revokeOld).not.toHaveBeenCalled(); expect(f.stored).not.toHaveBeenCalled(); expect(f.revokeNew).toHaveBeenCalledWith("new-test-refresh"); expect(Auth.getStoredOAuthDid()).toBe(owner); expect(f.del).toHaveBeenCalledTimes(1);
});
test("account change or expired intent rejects before code exchange", async () => {
  const f = clientFixture(); window.localStorage.setItem(hint, "did:plc:other"); await expect(f.client.callback(f.params)).rejects.toThrow("Personal Account Changed"); expect(f.exchange).not.toHaveBeenCalled(); expect(f.stored).not.toHaveBeenCalled();
});
test("registry is private to its owner and another owner cannot share SDK DID tokens", async () => {
  addBrandAccount("did:plc:other", brand); const f = clientFixture(); await expect(f.client.callback(f.params)).rejects.toThrow("Another Personal Account"); expect(f.stored).not.toHaveBeenCalled(); expect(f.revokeOld).not.toHaveBeenCalled();
  expect(listBrandAccounts(owner)).toEqual([]); expect(() => assertBrandAccountAvailable(owner, brand)).toThrow("Another Personal Account");
});
test("explicit linked restoration and unlink use core methods without changing personal hint", async () => {
  addBrandAccount(owner, brand);
  const client = {} as BrandAwareOAuthClient;
  const get = spyOn(Auth, "getOAuthClientForScopes").mockResolvedValue(client); restores.push(() => get.mockRestore());
  const restore = spyOn(OAuthClient.prototype, "restore").mockResolvedValue({ did: brand, fetchHandler: async () => Response.json({}) } as unknown as OAuthSession); restores.push(() => restore.mockRestore());
  const session = await restoreBrandAccount(owner, brand); expect(session.did).toBe(brand); expect(restore).toHaveBeenCalledWith(brand); expect(Auth.getStoredOAuthDid()).toBe(owner);
  const changed = mock(() => {}); const dispose = onBrandAccountsChanged(changed); restores.push(dispose);
  const revoke = spyOn(OAuthClient.prototype, "revoke").mockImplementation(async did => { expect(did).toBe(brand); expect(listBrandAccounts(owner)).toEqual([]); throw new Error("Revocation Unavailable"); }); restores.push(() => revoke.mockRestore());
  await expect(unlinkBrandAccount(owner, brand)).rejects.toThrow("Revocation Unavailable"); expect(changed).toHaveBeenCalledTimes(1); expect(Auth.getStoredOAuthDid()).toBe(owner);
  await expect(unlinkBrandAccount(owner, owner)).rejects.toThrow("Only A Linked");
});
test("link nonce, expiry and corrupted registry fail closed", () => {
  const intent = createBrandLinkIntent(owner, "https://example.com/client-metadata.json"); expect(() => completeBrandLinkIntent(BRAND_LINK_STATE_PREFIX + "wrong-nonce", brand, owner)).toThrow("Expired");
  window.sessionStorage.setItem("the-social-wire.brand-link.v1", JSON.stringify({ ...intent, expiresAt: Date.now() - 1 })); expect(() => completeBrandLinkIntent(BRAND_LINK_STATE_PREFIX + intent.nonce, brand, owner)).toThrow("Expired"); cancelBrandLinkIntent();
  window.localStorage.setItem("the-social-wire.brand-accounts.v1:" + owner, "not-json"); expect(listBrandAccounts(owner)).toEqual([]); expect(() => addBrandAccount(owner, brand)).toThrow(); expect(window.localStorage.getItem("the-social-wire.brand-accounts.v1:" + owner)).toBe("not-json");
});
test("invalidating linked brand leaves personal routing untouched", () => { Auth.invalidateOAuthSession(brand, new Error("Expired")); expect(Auth.getStoredOAuthDid()).toBe(owner); Auth.invalidateOAuthSession(owner, new Error("Expired")); expect(Auth.getStoredOAuthDid()).toBeNull(); });
test("normal callback retains personal routing and delegated loopback grants use the personal client ID", async () => {
  const previousEnv = process.env.NEXT_PUBLIC_APP_ENV; process.env.NEXT_PUBLIC_APP_ENV = "local"; restores.push(() => { if (previousEnv === undefined) delete process.env.NEXT_PUBLIC_APP_ENV; else process.env.NEXT_PUBLIC_APP_ENV = previousEnv; });
  const loader = spyOn(BrandAwareOAuthClient, "loadForAccounts").mockImplementation(async ({ clientId }) => ({ clientMetadata: atprotoLoopbackClientMetadata(clientId), findRedirectUrl: () => "http://127.0.0.1:3016/callback", callback: async () => ({ session: { did: "did:plc:normal", getTokenInfo: async () => ({ scope: atprotoScopesForNetwork(AT_PROTO_OAUTH_SCOPES) }) }, state: null }) }) as unknown as BrandAwareOAuthClient); restores.push(() => loader.mockRestore());
  window.history.replaceState(null, "", "/callback?state=normal-state&code=test-code");
  restores.push(() => window.history.replaceState(null, "", "/"));
  expect((await Auth.handleCallback()).did).toBe("did:plc:normal"); expect(Auth.getStoredOAuthDid()).toBe("did:plc:normal"); expect(Auth.consumeOAuthCallbackDestination()).toBeNull(); expect(window.location.search).toBe("");
  const { BRAND_ACCOUNT_OAUTH_SCOPES } = await import("@/lib/brandAccounts/brandAccountScopes");
  const { authorizationScopesForClient } = await import("@/lib/atprotoNetwork");
  const linked = await Auth.getOAuthClientForScopes(BRAND_ACCOUNT_OAUTH_SCOPES);
  const requested = authorizationScopesForClient(atprotoScopesForNetwork(BRAND_ACCOUNT_OAUTH_SCOPES), linked.clientMetadata.client_id);
  expect(requested.split(" ").every(scope => linked.clientMetadata.scope!.split(" ").includes(scope))).toBe(true);
  expect(linked.clientMetadata.scope).toContain("thesocialwire.folder"); expect(linked.clientMetadata.scope).toContain("site.standard.document");
  expect(String(linked.clientMetadata.client_id)).toBe(loader.mock.calls[0]![0].clientId);
  for (const collection of ["org.tangled.feed.star", "dev.knotless.star"]) {
    expect(linked.clientMetadata.scope).toContain(`repo:${collection}?action=create&action=delete`);
    expect(requested).not.toContain(collection);
    expect(Auth.initialOAuthScopesForClient(linked.clientMetadata.client_id)).not.toContain(collection);
  }
});
for (const supportsSpaces of [true, false]) {
  test(`reauthorization requests the personal catalog for the delegated PDS (Spaces ${supportsSpaces})`, async () => {
    const canonical = spyOn(Auth, "localLoopbackCanonicalHref").mockReturnValue(null);
    restores.push(() => canonical.mockRestore());
    const capabilities = await import("@/lib/personalSpaceCapability");
    const discover = spyOn(capabilities, "pdsSupportsPersonalSpaces").mockResolvedValue(supportsSpaces);
    const pds = new URL("https://brand-pds.example");
    const clientId = "https://thesocialwire.app/oauth-client-metadata.json";
    const resolve = mock(async () => ({ pds, identityInfo: { did: brand } }));
    const redirect = mock(async (identifier: string, options: { scope: string; state: string }) => ({ identifier, options }));
    const client = { clientMetadata: { client_id: clientId }, oauthResolver: { resolveFromIdentity: resolve }, signInRedirect: redirect };
    const load = spyOn(Auth, "getOAuthClientForScopes").mockResolvedValue(client as unknown as BrandAwareOAuthClient);
    restores.push(() => discover.mockRestore(), () => load.mockRestore());
    addBrandAccount(owner, brand);
    await linkBrandAccount(owner, brand);
    expect(resolve).toHaveBeenCalledWith(brand, { noCache: true, allowStale: false });
    expect(discover).toHaveBeenCalledWith(pds);
    expect(redirect.mock.calls[0]?.[1].scope).toEqual(capabilities.personalSpaceAwareScopes(Auth.initialOAuthScopesForClient(clientId), supportsSpaces));
    expect(Auth.getStoredOAuthDid()).toBe(owner);
  });
}

test("owner switch during code exchange rejects new grant before storing or revoking old tokens", async () => {
  const f = clientFixture(); f.exchange.mockImplementation(async () => { window.localStorage.setItem(hint, "did:plc:other"); return { sub: brand, access_token: "new-test-token", refresh_token: "new-test-refresh" }; });
  await expect(f.client.callback(f.params)).rejects.toThrow("Personal Account Changed"); expect(f.stored).not.toHaveBeenCalled(); expect(f.revokeOld).not.toHaveBeenCalled(); expect(f.revokeNew).toHaveBeenCalledWith("new-test-refresh");
});

test("present empty issuer rejects before token exchange", async () => { const f = clientFixture(); f.params.set("iss", ""); await expect(f.client.callback(f.params)).rejects.toThrow("Issuer Mismatch"); expect(f.exchange).not.toHaveBeenCalled(); expect(f.stored).not.toHaveBeenCalled(); });




test("owner change during session restoration prevents brand access", async () => {
  addBrandAccount(owner, brand);
  const access = spyOn(Auth, "getSession").mockImplementation(async () => { window.localStorage.setItem(hint, "did:plc:other"); return { did: owner } as unknown as OAuthSession; });
  const restore = spyOn(OAuthClient.prototype, "restore").mockResolvedValue({ did: brand } as unknown as OAuthSession);
  restores.push(() => access.mockRestore(), () => restore.mockRestore());
  await expect(restoreBrandAccount(owner, brand)).rejects.toThrow("Personal Account Changed"); expect(restore).not.toHaveBeenCalled();
});

test("owners can unlink and revoke existing brand credentials", async () => {
  addBrandAccount(owner, brand);
  const client = spyOn(Auth, "getOAuthClientForScopes").mockResolvedValue({} as BrandAwareOAuthClient);
  const revoke = spyOn(OAuthClient.prototype, "revoke").mockResolvedValue(undefined);
  restores.push(() => client.mockRestore(), () => revoke.mockRestore());
  await unlinkBrandAccount(owner, brand);
  expect(listBrandAccounts(owner)).toEqual([]); expect(revoke).toHaveBeenCalledWith(brand);
});

test("disabled Delegated Accounts rejects an already pending brand callback before exchange without changing personal credentials", async () => {
  const f = clientFixture();
  const previous = process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED;
  delete process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED;
  restores.push(() => { if (previous === undefined) delete process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED; else process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = previous; });
  await expect(f.client.callback(f.params)).rejects.toThrow("Delegated Accounts Are Not Available");
  expect(f.del).toHaveBeenCalled();
  expect(f.exchange).not.toHaveBeenCalled();
  expect(f.stored).not.toHaveBeenCalled();
  expect(f.revokeOld).not.toHaveBeenCalled();
  expect(Auth.getStoredOAuthDid()).toBe(owner);
  expect(listBrandAccounts(owner)).toEqual([]);
});

test("personal OAuth callbacks delegate to the regular browser client", async () => {
  const client = new BrandAwareOAuthClient({ handleResolver: "https://bsky.social", clientMetadata: atprotoLoopbackClientMetadata(buildAtprotoLoopbackClientId({ redirect_uris: ["http://127.0.0.1:3016/callback"], scope: "atproto" })) }, () => owner);
  clients.push(client);
  Object.defineProperty(client, "stateStore", { value: { get: async () => ({ appState: "personal-login" }) } });
  const session = { did: owner } as unknown as OAuthSession;
  const callback = spyOn(BrowserOAuthClient.prototype, "callback").mockResolvedValue({ session, state: "personal-login" }); restores.push(() => callback.mockRestore());
  const params = new URLSearchParams({ state: "personal-sdk-state", code: "code" });
  expect((await client.callback(params)).session).toBe(session);
  expect(callback).toHaveBeenCalledWith(params, {});
});

test("default-off flag blocks brand linking, restoration and unlinking while preserving saved registry", async () => {
  addBrandAccount(owner, brand);
  delete process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED;
  const client = spyOn(Auth, "getOAuthClientForScopes"); restores.push(() => client.mockRestore());
  const sessions = await import("@/lib/brandAccounts/brandAccountSessions");
  expect(sessions.listBrandAccounts(owner)).toEqual([]);
  await expect(linkBrandAccount(owner, "brand.example")).rejects.toThrow("Delegated Accounts Are Not Available");
  await expect(restoreBrandAccount(owner, brand)).rejects.toThrow("Delegated Accounts Are Not Available");
  await expect(unlinkBrandAccount(owner, brand)).rejects.toThrow("Delegated Accounts Are Not Available");
  expect(client).not.toHaveBeenCalled();
  expect(listBrandAccounts(owner)).toEqual([brand]);
  expect(Auth.getStoredOAuthDid()).toBe(owner);
});

test("disabled brand flag rejects a pending SDK callback before exchanging or replacing credentials", async () => {
  const f = clientFixture();
  process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = "false";
  await expect(f.client.callback(f.params)).rejects.toThrow("Delegated Accounts Are Not Available");
  expect(f.exchange).not.toHaveBeenCalled(); expect(f.stored).not.toHaveBeenCalled(); expect(f.revokeOld).not.toHaveBeenCalled();
  expect(Auth.getStoredOAuthDid()).toBe(owner);
});

test("disabling during authorization rejects the new grant without replacing stored credentials", async () => {
  const f = clientFixture();
  f.exchange.mockImplementation(async () => { process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = "false"; return { sub: brand, access_token: "new-test-token", refresh_token: "new-test-refresh" }; });
  await expect(f.client.callback(f.params)).rejects.toThrow("Delegated Accounts Are Not Available");
  expect(f.stored).not.toHaveBeenCalled(); expect(f.revokeOld).not.toHaveBeenCalled(); expect(f.revokeNew).toHaveBeenCalledWith("new-test-refresh");
  expect(Auth.getStoredOAuthDid()).toBe(owner);
});

test("disabled brand callbacks cannot become the personal account and stale intents do not block personal login", async () => {
  createBrandLinkIntent(owner, "http://localhost/client");
  process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = "false";
  const previousEnv = process.env.NEXT_PUBLIC_APP_ENV; process.env.NEXT_PUBLIC_APP_ENV = "local"; restores.push(() => { if (previousEnv === undefined) delete process.env.NEXT_PUBLIC_APP_ENV; else process.env.NEXT_PUBLIC_APP_ENV = previousEnv; });
  const callback = mock(async (): Promise<{ session: { did: string; getTokenInfo?: () => Promise<{ scope: string }> }; state: string | null }> => ({ session: { did: brand }, state: BRAND_LINK_STATE_PREFIX + "validated-test-state" }));
  const loader = spyOn(BrandAwareOAuthClient, "loadForAccounts").mockImplementation(async ({ clientId }) => ({ clientMetadata: atprotoLoopbackClientMetadata(clientId), findRedirectUrl: () => "http://127.0.0.1:3016/callback", callback }) as unknown as BrandAwareOAuthClient); restores.push(() => loader.mockRestore());
  window.history.replaceState(null, "", "/callback?state=opaque-state&code=test-code"); restores.push(() => window.history.replaceState(null, "", "/"));
  await expect(Auth.handleCallback()).rejects.toThrow("Delegated Accounts Are Not Available");
  expect(Auth.getStoredOAuthDid()).toBe(owner); expect(Auth.consumeOAuthCallbackDestination()).toBeNull();
  expect(window.sessionStorage.getItem("the-social-wire.brand-link.v1")).toBeNull();
  callback.mockResolvedValue({ session: { did: "did:plc:normal", getTokenInfo: async () => ({ scope: atprotoScopesForNetwork(AT_PROTO_OAUTH_SCOPES) }) }, state: null });
  window.history.replaceState(null, "", "/callback?state=personal-state&code=test-code");
  expect((await Auth.handleCallback()).did).toBe("did:plc:normal"); expect(Auth.getStoredOAuthDid()).toBe("did:plc:normal");
});

test("disabled brand notification preferences neither enable integrations nor overwrite retained settings", async () => {
  const preferences = await import("@/lib/brandAccounts/brandNotificationPreferences");
  preferences.setIncludeBrandNotifications(owner, true);
  process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = "false";
  expect(preferences.includeBrandNotifications(owner)).toBe(false);
  preferences.setIncludeBrandNotifications(owner, false);
  process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = "true";
  expect(preferences.includeBrandNotifications(owner)).toBe(true);
});

test("a reduced delegated Space grant cannot replace the existing session", async () => {
  const f = clientFixture(brand, brand, true);
  f.exchange.mockResolvedValue({ sub: brand, access_token: "new-test-token", refresh_token: "new-test-refresh",
    scope: "atproto space:app.thesocialwire.personal?action=read" });
  await expect(f.client.callback(f.params)).rejects.toThrow("requested personal Space access");
  expect(f.stored).not.toHaveBeenCalled();
  expect(f.revokeNew.mock.calls).toEqual([["new-test-refresh"]]);
});
