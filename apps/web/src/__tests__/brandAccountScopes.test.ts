import { MIGRATION_SPACE_SCOPE } from "@/lib/spaceMigrationOAuthScopes";
import { hasDelegatedSpaceGrant } from "@/lib/brandAccounts/delegatedSpaceGrant";
import { PERSONAL_SPACE_SCOPE, SCHEDULE_SPACE_SCOPE } from "@/lib/personalSpaceClient";
import { expect, it } from "bun:test";
import { BRAND_ACCOUNT_OAUTH_SCOPES } from "@/lib/brandAccounts/brandAccountScopes";
import { AT_PROTO_OAUTH_SCOPES, BLUESKY_DRAFT_RPC_SCOPES } from "@/lib/atprotoOAuthScopes";
import { atprotoScopesForNetwork, resolveAtprotoNetwork } from "@/lib/atprotoNetwork";

it("uses the complete personal permission catalog for delegated OAuth", () => {
  expect(BRAND_ACCOUNT_OAUTH_SCOPES).toBe(AT_PROTO_OAUTH_SCOPES);
});

it("keeps brand private draft grants equal to Web and rewrites only their network audience", () => {
  const brand = BRAND_ACCOUNT_OAUTH_SCOPES.split(" ");
  expect(brand.filter(scope => scope.includes("app.bsky.draft"))).toEqual([...BLUESKY_DRAFT_RPC_SCOPES]);
  const network = resolveAtprotoNetwork("local", { publicAppView: "https://appview.local.example", appViewDid: "did:web:appview.local.example" });
  for (const scopes of [AT_PROTO_OAUTH_SCOPES, BRAND_ACCOUNT_OAUTH_SCOPES]) {
    const local = atprotoScopesForNetwork(scopes, network).split(" ").filter(scope => scope.includes("app.bsky.draft"));
    expect(local).toEqual(BLUESKY_DRAFT_RPC_SCOPES.map(scope => scope.replace("did:web:api.bsky.app%23", "did:web:appview.local.example%23")));
    expect(local).toHaveLength(4);
  }
});

it("accepts issued Space grants only when the delegate can manage its own space and write all scheduling collections", () => {
  const did = "did:plc:publisher";
  const requested = [PERSONAL_SPACE_SCOPE, SCHEDULE_SPACE_SCOPE, MIGRATION_SPACE_SCOPE].join(" ");
  expect(hasDelegatedSpaceGrant(requested, did)).toBe(true);
  expect(hasDelegatedSpaceGrant(PERSONAL_SPACE_SCOPE, did)).toBe(false);
  expect(hasDelegatedSpaceGrant([PERSONAL_SPACE_SCOPE, SCHEDULE_SPACE_SCOPE].join(" "), did)).toBe(false);
  expect(hasDelegatedSpaceGrant(requested.replace("&collection=com.thesocialwire.entryReadState", ""), did)).toBe(false);
  const resolved = requested.replaceAll("?", "?authority=did%3Aplc%3Apublisher&");
  expect(hasDelegatedSpaceGrant(resolved, did)).toBe(true);
  expect(hasDelegatedSpaceGrant(resolved, "did:plc:operator")).toBe(false);
  expect(hasDelegatedSpaceGrant(requested.replace("&collection=app.thesocialwire.scheduleRevision", ""), did)).toBe(false);
  expect(hasDelegatedSpaceGrant(requested + "&action=read", did)).toBe(false);
});
