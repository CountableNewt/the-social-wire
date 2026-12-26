import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PodcastEpisodeRow } from "@/components/Podcasts/PodcastEpisodeRow";
import { PodcastEpisodeDialog } from "@/components/Podcasts/PodcastEpisodeDialog";
import * as Player from "@/components/Podcasts/PodcastPlayerProvider";
import * as Auth from "@/hooks/useAuth";
import { Toaster } from "@/components/shared/Toaster";
import * as Downloads from "@/lib/podcasts/downloads";
import * as Catalog from "@/lib/podcasts/catalogClient";
import { currentPodcastChapter } from "@/hooks/usePodcastChapters";
import type { PodcastEpisode } from "@/lib/podcasts/types";
import { DEFAULT_PODCAST_SETTINGS } from "@/lib/podcasts/spaceState";

const viewerDid = "did:plc:listening";
const show = { id: "show:1", title: "News Radio" };
const episode: PodcastEpisode = {
  id: "episode:1", showId: show.id, title: "Morning Edition", publishedAt: "2026-11-01",
  audioUrl: "https://example.org/episode.mp3", durationSeconds: 1800,
  chapters: [{ startSeconds: 600, title: "Second Story" }, { startSeconds: 0, title: "First Story" }],
  transcripts: [], description: "<p>Interview at 03:00</p><script>unsafe()</script>",
};
const props = { viewerDid, episode, show };
let queries: QueryClient;
const restores: (() => void)[] = [];

beforeEach(() => {
  for (const [name, value] of Object.entries({
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0),
    cancelAnimationFrame: clearTimeout, getComputedStyle: window.getComputedStyle.bind(window),
    HTMLInputElement: window.HTMLInputElement,
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restores.push(() => { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name); });
  }
  queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const session = { did: viewerDid };
  spyOn(Auth, "useAuth").mockReturnValue({ session, getOAuthSession: () => session } as unknown as ReturnType<typeof Auth.useAuth>);
  spyOn(Downloads, "hasDownload").mockResolvedValue(false);
});

afterEach(() => {
  cleanup();
  queries.clear();
  mock.restore();
  restores.splice(0).reverse().forEach(restore => restore());
});

function fixture(loaded = false) {
  const player = {
    nowPlaying: loaded ? { episode, showTitle: show.title } : null, playing: loaded,
    settings: DEFAULT_PODCAST_SETTINGS, currentTime: 600, duration: 1800,
    queue: loaded ? [{ episodeId: episode.id, showId: show.id }] : [],
    play: mock(async () => {}), toggle: mock(), enqueue: mock(), dequeue: mock(), seek: mock(),
  };
  spyOn(Player, "usePodcastPlayer").mockReturnValue(player as unknown as ReturnType<typeof Player.usePodcastPlayer>);
  return player;
}

test("a failed download is reported without changing the row", async () => {
  fixture();
  spyOn(Downloads, "downloadEpisode").mockRejectedValue(new Error("Storage Is Full"));
  const view = render(<QueryClientProvider client={queries}><Toaster /><PodcastEpisodeRow {...props} onSelect={() => {}} /></QueryClientProvider>);
  const button = screen.getByRole("button", { name: "Download" });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  fireEvent.click(button);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Storage Is Full");
  expect(view.container.contains(alert)).toBe(false);
});

test("card actions play, queue and download without opening notes", async () => {
  const player = fixture();
  const select = mock();
  const download = spyOn(Downloads, "downloadEpisode").mockResolvedValue({} as Downloads.StoredDownload);
  const remove = spyOn(Downloads, "deleteDownload").mockResolvedValue();
  render(<QueryClientProvider client={queries}><PodcastEpisodeRow {...props} onSelect={select} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Play Episode" }));
  expect(player.play).toHaveBeenCalledWith(episode, show);
  fireEvent.click(screen.getByRole("button", { name: "Add To Up Next" }));
  expect(player.enqueue).toHaveBeenCalledWith(episode, show.title);
  const button = screen.getByRole("button", { name: "Download" });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  fireEvent.click(button);
  fireEvent.click(await screen.findByRole("button", { name: "Remove Download" }));
  expect(download).toHaveBeenCalledTimes(1);
  await screen.findByRole("button", { name: "Download" });
  expect(remove).toHaveBeenCalledWith(viewerDid, episode.id);
  expect(select).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: episode.title }));
  expect(select).toHaveBeenCalledTimes(1);
});

test("dialog sanitizes notes and starts playback directly at chapter and notes timestamps", async () => {
  const player = fixture();
  const close = mock();
  render(<QueryClientProvider client={queries}><PodcastEpisodeDialog {...props} onClose={close} /></QueryClientProvider>);
  const dialog = within(await screen.findByRole("dialog", { name: episode.title }));
  await waitFor(() => expect(dialog.getByRole("button", { name: "Download" }).hasAttribute("disabled")).toBe(false));
  expect(dialog.getByRole("region", { name: "Show Notes" }).textContent).not.toContain("unsafe");
  fireEvent.click(dialog.getByRole("button", { name: "Seek to 03:00" }));
  expect(player.play).toHaveBeenCalledWith(episode, show, 180);
  fireEvent.click(dialog.getByRole("button", { name: /Second Story/ }));
  expect(player.play).toHaveBeenCalledWith(episode, show, 600);
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  expect(close).toHaveBeenCalledTimes(1);
});

test("chapter art enriches inline chapters only on opening, including the active artwork", async () => {
  const player = fixture(true);
  const artworkUrl = "https://example.org/chapter.jpg";
  const fetch = spyOn(Catalog, "fetchChapters").mockResolvedValue([{ startSeconds: 600, title: "Chapter", artworkUrl }]);
  const enriched = { ...episode, chapterSourceUrl: "https://example.org/chapters.json?private=secret" };
  const card = <PodcastEpisodeRow {...props} episode={enriched} onSelect={mock()} />;
  const view = render(<QueryClientProvider client={queries}>{card}</QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Pause Episode" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove From Up Next" }));
  expect(player.toggle).toHaveBeenCalledTimes(1);
  expect(player.dequeue).toHaveBeenCalledWith(episode.id);
  expect(fetch).not.toHaveBeenCalled();
  view.rerender(<QueryClientProvider client={queries}>{card}<PodcastEpisodeDialog {...props} episode={enriched} onClose={mock()} /></QueryClientProvider>);
  const dialog = await screen.findByRole("dialog", { name: episode.title });
  await waitFor(() => expect(dialog.querySelectorAll(`img[src="${artworkUrl}"]`).length).toBe(2));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(queries.getQueryCache().getAll().map(query => query.queryKey))).not.toContain("private=secret");
  const rows = within(within(dialog).getByRole("region", { name: "Chapters" })).getAllByRole("button");
  expect(rows[0]?.textContent).toContain("First Story");
  expect(rows[1]?.textContent).toContain("Second Story");
  expect(rows[1]?.getAttribute("aria-current")).toBe("true");
  fireEvent.click(rows[0]!);
  expect(player.seek).toHaveBeenCalledWith(0);
  expect(currentPodcastChapter(episode.chapters, -1)).toBeUndefined();
});
