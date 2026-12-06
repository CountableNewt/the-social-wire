import { afterEach, beforeEach, expect, test } from "bun:test";
import { normalizeAtprotoOauthScopeValue } from "@atproto/oauth-scopes";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { ensureFeatureScopes } from "@/lib/auth";
import { PERSONAL_SPACE_SCOPE } from "@/lib/personalSpaceClient";
import { AT_PROTO_OAUTH_METADATA_SCOPES } from "@/lib/atprotoOAuthScopes";
import { coversOAuthScope, fullOAuthPermissionUpgradeScope } from "@/lib/progressiveOAuthScopes";
import { saveProgressiveOAuthIntent } from "@/lib/progressiveOAuthIntent";
import { PermissionApprovalError, permissionApprovalErrorMessage, providerPermissionApprovalError } from "@/lib/permissionApprovalError";

const owner = "did:plc:permission-approval-viewer";
const expanded = "space:app.thesocialwire.personal?action=read&action=create&action=update&action=delete&manage=create";
const session = (scope = "atproto") => ({ did: owner, getTokenInfo: async () => ({ scope, aud: "https://pds.example" }) }) as unknown as OAuthSession;
let previous: Map<string, PropertyDescriptor | undefined>;
beforeEach(() => {
  previous = new Map(["localStorage", "sessionStorage"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: window.localStorage });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: window.sessionStorage });
  localStorage.clear(); sessionStorage.clear();
});
afterEach(() => {
  localStorage.clear(); sessionStorage.clear();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test("equivalent default-expanded Space scopes preserve grants without widening selectors", () => {
  expect(coversOAuthScope(PERSONAL_SPACE_SCOPE, expanded)).toBe(true);
  expect(coversOAuthScope(expanded, PERSONAL_SPACE_SCOPE)).toBe(true);
  expect(coversOAuthScope("space:app.thesocialwire.personal?action=read", PERSONAL_SPACE_SCOPE)).toBe(false);
  expect(coversOAuthScope(PERSONAL_SPACE_SCOPE, "space:link.latr.personal?manage=create")).toBe(false);
  expect(coversOAuthScope("transition:generic", PERSONAL_SPACE_SCOPE)).toBe(false);
  const requested = fullOAuthPermissionUpgradeScope(`atproto ${expanded}`).split(/\s+/);
  expect(requested).toContain(PERSONAL_SPACE_SCOPE);
  expect(requested).not.toContain(expanded);
  const declared = new Set(AT_PROTO_OAUTH_METADATA_SCOPES.split(/\s+/));
  expect(requested.every(scope => declared.has(scope))).toBe(true);
});

test("provider-normalized permission catalog upgrades using declared equivalent wire tokens", () => {
  const declared = AT_PROTO_OAUTH_METADATA_SCOPES.split(/\s+/);
  const normalized = declared.map(scope => normalizeAtprotoOauthScopeValue(scope));
  expect(normalized).toContain("repo:app.thesocialwire.folder");
  expect(declared).not.toContain("repo:app.thesocialwire.folder");
  for (const scope of normalized.filter((value): value is NonNullable<typeof value> => value !== null)) {
    expect(coversOAuthScope(AT_PROTO_OAUTH_METADATA_SCOPES, scope)).toBe(true);
    const upgraded = fullOAuthPermissionUpgradeScope(`atproto ${scope}`);
    const wire = upgraded.split(/\s+/);
    expect(wire.every(value => declared.includes(value))).toBe(true);
    expect(wire.some(value => normalizeAtprotoOauthScopeValue(value) === scope)).toBe(true);
    expect(fullOAuthPermissionUpgradeScope(upgraded)).toBe(upgraded);
  }
});

test("normalization never drops unknown grants or substitutes broader selectors", () => {
  for (const scope of ["unknown:unrecognized", "transition:generic", "repo:*", "space:org.example.personal?manage=create"]) {
    expect(fullOAuthPermissionUpgradeScope(`atproto ${scope}`).split(/\s+/)).toContain(scope);
  }
  expect(coversOAuthScope("repo:app.thesocialwire.folder?action=create", "repo:app.thesocialwire.folder")).toBe(false);
  expect(coversOAuthScope("rpc:org.example.read?aud=did:web:one.example", "rpc:org.example.read?aud=did:web:two.example")).toBe(false);
});

test("approval reports a changed account before creating a provider request", async () => {
  await expect(ensureFeatureScopes(session(), "personalSpace")).rejects.toMatchObject({ code: "account_changed" });
});

test("an existing approval remains protected and has a distinct recovery message", async () => {
  localStorage.setItem("@@atproto/oauth-client-browser(sub)", owner);
  saveProgressiveOAuthIntent({ nonce: "pending", did: owner, scope: "atproto", returnPath: "/read", createdAt: Date.now() });
  await expect(ensureFeatureScopes(session(), "personalSpace")).rejects.toMatchObject({ code: "approval_in_progress" });
});

test("unrecognized historical permissions remain fail closed with a safe compatibility category", async () => {
  localStorage.setItem("@@atproto/oauth-client-browser(sub)", owner);
  await expect(ensureFeatureScopes(session("atproto repo:org.example.unknown?action=delete"), "personalSpace"))
    .rejects.toMatchObject({ code: "legacy_grant_unsupported" });
});

test("provider errors and arbitrary causes cannot leak credentials into recovery copy", () => {
  const secret = "credential-secret-request-uri";
  const scope = providerPermissionApprovalError({ error: "invalid_scope", error_description: secret });
  expect(scope.code).toBe("provider_scope_rejected");
  expect(permissionApprovalErrorMessage(scope)).not.toContain(secret);
  expect(providerPermissionApprovalError({ error: "invalid_client_metadata" }).code).toBe("provider_metadata_rejected");
  expect(permissionApprovalErrorMessage(new Error(secret))).toBe("Couldn’t Open Permission Approval. Please Try Again.");
  expect(permissionApprovalErrorMessage(new PermissionApprovalError("approval_storage_unavailable", { cause: new Error(secret) })))
    .not.toContain(secret);
});
