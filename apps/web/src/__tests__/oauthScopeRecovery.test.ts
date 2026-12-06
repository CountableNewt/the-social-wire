import { afterEach, expect, it } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { XRPCError } from "@atproto/api";
import { PersonalSpaceClient } from "@/lib/personalSpaceClient";
import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import { MissingFeaturePermissions, READER_OAUTH_SCOPES } from "@/lib/progressiveOAuthScopes";
import { consumeOAuthReturnPath, isMissingOAuthScope, observeOAuthScopeErrors, onOAuthScopeRecovery, SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";

const originalEnv = process.env.NEXT_PUBLIC_APP_ENV;
afterEach(() => { if (originalEnv === undefined) delete process.env.NEXT_PUBLIC_APP_ENV; else process.env.NEXT_PUBLIC_APP_ENV = originalEnv; window.sessionStorage.clear(); });
const missing = 'Missing required scope "repo:app.thesocialwire.sports.selection?action=create"';
function fakeSession(fetchHandler: (url: string, init?: RequestInit) => Promise<Response>) { return { did: "did:plc:test", fetchHandler, getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }) } as unknown as OAuthSession; }

it("recognizes feature preflight errors through the XRPC wrapper and notifies central admission before sending requests", async () => {
  process.env.NEXT_PUBLIC_APP_ENV = "prod";
  let prompts = 0;
  let requests = 0;
  const remove = onOAuthScopeRecovery(() => { prompts++; });
  const session = fakeSession(async () => { requests++; return new Response("{}"); });
  Object.assign(session, { getTokenInfo: async () => ({ scope: READER_OAUTH_SCOPES }) });
  try {
    const observed = observeOAuthScopeErrors(session);
    const failure = await observed.fetchHandler("/xrpc/app.bsky.draft.getDrafts").catch(error => error);
    expect(failure).toBeInstanceOf(MissingFeaturePermissions);
    expect(isMissingOAuthScope(XRPCError.from(failure))).toBe(true);
    expect(prompts).toBe(1);
    expect(requests).toBe(0);
    const cyclic: { cause?: unknown } = {};
    cyclic.cause = cyclic;
    expect(isMissingOAuthScope(cyclic)).toBe(false);
  } finally { remove(); }
});

it("recognizes scope failures without treating ordinary auth or network errors as scope failures", () => {
  expect(isMissingOAuthScope(new Error(missing))).toBe(true);
  expect(isMissingOAuthScope({ error: "insufficient_scope" })).toBe(true);
  expect(isMissingOAuthScope(new Error("Forbidden"))).toBe(false);
  expect(isMissingOAuthScope(null)).toBe(false);
});
it("sanitizes fully granted provider rejections in Development too", async () => {
  process.env.NEXT_PUBLIC_APP_ENV = "dev";
  const session = observeOAuthScopeErrors(fakeSession(async () => new Response(JSON.stringify({message: missing}), {status:403})));
  await expect(session.fetchHandler("/xrpc/com.atproto.repo.putRecord")).rejects.toThrow(SCOPE_RECOVERY_MESSAGE);
});
it("does not request consent for fully granted provider rejections or replay mutations", async () => {
  process.env.NEXT_PUBLIC_APP_ENV = "prod";
  let calls = 0;
  const dids: string[] = [];
  const remove = onOAuthScopeRecovery(did => dids.push(did));
  try {
    const session = fakeSession(async () => { calls++; return new Response(JSON.stringify({message:'Missing required scope "repo:app.standard-reader.list?action=delete"'}), {status:403}); });
    observeOAuthScopeErrors(session); observeOAuthScopeErrors(session);
    await expect(session.fetchHandler("/xrpc/com.atproto.repo.deleteRecord", {method:"POST"})).rejects.toThrow(SCOPE_RECOVERY_MESSAGE);
    expect(calls).toBe(1); expect(dids).toEqual([]);
  } finally { remove(); }
});
it("handles SDK-thrown scope failures and protocol scope challenges", async () => {
  process.env.NEXT_PUBLIC_APP_ENV = "prod";
  const session = observeOAuthScopeErrors(fakeSession(async () => { throw new Error(missing); }));
  await expect(session.fetchHandler("/xrpc/write")).rejects.toThrow(SCOPE_RECOVERY_MESSAGE);
  const challenged = observeOAuthScopeErrors(fakeSession(async () => new Response(null, {status:403, headers:{"WWW-Authenticate":'DPoP error="insufficient_scope"'}})));
  await expect(challenged.fetchHandler("/xrpc/write")).rejects.toThrow(SCOPE_RECOVERY_MESSAGE);
  const plain = observeOAuthScopeErrors(fakeSession(async () => new Response(missing, {status:400})));
  await expect(plain.fetchHandler("/xrpc/write")).rejects.toThrow(SCOPE_RECOVERY_MESSAGE);
});
it("preserves nonce responses, ordinary failures and successful recovery without notifying", async () => {
  process.env.NEXT_PUBLIC_APP_ENV = "prod";
  let notified = false;
  const remove = onOAuthScopeRecovery(() => { notified = true; });
  try {
    const nonce = observeOAuthScopeErrors(fakeSession(async () => new Response(null,{status:401, headers:{"DPoP-Nonce":"nonce"}})));
    expect((await nonce.fetchHandler("/xrpc/write")).status).toBe(401);
    const error = new Error("Network failed");
    const failed = observeOAuthScopeErrors(fakeSession(async () => {throw error;}));
    await expect(failed.fetchHandler("/xrpc/write")).rejects.toBe(error);
    const recovered = observeOAuthScopeErrors(fakeSession(async () => new Response("ok")));
    expect(await (await recovered.fetchHandler("/xrpc/write")).text()).toBe("ok");
    expect(notified).toBe(false);
  } finally {remove();}
});
it("restores only same-origin reader navigation once, not attacker URLs", () => {
  window.sessionStorage.setItem("the-social-wire.oauth-return-path.v1", "/read?feed=sports#selection");
  expect(consumeOAuthReturnPath()).toBe("/read?feed=sports#selection");
  expect(consumeOAuthReturnPath()).toBe("/read");
  for (const value of ["//evil.example", "/\\evil.example", "/callback", "https://evil.example"]) {
    window.sessionStorage.setItem("the-social-wire.oauth-return-path.v1",value); expect(consumeOAuthReturnPath()).toBe("/read");
  }
});

