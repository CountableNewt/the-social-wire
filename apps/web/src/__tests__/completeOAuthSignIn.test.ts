import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { BrandAwareOAuthClient } from "@/lib/brandAccounts/BrandAwareOAuthClient";
import * as capability from "@/lib/sessionPersonalSpaceCapability";
import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import { atprotoScopesForNetwork } from "@/lib/atprotoNetwork";
import { completeOAuthSignIn, handleCallback, getStoredOAuthDid } from "@/lib/auth";
import { notifyOAuthSessionUpdated } from "@/lib/oauthSessionUpdates";
import { saveProgressiveOAuthIntent, readProgressiveOAuthIntent, PROGRESSIVE_OAUTH_STATE_PREFIX } from "@/lib/progressiveOAuthIntent";

const owner = "did:plc:full-sign-in-owner";
const hint = "@@atproto/oauth-client-browser(sub)";
let grant: string;
let state: string | undefined;
let oauth: OAuthSession;
let client: BrandAwareOAuthClient;
let load: ReturnType<typeof spyOn<typeof BrandAwareOAuthClient, "loadForAccounts">>;
let support: ReturnType<typeof spyOn<typeof capability, "sessionSupportsPersonalSpaces">>;
let descriptors: Map<string, PropertyDescriptor | undefined>;
const callbackUrl = () => window.history.replaceState(null, "", "/callback?code=code&state=state&iss=https%3A%2F%2Fpds.example");
beforeEach(() => {
  descriptors = new Map(["localStorage", "sessionStorage"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const key of ["localStorage", "sessionStorage"] as const) Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
  localStorage.clear(); sessionStorage.clear();
  grant = atprotoScopesForNetwork(AT_PROTO_OAUTH_SCOPES); state = undefined;
  oauth = { did: owner, getTokenInfo: async () => ({ scope: grant, aud: "https://pds.example" }) } as unknown as OAuthSession;
  client = { clientMetadata: { client_id: "https://thesocialwire.app/oauth-client-metadata.json" },
    findRedirectUrl: () => "https://thesocialwire.app/callback", callback: mock(async () => ({ session: oauth, state })),
    signInRedirect: mock(async () => {}),
  } as unknown as BrandAwareOAuthClient;
  load = spyOn(BrandAwareOAuthClient, "loadForAccounts").mockResolvedValue(client);
  support = spyOn(capability, "sessionSupportsPersonalSpaces").mockResolvedValue(true);
  callbackUrl();
});
afterEach(async () => {
  // handleCallback owns its client cache. A failed load resets that cache so a
  // fake SDK client never leaks into another suite.
  localStorage.clear(); sessionStorage.clear();
  load.mockRejectedValueOnce(new Error("test cache cleanup"));
  callbackUrl(); await handleCallback().catch(() => {});
  load.mockRestore(); support.mockRestore();
  window.history.replaceState(null, "", "/read");
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test("ordinary OAuth callback admits a complete grant before activating the viewer", async () => {
  expect(await handleCallback()).toBe(oauth);
  expect(getStoredOAuthDid()).toBe(owner);
});
test("ordinary OAuth callback rejects a partial grant and keeps the existing viewer and pending data", async () => {
  localStorage.setItem(hint, "did:plc:existing-viewer");
  localStorage.setItem("pending-reader-changes", "retained");
  grant = "atproto";
  await expect(handleCallback()).rejects.toThrow("Required Account Access");
  expect(getStoredOAuthDid()).toBe("did:plc:existing-viewer");
  expect(localStorage.getItem("pending-reader-changes")).toBe("retained");
});
test("a returned upgrade must match its exact saved nonce as well as the account", async () => {
  localStorage.setItem(hint, owner);
  saveProgressiveOAuthIntent({ nonce: "expected", did: owner, scope: grant, returnPath: "/saved", createdAt: Date.now() });
  state = PROGRESSIVE_OAUTH_STATE_PREFIX + "different";
  await expect(handleCallback()).rejects.toThrow();
  expect(getStoredOAuthDid()).toBe(owner);
});
test("limited sessions get one whole-account OAuth attempt, with explicit retry but no automatic loop", async () => {
  await handleCallback(); // also primes the fake OAuth client through its public callback path
  grant = "atproto";
  window.history.replaceState(null, "", "/read?publication=retained#article");
  await completeOAuthSignIn(oauth);
  expect(client.signInRedirect).toHaveBeenCalledTimes(1);
  await expect(completeOAuthSignIn(oauth)).rejects.toThrow("Sign In Again");
  expect(client.signInRedirect).toHaveBeenCalledTimes(1);
  await completeOAuthSignIn(oauth, { retry: true });
  expect(client.signInRedirect).toHaveBeenCalledTimes(2);
  expect(getStoredOAuthDid()).toBe(owner);
});
test("a session revision change during admission cannot start OAuth for a stale handle", async () => {
  localStorage.setItem(hint, owner);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  Object.assign(oauth, { getTokenInfo: async () => { await waiting; return { scope: grant }; } });
  const pending = completeOAuthSignIn(oauth);
  notifyOAuthSessionUpdated(owner);
  release();
  await expect(pending).rejects.toMatchObject({ code: "account_changed" });
  expect(client.signInRedirect).not.toHaveBeenCalled();
});

test("callback verification cannot reactivate an account after a cross-tab switch", async () => {
  localStorage.setItem(hint, owner);
  let release!: () => void, entered!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const checking = new Promise<void>(resolve => { entered = resolve; });
  Object.assign(oauth, { getTokenInfo: async () => { entered(); await waiting; return { scope: grant }; } });
  const callback = handleCallback(); await checking;
  localStorage.setItem(hint, "did:plc:another-viewer"); release();
  await expect(callback).rejects.toThrow("Account Changed");
  expect(getStoredOAuthDid()).toBe("did:plc:another-viewer");
});
test("callback verification fences a replacement key revision", async () => {
  localStorage.setItem(hint, owner);
  let release!: () => void, entered!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const checking = new Promise<void>(resolve => { entered = resolve; });
  Object.assign(oauth, { getTokenInfo: async () => { entered(); await waiting; return { scope: grant }; } });
  const callback = handleCallback(); await checking;
  notifyOAuthSessionUpdated(owner); release();
  await expect(callback).rejects.toThrow("Account Changed");
});
test("callback verification cannot consume a newer saved sign-in intent", async () => {
  localStorage.setItem(hint, owner);
  saveProgressiveOAuthIntent({ nonce: "original", did: owner, scope: grant, returnPath: "/read", createdAt: Date.now() });
  state = PROGRESSIVE_OAUTH_STATE_PREFIX + "original";
  let release!: () => void, entered!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const checking = new Promise<void>(resolve => { entered = resolve; });
  Object.assign(oauth, { getTokenInfo: async () => { entered(); await waiting; return { scope: grant }; } });
  const callback = handleCallback(); await checking;
  saveProgressiveOAuthIntent({ nonce: "newer", did: owner, scope: grant, returnPath: "/saved", createdAt: Date.now() });
  release(); await expect(callback).rejects.toThrow();
  expect(readProgressiveOAuthIntent()?.nonce).toBe("newer");
  expect(getStoredOAuthDid()).toBe(owner);
});

test("ordinary same-account sign-in accepts the SDK retiring its previous routing hint", async () => {
  localStorage.setItem(hint, owner);
  Object.assign(client, { callback: mock(async () => {
    localStorage.removeItem(hint); // BrowserOAuthClient.onSessionDeleted during SDK replacement
    return { session: oauth, state: undefined };
  }) });
  expect(await handleCallback()).toBe(oauth);
  expect(getStoredOAuthDid()).toBe(owner);
});
test("ordinary sign-in cannot overwrite another viewer selected during SDK exchange", async () => {
  localStorage.setItem(hint, owner);
  Object.assign(client, { callback: mock(async () => {
    localStorage.setItem(hint, "did:plc:new-active-viewer");
    return { session: oauth, state: undefined };
  }) });
  await expect(handleCallback()).rejects.toThrow("Account Changed");
  expect(getStoredOAuthDid()).toBe("did:plc:new-active-viewer");
});
