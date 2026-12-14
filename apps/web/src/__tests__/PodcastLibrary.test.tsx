import { afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { SidebarProvider } from "@/components/ui/sidebar";
import * as Mobile from "@/hooks/use-mobile";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Auth from "@/hooks/useAuth";
import * as Catalog from "@/lib/podcasts/catalogClient";
import * as Library from "@/hooks/usePodcastLibrary";
import { PodcastLibrary } from "@/components/Podcasts/PodcastLibrary";
import { PodcastPlayerProvider } from "@/components/Podcasts/PodcastPlayerProvider";
import { PodcastArtwork } from "@/components/Podcasts/PodcastArtwork";
import { PodcastEpisodeRow } from "@/components/Podcasts/PodcastEpisodeRow";
import { podcastNotesExcerpt } from "@/lib/podcasts/showNotes";
import { clipShareUrl } from "@/lib/podcasts/publishClip";
import type { PodcastEpisode } from "@/lib/podcasts/types";

const episode: PodcastEpisode = {
  id: "episode:1", showId: "podcast:1", title: "The First Episode", publishedAt: "2026-11-02T10:00:00Z",
  audioUrl: "https://cdn.example/one.mp3", durationSeconds: 3600, chapters: [{ startSeconds: 0, title: "Welcome" }, { startSeconds: 600, title: "Main Topic" }],
  transcripts: [], description: "<p>Notes with a jump to <a href=\"#12:30\">12:30</a>.</p>",
};

const library = {
  did: "did:plc:viewer",
  shows: [{ subscription: { $type: "app.thesocialwire.podcast.subscription" as const, kind: "public" as const, showId: "podcast:1", feedUrl: "https://feeds.example/one.xml", title: "Fixture Radio", createdAt: "2026-11-01T00:00:00Z", rkey: "aaa" }, show: { id: "podcast:1", title: "Fixture Radio", sourceKind: "rss" as const, description: "<p>A weekly show</p>", hosts: [{ name: "Jane", role: "host" }] } }],
  subscriptions: { isLoading: false, error: null },
  progress: new Map([["episode:1", { $type: "app.thesocialwire.podcast.progress" as const, episodeId: "episode:1", showId: "podcast:1", positionMs: 600_000, durationMs: 3_600_000, completed: false, updatedAt: "2026-12-01T00:00:00Z" }]]),
  subscribe: { mutateAsync: mock(), isPending: false, reset: mock() },
  unsubscribe: { mutate: mock(), isPending: false, reset: mock(), error: null },
  refreshSubscriptions: mock(),
};

beforeAll(() => {
  for (const name of ["HTMLElement", "HTMLInputElement", "HTMLMediaElement", "Element", "Node", "PointerEvent"] as const) {
    if (name in window) Object.defineProperty(globalThis, name, { configurable: true, value: window[name as keyof Window] });
  }
  globalThis.requestAnimationFrame ??= (callback => setTimeout(() => callback(performance.now()), 16) as unknown as number);
  globalThis.cancelAnimationFrame ??= (id => clearTimeout(id));
});

beforeEach(() => {
  spyOn(Mobile, "useIsMobile").mockReturnValue(false);
  spyOn(Auth, "useAuth").mockReturnValue({ session: { did: "did:plc:viewer" }, isLoading: false, getOAuthSession: () => null } as unknown as ReturnType<typeof Auth.useAuth>);
  spyOn(Library, "usePodcastLibrary").mockReturnValue(library as unknown as ReturnType<typeof Library.usePodcastLibrary>);
  spyOn(Library, "useLatestEpisodes").mockReturnValue({ data: { pages: [{ entries: [{ key: "aaa", episode }], failed: [] }] } } as unknown as ReturnType<typeof Library.useLatestEpisodes>);
  spyOn(Library, "useShowEpisodes").mockReturnValue({ data: { pages: [{ episodes: [episode] }] }, isLoading: false, error: null, hasNextPage: false } as unknown as ReturnType<typeof Library.useShowEpisodes>);
});

afterEach(() => {
  cleanup();
  mock.restore();
});

function renderLibrary() {
  return render(<QueryClientProvider client={new QueryClient()}><SidebarProvider><PodcastPlayerProvider><PodcastLibrary /></PodcastPlayerProvider></SidebarProvider></QueryClientProvider>);
}

test("lists subscriptions, opens episodes and shows playback-ready details", async () => {
  renderLibrary();
  expect(screen.getByRole("button", { name: "Up Next" })).toBeDefined();
  const header = within(screen.getByRole("banner"));
  expect(header.getByRole("button", { name: "My Clips" })).toBeDefined();
  expect(header.getByRole("button", { name: "New Podcast" })).toBeDefined();
  const sidebar = within(screen.getByRole("complementary", { name: "Library" }));
  expect(sidebar.getByRole("button", { name: "Latest" }).getAttribute("aria-current")).toBe("true");
  expect(screen.getByRole("button", { name: "Download" })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: /Fixture Radio/ }));
  expect(screen.getByText("Jane")).toBeDefined();
  expect(screen.getByText("A weekly show")).toBeDefined();
  expect(screen.getByRole("button", { name: "Unsubscribe" })).toBeDefined();
  const row = screen.getByRole("button", { name: /The First Episode/ });
  expect(row.textContent).toContain("50:00 Left");
  fireEvent.click(row);
  const details = within(await screen.findByRole("dialog", { name: "The First Episode" }));
  expect(details.getByRole("button", { name: /Play Episode/ })).toBeDefined();
  expect(details.getByRole("button", { name: /Add To Up Next/ })).toBeDefined();
  expect(details.getByRole("button", { name: /Main Topic/ })).toBeDefined();
  expect(details.getByRole("button", { name: "Seek to 12:30" })).toBeDefined();
});

