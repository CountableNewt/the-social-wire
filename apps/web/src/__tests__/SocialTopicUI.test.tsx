import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import * as NextNavigation from "next/navigation";
import * as AuthHook from "@/hooks/useAuth";
import * as CatalogHook from "@/hooks/useBlueskySocialCatalog";
import * as TopicsHook from "@/hooks/useEuroskyTopics";
import SocialTopicRoutePage from "@/app/social/topic/page";
import { SocialPostTopicBadge } from "@/components/Social/SocialPostTopicBadge";
import { SidebarProvider } from "@/components/ui/sidebar";

const restores: (() => void)[] = [];

afterEach(() => {
  cleanup();
  restores.splice(0).reverse().forEach(restore => restore());
});

describe("SocialPostTopicBadge", () => {
  it("renders a clickable teal topic chip for root posts", () => {
    render(
      <SocialPostTopicBadge
        record={{ tags: ["social.eurosky.topic:Photo of the Day"] }}
      />,
    );
    const link = screen.getByRole("link", { name: "Topic: Photo of the Day" });
    expect(link.getAttribute("href")).toBe("/social/topic?topic=Photo+of+the+Day");
    expect(link.className).toContain("social-attribution-chip");
    expect(link.className).toContain("[--action-hue:195]");
  });

  it("renders nothing for replies or posts without a topic tag", () => {
    const { container: replyContainer } = render(
      <SocialPostTopicBadge
        record={{
          tags: ["social.eurosky.topic:Photo of the Day"],
          reply: { root: { uri: "at://did:plc:a/app.bsky.feed.post/1", cid: "cid" } },
        }}
      />,
    );
    expect(replyContainer.textContent).toBe("");

    const { container: emptyContainer } = render(
      <SocialPostTopicBadge record={{ tags: ["regular-tag"] }} />,
    );
    expect(emptyContainer.textContent).toBe("");
  });

  it("renders plain text when disabled", () => {
    render(
      <SocialPostTopicBadge
        record={{ tags: ["social.eurosky.topic:Formula 1"] }}
        disabled
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Formula 1")).toBeTruthy();
  });
});

describe("SocialTopicRoutePage", () => {
  it("renders the topic summary, published feed controls, and empty state", () => {
    if (typeof window.matchMedia !== "function") {
      const previousDescriptor = Object.getOwnPropertyDescriptor(window, "matchMedia");
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: () => ({
          matches: false,
          media: "",
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        }),
      });
      restores.push(() => {
        if (previousDescriptor) Object.defineProperty(window, "matchMedia", previousDescriptor);
        else delete (window as { matchMedia?: unknown }).matchMedia;
      });
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    restores.push(() => queryClient.clear());
    const paramsSpy = spyOn(NextNavigation, "useSearchParams").mockReturnValue(
      new URLSearchParams({ topic: "Photo of the Day" }) as unknown as ReturnType<typeof NextNavigation.useSearchParams>,
    );
    restores.push(() => paramsSpy.mockRestore());
    const routerSpy = spyOn(NextNavigation, "useRouter").mockReturnValue({
      back: () => {},
      push: () => {},
      replace: () => {},
      refresh: () => {},
      prefetch: () => {},
      forward: () => {},
    } as unknown as ReturnType<typeof NextNavigation.useRouter>);
    restores.push(() => routerSpy.mockRestore());
    const authSpy = spyOn(AuthHook, "useAuth").mockReturnValue({
      session: { did: "did:plc:alice" },
      isLoading: false,
      getOAuthSession: () => null,
    } as unknown as ReturnType<typeof AuthHook.useAuth>);
    restores.push(() => authSpy.mockRestore());
    const catalogSpy = spyOn(CatalogHook, "useBlueskySocialCatalog").mockReturnValue({
      data: {
        feeds: [],
        moderation: {
          userDid: "did:plc:alice",
          prefs: { adultContentEnabled: false, labels: {}, labelers: [], mutedWords: [], hiddenPosts: [] },
        },
      },
      isError: false,
      isPending: false,
      refetch: async () => ({}),
    } as unknown as ReturnType<typeof CatalogHook.useBlueskySocialCatalog>);
    restores.push(() => catalogSpy.mockRestore());
    const topicSpy = spyOn(TopicsHook, "useEuroskyTopic").mockReturnValue({
      data: {
        topic: "photooftheday",
        displayName: "Photo of the Day",
        tag: "social.eurosky.topic:Photo of the Day",
        postCount: 12,
        authorCount: 8,
        topicPostCount: 5,
        feed: "at://did:plc:pub/app.bsky.feed.generator/t-1234",
      },
      isError: false,
      isPending: false,
      refetch: async () => ({}),
    } as unknown as ReturnType<typeof TopicsHook.useEuroskyTopic>);
    restores.push(() => topicSpy.mockRestore());
    const postsSpy = spyOn(TopicsHook, "useEuroskyTopicPosts").mockReturnValue({
      data: { pages: [{ posts: [], cursor: undefined }], pageParams: [undefined] },
      isError: false,
      isPending: false,
      isFetching: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      hasNextPage: false,
      fetchNextPage: async () => ({}),
      refetch: async () => ({}),
    } as unknown as ReturnType<typeof TopicsHook.useEuroskyTopicPosts>);
    restores.push(() => postsSpy.mockRestore());

    render(
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <SocialTopicRoutePage />
        </SidebarProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByRole("heading", { name: "Photo of the Day" })).toBeTruthy();
    expect(screen.getByText(/12 posts · 8 people in the last 7 days/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pin Feed" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Feed" })).toBeTruthy();
  });
});
