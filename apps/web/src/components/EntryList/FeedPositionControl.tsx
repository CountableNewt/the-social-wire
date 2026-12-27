"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Virtualizer } from "@tanstack/react-virtual";
import { Button } from "@/components/ui/button";
import type { EntryListItem } from "@/lib/atprotoClient";
import { toast } from "@/lib/toast";
import { readRemoteFeedPositions, writeRemoteFeedPosition } from "@/lib/feedPositionSync";
import {
  findFeedResumeIndex, loadReaderFeedPosition, storeReaderFeedPosition,
  type ReaderFeedPosition, type ReaderFeedPositionKey,
} from "@/lib/readerFeedPosition";

const POSITION_TOAST = "feed-position";

interface Props {
  did: string;
  positionKey: ReaderFeedPositionKey;
  entries: EntryListItem[];
  rootRef: RefObject<HTMLDivElement | null>;
  virtualizer: Virtualizer<HTMLDivElement, Element>;
  hasNextPage: boolean;
  fetching: boolean;
  failed: boolean;
  cursor?: string;
  fetchNextPage: () => Promise<unknown>;
}

export function FeedPositionControl({ did, positionKey, rootRef, entries, virtualizer, hasNextPage, fetching, failed, cursor, fetchNextPage }: Props) {
  const [resume, setResume] = useState<ReaderFeedPosition | undefined>(() => loadReaderFeedPosition(did, positionKey));
  const [jumping, setJumping] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const requestedCursors = useRef(new Set<string>());
  const [completedCursor, setCompletedCursor] = useState<string>();
  const latestEntries = useRef(entries);
  useLayoutEffect(() => { latestEntries.current = entries; }, [entries]);

  useEffect(() => {
    let active = true;
    let interacted = false;
    let gestureTimer: ReturnType<typeof setTimeout> | undefined;
    let last = loadReaderFeedPosition(did, positionKey);
    let pending: ReaderFeedPosition | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void readRemoteFeedPositions(did).then(positions => {
      const remote = positions[positionKey];
      if (active && remote && (!last || Date.parse(remote.updatedAt) > Date.parse(last.updatedAt))) {
        last = remote;
        storeReaderFeedPosition(did, positionKey, remote);
        setResume(remote);
      } else if (active && last && (!remote || Date.parse(last.updatedAt) > Date.parse(remote.updatedAt)) && !pending) {
        void writeRemoteFeedPosition(did, positionKey, last).catch(() => {});
      }
    }).catch(() => {});
    const root = rootRef.current;
    function flush() {
      clearTimeout(timer);
      if (!pending) return;
      const position = pending;
      pending = undefined;
      void writeRemoteFeedPosition(did, positionKey, position).catch(() => {});
    }
    function scroll() {
      if (!root || !interacted) return;
      beginGesture();
      const item = virtualizer.getVirtualItemForOffset(root.scrollTop);
      const entry = item && latestEntries.current[item.end <= root.scrollTop ? item.index + 1 : item.index];
      if (!entry || last?.entryId === entry.entryId || !Number.isFinite(Date.parse(entry.publishedAt))) return;
      last = { entryId: entry.entryId, publishedAt: entry.publishedAt, updatedAt: new Date().toISOString() };
      pending = last;
      storeReaderFeedPosition(did, positionKey, last);
      clearTimeout(timer);
      timer = setTimeout(flush, 6000);
    }
    function endGesture() {
      interacted = false;
      clearTimeout(gestureTimer);
    }
    function beginGesture() {
      interacted = true;
      clearTimeout(gestureTimer);
      gestureTimer = setTimeout(endGesture, 400);
    }
    const interact = (event: Event) => {
      if (event.type === "keydown" && !["ArrowDown", "ArrowUp", "PageDown", "PageUp", "End", "Home", " "].includes((event as KeyboardEvent).key)) return;
      beginGesture();
    };
    const visibility = () => { if (document.hidden) flush(); };
    const inputs = ["pointerdown", "wheel", "touchstart", "keydown"];
    for (const event of inputs) root?.addEventListener(event, interact, { passive: true });
    root?.addEventListener("scroll", scroll, { passive: true });
    root?.addEventListener("scrollend", endGesture);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", flush);
    return () => {
      active = false;
      endGesture();
      flush();
      for (const event of inputs) root?.removeEventListener(event, interact);
      root?.removeEventListener("scroll", scroll);
      root?.removeEventListener("scrollend", endGesture);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", flush);
    };
  }, [did, positionKey, rootRef, virtualizer]);

  useEffect(() => {
    if (!jumping || !resume) return;
    // Let the new page commit its rows and virtual measurements before scrolling.
    const timer = window.setTimeout(() => {
      const requested = requestedCursors.current;
      const repeated = cursor != null && requested.has(cursor) && completedCursor != null && !fetching;
      const searchFinished = !hasNextPage || !cursor || repeated || (requested.size >= 5 && !fetching && completedCursor != null);
      const index = findFeedResumeIndex(entries, resume, searchFinished && !failed);
      if (index >= 0) {
        virtualizer.scrollToIndex(index, { align: "start" });
        setResume(undefined);
        setJumping(false);
        return;
      }
      if (fetching) return;
      if (!cursor || searchFinished || (failed && requested.size > 0)) {
        setJumping(false);
        if (failed) toast.error("Could Not Load the Saved Position", { id: POSITION_TOAST });
        else toast.info("Saved Position Is Outside the Loaded Stories", { id: POSITION_TOAST });
        return;
      }
      if (requested.has(cursor)) return;
      requested.add(cursor);
      setCompletedCursor(undefined);
      void fetchNextPage().then(() => setCompletedCursor(cursor)).catch(() => {
        if (!mounted.current) return;
        setJumping(false);
        toast.error("Could Not Load the Saved Position", { id: POSITION_TOAST });
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [jumping, resume, entries, hasNextPage, fetching, failed, cursor, completedCursor, fetchNextPage, virtualizer]);

  if (!resume || entries[0]?.entryId === resume.entryId) return null;
  return (
    <div data-feed-position-control className="flex shrink-0 justify-center py-1">
      <Button type="button" variant="outline" size="sm" disabled={jumping} onClick={() => {
        requestedCursors.current.clear();
        setCompletedCursor(undefined);
        toast.close(POSITION_TOAST);
        setJumping(true);
      }}>{jumping ? "Finding Saved Position…" : "Resume Where You Left Off"}</Button>
    </div>
  );
}
