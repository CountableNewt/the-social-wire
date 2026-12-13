import { afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Navigation from "next/navigation";
import * as Sidebar from "@/components/AppSidebar/AppSidebar";
import * as Mobile from "@/hooks/use-mobile";
import PodcastsLayout from "@/app/podcasts/layout";
import * as Auth from "@/hooks/useAuth";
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
  shows: [{ subscription: { $type: "app.thesocialwire.podcast.subscription" as const, kind: "public" as const, showId: "podcast:1", feedUrl: "https://feeds.example/one.xml", title: "Fixture Radio", createdAt: "2026-11-01T00:00:00Z", rkey: "aaa" }, show: { id: "podcast:1", title: "Fixture Radio", sourceKind: "rss" as const, hosts: [] } }],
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
  process.env.NEXT_PUBLIC_PODCASTS_ENABLED = "true";
  spyOn(Auth, "useAuth").mockReturnValue({ session: { did: "did:plc:viewer" }, isLoading: false, getOAuthSession: () => null } as unknown as ReturnType<typeof Auth.useAuth>);
  spyOn(Library, "usePodcastLibrary").mockReturnValue(library as unknown as ReturnType<typeof Library.usePodcastLibrary>);
  spyOn(Library, "useShowEpisodes").mockReturnValue({ data: { pages: [{ episodes: [episode] }] }, isLoading: false, error: null, hasNextPage: false } as unknown as ReturnType<typeof Library.useShowEpisodes>);
});

afterEach(() => {
  cleanup();
  mock.restore();
  delete process.env.NEXT_PUBLIC_PODCASTS_ENABLED;
});

function renderLibrary() {
  return render(<QueryClientProvider client={new QueryClient()}><PodcastPlayerProvider><PodcastLibrary /></PodcastPlayerProvider></QueryClientProvider>);
}

test("keeps Add Podcast below the route header and explains an empty library", async () => {
  spyOn(Navigation, "useRouter").mockReturnValue({ push: mock() } as unknown as ReturnType<typeof Navigation.useRouter>);
  spyOn(Mobile, "useIsMobile").mockReturnValue(false);
  spyOn(Sidebar, "AppSidebar").mockImplementation(() => <></>);
  spyOn(Library, "usePodcastLibrary").mockReturnValue({ ...library, shows: [] } as unknown as ReturnType<typeof Library.usePodcastLibrary>);
  render(<QueryClientProvider client={new QueryClient()}><PodcastPlayerProvider>
    <PodcastsLayout><PodcastLibrary /></PodcastsLayout>
  </PodcastPlayerProvider></QueryClientProvider>);
  const header = screen.getByRole("heading", { level: 1, name: "Podcasts" }).closest("header");
  const add = screen.getByRole("button", { name: "Add Podcast" });
  expect(header?.nextElementSibling).toBe(add.closest("main"));
  expect(add.closest("[data-feed-header-shell]")).toBeNull();
  expect(screen.getByText(/No podcasts yet/)).toBeTruthy();
  expect(screen.getByText(/Episodes will appear here/)).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Episode" })).toBeNull();
  fireEvent.click(add);
  expect(await screen.findByRole("dialog", { name: "Add Podcast" })).toBeTruthy();
});

test("distinguishes an empty show from a failed subscription request", () => {
  spyOn(Library, "useShowEpisodes").mockReturnValue({ data: { pages: [{ episodes: [] }] }, isLoading: false, error: null, hasNextPage: false } as unknown as ReturnType<typeof Library.useShowEpisodes>);
  const view = renderLibrary();
  expect(screen.getByText("No episodes available yet.")).toBeTruthy();
  view.unmount();
  spyOn(Library, "usePodcastLibrary").mockReturnValue({ ...library, shows: [], subscriptions: { isLoading: false, error: new Error("Subscriptions unavailable") } } as unknown as ReturnType<typeof Library.usePodcastLibrary>);
  renderLibrary();
  expect(screen.getByRole("alert").textContent).toBe("Subscriptions unavailable");
  expect(screen.queryByText(/No podcasts yet/)).toBeNull();
});

test("compact panes provide a way back from an episode to the show list", () => {
  renderLibrary();
  fireEvent.click(screen.getByRole("button", { name: /Fixture Radio/ }));
  fireEvent.click(screen.getByRole("button", { name: /The First Episode/ }));
  const shows = screen.getByRole("navigation", { name: "Podcasts" });
  const episodes = screen.getByRole("region", { name: "Episodes" });
  expect(shows.classList.contains("hidden")).toBe(true);
  expect(episodes.classList.contains("hidden")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Episodes" }));
  expect(episodes.classList.contains("hidden")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Back To Podcasts" }));
  expect(shows.classList.contains("hidden")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Up Next" }));
  expect(screen.getByText(/Add episodes to Up Next/)).toBeTruthy();
});

test("lists subscriptions, opens episodes and shows playback-ready details", async () => {
  renderLibrary();
  expect(screen.getByRole("button", { name: /Up Next/ })).toBeDefined();
  expect(screen.getByRole("button", { name: /My Clips/ })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: /Fixture Radio/ }));
  const row = screen.getByRole("button", { name: /The First Episode/ });
  expect(row.textContent).toContain("50:00 Left");
  fireEvent.click(row);
  expect(screen.getByRole("heading", { name: "The First Episode" })).toBeDefined();
  expect(screen.getByRole("button", { name: /Play Episode/ })).toBeDefined();
  expect(screen.getByRole("button", { name: /Add To Up Next/ })).toBeDefined();
  expect(screen.getByRole("button", { name: /Main Topic/ })).toBeDefined();
  expect(screen.getByRole("button", { name: "Seek to 12:30" })).toBeDefined();
  expect(await screen.findByRole("button", { name: "Download" })).toBeTruthy();
});

test("episode rows mark played episodes and artwork falls back without a source", () => {
  render(<PodcastEpisodeRow episode={episode} selected={false} playing={false} onSelect={() => undefined}
    progress={{ $type: "app.thesocialwire.podcast.progress", episodeId: episode.id, showId: episode.showId, positionMs: 0, completed: true, updatedAt: "2026-12-01T00:00:00Z" }} />);
  expect(screen.getByRole("button").textContent).toContain("Played");
  cleanup();
  render(<PodcastArtwork alt="Fixture Radio" />);
  expect(screen.getByRole("img", { name: "Fixture Radio" })).toBeDefined();
});

test("show notes excerpts drop markup and clip links use the share route", () => {
  expect(podcastNotesExcerpt("<p>Hello <b>there</b></p><script>x()</script>")).toBe("Hello there");
  expect(clipShareUrl("https://thesocialwire.app", "did:plc:a", "3kabc")).toBe("https://thesocialwire.app/clips/did%3Aplc%3Aa/3kabc");
});
