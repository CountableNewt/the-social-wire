import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Sessions from "@/lib/brandAccounts/brandAccountSessions";
import * as Auth from "@/lib/auth";
import { useBrandAccounts, useBrandAccountSession } from "@/hooks/useBrandAccounts";

const restores: (() => void)[] = [];
let owner: string; let linked: string[];
beforeEach(() => {
  const flag = process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED; process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = "true"; restores.push(() => { if (flag === undefined) delete process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED; else process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = flag; });

  owner = "did:plc:owner"; linked = ["did:plc:brand", "did:plc:other"];
  const hint = spyOn(Auth, "getStoredOAuthDid").mockImplementation(() => owner); restores.push(() => hint.mockRestore());
  const list = spyOn(Sessions, "listBrandAccounts").mockImplementation(() => linked); restores.push(() => list.mockRestore());
});
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });
it("keeps linked OAuth in memory and rejects actor/unlink/primary owner changes before writes", async () => {
  const restore = spyOn(Sessions, "restoreBrandAccount").mockImplementation(async (_owner, brand) => ({ did: brand } as unknown as OAuthSession)); restores.push(() => restore.mockRestore());
  const { result, rerender } = renderHook(({ brand }) => useBrandAccountSession("did:plc:owner", brand), { initialProps: { brand: "did:plc:brand" } });
  await waitFor(() => expect(result.current.session?.did).toBe("did:plc:brand"));
  const oldGuard = result.current.assertCurrentActor;
  expect(() => oldGuard()).not.toThrow();
  rerender({ brand: "did:plc:other" }); expect(() => oldGuard()).toThrow("Changed"); expect(result.current.session).toBeUndefined();
  await waitFor(() => expect(result.current.session?.did).toBe("did:plc:other"));
  linked = []; expect(() => result.current.assertCurrentActor()).toThrow("Changed");
  linked = ["did:plc:other"]; owner = "did:plc:new-owner"; expect(() => result.current.assertCurrentActor()).toThrow("Changed");
});
it("discards a late restore from the previous brand and rejects old guards after unmount", async () => {
  let resolve!: (value: OAuthSession) => void;
  const restore = spyOn(Sessions, "restoreBrandAccount").mockImplementation(async (_owner, brand) => brand === "did:plc:brand" ? new Promise(done => { resolve = done; }) : { did: brand } as unknown as OAuthSession); restores.push(() => restore.mockRestore());
  const { result, rerender, unmount } = renderHook(({ brand }) => useBrandAccountSession("did:plc:owner", brand), { initialProps: { brand: "did:plc:brand" } });
  await waitFor(() => expect(resolve).toBeDefined()); rerender({ brand: "did:plc:other" });
  await waitFor(() => expect(result.current.session?.did).toBe("did:plc:other"));
  await act(async () => { resolve({ did: "did:plc:brand" } as unknown as OAuthSession); });
  expect(result.current.session?.did).toBe("did:plc:other"); const guard = result.current.assertCurrentActor; unmount(); expect(() => guard()).toThrow("Changed");
});
it("shows restore errors and retries without stale actor state", async () => {
  const restore = spyOn(Sessions, "restoreBrandAccount").mockRejectedValueOnce(new Error("Expired Authorization")).mockResolvedValue({ did: "did:plc:brand" } as unknown as OAuthSession); restores.push(() => restore.mockRestore());
  const { result } = renderHook(() => useBrandAccountSession("did:plc:owner", "did:plc:brand"));
  await waitFor(() => expect(result.current.error).toBe("Expired Authorization"));
  act(() => result.current.retry()); await waitFor(() => expect(result.current.session?.did).toBe("did:plc:brand")); expect(result.current.error).toBeUndefined();
});




it("default-off flag hides stored brands and performs no session restoration", async () => {
  delete process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED;
  const restore = spyOn(Sessions, "restoreBrandAccount"); restores.push(() => restore.mockRestore());
  const { result } = renderHook(() => ({ accounts: useBrandAccounts(owner), actor: useBrandAccountSession(owner, "did:plc:brand") }));
  await act(async () => {});
  expect(result.current.accounts).toEqual([]); expect(result.current.actor.session).toBeUndefined();
  expect(Sessions.listBrandAccounts).not.toHaveBeenCalled(); expect(restore).not.toHaveBeenCalled();
  expect(() => result.current.actor.assertCurrentActor()).toThrow();
});

it("turning off the brand flag invalidates captured acting-account guards", async () => {
  const restore = spyOn(Sessions, "restoreBrandAccount").mockResolvedValue({ did: "did:plc:brand" } as unknown as OAuthSession); restores.push(() => restore.mockRestore());
  const { result, rerender } = renderHook(() => useBrandAccountSession(owner, "did:plc:brand"));
  await waitFor(() => expect(result.current.session?.did).toBe("did:plc:brand"));
  const previousGuard = result.current.assertCurrentActor;
  process.env.NEXT_PUBLIC_BRAND_ACCOUNTS_ENABLED = "false";
  expect(() => previousGuard()).toThrow();
  rerender(); expect(result.current.session).toBeUndefined(); expect(() => result.current.assertCurrentActor()).toThrow();
});

it("reloads only the matching delegated DID after token updates and disposes the listener", async () => {
  const first = { did: "did:plc:brand" } as unknown as OAuthSession;
  const fresh = { did: "did:plc:brand" } as unknown as OAuthSession;
  let finish!: (value: OAuthSession) => void;
  const pending = new Promise<OAuthSession>(resolve => { finish = resolve; });
  const restore = spyOn(Sessions, "restoreBrandAccount").mockResolvedValueOnce(first).mockReturnValueOnce(pending);
  restores.push(() => restore.mockRestore());
  const { result, unmount } = renderHook(() => useBrandAccountSession(owner, "did:plc:brand"));
  await waitFor(() => expect(result.current.session).toBe(first));
  const oldGuard = result.current.assertCurrentActor;
  await act(async () => Auth.notifyOAuthSessionUpdated(owner));
  expect(restore).toHaveBeenCalledTimes(1);
  await act(async () => Auth.notifyOAuthSessionUpdated("did:plc:other"));
  expect(restore).toHaveBeenCalledTimes(1);
  act(() => Auth.notifyOAuthSessionUpdated("did:plc:brand"));
  expect(() => oldGuard()).toThrow("Changed");
  await waitFor(() => expect(restore).toHaveBeenCalledTimes(2));
  await act(async () => finish(fresh));
  await waitFor(() => expect(result.current.session).toBe(fresh));
  expect(owner).toBe("did:plc:owner");
  unmount();
  await act(async () => Auth.notifyOAuthSessionUpdated("did:plc:brand"));
  expect(restore).toHaveBeenCalledTimes(2);
});
