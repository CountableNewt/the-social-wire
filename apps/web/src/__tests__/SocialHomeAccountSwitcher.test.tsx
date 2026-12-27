import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AppBskyFeedDefs, ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Navigation from "next/navigation";
import * as Auth from "@/hooks/useAuth";
import * as BrandAccounts from "@/hooks/useBrandAccounts";
import * as BrandProfile from "@/lib/brandAccounts/brandAccountPublicProfile";
import * as Client from "@/lib/blueskySocialClient";
import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import {
  loadShowHomeAccountSwitcher,
  saveShowHomeAccountSwitcher,
  SOCIAL_HOME_ACCOUNT_SWITCHER_STORAGE_KEY,
} from "@/lib/socialHomeAccountSwitcherStorage";
import { SocialHomeAccountProvider } from "@/contexts/SocialHomeAccountContext";
import { SocialHomeAccountSwitcherSettings } from "@/components/Account/SocialHomeAccountSwitcherSettings";
import { SocialFeeds } from "@/components/Social/SocialFeeds";
import { SocialTimeline } from "@/components/Social/SocialTimeline";
import { SidebarProvider } from "@/components/ui/sidebar";

const personalDid = "did:plc:personal";
const brandDid = "did:plc:brand";

function moderationFor(did: string): ModerationOpts {
  return {
    userDid: did,
    prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] },
  };
}

function postItem(key: string, text: string): AppBskyFeedDefs.FeedViewPost {
  return {
    post: {
      uri: `at://did:plc:author/app.bsky.feed.post/${key}`,
      cid: `bafy${key}`,
      author: { did: "did:plc:author", handle: "author.test" },
      record: { $type: "app.bsky.feed.post", text, createdAt: "2026-12-22T10:00:00.000Z" },
      indexedAt: "2026-12-22T10:00:00.000Z",
    },
  };
}

const restores: (() => void)[] = [];
let queryClient: QueryClient;
let params: URLSearchParams;
const push = mock(() => {});

const originalMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
});
afterAll(() => {
  if (originalMatchMedia) Object.defineProperty(window, "matchMedia", originalMatchMedia);
  else Reflect.deleteProperty(window, "matchMedia");
});

