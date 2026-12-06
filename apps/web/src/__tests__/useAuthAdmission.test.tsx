import { useEffect } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import * as Auth from "@/lib/auth";
import { notifyOAuthSessionUpdated, trackOAuthSession } from "@/lib/oauthSessionUpdates";

let latest: ReturnType<typeof useAuth>;
let update: (did: string) => void;
let restored: OAuthSession;
let storedDid: string | null;
function sdkSession(did = "did:plc:sdk-viewer"): OAuthSession {
  return { did, getTokenInfo: mock(async () => ({ scope: "atproto" })), fetchHandler: async () => new Response("ok") } as unknown as OAuthSession;
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
function Editor() {
  const auth = useAuth(); useEffect(() => { latest = auth; }, [auth]);
  return <div><span>{auth.session?.did ?? "signed-out"}</span><input aria-label="Pending Text" defaultValue="" /></div>;
}
async function ready() { const view = render(<AuthProvider><Editor /></AuthProvider>); await screen.findByText(restored.did); return view; }
beforeEach(() => {
  window.history.replaceState(null, "", "/read"); restored = sdkSession(); storedDid = restored.did;
  spyOn(Auth, "getStoredOAuthDid").mockImplementation(() => storedDid);
  spyOn(Auth, "pathnameIsOAuthCallbackRoute").mockReturnValue(false);
  spyOn(Auth, "localLoopbackCanonicalHref").mockReturnValue(null);
  spyOn(Auth, "getSession").mockImplementation(async () => restored);
  spyOn(Auth, "onOAuthSessionUpdated").mockImplementation(listener => { update = listener; return () => {}; });
  spyOn(Auth, "restoreUpdatedOAuthSession").mockImplementation(async () => restored);
  spyOn(Auth, "signIn").mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); mock.restore(); window.history.replaceState(null, "", "/"); });