it("offers Personal Data recovery for an existing reader grant without sending the blocked mutation", async () => {
  process.env.NEXT_PUBLIC_APP_ENV = "prod";
  const features: string[] = [];
  let requests = 0;
  const remove = onOAuthScopeRecovery((_did, feature) => { if (feature) features.push(feature); });
  const session = fakeSession(async () => { requests++; return Response.json({}); });
  Object.assign(session, { getTokenInfo: async () => ({ scope: READER_OAUTH_SCOPES }) });
  try {
    observeOAuthScopeErrors(session);
    await expect(session.fetchHandler("/xrpc/com.atproto.space.createSpace", {
      method: "POST", body: JSON.stringify({ spaceType: "app.thesocialwire.personal", skey: "self" }),
    })).rejects.toMatchObject({ feature: "personalSpace" });
    expect(features).toEqual(["personalSpace"]);
    expect(requests).toBe(0);
  } finally { remove(); }
});

it("recognizes ATProto camel-case errors without reconsenting fully granted Space probes", async () => {
  process.env.NEXT_PUBLIC_APP_ENV = "prod";
  expect(isMissingOAuthScope({ error: "InsufficientScope" })).toBe(true);
  expect(isMissingOAuthScope({ error: "InvalidScope" })).toBe(true);
  const features: string[] = [];
  const remove = onOAuthScopeRecovery((_did, feature) => { if (feature) features.push(feature); });
  try {
    const session = observeOAuthScopeErrors(fakeSession(async () => Response.json({ error: "InsufficientScope" }, { status: 403 })));
    await expect(session.fetchHandler("/xrpc/com.atproto.space.getSpace?space=personal")).rejects.toThrow(SCOPE_RECOVERY_MESSAGE);
    expect(features).toEqual([]);
  } finally { remove(); }
});

it("recovers an automatic Space bootstrap for an existing account whose personal Space is not created yet", async () => {
  process.env.NEXT_PUBLIC_APP_ENV = "prod";
  const features: string[] = [];
  const requests: string[] = [];
  const remove = onOAuthScopeRecovery((_did, feature) => { if (feature) features.push(feature); });
  const session = fakeSession(async url => {
    requests.push(url);
    return Response.json({ error: "SpaceNotFound" }, { status: 400 });
  });
  Object.assign(session, { getTokenInfo: async () => ({ scope: READER_OAUTH_SCOPES }) });
  try {
    const client = new PersonalSpaceClient(observeOAuthScopeErrors(session));
    await expect(client.ensure()).rejects.toMatchObject({ feature: "personalSpace" });
    expect(features).toEqual(["personalSpace"]);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain("com.atproto.space.getSpace?");
  } finally { remove(); }
});

it("keeps admission uncertainty private without asking for consent", async () => {
  let notified = 0;
  const remove = onOAuthScopeRecovery(() => { notified++; });
  const session = fakeSession(async () => Response.json({ error: "invalid_scope", message: "provider-secret" }, { status: 403 }));
  Object.assign(session, { getTokenInfo: async () => { throw new Error("credentials-secret"); } });
  try {
    const failure = await observeOAuthScopeErrors(session).fetchHandler("/xrpc/unknown").catch(error => error);
    expect(failure.message).toBe(SCOPE_RECOVERY_MESSAGE);
    expect(failure.message).not.toContain("secret");
    expect(notified).toBe(0);
  } finally { remove(); }
});

it("notifies central admission for missing local grants in Development too", async () => {
  process.env.NEXT_PUBLIC_APP_ENV = "dev";
  let notified = 0, requests = 0;
  const remove = onOAuthScopeRecovery(() => { notified++; });
  const session = fakeSession(async () => { requests++; return Response.json({}); });
  Object.assign(session, { getTokenInfo: async () => ({ scope: READER_OAUTH_SCOPES }) });
  try {
    await expect(observeOAuthScopeErrors(session).fetchHandler("/xrpc/app.bsky.draft.getDrafts")).rejects.toBeInstanceOf(MissingFeaturePermissions);
    expect(notified).toBe(1);
    expect(requests).toBe(0);
  } finally { remove(); }
});


it("does not request consent for an unsupported blob MIME on a fully granted account", async () => {
  let notified = 0, requests = 0;
  const remove = onOAuthScopeRecovery(() => { notified++; });
  const session = fakeSession(async () => { requests++; return Response.json({}); });
  try {
    const failure = await observeOAuthScopeErrors(session).fetchHandler("/xrpc/com.atproto.repo.uploadBlob", {
      method: "POST", headers: { "Content-Type": "application/x-unsupported" }, body: "data",
    }).catch(error => error);
    expect(failure.message).toBe(SCOPE_RECOVERY_MESSAGE);
    expect(failure).not.toBeInstanceOf(MissingFeaturePermissions);
    expect(notified).toBe(0);
    expect(requests).toBe(0);
  } finally { remove(); }
});
