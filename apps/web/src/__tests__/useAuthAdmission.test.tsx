import { useEffect } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import * as Auth from "@/lib/auth";
import { notifyOAuthSessionUpdated } from "@/lib/oauthSessionUpdates";
import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";

let latest: ReturnType<typeof useAuth>;
let update: (did: string) => void;
let restored: OAuthSession;
let storedDid: string | null;
let full: ReturnType<typeof spyOn<typeof Auth, "hasCompleteOAuthSessionScopes">>;
let complete: ReturnType<typeof spyOn<typeof Auth, "completeOAuthSignIn">>;
function session(did = "did:plc:admission"): OAuthSession {
  return { did, getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }), fetchHandler: async () => new Response("ok") } as unknown as OAuthSession;
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
function Editor() {
  const auth = useAuth();
  useEffect(() => { latest = auth; }, [auth]);
  return <div><span>{auth.session?.did ?? "signed-out"}</span><input aria-label="Pending Text" defaultValue="" /></div>;
}
async function ready() {
  const view = render(<AuthProvider><Editor /></AuthProvider>);
  await screen.findByText(restored.did);
  return view;
}
beforeEach(() => {
  window.history.replaceState(null, "", "/read");
  restored = session();
  storedDid = restored.did;
  spyOn(Auth, "getStoredOAuthDid").mockImplementation(() => storedDid);
  spyOn(Auth, "pathnameIsOAuthCallbackRoute").mockReturnValue(false);
  spyOn(Auth, "localLoopbackCanonicalHref").mockReturnValue(null);
  spyOn(Auth, "getSession").mockImplementation(async () => restored);
  spyOn(Auth, "onOAuthSessionUpdated").mockImplementation(listener => { update = listener; return () => {}; });
  spyOn(Auth, "restoreUpdatedOAuthSession").mockImplementation(async () => restored);
  full = spyOn(Auth, "hasCompleteOAuthSessionScopes").mockResolvedValue(true);
  complete = spyOn(Auth, "completeOAuthSignIn").mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); mock.restore(); window.history.replaceState(null, "", "/"); });

test("validates full restored scope before mounting signed-in queries", async () => {
  const checked = deferred<boolean>(); full.mockReturnValue(checked.promise);
  render(<AuthProvider><Editor /></AuthProvider>);
  expect(screen.queryByLabelText("Pending Text")).toBeNull();
  await act(async () => checked.resolve(true));
  await screen.findByText(restored.did);
  expect(latest.getOAuthSession()).toBe(restored);
  expect(complete).not.toHaveBeenCalled();
});

test("limited initial sign-in redirects once and incomplete return requires explicit retry", async () => {
  full.mockResolvedValue(false);
  const view = render(<AuthProvider><Editor /></AuthProvider>);
  await screen.findByRole("button", { name: "Sign In Again" });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText("Pending Text")).toBeNull();
  expect(screen.queryByText("Allow Account Permissions")).toBeNull();
  view.rerender(<AuthProvider><Editor /></AuthProvider>);
  await act(async () => {});
  expect(complete).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Sign In Again" }));
  await waitFor(() => expect(complete).toHaveBeenCalledTimes(2));
  expect(complete.mock.calls[1]?.[1]).toEqual({ retry: true });
});

test("capability failure offers retry without starting OAuth or exposing provider errors", async () => {
  full.mockRejectedValue(new Error("private provider diagnostic"));
  render(<AuthProvider><Editor /></AuthProvider>);
  await screen.findByRole("button", { name: "Sign In Again" });
  expect(complete).not.toHaveBeenCalled();
  expect(screen.queryByText("private provider diagnostic")).toBeNull();
  expect(screen.queryByLabelText("Pending Text")).toBeNull();
});