test("trusts the SDK session without checking its permission catalog", async () => {
  await ready(); expect(latest.getOAuthSession()).toBe(restored); expect(restored.getTokenInfo).not.toHaveBeenCalled();
  expect(Auth.signIn).not.toHaveBeenCalled(); expect(screen.queryByRole("button", { name: "Sign In Again" })).toBeNull();
});
test("accepts SDK callback sessions without a local routing hint", async () => {
  storedDid = null; spyOn(Auth, "pathnameIsOAuthCallbackRoute").mockReturnValue(true);
  render(<AuthProvider><Editor /></AuthProvider>); await act(async () => latest.applyOAuthSession(restored));
  expect(latest.getOAuthSession()).toBe(restored); expect(latest.session?.did).toBe(restored.did);
  expect(restored.getTokenInfo).not.toHaveBeenCalled(); expect(Auth.signIn).not.toHaveBeenCalled();
});
test("anonymous content renders without SDK restoration or automatic OAuth", async () => {
  storedDid = null; render(<AuthProvider><Editor /></AuthProvider>);
  expect(screen.getByLabelText("Pending Text")).toBeTruthy(); expect(latest.isLoading).toBe(false);
  await act(async () => { expect(await latest.reconcileOAuthSession()).toBe(false); });
  expect(Auth.getSession).not.toHaveBeenCalled(); expect(Auth.signIn).not.toHaveBeenCalled();
});
test("transient reconciliation preserves the SDK handle and unsent editor", async () => {
  await ready(); const input = screen.getByLabelText("Pending Text") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Unsent edits survive" } });
  spyOn(Auth, "getSession").mockRejectedValueOnce(new Error("offline"));
  await act(async () => { expect(await latest.reconcileOAuthSession()).toBe(false); });
  expect(latest.getOAuthSession()).toBe(restored); expect(latest.session?.did).toBe(restored.did);
  expect(screen.getByLabelText("Pending Text")).toBe(input); expect(input.value).toBe("Unsent edits survive"); expect(Auth.signIn).not.toHaveBeenCalled();
});
test("an absent SDK session clears the viewer and private editor", async () => {
  await ready(); const input = screen.getByLabelText("Pending Text"); spyOn(Auth, "getSession").mockResolvedValueOnce(null);
  await act(async () => { expect(await latest.reconcileOAuthSession()).toBe(false); });
  expect(latest.session).toBeNull(); expect(latest.getOAuthSession()).toBeNull(); expect(screen.getByLabelText("Pending Text")).not.toBe(input);
});
test("failed update restoration keeps the editor and handle until a later SDK update", async () => {
  await ready(); const old = restored, input = screen.getByLabelText("Pending Text") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Keep this editor" } }); const pending = deferred<OAuthSession>();
  spyOn(Auth, "restoreUpdatedOAuthSession").mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(pending.promise);
  await act(async () => update(old.did)); expect(latest.getOAuthSession()).toBe(old);
  await act(async () => update(old.did)); expect(latest.getOAuthSession()).toBe(old);
  const fresh = sdkSession(old.did); await act(async () => pending.resolve(fresh));
  expect(latest.getOAuthSession()).toBe(fresh); expect(screen.getByLabelText("Pending Text")).toBe(input);
  expect(input.value).toBe("Keep this editor"); expect(Auth.signIn).not.toHaveBeenCalled();
});
test("late SDK restoration cannot replace a newer authenticated account", async () => {
  await ready(); const original = screen.getByLabelText("Pending Text"), pending = deferred<OAuthSession>();
  spyOn(Auth, "getSession").mockReturnValueOnce(pending.promise); let reconciling!: Promise<boolean>;
  await act(async () => { reconciling = latest.reconcileOAuthSession(); });
  const next = sdkSession("did:plc:second-account"); await act(async () => latest.applyOAuthSession(next));
  await act(async () => pending.resolve(restored)); expect(await reconciling).toBe(false);
  expect(latest.getOAuthSession()).toBe(next); expect(screen.getByLabelText("Pending Text")).not.toBe(original);
});
test("unmount fences an unfinished SDK restore", async () => {
  const pending = deferred<OAuthSession>(); spyOn(Auth, "getSession").mockReturnValue(pending.promise); const originalFetch = restored.fetchHandler;
  const view = render(<AuthProvider><Editor /></AuthProvider>); await waitFor(() => expect(Auth.getSession).toHaveBeenCalled()); view.unmount();
  await act(async () => pending.resolve(restored)); expect(restored.fetchHandler).toBe(originalFetch); expect(Auth.signIn).not.toHaveBeenCalled();
});
test("failed explicit sign-in retains the prior SDK account and editor", async () => {
  await ready(); const input = screen.getByLabelText("Pending Text") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Keep this local text" } }); spyOn(Auth, "signIn").mockRejectedValueOnce(new Error("offline"));
  await act(async () => { await expect(latest.signIn("other.example")).rejects.toThrow("offline"); });
  expect(latest.getOAuthSession()).toBe(restored); expect(screen.getByLabelText("Pending Text")).toBe(input); expect(input.value).toBe("Keep this local text");
});
test("explicit logout revokes the active SDK identity rather than an unrelated hint", async () => {
  await ready(); storedDid = "did:plc:another-hint"; const signOut = spyOn(Auth, "signOut").mockResolvedValue(undefined);
  await act(async () => latest.signOut()); expect(signOut).toHaveBeenCalledWith(restored.did);
  expect(latest.session).toBeNull(); expect(latest.getOAuthSession()).toBeNull();
});
test("server markup hydrates before SDK restore without a permission admission gate", async () => {
  storedDid = null; const html = renderToString(<AuthProvider><Editor /></AuthProvider>); storedDid = restored.did;
  const pending = deferred<OAuthSession>(); spyOn(Auth, "getSession").mockReturnValue(pending.promise);
  const container = document.createElement("div"); container.innerHTML = html; document.body.append(container);
  const errors: unknown[] = []; let root: ReturnType<typeof hydrateRoot> | undefined;
  try {
    await act(async () => { root = hydrateRoot(container, <AuthProvider><Editor /></AuthProvider>, { onRecoverableError: error => errors.push(error) }); });
    expect(errors).toEqual([]); expect(container.querySelector("input")).toBeTruthy(); expect(latest.session).toBeNull();
    await act(async () => pending.resolve(restored)); expect(latest.getOAuthSession()).toBe(restored); expect(errors).toEqual([]);
    expect(restored.getTokenInfo).not.toHaveBeenCalled();
  } finally { await act(async () => root?.unmount()); container.remove(); }
});

test("a retired SDK handle stays fenced without leaving initial restoration spinning", async () => {
  trackOAuthSession(restored);
  notifyOAuthSessionUpdated(restored.did);
  render(<AuthProvider><Editor /></AuthProvider>);
  await waitFor(() => expect(latest.isLoading).toBe(false));
  expect(latest.session).toBeNull(); expect(latest.getOAuthSession()).toBeNull();
  expect(Auth.signIn).not.toHaveBeenCalled();
});

test("an updated handle for another SDK identity cannot replace the active viewer", async () => {
  await ready(); const original = restored;
  spyOn(Auth, "restoreUpdatedOAuthSession").mockResolvedValueOnce(sdkSession("did:plc:unrelated-account"));
  await act(async () => update(original.did));
  expect(latest.getOAuthSession()).toBe(original); expect(latest.session?.did).toBe(original.did);
});
