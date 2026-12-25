import { expect, test } from "bun:test";
import { normalizeAtprotoOauthScopeValue } from "@atproto/oauth-scopes";
import { PERSONAL_SPACE_SCOPE } from "@/lib/personalSpaceClient";
import { AT_PROTO_OAUTH_METADATA_SCOPES, FORGE_STAR_SCOPES } from "@/lib/atprotoOAuthScopes";
import { additiveOAuthPermissionScope, coversOAuthScope, fullOAuthPermissionUpgradeScope } from "@/lib/progressiveOAuthScopes";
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

test("resolved Space authority and materialized personal Space collections map back to declared tokens without widening", () => {
  const viewerDid = "did:plc:viewer12345678901234567";
  const otherDid = "did:plc:other123456789012345678";
  const issuedDefault = `space:app.thesocialwire.personal?authority=${viewerDid}&collection=app.thesocialwire.folder&collection=app.thesocialwire.preferences&manage=create`;
  const issuedExplicit = `space:app.thesocialwire.personal?authority=${viewerDid}&collection=at.skej.schedule&collection=community.lexicon.calendar.event&collection=app.thesocialwire.scheduleRevision`;
  const issuedForeign = `space:app.thesocialwire.personal?authority=${otherDid}&collection=app.thesocialwire.folder&manage=create`;
  const issuedReadOnly = `space:app.thesocialwire.personal?authority=${viewerDid}&action=read&collection=app.thesocialwire.folder`;

  const upgraded = additiveOAuthPermissionScope(
    `atproto ${issuedDefault} ${issuedExplicit}`,
    [FORGE_STAR_SCOPES["org.tangled.feed.star"]],
    { viewerDid },
  ).split(/\s+/);
  const declared = new Set(AT_PROTO_OAUTH_METADATA_SCOPES.split(/\s+/));
  expect(upgraded.every(scope => declared.has(scope))).toBe(true);
  expect(upgraded).toContain(PERSONAL_SPACE_SCOPE);
  expect(upgraded).toContain(FORGE_STAR_SCOPES["org.tangled.feed.star"]);

  // Never map a foreign authority or narrower action set onto PERSONAL_SPACE_SCOPE.
  const foreignResult = additiveOAuthPermissionScope(`atproto ${issuedForeign}`, [FORGE_STAR_SCOPES["org.tangled.feed.star"]], { viewerDid }).split(/\s+/);
  expect(foreignResult).toContain(issuedForeign);
  expect(foreignResult).not.toContain(PERSONAL_SPACE_SCOPE);

  const readOnlyResult = additiveOAuthPermissionScope(`atproto ${issuedReadOnly}`, [FORGE_STAR_SCOPES["org.tangled.feed.star"]], { viewerDid }).split(/\s+/);
  expect(readOnlyResult).toContain(issuedReadOnly);
  expect(readOnlyResult).not.toContain(PERSONAL_SPACE_SCOPE);
});


test("star consent restores the declared Standard.site bundle only for complete grants", () => {
  const star = FORGE_STAR_SCOPES["org.tangled.feed.star"];
  const upgrade = (grant: string) => additiveOAuthPermissionScope("atproto " + grant, [star]);
  for (const grant of [
    "repo?collection=site.standard.graph.subscription&collection=site.standard.graph.recommend",
    "repo:site.standard.graph.subscription repo:site.standard.graph.recommend",
  ]) {
    expect(upgrade(grant)).toBe(`atproto include:site.standard.authSocial ${star}`);
  }
  expect(upgrade("repo:site.standard.graph.recommend")).not.toContain("include:");
  expect(upgrade("repo:site.standard.graph.subscription repo:site.standard.graph.recommend?action=create")).not.toContain("include:");
});
