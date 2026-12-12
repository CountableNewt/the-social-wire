import { afterEach, expect, it, spyOn } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Navigation from "next/navigation";
import {
  StreamPlayerProvider,
  useStreamPlayer,
} from "@/components/media/StreamPlayerProvider";
import * as Playback from "@/lib/socialVideoPlayback";
import type Hls from "hls.js";

afterEach(cleanup);

function WatchButton({ mini = false }: { mini?: boolean }) {
  const { watchStream } = useStreamPlayer();
  return (
    <button
      onClick={() =>
        watchStream({
          handle: "xan.lol",
          title: "Minecraft",
          did: "did:plc:xan",
        }, mini ? "mini" : "theater")
      }
    >
      {mini ? "Start Mini Player" : "Watch Stream"}
    </button>
  );
}

it("preserves the live media element across chat, picture-in-picture and client navigation", async () => {
  const path = spyOn(Navigation, "usePathname").mockReturnValue(
    "/media/streams",
  );
  const hls = spyOn(Playback, "loadSocialVideoHls").mockResolvedValue({
    isSupported: () => false,
  } as typeof Hls);
  const canPlay = spyOn(
    window.HTMLMediaElement.prototype,
    "canPlayType",
  ).mockReturnValue("maybe");
  const load = spyOn(
    window.HTMLMediaElement.prototype,
    "load",
  ).mockImplementation(() => {});
  const client = new QueryClient();
  try {
    const content = () => (
      <QueryClientProvider client={client}>
        <StreamPlayerProvider>
          <WatchButton />
          <WatchButton mini />
        </StreamPlayerProvider>
      </QueryClientProvider>
    );
    const view = render(content());
    const trigger = screen.getByRole("button", { name: "Watch Stream" });
    trigger.focus();
    fireEvent.click(trigger);
    const video = await screen.findByLabelText("Minecraft");
    await waitFor(() =>
      expect(video.getAttribute("src")).toBe(
        "https://stream.place/xrpc/place.stream.playback.getLivePlaylist?streamer=did%3Aplc%3Axan",
      ),
    );
    expect(screen.queryByLabelText("Seek")).toBeNull();
    const frame = screen.getByTitle("Interactive Streamplace Chat");
    const full = screen.getByRole("region", { name: "Stream Player" });
    fireEvent.click(screen.getByRole("button", { name: "Theater Mode" }));
    expect(full.dataset.theater).toBe("true");
    fireEvent.keyDown(full, { key: "t" });
    expect(frame.closest("[inert]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Chat" }));
    expect(screen.getByTitle("Interactive Streamplace Chat")).toBe(frame);
    fireEvent.click(screen.getByRole("button", { name: "Close Chat Panel" }));
    expect(frame.closest("[inert]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Picture-in-Picture" }));
    const mini = screen.getByRole("region", { name: "Stream Mini Player" });
    expect(mini.contains(video)).toBe(true);
    expect(screen.queryByTitle("Interactive Streamplace Chat")).toBeNull();
    expect(screen.queryByRole("group", { name: "Video Controls" })).toBeNull();
    fireEvent.click(video);
    expect(mini.dataset.touchOverlay).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Expand Player" }));
    expect(
      screen.getByRole("region", { name: "Stream Player" }).contains(video),
    ).toBe(true);
    path.mockReturnValue("/read");
    view.rerender(content());
    expect(
      screen
        .getByRole("region", { name: "Stream Mini Player" })
        .contains(video),
    ).toBe(true);
    path.mockReturnValue("/media/streams");
    view.rerender(content());
    expect(
      screen
        .getByRole("region", { name: "Stream Mini Player" })
        .contains(video),
    ).toBe(true);
    expect(hls).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close Player" }));
    expect(video.isConnected).toBe(false);
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Start Mini Player" }));
    await screen.findByRole("region", { name: "Stream Mini Player" });
    expect(screen.queryByTitle("Interactive Streamplace Chat")).toBeNull();
  } finally {
    cleanup();
    client.clear();
    load.mockRestore();
    canPlay.mockRestore();
    hls.mockRestore();
    path.mockRestore();
  }
});