beforeEach(() => {
  for (const [name, value] of Object.entries({
    getComputedStyle: window.getComputedStyle.bind(window),
    PointerEvent: window.MouseEvent,
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0),
    cancelAnimationFrame: clearTimeout,
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restores.push(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  window.localStorage.removeItem(SOCIAL_HOME_ACCOUNT_SWITCHER_STORAGE_KEY);
  params = new URLSearchParams();
  push.mockClear();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const personalOAuth = {
    did: personalDid,
    getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }),
  } as unknown as OAuthSession;
  const brandOAuth = {
    did: brandDid,
    getTokenInfo: async () => ({ scope: AT_PROTO_OAUTH_SCOPES }),
  } as unknown as OAuthSession;

  restores.push(
    (() => {
      const s = spyOn(Auth, "useAuth").mockReturnValue({
        session: { did: personalDid },
        getOAuthSession: () => personalOAuth,
        oauthSessionReloadSeq: 0,
      } as unknown as ReturnType<typeof Auth.useAuth>);
      return () => s.mockRestore();
    })(),
    (() => {
      const s = spyOn(BrandAccounts, "useBrandAccountSession").mockImplementation(
        (_owner, target, active = true) =>
          ({
            session: active && target === brandDid ? brandOAuth : undefined,
            error: undefined,
            retry: mock(() => {}),
            assertCurrentActor: mock(() => {}),
            generation: 1,
          }) as ReturnType<typeof BrandAccounts.useBrandAccountSession>,
      );
      return () => s.mockRestore();
    })(),
    (() => {
      const s = spyOn(BrandProfile, "getBrandAccountPublicProfile").mockImplementation(async (did) => ({
        did,
        handle: did === brandDid ? "socialwire.app" : "sam.socialwire.app",
        displayName: did === brandDid ? "The Social Wire" : "Sam",
      }));
      return () => s.mockRestore();
    })(),
    (() => {
      const s = spyOn(Navigation, "useSearchParams").mockImplementation(
        () => params as ReturnType<typeof Navigation.useSearchParams>,
      );
      return () => s.mockRestore();
    })(),
    (() => {
      const s = spyOn(Navigation, "useRouter").mockReturnValue(
        { push, replace: mock(() => {}) } as unknown as ReturnType<typeof Navigation.useRouter>,
      );
      return () => s.mockRestore();
    })(),
    (() => {
      const s = spyOn(Navigation, "usePathname").mockReturnValue("/social");
      return () => s.mockRestore();
    })(),
  );
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  window.localStorage.removeItem(SOCIAL_HOME_ACCOUNT_SWITCHER_STORAGE_KEY);
  restores.splice(0).reverse().forEach((restore) => restore());
});

describe("socialHomeAccountSwitcherStorage", () => {
  it("defaults to enabled and isolates values per viewer DID", () => {
    expect(loadShowHomeAccountSwitcher(window.localStorage, personalDid)).toBe(true);
    saveShowHomeAccountSwitcher(window.localStorage, personalDid, false);
    expect(loadShowHomeAccountSwitcher(window.localStorage, personalDid)).toBe(false);
    expect(loadShowHomeAccountSwitcher(window.localStorage, "did:plc:other")).toBe(true);
  });
});

describe("Social Home account switcher", () => {
  it("hides the switcher automatically when no delegated accounts are linked", async () => {
    const accountsSpy = spyOn(BrandAccounts, "useBrandAccounts").mockReturnValue([]);
    const catalogSpy = spyOn(Client, "getBlueskySocialCatalog").mockResolvedValue({
      feeds: [Client.SOCIAL_FOLLOWING_FEED],
      moderation: moderationFor(personalDid),
    });
    const pageSpy = spyOn(Client, "getBlueskySocialPage").mockResolvedValue({
      feed: [postItem("p1", "Personal feed post")],
    });
    restores.push(() => accountsSpy.mockRestore(), () => catalogSpy.mockRestore(), () => pageSpy.mockRestore());

    await act(async () => {
      render(
        <QueryClientProvider client={queryClient}>
          <SidebarProvider>
            <SocialHomeAccountProvider>
              <SocialTimeline />
            </SocialHomeAccountProvider>
          </SidebarProvider>
        </QueryClientProvider>,
      );
    });

    await screen.findByText("Personal feed post");
    expect(screen.queryByRole("button", { name: "Switch Social Home Account" })).toBeNull();
  });

  it("swaps Home feeds and timeline posts between personal and delegated accounts and respects the hide setting", async () => {
    const accountsSpy = spyOn(BrandAccounts, "useBrandAccounts").mockReturnValue([brandDid]);
    const catalogSpy = spyOn(Client, "getBlueskySocialCatalog").mockImplementation(async (oauth) => {
      if (oauth.did === brandDid) {
        return {
          feeds: [
            Client.SOCIAL_FOLLOWING_FEED,
            { kind: "feed", uri: "at://did:plc:brand/app.bsky.feed.generator/newsroom", name: "Newsroom", pinned: true },
          ],
          moderation: moderationFor(brandDid),
        };
      }
      return {
        feeds: [
          Client.SOCIAL_FOLLOWING_FEED,
          { kind: "feed", uri: "at://did:plc:personal/app.bsky.feed.generator/atproto", name: "ATProto", pinned: true },
        ],
        moderation: moderationFor(personalDid),
      };
    });
    const pageSpy = spyOn(Client, "getBlueskySocialPage").mockImplementation(async ({ session }) => ({
      feed: [
        postItem(
          session.did === brandDid ? "brand1" : "personal1",
          session.did === brandDid ? "Brand account timeline post" : "Personal account timeline post",
        ),
      ],
    }));
    restores.push(() => accountsSpy.mockRestore(), () => catalogSpy.mockRestore(), () => pageSpy.mockRestore());

    await act(async () => {
      render(
        <QueryClientProvider client={queryClient}>
          <SidebarProvider>
            <SocialHomeAccountProvider>
              <SocialTimeline />
              <SocialFeeds />
              <SocialHomeAccountSwitcherSettings />
            </SocialHomeAccountProvider>
          </SidebarProvider>
        </QueryClientProvider>,
      );
    });

    await screen.findByText("Personal account timeline post");
    await screen.findByRole("button", { name: "ATProto" });

    const trigger = await screen.findByRole("button", { name: "Switch Social Home Account" });
    expect(trigger.textContent).toContain("Personal");

    fireEvent.click(trigger);
    const delegatedOption = await screen.findByRole("menuitemradio", { name: /The Social Wire/i });
    fireEvent.click(delegatedOption);

    await screen.findByText("Brand account timeline post");
    await screen.findByRole("button", { name: "Newsroom" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Switch Social Home Account" }).textContent).toContain("@socialwire.app");
    });

    // Toggling the setting off hides the switcher and reverts Home to the personal feed.
    const settingToggle = screen.getByRole("switch", { name: "Show Account Switcher on Home" });
    expect(settingToggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(settingToggle);

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Switch Social Home Account" })).toBeNull();
    });
    await screen.findByText("Personal account timeline post");
    await screen.findByRole("button", { name: "ATProto" });
    expect(loadShowHomeAccountSwitcher(window.localStorage, personalDid)).toBe(false);
  });

  it("resets custom feed URLs back to /social when switching accounts", async () => {
    params = new URLSearchParams({ feed: "at://did:plc:personal/app.bsky.feed.generator/atproto" });
    const accountsSpy = spyOn(BrandAccounts, "useBrandAccounts").mockReturnValue([brandDid]);
    const catalogSpy = spyOn(Client, "getBlueskySocialCatalog").mockImplementation(async (oauth) => ({
      feeds: [Client.SOCIAL_FOLLOWING_FEED],
      moderation: moderationFor(oauth.did),
    }));
    const pageSpy = spyOn(Client, "getBlueskySocialPage").mockResolvedValue({
      feed: [postItem("f1", "Custom feed post")],
    });
    restores.push(() => accountsSpy.mockRestore(), () => catalogSpy.mockRestore(), () => pageSpy.mockRestore());

    await act(async () => {
      render(
        <QueryClientProvider client={queryClient}>
          <SidebarProvider>
            <SocialHomeAccountProvider>
              <SocialTimeline />
            </SocialHomeAccountProvider>
          </SidebarProvider>
        </QueryClientProvider>,
      );
    });

    await screen.findByText("Custom feed post");
    fireEvent.click(await screen.findByRole("button", { name: "Switch Social Home Account" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /The Social Wire/i }));

    expect(push).toHaveBeenCalledWith("/social");
  });

  it("hides the inner Home account switcher when controlled by a multi-column header", async () => {
    const accountsSpy = spyOn(BrandAccounts, "useBrandAccounts").mockReturnValue([brandDid]);
    const catalogSpy = spyOn(Client, "getBlueskySocialCatalog").mockImplementation(async (oauth) => ({
      feeds: [Client.SOCIAL_FOLLOWING_FEED],
      moderation: moderationFor(oauth.did),
    }));
    const pageSpy = spyOn(Client, "getBlueskySocialPage").mockResolvedValue({
      feed: [postItem("c1", "Controlled Home post")],
    });
    restores.push(() => accountsSpy.mockRestore(), () => catalogSpy.mockRestore(), () => pageSpy.mockRestore());

    await act(async () => {
      render(
        <QueryClientProvider client={queryClient}>
          <SidebarProvider>
            <SocialHomeAccountProvider controlledActorDid={personalDid} onSelectActor={() => {}}>
              <SocialTimeline />
            </SocialHomeAccountProvider>
          </SidebarProvider>
        </QueryClientProvider>,
      );
    });

    await screen.findByText("Controlled Home post");
    expect(screen.queryByRole("button", { name: "Switch Social Home Account" })).toBeNull();
  });
});
