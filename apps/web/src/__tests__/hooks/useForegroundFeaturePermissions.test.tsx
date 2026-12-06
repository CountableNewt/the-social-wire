import { afterEach, expect, it, spyOn } from "bun:test";
import { cleanup, renderHook } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import { onOAuthScopeRecovery, SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import { useForegroundFeaturePermissions } from "@/hooks/useForegroundFeaturePermissions";
import { READER_OAUTH_SCOPES } from "@/lib/progressiveOAuthScopes";
const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });
function fixture(scope: string) {
  let granted = scope;
  const original = { did: "did:plc:reader", getTokenInfo: async () => ({ scope: granted }) } as unknown as OAuthSession;
  let current: OAuthSession | null = original;
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did: original.did }, getOAuthSession: () => current } as unknown as ReturnType<typeof Auth.useAuth>);
  const events: string[] = [];
  const remove = onOAuthScopeRecovery(did => events.push(did));
  restores.push(() => auth.mockRestore(), remove);
  const hook = renderHook(() => useForegroundFeaturePermissions());
  return { ...hook, original, events, grant: (value: string) => { granted = value; }, switchAccount: () => { current = { did: "did:plc:other" } as unknown as OAuthSession; } };
}
it("does not prompt from mount and accepts an actual operation grant without the rest of Posting", async () => {
  const f = fixture("atproto repo:app.bsky.feed.like?action=create");
  expect(f.events).toEqual([]);
  expect(await f.result.current("posting", ["repo:app.bsky.feed.like?action=create"])).toBe(f.original);
  expect(f.events).toEqual([]);
});
it("notifies central admission without redirecting or authorizing a missing grant", async () => {
  const f = fixture(READER_OAUTH_SCOPES);
  await expect(f.result.current("posting", ["repo:site.standard.graph.recommend?action=create"])).rejects.toThrow();
  expect(f.events).toEqual([f.original.did]);
});
it("rejects account handoff during operation permission checks", async () => {
  const f = fixture(READER_OAUTH_SCOPES);
  Object.assign(f.original, { getTokenInfo: async () => { f.switchAccount(); return { scope: READER_OAUTH_SCOPES }; } });
  await expect(f.result.current("posting", ["repo:app.bsky.feed.like?action=create"])).rejects.toThrow(/Account Changed/);
  expect(f.events).toEqual([]);
});
it("allows a delegated actor's narrow grant without upgrading the owner and offers relinking when missing", async () => {
  const f = fixture(READER_OAUTH_SCOPES);
  const brand = { did: "did:plc:brand", getTokenInfo: async () => ({ scope: "atproto repo:app.bsky.feed.post?action=create" }) } as unknown as OAuthSession;
  expect(await f.result.current("posting", ["repo:app.bsky.feed.post?action=create"], brand)).toBe(brand);
  await expect(f.result.current("posting", ["repo:app.bsky.feed.post?action=delete"], brand)).rejects.toThrow(/Relink This Delegated Account/);
  expect(f.events).toEqual([]);
});
it("fully granted accounts reject unsupported operations without consent", async () => {
  const f = fixture(AT_PROTO_OAUTH_SCOPES);
  await expect(f.result.current("posting", ["blob:application/x-unsupported"])).rejects.toThrow(SCOPE_RECOVERY_MESSAGE);
  expect(f.events).toEqual([]);
  expect(await f.result.current("reader", ["atproto"])).toBe(f.original);
});
