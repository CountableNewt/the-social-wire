import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Navigation from "next/navigation";
import * as Auth from "@/hooks/useAuth";
import * as Mobile from "@/hooks/use-mobile";
import * as Downloads from "@/lib/podcasts/downloads";
import * as Silence from "@/lib/podcasts/silence";
import { PodcastSidebarItem } from "@/components/AppSidebar/PodcastSidebarItem";
import { PodcastPlayerProvider, usePodcastPlayer } from "@/components/Podcasts/PodcastPlayerProvider";
import { SidebarMenu, SidebarProvider } from "@/components/ui/sidebar";
import type { PodcastEpisode } from "@/lib/podcasts/types";

const did = "did:plc:podcast-mini";
const episode: PodcastEpisode = {
  id: "p1", showId: "s1", title: "Episode One", publishedAt: "2026-11-01T00:00:00Z",
  audioUrl: "https://example.org/episode.mp3", durationSeconds: 1800, transcripts: [],
  chapters: [{ title: "Chapter One", startSeconds: 100, artworkUrl: "https://example.org/chapter.jpg" }],
};

const restores: (() => void)[] = [];
let cache: QueryClient;
const navigate = mock(() => {});

beforeEach(() => {
  const prior = process.env.NEXT_PUBLIC_PODCASTS_ENABLED;
  process.env.NEXT_PUBLIC_PODCASTS_ENABLED = "true";
  restores.push(() => {
    if (prior === undefined) delete process.env.NEXT_PUBLIC_PODCASTS_ENABLED;
    else process.env.NEXT_PUBLIC_PODCASTS_ENABLED = prior;
  });
  for (const [name, value] of Object.entries({
    PointerEvent: window.PointerEvent, HTMLInputElement: window.HTMLInputElement, getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 16),
    cancelAnimationFrame: clearTimeout,
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restores.push(() => { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name); });
  }
  cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
  navigate.mockClear();
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ session: { did }, getOAuthSession: () => null } as unknown as ReturnType<typeof Auth.useAuth>);
  const mobile = spyOn(Mobile, "useIsMobile").mockReturnValue(false);
  const load = spyOn(window.HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  const path = spyOn(Navigation, "usePathname").mockReturnValue("/podcasts");
  restores.push(() => { load.mockRestore(); path.mockRestore(); });
  const play = spyOn(window.HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  restores.push(() => { auth.mockRestore(); mobile.mockRestore(); play.mockRestore(); });
});
afterEach(() => {
  cleanup();
  cache.clear();
  window.localStorage.removeItem(`the-social-wire.podcast-episodes.v2:${did}`);
  restores.splice(0).reverse().forEach(restore => restore());
});

function mount() {
  const { result } = renderHook(usePodcastPlayer, {
    wrapper: ({ children }) => <QueryClientProvider client={cache}>
      <PodcastPlayerProvider>
        <SidebarProvider><SidebarMenu><PodcastSidebarItem active={false} onNavigate={navigate} /></SidebarMenu></SidebarProvider>
        {children}
      </PodcastPlayerProvider>
    </QueryClientProvider>,
  });
  return { player: result, audio: document.querySelector("audio")! };
}

test("hovering Podcasts shows the current chapter and working playback controls, without replacing navigation", async () => {
  const { player, audio } = mount();
  expect(screen.queryByRole("region", { name: "Podcast Mini Player" })).toBeNull();
  act(() => player.current.enqueue(episode, "My Radio"));
  await act(() => player.current.play(episode, { title: "My Radio" }, 110));
  expect(player.current.queue).toHaveLength(0);
  expect(audio.currentTime).toBe(110);
  fireEvent.seeked(audio);
  const destination = screen.getByRole("button", { name: /^Podcasts/ });
  fireEvent.mouseEnter(destination);
  const panel = within(await screen.findByRole("region", { name: "Podcast Mini Player" }));
  expect(panel.getByText("Chapter One")).toBeTruthy();
  expect(panel.getByText("My Radio")).toBeTruthy();
  expect(panel.getByText("My Radio").closest("section")?.querySelector("img")?.src).toBe("https://example.org/chapter.jpg");
  fireEvent.change(panel.getByRole("combobox", { name: "Speed" }), { target: { value: "175" } });
  expect(audio.playbackRate).toBe(1.75);
  fireEvent.click(panel.getByRole("button", { name: "Forward 30 Seconds" }));
  expect(audio.currentTime).toBe(140);
  fireEvent.click(panel.getByRole("switch", { name: "Skip Silences" }));
  expect(panel.getByText("Download this episode to skip silences.")).toBeTruthy();
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.click(destination);
  expect(navigate).toHaveBeenCalledTimes(1);
});

