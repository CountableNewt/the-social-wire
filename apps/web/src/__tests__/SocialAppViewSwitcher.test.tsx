import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import {
  appViewAuthorizedForScopes,
  BLACKSKY_APPVIEW,
  BLUESKY_APPVIEW,
  getSelectedAppView,
  parseCustomAppViewInput,
  resetSelectedAppView,
  setSelectedAppView,
} from "@/lib/appViewSelection";
import { getAtprotoNetwork, isIsolatedAtprotoNetwork } from "@/lib/atprotoNetwork";
import { AT_PROTO_OAUTH_SCOPES, LEGACY_APPVIEW_BOUND_RPC_SCOPES } from "@/lib/atprotoOAuthScopes";
import { createAuthenticatedAppViewAgent } from "@/lib/blueskySocialClient";
import { Toaster } from "@/components/shared/Toaster";
import { SocialAppViewSwitcher } from "@/components/Social/SocialAppViewSwitcher";

const browserGlobals = [
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "getComputedStyle",
  "HTMLElement",
  "Element",
  "Node",
  "MutationObserver",
] as const;
const originalBrowserGlobals = browserGlobals.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
);

beforeAll(() => {
  const values = {
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0),
    cancelAnimationFrame: clearTimeout,
    getComputedStyle: window.getComputedStyle.bind(window),
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    MutationObserver: window.MutationObserver,
  };
  for (const name of browserGlobals) {
    Object.defineProperty(globalThis, name, { configurable: true, value: values[name] });
  }
});

