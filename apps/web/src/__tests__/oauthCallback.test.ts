import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { OAuthClient, TokenRefreshError, type OAuthSession } from "@atproto/oauth-client-browser";
import { BrandAwareOAuthClient } from "@/lib/brandAccounts/BrandAwareOAuthClient";
import { getSession, handleCallback, getStoredOAuthDid } from "@/lib/auth";
import { saveProgressiveOAuthIntent, readProgressiveOAuthIntent, PROGRESSIVE_OAUTH_STATE_PREFIX } from "@/lib/progressiveOAuthIntent";

const owner = "did:plc:sdk-sign-in-owner", hint = "@@atproto/oauth-client-browser(sub)";
let state: string | undefined;
let oauth: OAuthSession;
let client: BrandAwareOAuthClient;
let load: ReturnType<typeof spyOn<typeof BrandAwareOAuthClient, "loadForAccounts">>;
let restore: ReturnType<typeof spyOn<typeof OAuthClient.prototype, "restore">>;
let descriptors: Map<string, PropertyDescriptor | undefined>;
const callbackUrl = () => window.history.replaceState(null, "", "/callback?code=code&state=state&iss=https%3A%2F%2Fpds.example");
beforeEach(() => {
  descriptors = new Map(["localStorage", "sessionStorage"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const key of ["localStorage", "sessionStorage"] as const) Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
  localStorage.clear(); sessionStorage.clear(); state = undefined;
  oauth = { did: owner, getTokenInfo: mock(async () => { throw new Error("Application must not inspect the grant"); }) } as unknown as OAuthSession;
  client = { clientMetadata: { client_id: "https://thesocialwire.app/oauth-client-metadata.json" },
    findRedirectUrl: () => "https://thesocialwire.app/callback", callback: mock(async () => ({ session: oauth, state })),
  } as unknown as BrandAwareOAuthClient;
  load = spyOn(BrandAwareOAuthClient, "loadForAccounts").mockResolvedValue(client);
  restore = spyOn(OAuthClient.prototype, "restore").mockResolvedValue(oauth);
  callbackUrl();
});
afterEach(async () => {
  localStorage.clear(); sessionStorage.clear();
  load.mockRejectedValueOnce(new Error("test cache cleanup"));
  callbackUrl(); await handleCallback().catch(() => {});
  load.mockRestore(); restore.mockRestore();
  window.history.replaceState(null, "", "/read");
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test("successful SDK callback establishes the account without application grant inspection", async () => {
  sessionStorage.setItem("the-social-wire.oauth-sign-in-attempt.v1", JSON.stringify({ did: owner, catalog: "old", nonce: "failed-old-attempt" }));
  expect(await handleCallback()).toBe(oauth);
  expect(getStoredOAuthDid()).toBe(owner);
  expect(oauth.getTokenInfo).not.toHaveBeenCalled();
});
test("SDK authentication is accepted even when its returned scope is narrower than the requested catalog", async () => {
  const info = mock(async () => ({ scope: "atproto", aud: "https://pds.example" }));
  Object.assign(oauth, { getTokenInfo: info });
  expect(await handleCallback()).toBe(oauth);
  expect(getStoredOAuthDid()).toBe(owner);
  expect(info).not.toHaveBeenCalled();
});
test("normal same-account sign-in accepts the SDK retiring its old routing hint", async () => {
  localStorage.setItem(hint, owner);
  Object.assign(client, { callback: mock(async () => { localStorage.removeItem(hint); return { session: oauth, state: undefined }; }) });
  expect(await handleCallback()).toBe(oauth);
  expect(getStoredOAuthDid()).toBe(owner);
});
test("an explicit normal login selects the account authenticated by the SDK", async () => {
  localStorage.setItem(hint, "did:plc:previous-viewer");
  expect(await handleCallback()).toBe(oauth);
  expect(getStoredOAuthDid()).toBe(owner);
});
test("failed SDK callbacks preserve pending data and do not establish an account", async () => {
  localStorage.setItem(hint, "did:plc:existing-viewer");
  localStorage.setItem("pending-reader-changes", "retained");
  Object.assign(client, { callback: mock(async () => { throw new Error("SDK rejected OAuth state"); }) });
  await expect(handleCallback()).rejects.toThrow("SDK rejected OAuth state");
  expect(getStoredOAuthDid()).toBe("did:plc:existing-viewer");
  expect(localStorage.getItem("pending-reader-changes")).toBe("retained");
});
test("older in-flight replacement callbacks still require their exact saved nonce", async () => {
  localStorage.setItem(hint, owner);
  saveProgressiveOAuthIntent({ nonce: "expected", did: owner, scope: "atproto", returnPath: "/saved", createdAt: Date.now() });
  state = PROGRESSIVE_OAUTH_STATE_PREFIX + "different";
  await expect(handleCallback()).rejects.toThrow();
  expect(getStoredOAuthDid()).toBe(owner);
});
test("an older in-flight callback cannot consume a newer intent", async () => {
  localStorage.setItem(hint, owner);
  saveProgressiveOAuthIntent({ nonce: "original", did: owner, scope: "atproto", returnPath: "/read", createdAt: Date.now() });
  state = PROGRESSIVE_OAUTH_STATE_PREFIX + "original";
  Object.assign(client, { callback: mock(async () => {
    saveProgressiveOAuthIntent({ nonce: "newer", did: owner, scope: "atproto", returnPath: "/saved", createdAt: Date.now() });
    return { session: oauth, state };
  }) });
  await expect(handleCallback()).rejects.toThrow();
  expect(readProgressiveOAuthIntent()?.nonce).toBe("newer");
});
test("SDK restoration accepts a session without inspecting its grant or obsolete attempt markers", async () => {
  window.history.replaceState(null, "", "/read?feed=subscribed"); localStorage.setItem(hint, owner);
  sessionStorage.setItem("the-social-wire.oauth-sign-in-attempt.v1", "obsolete");
  expect(await getSession()).toBe(oauth);
  expect(restore).toHaveBeenCalledWith(owner);
  expect(oauth.getTokenInfo).not.toHaveBeenCalled();
  expect(getStoredOAuthDid()).toBe(owner);
});
test("transient SDK restore errors keep routing and pending data intact", async () => {
  window.history.replaceState(null, "", "/read"); localStorage.setItem(hint, owner);
  localStorage.setItem("pending-reader-changes", "retained");
  restore.mockRejectedValueOnce(new Error("temporary network failure"));
  await expect(getSession()).rejects.toThrow("temporary network failure");
  expect(getStoredOAuthDid()).toBe(owner);
  expect(localStorage.getItem("pending-reader-changes")).toBe("retained");
});
test("actual SDK invalid-session results clear only that account", async () => {
  window.history.replaceState(null, "", "/read"); localStorage.setItem(hint, owner);
  restore.mockRejectedValueOnce(new TokenRefreshError(owner, "SDK credential invalid"));
  expect(await getSession()).toBeNull();
  expect(getStoredOAuthDid()).toBeNull();
});
test("a late restore cannot overwrite another selected account", async () => {
  window.history.replaceState(null, "", "/read"); localStorage.setItem(hint, owner);
  let release!: (value: OAuthSession) => void;
  restore.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  const pending = getSession();
  await Promise.resolve(); await Promise.resolve();
  localStorage.setItem(hint, "did:plc:another-viewer"); release(oauth);
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(getStoredOAuthDid()).toBe("did:plc:another-viewer");
});
