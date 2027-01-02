import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, fireEvent, render as renderUI, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Editing from "@/lib/profileEditing";
import * as Auth from "@/hooks/useAuth";
import * as Suggestions from "@/hooks/useLoginHandleSuggestions";
import * as Profile from "@/hooks/useViewerProfile";
import * as FeedSettings from "@/components/Account/FeedSettingsSection";
import * as HistorySettings from "@/components/Account/PDSReadStateSettingsSection";
import * as ImportSettings from "@/components/Account/OpmlImportSection";
import * as Navigation from "next/navigation";
import type { NextRouter } from "next/router";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { SidebarSettingsLink } from "@/components/AppSidebar/SidebarSettingsLink";
import { AccountSettingsContent } from "@/components/Account/AccountSettingsContent";
import { AccountSettingsDialog } from "@/components/Account/AccountSettingsDialog";
import { AccountHeader } from "@/components/Account/AccountHeader";
import { SidebarMenu, SidebarProvider } from "@/components/ui/sidebar";
import SettingsPage from "@/app/me/settings/page";

import { PodcastPlayerProvider } from "@/components/Podcasts/PodcastPlayerProvider";
import * as PodcastSpace from "@/lib/podcasts/spaceState";

let settingsSession: OAuthSession | null;
let cache: QueryClient;
function render(ui: ReactElement) { return renderUI(ui, { wrapper: ({ children }) => <QueryClientProvider client={cache}>{children}</QueryClientProvider> }); }

const restoreGlobals: (() => void)[] = [];
const signOut = mock(async () => {});

beforeEach(() => {
  settingsSession = null;
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  spyOn(Suggestions, "useLoginHandleSuggestions").mockReturnValue({ data: [], isFetching: false } as unknown as ReturnType<typeof Suggestions.useLoginHandleSuggestions>);
  window.history.replaceState(null, "", "/me");
  const mediaDescriptor = Object.getOwnPropertyDescriptor(window, "matchMedia");
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  restoreGlobals.push(() => { if (mediaDescriptor) Object.defineProperty(window, "matchMedia", mediaDescriptor); else Reflect.deleteProperty(window, "matchMedia"); });
  for (const [name, value] of Object.entries({ PointerEvent: window.PointerEvent, HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement, Element: window.Element, Node: window.Node, MutationObserver: window.MutationObserver, DOMRect: window.DOMRect, getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0), cancelAnimationFrame: clearTimeout })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restoreGlobals.push(() => { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); });
  }
  signOut.mockReset().mockImplementation(async () => {});
  spyOn(Auth, "useAuth").mockReturnValue({ session: { did: "did:plc:settings-viewer" }, signOut, isLoading: false, oauthSessionReloadSeq: 0, applyOAuthSession() {}, getOAuthSession: () => settingsSession, getAuthFetch: () => null, reconcileOAuthSession: async () => false, signIn: async () => {} });
  spyOn(Profile, "useViewerProfile").mockReturnValue({ data: { handle: "reader.test" } } as ReturnType<typeof Profile.useViewerProfile>);
  spyOn(FeedSettings, "FeedSettingsSection").mockImplementation(() => <section aria-label="Existing Feed Settings">Existing Preference Controls</section>);
  spyOn(HistorySettings, "PDSReadStateSettingsSection").mockImplementation(() => <section id="read-history">History Controls</section>);
  spyOn(ImportSettings, "OpmlImportSection").mockImplementation(() => <section aria-label="Existing OPML Import">Existing Import Controls</section>);
  spyOn(Navigation, "usePathname").mockReturnValue("/me");
});

afterEach(() => {
  cleanup();
  cache.clear();
  window.history.replaceState(null, "", "/");
  mock.restore();
  for (const restore of restoreGlobals.splice(0).reverse()) restore();
});

