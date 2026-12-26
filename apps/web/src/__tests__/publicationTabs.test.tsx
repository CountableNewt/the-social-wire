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
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";

import { PublicationTabs } from "@/components/AppSidebar/PublicationTabs";
import { SidebarProvider } from "@/components/ui/sidebar";
import * as BulkReadActions from "@/hooks/useCachedBulkReadActions";
import * as gateway from "@/lib/socialWireGatewayClient";
import { fetchAppViewUnreadCounts } from "@/lib/thinAppViewClient";
import { completeUnreadTotalForPublications } from "@/lib/unreadCounts";
import { rssPublicationIdFromNormalizedFeedUrl } from "@/lib/rssFeedCore";

const markUnread = mock(async () => true);

beforeEach(() => {
  markUnread.mockReset().mockResolvedValue(true);
  spyOn(BulkReadActions, "useCachedBulkReadActions").mockReturnValue({
    bulkDisabled: false,
    isMarkingRead: false,
    error: null,
    applyMarkAllRead: async () => true,
    applyMarkAllUnread: markUnread,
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
    const count = within(tab).getByLabelText("20 unread");
    expect(count.textContent).toBe("20");
    expect(Array.from(count.classList)).toEqual(expect.arrayContaining(["border", "border-(--purple-border)"]));
  });

  it("asks before marking every Subscribed article unread and allows cancellation", async () => {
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
    fireEvent.click(screen.getByText("Mark All As Unread"));
    const dialog = await screen.findByRole("dialog", { name: "Mark All As Unread?" });
    expect(dialog.textContent).toContain("every article in Subscribed");
    expect(dialog.textContent).toContain("articles you haven’t loaded");
    expect(dialog.textContent).toContain("PDS");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(markUnread).not.toHaveBeenCalled();
  });

  it("keeps Following confirmation open during sync and allows retry after a failure", async () => {
    let finish!: (accepted: boolean) => void;
    markUnread.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
    render(
      <SidebarProvider>
        <PublicationTabs activeTab="subscribed" onTabChange={() => undefined} />
      </SidebarProvider>,
    );
    fireEvent.contextMenu(screen.getByRole("tab", { name: "Following" }));
    fireEvent.click(await screen.findByText("Mark All As Unread"));
    const dialog = await screen.findByRole("dialog", { name: "Mark All As Unread?" });
    expect(dialog.textContent).toContain("every article in Following");
    const confirm = within(dialog).getByRole("button", { name: "Mark All As Unread" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(confirm.getAttribute("aria-busy")).toBe("true");
    expect(markUnread).toHaveBeenCalledTimes(1);
    await act(async () => finish(false));
    expect(within(dialog).getByRole("alert").textContent).toContain("Please try again");
    await act(async () => { fireEvent.click(confirm); });
    expect(markUnread).toHaveBeenCalledTimes(2);
    expect(dialog.isConnected).toBe(false);
  });
});

it("keeps the four topics in News even when both publication tabs are hidden", () => {
  const open = mock(() => {});
  const view = (hidden: boolean) => <SidebarProvider>
    <PublicationTabs activeTab={null} onTabChange={() => {}} topics={{ active: "sports", open }}
      visibleFeeds={hidden ? new Set() : undefined} />
  </SidebarProvider>;
  const { rerender } = render(view(false));
  const news = within(screen.getByRole("tablist", { name: "News" }));
  expect(news.getAllByRole("tab").map(tab => tab.textContent)).toEqual([
    "Subscribed", "Following", "The Wire", "Your Circle", "Sports", "Finance",
  ]);
  rerender(view(true));
  expect(news.getAllByRole("tab")).toHaveLength(4);
  expect(news.getByRole("tab", { selected: true }).textContent).toBe("Sports");
  fireEvent.click(news.getByText("Finance"));
  expect(open).toHaveBeenCalledWith("finance");
});
