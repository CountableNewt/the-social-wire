import { afterEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import * as OAuth from "@/lib/auth";
import { useForegroundFeaturePermissions } from "@/hooks/useForegroundFeaturePermissions";
import { READER_OAUTH_SCOPES } from "@/lib/progressiveOAuthScopes";
const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });
function fixture(scope: string) {
  let granted = scope;
  const original = { did: "did:plc:reader", getTokenInfo: async () => ({ scope: granted }) } as unknown as OAuthSession;
  let current: OAuthSession | null = original;
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did: original.did }, getOAuthSession: () => current } as unknown as ReturnType<typeof Auth.useAuth>);
  const approve = spyOn(OAuth, "ensureFeatureScopes").mockResolvedValue(undefined);
  restores.push(() => auth.mockRestore(), () => approve.mockRestore());
  const hook = renderHook(() => useForegroundFeaturePermissions());
  return { ...hook, original, approve, grant: (value: string) => { granted = value; }, switchAccount: () => { current = { did: "did:plc:other" } as unknown as OAuthSession; } };
}
it("does not prompt from mount and accepts an actual operation grant without the rest of Posting", async () => {
  const f = fixture("atproto repo:app.bsky.feed.like?action=create");
  expect(f.approve).not.toHaveBeenCalled();
  expect(await f.result.current("posting", ["repo:app.bsky.feed.like?action=create"])).toBe(f.original);
  expect(f.approve).not.toHaveBeenCalled();
});
it("requests missing recommendation approval only on the foreground action and never treats a redirect as a grant", async () => {
  const f = fixture(READER_OAUTH_SCOPES);
  await expect(f.result.current("posting", ["repo:site.standard.graph.recommend?action=create"])).rejects.toThrow();
  expect(f.approve).toHaveBeenCalledWith(f.original, "posting");
});
it("accepts a granted upgrade and refuses account handoff before a write", async () => {
  const f = fixture(READER_OAUTH_SCOPES);
  f.approve.mockImplementation(async () => { f.grant(READER_OAUTH_SCOPES + " repo:link.latr.bookmarks.metadata?action=update"); });
  expect(await f.result.current("readLater", ["repo:link.latr.bookmarks.metadata?action=update"])).toBe(f.original);
  f.approve.mockImplementation(async () => { f.switchAccount(); });
  await expect(f.result.current("posting", ["repo:app.bsky.feed.like?action=create"])).rejects.toThrow(/Account Changed/);
});
it("allows a delegated actor's narrow grant without upgrading the owner and offers relinking when missing", async () => {
  const f = fixture(READER_OAUTH_SCOPES);
  const brand = { did: "did:plc:brand", getTokenInfo: async () => ({ scope: "atproto repo:app.bsky.feed.post?action=create" }) } as unknown as OAuthSession;
  expect(await f.result.current("posting", ["repo:app.bsky.feed.post?action=create"], brand)).toBe(brand);
  await expect(f.result.current("posting", ["repo:app.bsky.feed.post?action=delete"], brand)).rejects.toThrow(/Relink This Delegated Account/);
  expect(f.approve).not.toHaveBeenCalled();
});
it("approval cancellation preserves the reader session", async () => {
  const f = fixture(READER_OAUTH_SCOPES);
  f.approve.mockRejectedValue(new DOMException("Cancelled", "AbortError"));
  await act(async () => { await expect(f.result.current("readLater", ["repo:link.latr.bookmarks.metadata?action=create"])).rejects.toThrow("Cancelled"); });
  expect(await f.result.current("reader", ["atproto"])).toBe(f.original);
});
