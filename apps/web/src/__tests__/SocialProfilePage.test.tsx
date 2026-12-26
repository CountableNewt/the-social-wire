import { grantedOAuthSessionFixture } from "./oauthSessionFixture";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ModerationOpts } from "@atproto/api";
import * as Moderation from "@atproto/api";
import * as Navigation from "next/navigation";
import * as Settings from "@/hooks/useSocialModerationSettings";
import * as Auth from "@/hooks/useAuth";
import * as Catalog from "@/hooks/useBlueskySocialCatalog";
import * as Profile from "@/hooks/useBlueskyProfile";
import * as Timeline from "@/hooks/useBlueskyProfileTimeline";
import * as Bio from "@/lib/profileBioFacets";
import * as ProfileLinkClient from "@/lib/profileLinks";
import * as TealClient from "@/lib/tealListeningStatus";
import * as Atproto from "@/lib/atprotoClient";
import { Toaster } from "@/components/shared/Toaster";
import { SidebarProvider } from "@/components/ui/sidebar";
import ProfilePage from "@/app/social/profile/page";
import { socialProfilePageHref } from "@/lib/socialProfileNavigation";
import { SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";

const did = "did:plc:viewer";
const moderation: ModerationOpts = { userDid: did, prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] } };
const post = { uri: "at://did:plc:other/app.bsky.feed.post/test", cid: "bafyreia", author: { did: "did:plc:other", handle: "other.test" }, record: { $type: "app.bsky.feed.post", text: "Selected Post", createdAt: "2026-10-10T00:00:00Z" }, indexedAt: "2026-10-10T00:00:00Z" };
const push = mock(() => {});
const replace = mock(() => {});
let params: URLSearchParams;
let catalogError: Error | undefined;
let profileValue = { did: post.author.did, handle: "other.test", displayName: "Other Person", pronouns: "he/they", description: "A profile biography", postsCount: 8, viewer: {} };
const restores: (() => void)[] = [];
let cache: QueryClient;
beforeEach(() => {
  const location = window.location.href;
  const historyState = window.history.state;
  restores.push(() => window.history.replaceState(historyState, "", location));
  const media = Object.getOwnPropertyDescriptor(window, "matchMedia");
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  restores.push(() => { if (media) Object.defineProperty(window, "matchMedia", media); else Reflect.deleteProperty(window, "matchMedia"); });
  for (const [name, value] of Object.entries({ HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement, Element: window.Element, Node: window.Node, MutationObserver: window.MutationObserver, DOMRect: window.DOMRect, getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0), cancelAnimationFrame: clearTimeout })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restores.push(() => { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); });
  }
  params = new URLSearchParams({ actor: post.author.did, returnTo: "/social?feed=original" });
  catalogError = undefined; push.mockClear(); replace.mockClear();
  profileValue = { did: post.author.did, handle: "other.test", displayName: "Other Person", pronouns: "he/they", description: "A profile biography", postsCount: 8, viewer: {} };
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const router = spyOn(Navigation, "useRouter").mockReturnValue({ push, replace } as unknown as ReturnType<typeof Navigation.useRouter>);
  const path = spyOn(Navigation, "usePathname").mockReturnValue("/social/profile");
  const search = spyOn(Navigation, "useSearchParams").mockImplementation(() => params as ReturnType<typeof Navigation.useSearchParams>);
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did }, getOAuthSession: () => grantedOAuthSessionFixture(did), oauthSessionReloadSeq: 0 } as unknown as ReturnType<typeof Auth.useAuth>);
  const catalog = spyOn(Catalog, "useBlueskySocialCatalog").mockImplementation(() => ({ data: { feeds: [], moderation }, isError: !!catalogError, error: catalogError, refetch: mock(async () => undefined) } as unknown as ReturnType<typeof Catalog.useBlueskySocialCatalog>));
  const bio = spyOn(Bio, "resolveProfileBioFacets").mockResolvedValue([]);
  restores.push(() => bio.mockRestore());
  const links = spyOn(ProfileLinkClient, "loadProfileLinks").mockImplementation(async actor => [{ uri: `at://${actor}/app.bsky.actor.link/site`, url: `https://${actor === did ? "viewer" : "other"}.example/`, title: actor === did ? "My Website" : "Other Website", domain: actor === did ? "viewer.example" : "other.example" }]);
  restores.push(() => links.mockRestore());
  const teal = spyOn(TealClient, "loadTealListeningStatus").mockResolvedValue(null);
  restores.push(() => teal.mockRestore());
  const profile = spyOn(Profile, "useBlueskyProfile").mockImplementation(() => ({ data: profileValue, isError: false, isPending: false, refetch: mock(async () => undefined) } as unknown as ReturnType<typeof Profile.useBlueskyProfile>));
  const timeline = spyOn(Timeline, "useBlueskyProfileTimeline").mockReturnValue({ data: { pages: [{ feed: [] }] }, isError: false, isPending: false, hasNextPage: false } as unknown as ReturnType<typeof Timeline.useBlueskyProfileTimeline>);
  restores.push(() => profile.mockRestore(), () => timeline.mockRestore());
  restores.push(() => router.mockRestore(), () => path.mockRestore(), () => search.mockRestore(), () => auth.mockRestore(), () => catalog.mockRestore());
});
afterEach(() => { cleanup(); cache.clear(); restores.splice(0).reverse().forEach(restore => restore()); });
function show() { return render(<QueryClientProvider client={cache}><SidebarProvider><ProfilePage /></SidebarProvider></QueryClientProvider>); }