test("a download completed mid-playback activates silence skipping, and disabling it cancels pending analysis", async () => {
  const { player } = mount();
  await act(() => player.current.play(episode, { title: "My Radio" }));
  const blob = new Blob(["audio"]);
  const download = spyOn(Downloads, "getDownload").mockResolvedValue({ audio: blob } as Downloads.StoredDownload);
  const analyze = spyOn(Silence, "analyzeSilence").mockImplementation(async () => new Promise(() => {}));
  restores.push(() => { download.mockRestore(); analyze.mockRestore(); });
  act(() => player.current.updateSettings({ skipSilence: true }));
  expect(player.current.silenceStatus).toBe("unavailable");
  expect(analyze).not.toHaveBeenCalled();
  act(() => { cache.setQueryData(Downloads.podcastDownloadQueryKey(did, episode.id), true); });
  await waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
  const signal = analyze.mock.calls[0]![1]!.signal!;
  expect(signal.aborted).toBe(false);
  act(() => player.current.updateSettings({ skipSilence: false }));
  expect(player.current.silenceStatus).toBe("off");
  expect(signal.aborted).toBe(true);
});

test("detected pauses are skipped during playback and never after switching off", async () => {
  const { player, audio } = mount();
  await act(() => player.current.play(episode, { title: "My Radio" }));
  const download = spyOn(Downloads, "getDownload").mockResolvedValue({ audio: new Blob(["audio"]) } as Downloads.StoredDownload);
  const analyze = spyOn(Silence, "analyzeSilence").mockResolvedValue([{ start: 5, end: 7.5 }]);
  restores.push(() => { download.mockRestore(); analyze.mockRestore(); });
  act(() => {
    cache.setQueryData(Downloads.podcastDownloadQueryKey(did, episode.id), true);
    player.current.updateSettings({ skipSilence: true });
  });
  await waitFor(() => expect(player.current.silenceStatus).toBe("active"));
  audio.currentTime = 6;
  fireEvent.play(audio);
  await waitFor(() => expect(audio.currentTime).toBe(7.5));
  act(() => player.current.updateSettings({ skipSilence: false }));
  audio.currentTime = 6;
  await waitFor(() => expect(player.current.currentTime).toBe(6));
  expect(audio.currentTime).toBe(6);
  fireEvent.pause(audio);
});

test("a rejected play request leaves the episode in Up Next", async () => {
  const { player, audio } = mount();
  const blocked = spyOn(audio, "play").mockRejectedValueOnce(new Error("Playback blocked"));
  restores.push(() => blocked.mockRestore());
  act(() => player.current.enqueue(episode, "My Radio"));
  await act(() => player.current.playQueued(episode.id));
  expect(player.current.queue).toEqual([{ episodeId: episode.id, showId: episode.showId }]);
});

test("floating playback expands, minimizes and closes without losing Up Next", async () => {
  const { player, audio } = mount();
  await act(() => player.current.play(episode, { title: "My Radio" }, 110));
  fireEvent.seeked(audio);
  const panel = within(await screen.findByRole("region", { name: "Floating Podcast Player" }));
  expect(panel.getByText("Chapter One")).toBeTruthy();
  fireEvent.click(panel.getByRole("button", { name: "Expand Podcast Player" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(episode.title)).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.querySelector("audio")).toBe(audio);
  expect(audio.currentTime).toBe(110);
  act(() => player.current.enqueue({ ...episode, id: "next" }, "My Radio"));
  fireEvent.click(panel.getByRole("button", { name: "Close Podcast Player" }));
  expect(player.current.nowPlaying).toBeNull();
  expect(player.current.queue.map(item => item.episodeId)).toEqual(["next"]);
  expect(audio.hasAttribute("src")).toBe(false);
  expect(screen.queryByRole("region", { name: "Floating Podcast Player" })).toBeNull();
});
