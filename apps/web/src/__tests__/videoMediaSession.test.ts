import { expect, it } from "bun:test";
import { bindVideoMediaSession } from "@/components/Social/videoMediaSession";

it("routes hardware seeking to the last played video until its owner unmounts", () => {
  const previous = Object.getOwnPropertyDescriptor(navigator, "mediaSession");
  const handlers = new Map<
    MediaSessionAction,
    MediaSessionActionHandler | null
  >();
  Object.defineProperty(navigator, "mediaSession", {
    configurable: true,
    value: {
      setActionHandler(
        action: MediaSessionAction,
        handler: MediaSessionActionHandler | null,
      ) {
        handlers.set(action, handler);
      },
    },
  });
  try {
    const first = document.createElement("video");
    const second = document.createElement("video");
    Object.defineProperty(second, "duration", { value: 75 });
    const releaseFirst = bindVideoMediaSession(first, "First");
    const releaseSecond = bindVideoMediaSession(second, "Second");
    releaseFirst();
    handlers.get("seekforward")?.({ action: "seekforward" });
    expect(second.currentTime).toBe(10);
    handlers.get("seekbackward")?.({ action: "seekbackward", seekOffset: 4 });
    expect(second.currentTime).toBe(6);
    handlers.get("seekto")?.({ action: "seekto", seekTime: 80 });
    expect(second.currentTime).toBe(75);
    expect(first.currentTime).toBe(0);
    releaseSecond();
    expect(handlers.get("play")).toBeNull();
  } finally {
    if (previous) Object.defineProperty(navigator, "mediaSession", previous);
    else Reflect.deleteProperty(navigator, "mediaSession");
  }
});
