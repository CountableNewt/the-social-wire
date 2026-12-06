import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { normalizeAtprotoOauthScopeValue } from "@atproto/oauth-scopes";
import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import { atprotoScopesForNetwork } from "@/lib/atprotoNetwork";
import { personalSpaceAwareScopes } from "@/lib/personalSpaceCapability";
import * as capability from "@/lib/sessionPersonalSpaceCapability";
import { claimCompleteOAuthSignInAttempt, clearCompleteOAuthSignInAttempt, hasCompleteOAuthSessionScopes } from "@/lib/oauthSessionAdmission";

const owner = "did:plc:complete-sign-in-test";
const catalog = () => atprotoScopesForNetwork(AT_PROTO_OAUTH_SCOPES);
const session = (scope: string) => ({ did: owner, getTokenInfo: async () => ({ scope }) }) as unknown as OAuthSession;
let storageDescriptor: PropertyDescriptor | undefined;
let support: ReturnType<typeof spyOn<typeof capability, "sessionSupportsPersonalSpaces">>;
beforeEach(() => {
  storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: window.sessionStorage });
  sessionStorage.clear();
  support = spyOn(capability, "sessionSupportsPersonalSpaces").mockResolvedValue(true);
});
afterEach(() => {
  support.mockRestore(); window.sessionStorage.clear();
  if (storageDescriptor) Object.defineProperty(globalThis, "sessionStorage", storageDescriptor);
  else Reflect.deleteProperty(globalThis, "sessionStorage");
});

test("admits the complete and provider-normalized catalogs without a PDS probe", async () => {
  expect(await hasCompleteOAuthSessionScopes(session(catalog()))).toBe(true);
  const normalized = catalog().split(/\s+/).map(scope => normalizeAtprotoOauthScopeValue(scope) ?? scope).join(" ");
  expect(await hasCompleteOAuthSessionScopes(session(normalized))).toBe(true);
  expect(support).not.toHaveBeenCalled();
});
test("a missing ordinary grant requires complete sign-in, without inferring PDS capability", async () => {
  expect(await hasCompleteOAuthSessionScopes(session("atproto"))).toBe(false);
  expect(support).not.toHaveBeenCalled();
});
test("only confirmed unsupported PDSes may omit both Space grants", async () => {
  const withoutSpaces = personalSpaceAwareScopes(catalog(), false);
  expect(await hasCompleteOAuthSessionScopes(session(withoutSpaces))).toBe(false);
  support.mockResolvedValue(false);
  expect(await hasCompleteOAuthSessionScopes(session(withoutSpaces))).toBe(true);
  expect(support).toHaveBeenCalledTimes(2);
});
test("capability and token failures remain errors, never a denied or unsupported grant", async () => {
  support.mockRejectedValue(new Error("capability unavailable"));
  await expect(hasCompleteOAuthSessionScopes(session(personalSpaceAwareScopes(catalog(), false)))).rejects.toThrow("capability unavailable");
  const unavailable = { did: owner, getTokenInfo: async () => { throw new Error("token unavailable"); } } as unknown as OAuthSession;
  await expect(hasCompleteOAuthSessionScopes(unavailable)).rejects.toThrow("token unavailable");
});
test("bounds automatic sign-in across reloads while allowing explicit retry and account changes", () => {
  expect(claimCompleteOAuthSignInAttempt(owner)).toBe(true);
  expect(claimCompleteOAuthSignInAttempt(owner)).toBe(false);
  expect(claimCompleteOAuthSignInAttempt(owner, true)).toBe(true);
  expect(claimCompleteOAuthSignInAttempt(owner)).toBe(false);
  clearCompleteOAuthSignInAttempt("did:plc:another-account");
  expect(claimCompleteOAuthSignInAttempt(owner)).toBe(false);
  expect(claimCompleteOAuthSignInAttempt("did:plc:another-account")).toBe(true);
  clearCompleteOAuthSignInAttempt("did:plc:another-account");
  expect(claimCompleteOAuthSignInAttempt(owner)).toBe(true);
});
test("failed attempt persistence prevents navigation; cleanup failure cannot reject a full grant", () => {
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: () => null, setItem: () => {}, removeItem: () => { throw new Error("blocked"); },
  } });
  expect(() => claimCompleteOAuthSignInAttempt(owner)).toThrow("Sign-In Could Not Be Started");
  expect(() => clearCompleteOAuthSignInAttempt()).not.toThrow();
});
