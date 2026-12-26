"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

/** Reconcile badges once per frame when this viewer's cached feed data changes. */
export function useEntriesCacheEpoch(viewerDid?: string): number {
  const queryClient = useQueryClient();
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    if (!viewerDid) return;
    const cache = queryClient.getQueryCache();
    const isViewerFeed = (key: readonly unknown[]) =>
      key[1] === viewerDid && (key[0] === "entries" || key[0] === "aggregateEntries");
    const previous = new WeakMap<object, unknown>();
    for (const query of cache.getAll()) {
      if (isViewerFeed(query.queryKey)) previous.set(query, query.state.data);
    }
    let frame: number | null = null;
    const unsub = cache.subscribe(({ type, query }) => {
      if (type !== "added" && type !== "updated" && type !== "removed") return;
      if (!isViewerFeed(query.queryKey)) return;
      // Fetch status changes and structurally shared writes leave cached rows intact.
      const data = type === "removed" ? undefined : query.state.data;
      if (previous.get(query) === data) return;
      previous.set(query, data);
      if (frame != null) return;

      const runBump = () => {
        frame = null;
        setEpoch((e) => e + 1);
      };

      frame =
        typeof requestAnimationFrame === "function"
          ? requestAnimationFrame(runBump)
          : (setTimeout(runBump, 0) as unknown as number);
    });

    return () => {
      unsub();
      if (frame != null) {
        if (typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(frame);
        } else if (typeof clearTimeout === "function") {
          clearTimeout(frame);
        }
      }
    };
  }, [queryClient, viewerDid]);

  return epoch;
}
