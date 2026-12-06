import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { cleanup, renderHook } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import { useForegroundFeaturePermissions } from "@/hooks/useForegroundFeaturePermissions";
import { notifyOAuthSessionUpdated, trackOAuthSession } from "@/lib/oauthSessionUpdates";

const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });
function fixture() {
  const getTokenInfo = mock(async () => { throw new Error("Must not inspect OAuth grants"); });
  const original = { did: "did:plc:foreground", getTokenInfo } as unknown as OAuthSession;
  let current: OAuthSession | null = original;
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did: original.did }, getOAuthSession: () => current } as ReturnType<typeof Auth.useAuth>);
  restores.push(() => auth.mockRestore());
  return { ...renderHook(() => useForegroundFeaturePermissions()), original, getTokenInfo, switchAccount: () => { current = { did: "did:plc:other" } as unknown as OAuthSession; } };
}
it("returns the authenticated actor without inspecting feature grants", async () => {
  const f = fixture();
  expect(await f.result.current("posting", ["repo:app.bsky.feed.post?action=create"])).toBe(f.original);
  expect(await f.result.current("posting", ["blob:application/x-unsupported"])).toBe(f.original);
  expect(f.getTokenInfo).not.toHaveBeenCalled();
});
it("leaves denied writes to the PDS and never retries a mutation", async () => {
  const f = fixture();
  const write = mock(async () => new Response(null, { status: 403 }));
  const actor = await f.result.current("posting", ["repo:app.bsky.feed.post?action=delete"]);
  expect(actor).toBe(f.original);
  expect((await write()).status).toBe(403);
  expect(write).toHaveBeenCalledTimes(1);
});
it("retains the primary account identity fence", async () => {
  const f = fixture(); f.switchAccount();
  await expect(f.result.current("posting", [])).rejects.toThrow("Sign In To Continue");
});
it("accepts a delegated actor without upgrading or reading either account's grants", async () => {
  const f = fixture();
  const inspect = mock(async () => { throw new Error("Must not inspect delegated grant"); });
  const brand = { did: "did:plc:brand", getTokenInfo: inspect } as unknown as OAuthSession;
  expect(await f.result.current("posting", ["repo:app.bsky.feed.post?action=delete"], brand)).toBe(brand);
  expect(inspect).not.toHaveBeenCalled(); expect(f.getTokenInfo).not.toHaveBeenCalled();
});
it("rejects a replaced same-DID actor or stale key revision", async () => {
  const f = fixture();
  await expect(f.result.current("posting", [], { did: f.original.did } as unknown as OAuthSession)).rejects.toThrow("Account Changed");
  trackOAuthSession(f.original); notifyOAuthSessionUpdated(f.original.did);
  await expect(f.result.current("posting", [])).rejects.toMatchObject({ name: "AbortError" });
});
