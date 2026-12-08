import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from "bun:test";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";

import { PublicationTabs } from "@/components/AppSidebar/PublicationTabs";
import { SidebarProvider } from "@/components/ui/sidebar";
import * as BulkReadActions from "@/hooks/useCachedBulkReadActions";
import * as gateway from "@/lib/socialWireGatewayClient";
import { fetchAppViewUnreadCounts } from "@/lib/thinAppViewClient";
import { completeUnreadTotalForPublications } from "@/lib/unreadCounts";
import { rssPublicationIdFromNormalizedFeedUrl } from "@/lib/rssFeedCore";

beforeEach(() => {
  spyOn(BulkReadActions, "useCachedBulkReadActions").mockReturnValue({
    bulkDisabled: false,
    isMarkingRead: false,
    error: null,
    applyMarkAllRead: async () => true,
    applyMarkAllUnread: () => undefined,
  });
});

afterEach(() => {
  cleanup();
  mock.restore();
});

describe("PublicationTabs", () => {
  beforeAll(() => {
    Object.defineProperty(globalThis, "Element", {
      configurable: true,
      value: window.Element,
    });
    Object.defineProperty(globalThis, "HTMLElement", {
      configurable: true,
      value: window.HTMLElement,
    });
    Object.defineProperty(globalThis, "Node", {
      configurable: true,
      value: window.Node,
    });
    Object.defineProperty(globalThis, "DOMRect", {
      configurable: true,
      value: window.DOMRect,
    });
    Object.defineProperty(globalThis, "getComputedStyle", {
      configurable: true,
      value: window.getComputedStyle.bind(window),
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: () => ({
        matches: false,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    });
    Object.defineProperty(globalThis, "requestAnimationFrame", {
      configurable: true,
      value: (callback: FrameRequestCallback) =>
        setTimeout(() => callback(performance.now()), 0),
    });
    Object.defineProperty(globalThis, "cancelAnimationFrame", {
      configurable: true,
      value: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("shows only active feeds by default and honors the visibility set", () => {
    const { rerender } = render(
      <SidebarProvider>
        <PublicationTabs activeTab={null} onTabChange={() => undefined} />
      </SidebarProvider>,
    );
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    rerender(
      <SidebarProvider>
        <PublicationTabs
          activeTab={null}
          onTabChange={() => undefined}
          visibleFeeds={new Set(["following"])}
        />
      </SidebarProvider>,
    );
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Following" })).toBeDefined();
    rerender(
      <SidebarProvider>
        <PublicationTabs
          activeTab={null}
          onTabChange={() => undefined}
          visibleFeeds={new Set()}
        />
      </SidebarProvider>,
    );
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("shows the exact Subscribed badge after resolving nine private RSS publications", async () => {
    const rssIds = Array.from({ length: 9 }, (_, i) =>
      rssPublicationIdFromNormalizedFeedUrl(`https://feeds.example/${i}`)
    );
    const standard = "at://did:example:author/site.standard.publication/news";
    const publications = [standard, ...rssIds].map(publicationId => ({ publicationId }));
    const counts = new Map([[standard, 4]]);
    const card = () => (
      <SidebarProvider>
        <PublicationTabs
          activeTab="subscribed"
          onTabChange={() => undefined}
          subscribedUnread={completeUnreadTotalForPublications(publications, counts)}
        />
      </SidebarProvider>
    );
    const { rerender } = render(card());
    const tab = screen.getByRole("tab", { name: "Subscribed" });
    expect(within(tab).queryByLabelText(/unread/i)).toBeNull();

    spyOn(gateway, "gatewayFetch").mockImplementation(async (_session, path) => {
      const ids = new URL(path, "https://api.example").searchParams.getAll("publicationIds");
      if (ids.length > 8) return new Response(null, { status: 400 });
      return Response.json({ counts: Object.fromEntries(ids.map(id => [id, id === rssIds[0] ? 0 : 2])) });
    });
    const result = await fetchAppViewUnreadCounts({} as OAuthSession, rssIds);
    for (const [id, count] of Object.entries(result.counts)) counts.set(id, count);
    rerender(card());
    expect(within(tab).getByLabelText("20 unread").textContent).toBe("20");
  });

  it("offers only Mark All As Read on top-level feed context menus", async () => {
    render(
      <SidebarProvider>
        <PublicationTabs activeTab="subscribed" onTabChange={() => undefined} />
      </SidebarProvider>,
    );

    const subscribed = screen.getByRole("tab", { name: "Subscribed" });
    expect(
      subscribed.querySelector("svg")?.classList.contains("lucide-newspaper"),
    ).toBe(true);
    fireEvent.contextMenu(subscribed);

    expect(await screen.findByText("Mark All As Read")).toBeDefined();
    expect(screen.queryByText("Mark All As Unread")).toBeNull();
  });
});
