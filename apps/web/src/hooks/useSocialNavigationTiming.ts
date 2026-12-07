"use client";

import { useEffect, useRef } from "react";

let navigationStart: number | undefined;

export function startSocialNavigationTiming() {
  navigationStart = performance.now();
}

/** Separate a delayed route commit from waiting for moderated posts after mount. */
export function useSocialNavigationTiming(hasPosts: boolean) {
  const start = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (navigationStart !== undefined) {
      start.current = navigationStart;
      navigationStart = undefined;
    }
    return measureFrame("socialwire.social.click-to-shell", start.current);
  }, []);
  useEffect(() => {
    if (hasPosts) return measureFrame("socialwire.social.click-to-posts", start.current, () => { start.current = undefined; });
  }, [hasPosts]);
}

function measureFrame(name: string, start: number | undefined, complete?: () => void) {
  if (start === undefined || typeof requestAnimationFrame !== "function") return;
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      performance.clearMeasures(name);
      performance.measure(name, { start, end: performance.now() });
      complete?.();
    });
  });
  return () => cancelAnimationFrame(frame);
}
