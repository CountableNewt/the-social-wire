"use client";

import { useEffect, useState, type RefObject } from "react";
import type Hls from "hls.js";
import { loadSocialVideoHls } from "@/lib/socialVideoPlayback";

export function useSocialVideoSource(
  ref: RefObject<HTMLVideoElement | null>,
  src: string,
) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let disposed = false;
    let started = false;
    let engine: Hls | undefined;
    async function start() {
      if (started || disposed) return;
      started = true;
      try {
        // Shared test providers can supply a direct media file rather than HLS.
        if (/\.(mp4|webm|mov|ogg)$/i.test(new URL(src).pathname)) {
          element!.src = src;
          return;
        }
        const Hls = await loadSocialVideoHls();
        if (disposed) return;
        if (Hls.isSupported()) {
          engine = new Hls({
            capLevelToPlayerSize: true,
            maxBufferLength: 10,
            maxMaxBufferLength: 20,
            backBufferLength: 10,
          });
          engine.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal && !disposed) {
              engine?.destroy();
              engine = undefined;
              setFailed(true);
            }
          });
          engine.loadSource(src);
          engine.attachMedia(element!);
        } else if (element!.canPlayType("application/vnd.apple.mpegurl")) {
          element!.src = src;
        } else setFailed(true);
      } catch {
        if (!disposed) setFailed(true);
      }
    }
    const observer =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) {
                observer?.disconnect();
                void start();
              }
            },
            { rootMargin: "200px" },
          );
    if (observer) observer.observe(element);
    else void start();
    return () => {
      disposed = true;
      observer?.disconnect();
      engine?.destroy();
      element.removeAttribute("src");
      element.load();
    };
  }, [ref, src, attempt]);
  function retry() {
    setFailed(false);
    setAttempt((value) => value + 1);
  }
  return { failed, attempt, retry, onError: () => setFailed(true) };
}