test("settings route renders the existing preferences, import, and account controls", () => {
  render(<SettingsPage />);
  expect(screen.getByRole("region", { name: "Existing Feed Settings" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Existing OPML Import" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Import & Storage" }));
  expect(screen.getByRole("region", { name: "Existing OPML Import" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Account" }));
  expect(screen.getByText("@reader.test")).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Podcasts" })).toBeNull();
  expect(screen.getByRole("button", { name: "Edit Profile" })).toBeTruthy();
});

test("the sidebar navigates from the profile to full-page Settings without opening its dialog", async () => {
  const pathname = spyOn(Navigation, "usePathname").mockImplementation(() => window.location.pathname);
  const push = mock((href: string) => window.history.pushState(null, "", href));
  const router = { pathname: "/me", asPath: "/me", push } as unknown as NextRouter;
  const account = () => (
    <RouterContext.Provider value={router}>
      <SidebarProvider>
        <SidebarMenu><SidebarSettingsLink pathname={window.location.pathname} /></SidebarMenu>
        <AccountHeader />
        <main>{window.location.pathname === "/me/settings" && <SettingsPage />}</main>
      </SidebarProvider>
    </RouterContext.Provider>
  );
  const view = render(account());
  expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "Settings" }));
  expect(push.mock.calls[0][0]).toBe("/me/settings");
  view.rerender(account());
  await screen.findByRole("heading", { name: "Settings", level: 1 });
  expect(within(screen.getByRole("main")).getByRole("navigation", { name: "Settings Categories" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Back to Profile" })).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
  pathname.mockRestore();
});

test("switching settings categories resets the panel without scrolling the navigation", () => {
  render(<SettingsPage />);
  const nav = screen.getByRole("navigation", { name: "Settings Categories" });
  expect(nav.classList.contains("overflow-x-auto")).toBe(false);
  for (const category of within(nav).getAllByRole("button")) {
    expect(category.classList.contains("whitespace-normal")).toBe(true);
  }
  const panel = nav.nextElementSibling as HTMLElement;
  expect(panel.classList.contains("overflow-y-auto")).toBe(true);
  panel.scrollTop = 420;
  fireEvent.click(screen.getByRole("button", { name: "Import & Storage" }));
  expect(panel.scrollTop).toBe(0);
  expect(panel.contains(screen.getByRole("region", { name: "Existing OPML Import" }))).toBe(true);
});

test("direct links select the target category and respond to subsequent hash navigation", async () => {
  window.history.replaceState(null, "", "/me/settings#opml-import");
  render(<SettingsPage />);
  await screen.findByRole("region", { name: "Existing OPML Import" });
  expect(screen.getByRole("button", { name: "Import & Storage" }).getAttribute("aria-pressed")).toBe("true");

  window.history.replaceState(null, "", "/me/settings#settings");
  act(() => { window.dispatchEvent(new window.HashChangeEvent("hashchange")); });
  expect(screen.getByRole("region", { name: "Existing Feed Settings" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Existing OPML Import" })).toBeNull();
});

test("profile cog opens accessible settings and Done closes it", async () => {
  render(<AccountSettingsDialog />);
  expect(screen.queryByText("Existing Preference Controls")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  const dialog = await screen.findByRole("dialog", { name: "Settings" });
  const category = within(dialog).getByRole("button", { name: "Import & Storage" });
  expect(category.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(category);
  expect(category.getAttribute("aria-expanded")).toBe("true");
  expect(within(dialog).getByRole("region", { name: "Existing OPML Import" })).toBeTruthy();
  fireEvent.click(category);
  expect(within(dialog).queryByRole("region", { name: "Existing OPML Import" })).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
});

test("profile header keeps the profile title and its cog opens the real settings modal", async () => {
  render(<SidebarProvider><AccountHeader /></SidebarProvider>);
  expect(screen.getByRole("heading", { name: "Your Profile", level: 1 })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Back to Profile" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  const dialog = await screen.findByRole("dialog", { name: "Settings" });
  expect(within(dialog).getByText("Existing Preference Controls")).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
});

test("direct settings header offers a profile return link and restores the cog on the profile route", async () => {
  const pathname = spyOn(Navigation, "usePathname").mockReturnValue("/me/settings");
  const view = render(<SidebarProvider><AccountHeader /></SidebarProvider>);
  expect(screen.getByRole("heading", { name: "Settings", level: 1 })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Back to Profile" }).getAttribute("href")).toBe("/me");
  expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
  pathname.mockReturnValue("/me");
  view.rerender(<SidebarProvider><AccountHeader /></SidebarProvider>);
  expect(screen.getByRole("heading", { name: "Your Profile", level: 1 })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Back to Profile" })).toBeNull();
  await act(async () => {});
});

test("legacy settings hash opens the modal and Done clears the legacy anchor", async () => {
  window.history.replaceState(null, "", "/me#settings");
  render(<AccountSettingsDialog />);
  const dialog = await screen.findByRole("dialog", { name: "Settings" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
  expect(window.location.hash).toBe("");
});

test("read-history and import legacy hash changes open settings on the profile", async () => {
  render(<AccountSettingsDialog />);
  for (const hash of ["read-history", "opml-import"]) {
    window.history.replaceState(null, "", `/me#${hash}`);
    act(() => { window.dispatchEvent(new window.HashChangeEvent("hashchange")); });
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Import & Storage" }).getAttribute("aria-expanded")).toBe("true"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
  }
});

for (const compact of [false, true]) {
  test(`shows the release in ${compact ? "compact" : "full"} settings`, async () => {
    const { version } = await import("../../package.json");
    render(<AccountSettingsContent compact={compact} />);
    expect(screen.getByText(`The Social Wire v${version}`)).toBeTruthy();
  });
}

test("logout requires confirmation and Cancel keeps the account signed in", async () => {
  render(<AccountSettingsContent />);
  fireEvent.click(screen.getByRole("button", { name: "Account" }));
  expect(screen.getByRole("button", { name: "Log Out" }).className).toContain("text-destructive");
  fireEvent.click(screen.getByRole("button", { name: "Log Out" }));
  const confirmation = await screen.findByRole("dialog", { name: "Log Out of The Social Wire?" });
  expect(signOut).not.toHaveBeenCalled();
  fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(signOut).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Log Out" }));
  const reopened = await screen.findByRole("dialog", { name: "Log Out of The Social Wire?" });
  fireEvent.click(within(reopened).getByRole("button", { name: "Log Out" }));
  await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("logout confirmation works inside the settings modal without closing the parent", async () => {
  render(<AccountSettingsDialog />);
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  const settings = await screen.findByRole("dialog", { name: "Settings" });
  fireEvent.click(within(settings).getByRole("button", { name: "Account" }));
  fireEvent.click(within(settings).getByRole("button", { name: "Log Out" }));
  const confirmation = await screen.findByRole("dialog", { name: "Log Out of The Social Wire?" });
  fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Log Out of The Social Wire?" })).toBeNull());
  expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
  expect(signOut).not.toHaveBeenCalled();
});

test("logout failure remains visible and permits retry", async () => {
  signOut.mockImplementationOnce(async () => { throw new Error("Session revocation failed."); });
  render(<AccountSettingsContent />);
  fireEvent.click(screen.getByRole("button", { name: "Account" }));
  expect(screen.getByRole("button", { name: "Log Out" }).className).toContain("text-destructive");
  fireEvent.click(screen.getByRole("button", { name: "Log Out" }));
  const confirmation = await screen.findByRole("dialog", { name: "Log Out of The Social Wire?" });
  fireEvent.click(within(confirmation).getByRole("button", { name: "Log Out" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Session revocation failed."));
  fireEvent.click(within(confirmation).getByRole("button", { name: "Log Out" }));
  await waitFor(() => expect(signOut).toHaveBeenCalledTimes(2));
});

test("Edit Profile opens inside Settings and Cancel returns to the settings dialog", async () => {
  const oauth = { getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }), did: "did:plc:settings-viewer" } as unknown as OAuthSession;
  spyOn(Auth, "useAuth").mockReturnValue({ session: { did: oauth.did }, getOAuthSession: () => oauth } as ReturnType<typeof Auth.useAuth>);
  const load = spyOn(Editing, "loadEditableProfile").mockResolvedValue({ cid: "profile-cid", record: { displayName: "Reader Name", description: "Reader Bio" } });
  render(<AccountSettingsDialog />);
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  const settings = await screen.findByRole("dialog", { name: "Settings" });
  fireEvent.click(within(settings).getByRole("button", { name: "Account" }));
  fireEvent.click(within(settings).getByRole("button", { name: "Edit Profile" }));
  const editor = await screen.findByRole("dialog", { name: "Edit Profile" });
  await within(editor).findByRole("textbox", { name: "Display Name" });
  fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit Profile" })).toBeNull());
  expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

test("Podcasts links playback defaults to the player without replacing Up Next", async () => {
  settingsSession = { did: "did:plc:settings-viewer" } as unknown as OAuthSession;
  const saved = PodcastSpace.normalizeSettings({ playbackRate: 135, queue: [{ showId: "show", episodeId: "next" }] });
  spyOn(PodcastSpace, "readPodcastSettings").mockResolvedValue(saved);
  spyOn(PodcastSpace, "listPodcastSubscriptions").mockResolvedValue([]);
  const write = spyOn(PodcastSpace, "writePodcastSettings").mockResolvedValue(saved);
  window.history.replaceState(null, "", "/me/settings#podcasts");
  render(<PodcastPlayerProvider><SettingsPage /></PodcastPlayerProvider>);
  const speed = await screen.findByRole<HTMLSelectElement>("combobox", { name: /Default Playback Speed/ });
  await waitFor(() => expect(speed.value).toBe("135"));
  fireEvent.change(speed, { target: { value: "175" } });
  fireEvent.click(screen.getByRole("switch", { name: "Skip Silences by Default" }));
  await waitFor(() => expect(write).toHaveBeenLastCalledWith(settingsSession, { ...saved, playbackRate: 175, skipSilence: true }));
  expect(screen.getByText(/Export OPML/)).toBeTruthy();
});