afterAll(() => {
  for (const [name, descriptor] of originalBrowserGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

beforeEach(() => {
  resetSelectedAppView();
});

afterEach(() => {
  cleanup();
  resetSelectedAppView();
  mock.restore();
});

describe("appViewSelection and network routing", () => {
  it("parses domains, HTTPS URLs, and did:web / did:plc inputs safely", () => {
    expect(parseCustomAppViewInput("api.blacksky.community")).toEqual(BLACKSKY_APPVIEW);
    expect(parseCustomAppViewInput("https://public.api.bsky.app")).toEqual(BLUESKY_APPVIEW);
    expect(parseCustomAppViewInput("did:web:appview.example.org")).toEqual({
      id: "custom",
      label: "appview.example.org",
      appViewDid: "did:web:appview.example.org",
      publicAppView: "https://appview.example.org",
    });
    expect(parseCustomAppViewInput({
      appViewDid: "did:plc:abcdefghijklmnopqrstuvwx",
      publicAppView: "https://plc-appview.example",
      label: "PLC AppView",
    })).toEqual({
      id: "custom",
      label: "PLC AppView",
      appViewDid: "did:plc:abcdefghijklmnopqrstuvwx",
      publicAppView: "https://plc-appview.example",
    });
    expect(() => parseCustomAppViewInput("http://insecure.example")).toThrow();
    expect(() => parseCustomAppViewInput("https://api.example.com/path")).toThrow();
    expect(() => parseCustomAppViewInput("did:plc:abcdefghijklmnopqrstuvwx")).toThrow();
  });

  it("routes authenticated and public AppView calls to Blacksky without treating it as an isolated sandbox", async () => {
    setSelectedAppView(BLACKSKY_APPVIEW);
    const network = getAtprotoNetwork();
    expect(network.appViewDid).toBe(BLACKSKY_APPVIEW.appViewDid);
    expect(network.publicAppView).toBe(BLACKSKY_APPVIEW.publicAppView);
    expect(isIsolatedAtprotoNetwork(network)).toBe(false);

    const headersSeen: string[] = [];
    const session = {
      did: "did:plc:viewer0000000000000000",
      fetchHandler: async (_path: string, init?: RequestInit) => {
        headersSeen.push(new Headers(init?.headers).get("atproto-proxy") ?? "");
        return Response.json({ did: "did:plc:viewer0000000000000000", handle: "viewer.test" });
      },
    } as unknown as OAuthSession;

    const socialAgent = createAuthenticatedAppViewAgent(session);
    await socialAgent.app.bsky.actor.getProfile({ actor: "viewer.test" });
    const draftAgent = createAuthenticatedAppViewAgent(session, { defaultOnly: true });
    await draftAgent.app.bsky.actor.getProfile({ actor: "viewer.test" });

    expect(headersSeen).toEqual([
      `${BLACKSKY_APPVIEW.appViewDid}#bsky_appview`,
      `${BLUESKY_APPVIEW.appViewDid}#bsky_appview`,
    ]);
  });

  it("distinguishes updated wildcard scopes from legacy Bluesky-only scopes", () => {
    expect(appViewAuthorizedForScopes(AT_PROTO_OAUTH_SCOPES, BLACKSKY_APPVIEW.appViewDid)).toBe(true);
    expect(appViewAuthorizedForScopes(AT_PROTO_OAUTH_SCOPES, BLUESKY_APPVIEW.appViewDid)).toBe(true);
    const legacyOnly = `atproto ${LEGACY_APPVIEW_BOUND_RPC_SCOPES.join(" ")}`;
    expect(appViewAuthorizedForScopes(legacyOnly, BLUESKY_APPVIEW.appViewDid)).toBe(true);
    expect(appViewAuthorizedForScopes(legacyOnly, BLACKSKY_APPVIEW.appViewDid)).toBe(false);
  });
});

describe("SocialAppViewSwitcher", () => {
  it("swaps to Blacksky with one click and allows configuring a custom AppView", async () => {
    const onSelect = mock(() => {});
    const reload = mock(() => {});
    render(<SocialAppViewSwitcher compact onSelect={onSelect} reload={reload} />);

    const blueskyButton = screen.getByRole("button", { name: "Bluesky" });
    const blackskyButton = screen.getByRole("button", { name: "Blacksky" });
    expect(blueskyButton.getAttribute("aria-pressed")).toBe("true");
    expect(blackskyButton.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(blackskyButton);
    expect(getSelectedAppView()).toEqual(BLACKSKY_APPVIEW);
    expect(blackskyButton.getAttribute("aria-pressed")).toBe("true");
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);

    fireEvent.click(blackskyButton);
    expect(reload).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
    const dialog = await screen.findByRole("dialog", { name: "Custom AppView" });
    fireEvent.change(within(dialog).getByLabelText("AppView Domain, URL, or DID"), {
      target: { value: "api.custom-appview.example" },
    });
    fireEvent.change(within(dialog).getByLabelText("Display Label (Optional)"), {
      target: { value: "Custom View" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Use AppView" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Custom AppView" })).toBeNull());
    expect(getSelectedAppView()).toEqual({
      id: "custom",
      label: "Custom View",
      appViewDid: "did:web:api.custom-appview.example",
      publicAppView: "https://api.custom-appview.example",
    });
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("prompts for re-authorization when an existing session lacks scope for Blacksky", async () => {
    const signIn = mock(async () => { throw new Error("Sign-in unavailable"); });
    const legacySession = {
      did: "did:plc:viewer0000000000000000",
      getTokenInfo: async () => ({ scope: `atproto ${LEGACY_APPVIEW_BOUND_RPC_SCOPES.join(" ")}` }),
    } as unknown as OAuthSession;
    spyOn(Auth, "useOptionalAuth").mockReturnValue({
      session: { did: legacySession.did },
      isLoading: false,
      oauthSessionReloadSeq: 0,
      applyOAuthSession() {},
      getOAuthSession: () => legacySession,
      getAuthFetch: () => null,
      reconcileOAuthSession: async () => false,
      signIn,
      signOut: async () => {},
    });

    render(<><Toaster /><SocialAppViewSwitcher reload={() => {}} /></>);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Blacksky" }));
    });
    const reauthButton = await screen.findByRole("button", { name: "Re-Authorize" });
    fireEvent.click(reauthButton);
    expect(signIn).toHaveBeenCalledWith(legacySession.did);
    expect((await screen.findByRole("alert")).textContent).toContain("Could Not Start Re-Authorization");
    expect((reauthButton as HTMLButtonElement).disabled).toBe(false);
  });
});
