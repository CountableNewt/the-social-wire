import { expect, test } from "bun:test";
import { normalizeAtprotoOauthScopeValue } from "@atproto/oauth-scopes";
import { PERSONAL_SPACE_SCOPE } from "@/lib/personalSpaceClient";
import { AT_PROTO_OAUTH_METADATA_SCOPES } from "@/lib/atprotoOAuthScopes";
import { coversOAuthScope, fullOAuthPermissionUpgradeScope } from "@/lib/progressiveOAuthScopes";
const expanded = "space:app.thesocialwire.personal?action=read&action=create&action=update&action=delete&manage=create";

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

