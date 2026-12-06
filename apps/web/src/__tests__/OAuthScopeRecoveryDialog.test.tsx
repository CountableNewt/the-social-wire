import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import { afterAll, afterEach, beforeAll, expect, it, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/lib/auth";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { OAuthScopeRecoveryDialog } from "@/components/Auth/OAuthScopeRecoveryDialog";
import { PermissionApprovalError, PERMISSION_APPROVAL_MESSAGES } from "@/lib/permissionApprovalError";

const keys = ["DOMRect", "Element", "HTMLElement", "Node", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const;
const originals = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
beforeAll(() => {
  const values = { DOMRect: window.DOMRect, Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node, getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0), cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id) };
  for (const key of keys) Object.defineProperty(globalThis, key, {configurable:true,writable:true,value:values[key]});
});
afterAll(() => { for (const key of keys) { const original = originals.get(key); if (original) Object.defineProperty(globalThis,key,original); else Reflect.deleteProperty(globalThis,key); } });
afterEach(cleanup);

it("offers an accessible dismissible login prompt without starting OAuth on open", async () => {
  let starts = 0;
  let closed = false;
  render(<><input aria-label="Draft" defaultValue="Unpublished text" /><OAuthScopeRecoveryDialog open onOpenChange={open => {closed = !open;}} onSignIn={async () => {starts++;}} /></>);
  expect(screen.getByRole("dialog",{name:"Allow Account Permissions"})).toBeTruthy();
  expect(starts).toBe(0);
  fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
  await waitFor(() => expect(closed).toBe(true));
  expect((screen.getByLabelText("Draft") as HTMLInputElement).value).toBe("Unpublished text");
  expect(starts).toBe(0);
});
it("requires an explicit tap and never exposes authorization failure details", async () => {
  let starts = 0;
  render(<OAuthScopeRecoveryDialog open onOpenChange={() => {}} onSignIn={async () => { starts++; throw new Error('Missing required scope credentials-secret'); }} />);
  fireEvent.click(screen.getByRole("button",{name:"Allow Account Permissions"}));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Couldn’t Open Permission Approval. Please Try Again."));
  expect(starts).toBe(1);
  expect(screen.queryByText(/credentials-secret/)).toBeNull();
  expect((screen.getByRole("button",{name:"Allow Account Permissions"}) as HTMLButtonElement).disabled).toBe(false);
});

it("shows a fixed, actionable approval category without rendering the underlying provider cause", async () => {
  render(<OAuthScopeRecoveryDialog open onOpenChange={() => {}} onSignIn={async () => {
    throw new PermissionApprovalError("legacy_grant_unsupported", { cause: new Error("credentials-secret") });
  }} />);
  fireEvent.click(screen.getByRole("button", { name: "Allow Account Permissions" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(PERMISSION_APPROVAL_MESSAGES.legacy_grant_unsupported));
  expect(screen.queryByText(/credentials-secret/)).toBeNull();
  expect((screen.getByRole("button", { name: "Allow Account Permissions" }) as HTMLButtonElement).disabled).toBe(false);
});

it("keeps account and action state mounted when the shared provider prompts for a missing scope", async () => {
  const priorEnv = process.env.NEXT_PUBLIC_APP_ENV;
  process.env.NEXT_PUBLIC_APP_ENV = "prod";
  const callback = spyOn(Auth, "pathnameIsOAuthCallbackRoute").mockReturnValue(true);
  let apply: ReturnType<typeof useAuth>["applyOAuthSession"] | undefined;
  let current: OAuthSession | null = null;
  function Probe() {
    const auth = useAuth();
    apply = auth.applyOAuthSession;
    current = auth.getOAuthSession();
    return <><p>{auth.session?.did}</p><input aria-label="Pending Selection" defaultValue="Football" /></>;
  }
  try {
    render(<AuthProvider><Probe /></AuthProvider>);
    await act(async () => apply?.({ getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }),did:"did:plc:scope-test",fetchHandler:async () => { throw new Error('Missing required scope "repo:app.thesocialwire.sports.selection?action=create"'); }} as unknown as OAuthSession));
    await act(async () => { try { await current!.fetchHandler("/xrpc/write"); } catch { /* The owning action retains its ordinary rollback path. */ } });
    expect(screen.getByRole("dialog", {name:"Allow Account Permissions"})).toBeTruthy();
    expect(screen.getByText("did:plc:scope-test")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", {name:"Cancel"}));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((screen.getByLabelText("Pending Selection") as HTMLInputElement).value).toBe("Football");
    expect(screen.getByText("did:plc:scope-test")).toBeTruthy();
  } finally {
    callback.mockRestore();
    if (priorEnv === undefined) delete process.env.NEXT_PUBLIC_APP_ENV; else process.env.NEXT_PUBLIC_APP_ENV = priorEnv;
  }
});