test("runtime incomplete grants keep unsent editor text and block requests without redirecting", async () => {
  await ready();
  const input = screen.getByLabelText("Pending Text") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Unsent text survives" } });
  const checked = deferred<boolean>(); full.mockReturnValue(checked.promise);
  await act(async () => update(restored.did));
  expect(screen.getByLabelText("Pending Text")).toBe(input);
  expect(latest.getOAuthSession()).toBeNull();
  expect(latest.isLoading).toBe(false);
  await act(async () => checked.resolve(false));
  await screen.findByRole("button", { name: "Sign In Again" });
  expect(input.value).toBe("Unsent text survives");
  expect(complete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Sign In Again" }));
  await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
  expect(complete.mock.calls[0]?.[1]).toEqual({ retry: true });
  expect(screen.getByLabelText("Pending Text")).toBe(input);
});

test("full replacement resumes requests without remounting the editor", async () => {
  await ready(); const input = screen.getByLabelText("Pending Text"); restored = session();
  await act(async () => update(restored.did));
  await waitFor(() => expect(latest.getOAuthSession()).toBe(restored));
  expect(screen.getByLabelText("Pending Text")).toBe(input);
  expect(complete).not.toHaveBeenCalled();
});

test("reconcile failure preserves the editor and stored account hint", async () => {
  await ready(); const input = screen.getByLabelText("Pending Text");
  const clear = spyOn(Auth, "clearStoredOAuthSessionHint");
  spyOn(Auth, "getSession").mockRejectedValueOnce(new Error("offline"));
  await act(async () => { expect(await latest.reconcileOAuthSession()).toBe(false); });
  expect(screen.getByLabelText("Pending Text")).toBe(input);
  expect(latest.session?.did).toBe(restored.did);
  expect(latest.getOAuthSession()).toBeNull();
  expect(clear).not.toHaveBeenCalled(); expect(complete).not.toHaveBeenCalled();
});

test("account switch fences stale admission and never reuses the prior editor", async () => {
  await ready(); const old = screen.getByLabelText("Pending Text");
  const first = session("did:plc:first"), second = session("did:plc:second"), checked = deferred<boolean>();
  full.mockImplementation(async oauth => oauth === first ? checked.promise : true);
  storedDid = first.did;
  await act(async () => latest.applyOAuthSession(first));
  expect(screen.queryByLabelText("Pending Text")).toBeNull();
  storedDid = second.did;
  await act(async () => latest.applyOAuthSession(second)); await screen.findByText(second.did);
  expect(screen.getByLabelText("Pending Text")).not.toBe(old);
  await act(async () => checked.resolve(true));
  expect(latest.session?.did).toBe(second.did); expect(latest.getOAuthSession()).toBe(second);
});

test("unmount fences pending admission before automatic sign-in", async () => {
  const checked = deferred<boolean>(); full.mockReturnValue(checked.promise);
  const view = render(<AuthProvider><Editor /></AuthProvider>);
  await waitFor(() => expect(full).toHaveBeenCalled()); view.unmount();
  await act(async () => checked.resolve(false)); expect(complete).not.toHaveBeenCalled();
});

test("callback route renders without waiting for session restoration", () => {
  spyOn(Auth, "pathnameIsOAuthCallbackRoute").mockReturnValue(true);
  render(<AuthProvider><p>Completing OAuth Callback</p></AuthProvider>);
  expect(screen.getByText("Completing OAuth Callback")).toBeTruthy(); expect(Auth.getSession).not.toHaveBeenCalled();
});

test("login error routes never automatically restart a limited sign-in", async () => {
  window.history.replaceState(null, "", "/login?error=callback_failed");
  full.mockResolvedValue(false);
  render(<AuthProvider><Editor /></AuthProvider>);
  await waitFor(() => expect(full).toHaveBeenCalled());
  expect(screen.getByText("signed-out")).toBeTruthy();
  expect(complete).not.toHaveBeenCalled();
  expect(screen.queryByText(restored.did)).toBeNull();
});

test("stored-account changes during readiness never expose or redirect a stale session", async () => {
  const checked = deferred<boolean>(); full.mockReturnValue(checked.promise);
  render(<AuthProvider><Editor /></AuthProvider>);
  await waitFor(() => expect(full).toHaveBeenCalled());
  storedDid = "did:plc:other-tab";
  await act(async () => checked.resolve(true));
  await screen.findByRole("button", { name: "Sign In Again" });
  expect(screen.queryByLabelText("Pending Text")).toBeNull();
  expect(complete).not.toHaveBeenCalled();
});

test("failed manual sign-in restores the prior admitted handle and unsent editor", async () => {
  await ready(); const input = screen.getByLabelText("Pending Text") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Keep my edit" } });
  spyOn(Auth, "signIn").mockRejectedValueOnce(new Error("offline"));
  await act(async () => { await expect(latest.signIn("new.example")).rejects.toThrow("offline"); });
  expect(latest.getOAuthSession()).toBe(restored);
  expect(screen.getByLabelText("Pending Text")).toBe(input);
  expect(input.value).toBe("Keep my edit");
  expect(complete).not.toHaveBeenCalled();
});

test("an SDK revision changing during readiness cannot reactivate the old handle", async () => {
  await ready(); const input = screen.getByLabelText("Pending Text");
  const checked = deferred<boolean>(); full.mockReturnValue(checked.promise);
  await act(async () => latest.applyOAuthSession(restored));
  notifyOAuthSessionUpdated(restored.did);
  await act(async () => checked.resolve(true));
  await screen.findByRole("button", { name: "Sign In Again" });
  expect(screen.getByLabelText("Pending Text")).toBe(input);
  expect(latest.getOAuthSession()).toBeNull();
  expect(complete).not.toHaveBeenCalled();
});

test("anonymous public content renders immediately without restoring or starting OAuth", async () => {
  storedDid = null;
  render(<AuthProvider><Editor /></AuthProvider>);
  expect(screen.getByLabelText("Pending Text")).toBeTruthy();
  expect(screen.getByText("signed-out")).toBeTruthy();
  expect(screen.queryByText("Completing Sign-In…")).toBeNull();
  expect(latest.isLoading).toBe(false);
  expect(Auth.getSession).not.toHaveBeenCalled();
  expect(full).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
  await act(async () => { expect(await latest.reconcileOAuthSession()).toBe(false); });
  expect(Auth.getSession).not.toHaveBeenCalled();
  expect(latest.getOAuthSession()).toBeNull();
});

test("stored browser accounts hydrate the anonymous server tree before strict admission", async () => {
  storedDid = null;
  const html = renderToString(<AuthProvider><Editor /></AuthProvider>);
  storedDid = restored.did;
  const checked = deferred<boolean>(); full.mockReturnValue(checked.promise);
  const container = document.createElement("div");
  container.innerHTML = html; document.body.append(container);
  const errors: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot> | undefined;
  try {
    await act(async () => { root = hydrateRoot(container, <AuthProvider><Editor /></AuthProvider>, { onRecoverableError: error => errors.push(error) }); });
    expect(errors).toEqual([]);
    expect(container.querySelector("input")).toBeNull();
    expect(latest.getOAuthSession()).toBeNull();
    await act(async () => checked.resolve(true));
    await waitFor(() => expect(latest.getOAuthSession()).toBe(restored));
    expect(container.textContent).toContain(restored.did);
    expect(errors).toEqual([]);
  } finally {
    await act(async () => root?.unmount()); container.remove();
  }
});
