import { afterEach, expect, it, mock } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { consumeOAuthReturnPath, isMissingOAuthScope, observeOAuthScopeErrors, OAuthRequestAuthorizationError, SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { notifyOAuthSessionUpdated } from "@/lib/oauthSessionUpdates";

afterEach(() => window.sessionStorage.clear());
const missing = 'Missing required scope "repo:app.thesocialwire.preferences?action=update" credentials-secret';
function fakeSession(fetchHandler: (url: string, init?: RequestInit) => Promise<Response>) {
  const getTokenInfo = mock(async () => { throw new Error("Token inspection must not gate requests"); });
  return Object.assign({ did: "did:plc:wire-test", fetchHandler, getTokenInfo } as unknown as OAuthSession, { getTokenInfo });
}
it("lets the PDS authorize an actual mutation without inspecting application grants or replaying it", async () => {
  const request = mock(async () => Response.json({ error: "InsufficientScope", message: missing }, { status: 403 }));
  const session = fakeSession(request);
  observeOAuthScopeErrors(session); observeOAuthScopeErrors(session);
  const failure = await session.fetchHandler("/xrpc/com.atproto.repo.putRecord", { method: "POST", body: "{}" }).catch(error => error);
  expect(failure).toBeInstanceOf(OAuthRequestAuthorizationError);
  expect(failure).toMatchObject({ status: 403, code: "insufficient_scope" });
  expect(failure.message).toBe(SCOPE_RECOVERY_MESSAGE);
  expect(failure.message).not.toContain("credentials-secret");
  expect(JSON.stringify(failure)).not.toContain("credentials-secret");
  expect(failure.cause).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(1);
  expect(session.getTokenInfo).not.toHaveBeenCalled();
});
it("passes authenticated requests through even when the SDK cannot expose scope metadata", async () => {
  const request = mock(async () => Response.json({ uri: "private-test-record" }));
  const session = fakeSession(request);
  const response = await observeOAuthScopeErrors(session).fetchHandler("/xrpc/com.atproto.space.createRecord", { method: "POST", body: "{}" });
  expect(response.ok).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  expect(session.getTokenInfo).not.toHaveBeenCalled();
});
it("recognizes wrapped and camel-case scope failures without classifying ordinary auth/network errors", () => {
  expect(isMissingOAuthScope(new Error(missing))).toBe(true);
  expect(isMissingOAuthScope({ error: "insufficient_scope" })).toBe(true);
  expect(isMissingOAuthScope({ error: "InvalidScope" })).toBe(true);
  expect(isMissingOAuthScope({ cause: new Error(missing) })).toBe(true);
  expect(isMissingOAuthScope(new Error("Forbidden"))).toBe(false);
  expect(isMissingOAuthScope(null)).toBe(false);
  const cyclic: { cause?: unknown } = {}; cyclic.cause = cyclic;
  expect(isMissingOAuthScope(cyclic)).toBe(false);
});
it("sanitizes SDK exceptions, challenges and plain provider errors without starting OAuth", async () => {
  for (const request of [
    async () => { throw new Error(missing); },
    async () => new Response(null, { status: 403, headers: { "WWW-Authenticate": 'DPoP error="insufficient_scope"' } }),
    async () => new Response(missing, { status: 400 }),
  ]) {
    const session = fakeSession(request);
    await expect(observeOAuthScopeErrors(session).fetchHandler("/xrpc/write")).rejects.toThrow(SCOPE_RECOVERY_MESSAGE);
    expect(session.getTokenInfo).not.toHaveBeenCalled();
  }
});
it("preserves nonce challenges, ordinary server denials and network failures", async () => {
  const nonce = observeOAuthScopeErrors(fakeSession(async () => new Response(null, { status: 401, headers: { "DPoP-Nonce": "nonce" } })));
  expect((await nonce.fetchHandler("/xrpc/write")).status).toBe(401);
  const denied = observeOAuthScopeErrors(fakeSession(async () => Response.json({ error: "Forbidden" }, { status: 403 })));
  expect((await denied.fetchHandler("/xrpc/write")).status).toBe(403);
  const failure = new Error("Network failed");
  const failed = observeOAuthScopeErrors(fakeSession(async () => { throw failure; }));
  await expect(failed.fetchHandler("/xrpc/write")).rejects.toBe(failure);
});
it("fences a stale signing handle before any request", async () => {
  const request = mock(async () => new Response("ok"));
  const session = observeOAuthScopeErrors(fakeSession(request));
  notifyOAuthSessionUpdated(session.did);
  await expect(session.fetchHandler("/xrpc/write")).rejects.toMatchObject({ name: "AbortError" });
  expect(request).not.toHaveBeenCalled();
});
it("restores only same-origin navigation once", () => {
  window.sessionStorage.setItem("the-social-wire.oauth-return-path.v1", "/read?feed=sports#selection");
  expect(consumeOAuthReturnPath()).toBe("/read?feed=sports#selection");
  expect(consumeOAuthReturnPath()).toBe("/read");
  for (const value of ["//evil.example", "/\\evil.example", "/callback", "https://evil.example"]) {
    window.sessionStorage.setItem("the-social-wire.oauth-return-path.v1", value);
    expect(consumeOAuthReturnPath()).toBe("/read");
  }
});