test("catalog errors show a retry action alongside the saved library", () => {
  const refetch = mock();
  spyOn(Library, "usePodcastLibrary").mockReturnValue({
    ...library, subscriptions: { ...library.subscriptions, error: new Error("Catalog unavailable"), refetch },
  } as unknown as ReturnType<typeof Library.usePodcastLibrary>);
  renderLibrary();
  expect(screen.getByRole("alert").textContent).toContain("Catalog unavailable");
  expect(screen.getByRole("button", { name: /Fixture Radio/ })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(refetch).toHaveBeenCalledTimes(1);
});

test("episode rows mark played episodes and artwork falls back without a source", () => {
  render(<QueryClientProvider client={new QueryClient()}><PodcastPlayerProvider><PodcastEpisodeRow episode={episode} show={library.shows[0]!.show} viewerDid={library.did} onSelect={() => undefined}
    progress={{ $type: "app.thesocialwire.podcast.progress", episodeId: episode.id, showId: episode.showId, positionMs: 0, completed: true, updatedAt: "2026-12-01T00:00:00Z" }} /></PodcastPlayerProvider></QueryClientProvider>);
  expect(screen.getByRole("button", { name: episode.title }).textContent).toContain("Played");
  cleanup();
  render(<PodcastArtwork alt="Fixture Radio" />);
  expect(screen.getByRole("img", { name: "Fixture Radio" })).toBeDefined();
});

test("show notes excerpts drop markup and clip links use the share route", () => {
  expect(podcastNotesExcerpt("<p>Hello <b>there</b></p><script>x()</script>")).toBe("Hello there");
  expect(clipShareUrl("https://thesocialwire.app", "did:plc:a", "3kabc")).toBe("https://thesocialwire.app/clips/did%3Aplc%3Aa/3kabc");
});

test("Search Podcasts finds directory shows and opens the subscribed feed", async () => {
  const session = { did: library.did };
  spyOn(Auth, "useAuth").mockReturnValue({ session, getOAuthSession: () => session } as unknown as ReturnType<typeof Auth.useAuth>);
  const { subscription } = library.shows[0]!;
  const longTitle = "Up First — " + "Podcast".repeat(25);
  const search = spyOn(Catalog, "searchPodcastDirectory").mockResolvedValue([{
    provider: "podcastindex", id: "1", title: longTitle, feedUrl: subscription.feedUrl,
  }]);
  library.subscribe.mutateAsync.mockResolvedValueOnce({ subscription });
  renderLibrary();
  fireEvent.click(screen.getByRole("button", { name: "Search Podcasts" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Search Podcasts" }));
  expect(dialog.queryByLabelText("Feed URL, AT-URI Or Handle")).toBeNull();
  const submit = dialog.getByRole("button", { name: "Find Podcasts" });
  expect(submit.hasAttribute("disabled")).toBe(true);
  fireEvent.change(dialog.getByLabelText("Search"), { target: { value: "  Fixture  " } });
  fireEvent.click(submit);
  const title = await dialog.findByText(longTitle);
  expect(title.classList.contains("truncate")).toBe(false);
  expect(title.closest(".wrap-anywhere")).toBeTruthy();
  fireEvent.click(dialog.getByText("Subscribe"));
  expect(search.mock.calls[0]?.[1]).toBe("Fixture");
  expect(library.subscribe.mutateAsync).toHaveBeenCalledWith({ url: subscription.feedUrl, asPrivate: false });
  expect(await screen.findByRole("button", { name: "Unsubscribe" })).toBeDefined();
});

test("New Podcast accepts a direct feed independently of directory search", async () => {
  renderLibrary();
  fireEvent.click(screen.getByRole("button", { name: "New Podcast" }));
  const dialog = within(await screen.findByRole("dialog", { name: "New Podcast" }));
  expect(dialog.queryByLabelText("Search")).toBeNull();
  const url = "https://example.com/private.xml";
  library.subscribe.mutateAsync.mockRejectedValueOnce(new Library.PrivatePodcastFeedError("Private feed"));
  fireEvent.change(dialog.getByLabelText("Feed URL, AT-URI Or Handle"), { target: { value: url } });
  fireEvent.click(dialog.getByRole("button", { name: "Add" }));
  expect(await dialog.findByRole("button", { name: "Add Private Podcast" })).toBeDefined();
  expect(library.subscribe.mutateAsync).toHaveBeenCalledWith({ url, asPrivate: false });
});
