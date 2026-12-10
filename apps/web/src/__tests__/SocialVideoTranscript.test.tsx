import { afterEach, describe, expect, it, mock } from "bun:test";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { SocialVideoTranscript } from "@/components/Social/SocialVideoTranscript";
import { useSocialVideoTranscript } from "@/components/Social/useSocialVideoTranscript";

afterEach(cleanup);

function makeTrack(kind: string, mode: TextTrackMode = "disabled") {
  return Object.assign(new window.EventTarget(), {
    kind, mode, cues: [] as { text: string; startTime: number; endTime: number }[],
  });
}

describe("Social video transcript", () => {
  it("discovers speech tracks, follows streamed cue additions, and keeps captions independent of the transcript", () => {
    const current = document.createElement("video");
    const metadata = makeTrack("metadata");
    const caption = makeTrack("captions");
    const tracks = Object.assign(new window.EventTarget(), { 0: metadata, 1: caption, length: 1 });
    Object.defineProperty(current, "textTracks", { value: tracks });
    const ref = { current };
    const { result, rerender } = renderHook(({ open }) => useSocialVideoTranscript(ref, "fixture", 0, open), {
      initialProps: { open: false },
    });
    expect(result.current.available).toBe(false);
    act(() => { tracks.length = 2; tracks.dispatchEvent(new window.Event("addtrack")); });
    expect(result.current.available).toBe(true);
    expect(caption.mode).toBe("disabled");
    rerender({ open: true });
    expect(caption.mode).toBe("hidden");
    act(() => {
      caption.cues.push({ text: "At the edge.", startTime: 3, endTime: 7 });
      fireEvent.progress(current);
    });
    expect(result.current.cues).toEqual([{ text: "At the edge.", start: 3, end: 7 }]);
    act(() => result.current.toggleCaptions());
    expect(caption.mode).toBe("showing");
    expect(result.current.captionsEnabled).toBe(true);
    rerender({ open: false });
    expect(caption.mode).toBe("showing");
    act(() => result.current.toggleCaptions());
    expect(caption.mode).toBe("disabled");
    rerender({ open: true });
    act(() => { tracks.length = 1; tracks.dispatchEvent(new window.Event("removetrack")); });
    expect(result.current.available).toBe(false);
    expect(result.current.cues).toEqual([]);
  });

  it("seeks to the selected line and marks only current intervals", () => {
    const onSeek = mock(() => {});
    const onClose = mock(() => {});
    const cues = [{ start: 0, end: 5, text: "First line" }, { start: 5, end: 8, text: "Second line" }];
    render(<SocialVideoTranscript cues={cues} currentTime={5} onSeek={onSeek} onClose={onClose} />);
    expect(screen.getByRole("button", { name: /First line/ }).hasAttribute("aria-current")).toBe(false);
    const second = screen.getByRole("button", { name: /Second line/ });
    expect(second.getAttribute("aria-current")).toBe("time");
    fireEvent.click(second);
    expect(onSeek).toHaveBeenCalledWith(5);
    fireEvent.click(screen.getByRole("button", { name: "Close Transcript" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