describe("other-user profile page", () => {
  for (const membership of ["preview", "active", "required"] as const) {
    it(`opens a rounded-square labeler profile with ${membership} controls`, () => {
      Object.assign(profileValue, { associated: { labeler: true } });
      const service = {
        did: profileValue.did, profile: profileValue, mandatory: membership === "required",
        definitions: [Moderation.interpretLabelValueDefinition({
          identifier: "trusted", severity: "inform", blurs: "none", defaultSetting: "warn",
          locales: [{ lang: "en", name: "Trusted", description: "Trusted source" }],
        }, profileValue.did)],
      };
      const mutate = mock((value: unknown, options?: { onError?: (error: Error) => void }) => { void value; void options; });
      const hook = spyOn(Settings, "useSocialModerationSettings").mockReturnValue({
        settings: { data: { moderation, labelers: membership === "preview" ? [] : [service] } },
        lookup: { data: service }, change: { mutate },
      } as unknown as ReturnType<typeof Settings.useSocialModerationSettings>);
      restores.push(() => hook.mockRestore());
      show();
      const button = (name: string) => screen.getByRole("button", { name });
      expect(button("Labels").getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByLabelText("Other Person").className).toContain("rounded-[20%]");
      expect(button("Show Badge")).toBeTruthy();
      if (membership === "preview") {
        expect(button("Show Badge").hasAttribute("disabled")).toBe(true);
        fireEvent.click(button("Subscribe"));
        expect(mutate).toHaveBeenCalledWith({ type: "subscribe", did: profileValue.did }, expect.anything());
      } else if (membership === "active") {
        fireEvent.click(button("Unsubscribe"));
        fireEvent.click(button("Cancel"));
        expect(mutate).not.toHaveBeenCalled();
        fireEvent.click(button("Unsubscribe"));
        fireEvent.click(button("Confirm Removal"));
        expect(mutate).toHaveBeenCalledWith({ type: "unsubscribe", did: profileValue.did }, expect.anything());
      } else {
        expect(screen.queryByRole("button", { name: "Unsubscribe" })).toBeNull();
        fireEvent.click(button("Off"));
        expect(mutate).toHaveBeenCalledWith({ type: "label", did: profileValue.did, label: "trusted", visibility: "ignore" }, expect.anything());
        render(<Toaster />);
        act(() => mutate.mock.calls[0]?.[1]?.onError?.(new Error("offline")));
        expect(screen.getByRole("alert").textContent).toContain("Could Not Update Labeler Settings");
      }
      fireEvent.click(button("Posts"));
      expect(screen.queryByText("Labeler Settings")).toBeNull();
    });
  }

  it("reuses profile identity and content tabs while keeping private likes and own controls separate", async () => {
    show();
    expect(screen.getByRole("heading", { name: "Other Person he/they" })).toBeTruthy();
    expect(screen.getByText("he/they").closest("h2")?.tagName).toBe("H2");
    expect(screen.getByText("A profile biography")).toBeTruthy();
    const website = await screen.findByRole("link", { name: /Other Website/ });
    expect(website.getAttribute("href")).toBe("https://other.example/");
    expect(website.getAttribute("target")).toBe("_blank");
    expect(website.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.queryByRole("link", { name: "Open on Bluesky" })).toBeNull();
    for (const name of ["Posts", "Replies", "Media", "Likes"]) expect(screen.getByRole("button", { name })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publications" }) === null).toBe(true);
    expect(screen.queryByRole("button", { name: /Edit Profile|Settings/ }) === null).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Likes" }));
    expect(screen.getByText("Likes are private. Only your own likes are available.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(replace).toHaveBeenCalledWith("/social?feed=original");
  });
  it("renders native biography facets on another user's profile", () => {
    profileValue.description = "Other bio #SocialWire https://example.com";
    show();
    expect(screen.getByRole("link", { name: "#SocialWire" }).getAttribute("href")).toBe("https://bsky.app/search?q=%23SocialWire");
    expect(screen.getByRole("link", { name: "https://example.com" }).getAttribute("href")).toBe("https://example.com/");
  });
  it("does not expose a blocked profile identity or its content tabs", () => {
    profileValue.description = "Secret @alice.test #Hidden";
    profileValue.viewer = { blocking: "at://did:plc:viewer/app.bsky.graph.block/one" };
    show();
    expect(screen.getByText("Profile withheld by your moderation settings.")).toBeTruthy();
    expect(screen.queryByText("Other Person") === null).toBe(true);
    expect(screen.queryByText("he/they")).toBeNull();
    expect(screen.queryByRole("button", { name: "Posts" }) === null).toBe(true);
    expect(screen.queryByRole("link", { name: "Open on Bluesky" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Profile Links" })).toBeNull();
    expect(ProfileLinkClient.loadProfileLinks).not.toHaveBeenCalled();
    expect(Bio.resolveProfileBioFacets).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Follow/ })).toBeNull();
  });
  it.each(["displayName", "contentMedia"])("omits profile link cards when moderation withholds %s", context => {
    profileValue.description = "Secret @alice.test #Hidden";
    const decision = spyOn(Moderation, "moderateProfile").mockReturnValue({
      ui: (kind: string) => ({ filter: false, blur: kind === context, noOverride: false }),
    } as unknown as ReturnType<typeof Moderation.moderateProfile>);
    restores.push(() => decision.mockRestore());
    show();
    expect(screen.queryByText("Profile withheld by your moderation settings.")).toBeNull();
    expect(screen.getByRole("button", { name: "Posts" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Profile Links" })).toBeNull();
    expect(ProfileLinkClient.loadProfileLinks).not.toHaveBeenCalled();
    if (context === "displayName") expect(Bio.resolveProfileBioFacets).not.toHaveBeenCalled();
  });
  it("follows from the full viewer and shares Following state with profile previews", async () => {
    const follow = mock(async () => ({ uri: `at://${did}/app.bsky.graph.follow/one`, cid: "cid" }));
    const agent = spyOn(Atproto, "createOAuthAgent").mockReturnValue({ follow } as unknown as ReturnType<typeof Atproto.createOAuthAgent>);
    restores.push(() => agent.mockRestore());
    profileValue.viewer = { followedBy: "at://did:plc:other/app.bsky.graph.follow/incoming" };
    show();
    const chip = screen.getByText("Follows You");
    for (const token of ["rounded-full", "border-(--purple-border)", "bg-(--purple-surface)", "text-(--purple-foreground)"]) {
      expect(chip.classList.contains(token)).toBe(true);
    }
    const relationshipStyle = chip.className;
    fireEvent.click(screen.getByRole("button", { name: "Follow @other.test" }));
    await screen.findByRole("button", { name: "Following @other.test" });
    expect(screen.getByText("Mutuals").className).toBe(relationshipStyle);
    expect(screen.queryByText("Follows You")).toBeNull();
    expect(follow).toHaveBeenCalledTimes(1);
    expect(follow).toHaveBeenCalledWith(post.author.did);
    expect(cache.getQueryData<string>(["blueskySocial", did, "following", 0, post.author.did])).toBe(`at://${did}/app.bsky.graph.follow/one`);
  });
  it("shows an existing follow and omits following your own profile", async () => {
    profileValue.viewer = { following: `at://${did}/app.bsky.graph.follow/existing` };
    const view = show();
    expect(screen.getByRole("button", { name: "Following @other.test" }).hasAttribute("disabled")).toBe(true);
    view.unmount();
    profileValue.did = did;
    params = new URLSearchParams({ actor: did, returnTo: "/social" });
    show();
    expect(screen.queryByRole("button", { name: /Follow/ })).toBeNull();
    expect((await screen.findByRole("link", { name: /My Website/ })).getAttribute("href")).toBe("https://viewer.example/");
    expect(screen.queryByRole("link", { name: "Open on Bluesky" })).toBeNull();
  });
  it("fails closed when the viewer moderation catalog fails", async () => {
    profileValue.description = "Secret @alice.test #Hidden";
    catalogError = new Error(SCOPE_RECOVERY_MESSAGE);
    show();
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Allow Social Permissions" })).toBeNull();
    expect(screen.queryByText("Other Person") === null).toBe(true);
    expect(screen.queryByText("he/they")).toBeNull();
    expect(Bio.resolveProfileBioFacets).not.toHaveBeenCalled();
  });
  it("renders profile labels and teal.fm listening status when available and withholds them when blocked", async () => {
    const labelerDid = "did:plc:profilelabeler0000000000";
    const def = Moderation.interpretLabelValueDefinition({
      identifier: "journalist",
      severity: "inform",
      blurs: "none",
      defaultSetting: "warn",
      locales: [{ lang: "en", name: "Journalist", description: "Verified journalist." }],
    }, labelerDid);
    const catalog = spyOn(Catalog, "useBlueskySocialCatalog").mockReturnValue({
      data: {
        feeds: [],
        moderation: {
          ...moderation,
          prefs: { ...moderation.prefs, labelers: [{ did: labelerDid, labels: {} }] },
          labelDefs: { [labelerDid]: [def] },
        },
      },
      isError: false,
      error: undefined,
      refetch: mock(async () => undefined),
    } as unknown as ReturnType<typeof Catalog.useBlueskySocialCatalog>);
    restores.push(() => catalog.mockRestore());
    const now = Date.now();
    const teal = spyOn(TealClient, "loadTealListeningStatus").mockResolvedValue({
      trackName: "Starlight",
      artists: ["Muse"],
      startedAt: now - 30_000,
      expiresAt: now + 300_000,
    });
    restores.push(() => teal.mockRestore());
    (profileValue as Record<string, unknown>).labels = [{
      src: labelerDid,
      uri: post.author.did,
      val: "journalist",
      cts: "2026-10-10T00:00:00Z",
    }];

    const view = show();
    expect(screen.getByRole("button", { name: "Journalist" })).toBeTruthy();
    expect(await screen.findByRole("status", { name: "Listening to Starlight by Muse on teal.fm" })).toBeTruthy();

    view.unmount();
    profileValue.viewer = { blocking: "at://did:plc:viewer/app.bsky.graph.block/one" };
    show();
    expect(screen.queryByRole("button", { name: "Journalist" })).toBeNull();
    expect(screen.queryByRole("status", { name: /teal\.fm/ })).toBeNull();
  });

  it("validates internal profile destinations and rejects external Back destinations", () => {
    expect(socialProfilePageHref("did:plc:other", "/social/explore?q=trees&type=people")).toContain("returnTo=%2Fsocial%2Fexplore%3Fq%3Dtrees%26type%3Dpeople");
    expect(() => socialProfilePageHref("javascript:alert(1)")).toThrow("invalid");
    params = new URLSearchParams({ actor: "did:plc:other", returnTo: "https://evil.test" });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(replace).toHaveBeenCalledWith("/social");
  });
});
