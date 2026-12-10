"use client";

import { effectiveEntryReadState } from "@/lib/pendingReadStateOverlay";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer, type VirtualItem } from "@tanstack/react-virtual";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { useKeyboardShortcutHandlers } from "@/contexts/KeyboardShortcutsContext";
import { useSaveReadLaterEntryMutation } from "@/hooks/useLatrSaved";
import { OUTBOUND_WINDOW_FEATURES } from "@/lib/outboundLinks";
import { normalizeHttpUrlToHttps } from "@/lib/publicResourceUrl";
import { FeedPositionControl } from "./FeedPositionControl";
import { EntryRow } from "./EntryRow";
import { EntryListScrollSnapshot } from "./EntryListScrollSnapshot";
import type { EntryListVirtualPaneProps } from "./EntryListVirtualPane.types";
import {
  shouldFillViewportFetch,
  shouldScrollNearEndFetch,
} from "@/lib/entryListPaginationTriggers";
import {
  loadEntryListScrollOffset,
  saveEntryListScrollOffset,
} from "@/lib/entryListScrollState";

/**
 * Isolated virtual list so we can remount it when the filter changes and reset
 * TanStack Virtual measurements (avoids overlapping rows / stray borders).
 */
export function EntryListVirtualPane({
  positionKey,
  viewerDid,
  cursor,
  visibleEntries,
  selectedEntryId,
  resolvingEntryId = null,
  onSelectEntry,
  isEntryRead,
  pendingEntryReadState,
  readIndicatorsEnabled,
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  fetchNextPage,
  scrollStateKey,
  scrollContainerRef,
  publicationById,
  markEntryRead,
  markEntryUnread,
}: EntryListVirtualPaneProps) {
  const localParentRef = useRef<HTMLDivElement>(null);
  const parentRef = scrollContainerRef ?? localParentRef;
  const loaderNodeRef = useRef<HTMLDivElement | null>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const scrollTopRef = useRef(positionKey ? 0 : loadEntryListScrollOffset(scrollStateKey));
  const previousMeasurements = useRef<VirtualItem[]>([]);
  const previousEntries = useRef<EntryListVirtualPaneProps["visibleEntries"] | undefined>(undefined);
  const fetchNextPageRef = useRef(fetchNextPage);
  fetchNextPageRef.current = fetchNextPage;
  const hasNextPageRef = useRef(hasNextPage);
  hasNextPageRef.current = hasNextPage;
  const isFetchingNextPageRef = useRef(isFetchingNextPage);
  isFetchingNextPageRef.current = isFetchingNextPage;

  const virtualCount =
    hasNextPage ? visibleEntries.length + 1 : visibleEntries.length;

  const disconnectLoaderObserver = useCallback(() => {
    observerRef.current?.disconnect();
    observerRef.current = null;
  }, []);

  const attachLoaderObserver = useCallback(
    (loader: HTMLDivElement) => {
      disconnectLoaderObserver();
      if (!hasNextPage || isFetchingNextPage || isFetchNextPageError) return;

      const root = parentRef.current;
      if (!root) return;

      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            void fetchNextPageRef.current();
          }
        },
        { root, rootMargin: "240px", threshold: 0 }
      );
      observer.observe(loader);
      observerRef.current = observer;
    },
    [disconnectLoaderObserver, hasNextPage, isFetchingNextPage, isFetchNextPageError, parentRef]
  );

  const loaderRef = useCallback(
    (node: HTMLDivElement | null) => {
      loaderNodeRef.current = node;
      if (!node) {
        disconnectLoaderObserver();
        return;
      }
      attachLoaderObserver(node);
    },
    [attachLoaderObserver, disconnectLoaderObserver]
  );

  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage || isFetchNextPageError) {
      disconnectLoaderObserver();
      return;
    }
    const loader = loaderNodeRef.current;
    if (loader) attachLoaderObserver(loader);
  }, [
    attachLoaderObserver,
    disconnectLoaderObserver,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    visibleEntries.length,
  ]);

  useEffect(() => {
    return () => disconnectLoaderObserver();
  }, [disconnectLoaderObserver]);

  useEffect(() => {
    const root = parentRef.current;
    if (!root) return;

    scrollTopRef.current = root.scrollTop;
    const rememberScrollTop = () => {
      scrollTopRef.current = root.scrollTop;
      saveEntryListScrollOffset(scrollStateKey, root.scrollTop);
    };
    root.addEventListener("scroll", rememberScrollTop, { passive: true });
    return () => {
      saveEntryListScrollOffset(scrollStateKey, scrollTopRef.current);
      root.removeEventListener("scroll", rememberScrollTop);
    };
  }, [scrollStateKey, parentRef]);

  useEffect(() => {
    const root = parentRef.current;
    if (!root || !hasNextPage || isFetchingNextPage || isFetchNextPageError) return;

    const maybeFetch = () => {
      if (isFetchingNextPageRef.current || !hasNextPageRef.current) return;
      const rootEl = parentRef.current;
      if (!rootEl) return;
      if (
        shouldFillViewportFetch({
          scrollHeight: rootEl.scrollHeight,
          clientHeight: rootEl.clientHeight,
          hasNextPage: hasNextPageRef.current,
          isFetchingNextPage: isFetchingNextPageRef.current,
        }) ||
        shouldScrollNearEndFetch({
          scrollTop: rootEl.scrollTop,
          scrollHeight: rootEl.scrollHeight,
          clientHeight: rootEl.clientHeight,
        })
      ) {
        void fetchNextPageRef.current();
      }
    };

    maybeFetch();
    root.addEventListener("scroll", maybeFetch, { passive: true });
    return () => root.removeEventListener("scroll", maybeFetch);
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, visibleEntries.length, parentRef]);

  const getItemKey = useCallback(
    (index: number) => visibleEntries[index]?.entryId ?? "loader",
    [visibleEntries]
  );

  const captureScrollTop = useCallback(() => {
    const root = parentRef.current;
    if (root) scrollTopRef.current = root.scrollTop;
  }, [parentRef]);

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's internal store is not React-memoizable
  const virtualizer = useVirtualizer({
    count: virtualCount,
    getItemKey,
    getScrollElement: () => parentRef.current,
    initialOffset: () => positionKey ? 0 : loadEntryListScrollOffset(scrollStateKey),
    estimateSize: () => 130,
    initialRect: { width: 0, height: 800 },
    gap: 8,
    overscan: 5,
  });

  const items = virtualizer.getVirtualItems();
  useLayoutEffect(() => {
    const root = parentRef.current;
    if (!root) return;
    const before = previousMeasurements.current;
    // Ref measurements can change sizes after render but before this effect.
    virtualizer.getTotalSize();
    const after = virtualizer.measurementsCache;
    const offset = scrollTopRef.current;
    if (previousEntries.current !== visibleEntries) {
      // Keep the article crossing the viewport edge at its existing offset.
      // Following articles provide a fallback when the unread filter removes it.
      const first = before.findIndex(item => item.end > offset);
      const positions = new Map(after.map(item => [item.key, item.start]));
      let nextOffset = offset;
      if (offset > 0 && first !== -1) {
        for (let index = first; index < before.length; index++) {
          const anchor = before[index];
          const start = positions.get(anchor.key);
          if (start === undefined || anchor.key === "loader") continue;
          nextOffset += start - anchor.start;
          break;
        }
      }
      // Write only when rows above the anchor moved. The snapshot can trail the
      // compositor during a fling across a long commit, so rewriting an unchanged
      // offset (e.g. a page appended below) would snap the reader back to it.
      if (nextOffset !== offset) root.scrollTop = Math.max(0, nextOffset);
    }
    // TanStack owns resize-only corrections; its scroll event may arrive later.
    scrollTopRef.current = root.scrollTop;
    previousEntries.current = visibleEntries;
    previousMeasurements.current = after;
  });

  const [focusedEntryId, setFocusedEntryId] = useState<string | null>(null);
  const saveLaterMut = useSaveReadLaterEntryMutation();
  const resolvedFocusedIndex = useMemo(() => {
    if (!focusedEntryId) return -1;
    return visibleEntries.findIndex((entry) => entry.entryId === focusedEntryId);
  }, [focusedEntryId, visibleEntries]);
  const focusedEntry = resolvedFocusedIndex >= 0 ? visibleEntries[resolvedFocusedIndex] : undefined;

  const firstItem = items[0];
  const lastItem = items.at(-1);
  const paddingTop = firstItem?.start ?? 0;
  const paddingBottom = lastItem
    ? Math.max(0, virtualizer.getTotalSize() - lastItem.end)
    : 0;

  useKeyboardShortcutHandlers({
    nextItem: () => {
      if (visibleEntries.length === 0) return false;
      const nextIndex =
        resolvedFocusedIndex < 0
          ? 0
          : Math.min(visibleEntries.length - 1, resolvedFocusedIndex + 1);
      const next = visibleEntries[nextIndex];
      if (!next) return false;
      setFocusedEntryId(next.entryId);
      virtualizer.scrollToIndex(nextIndex, { align: "auto" });
      return true;
    },
    previousItem: () => {
      if (visibleEntries.length === 0) return false;
      const prevIndex =
        resolvedFocusedIndex <= 0 ? 0 : resolvedFocusedIndex - 1;
      const prev = visibleEntries[prevIndex];
      if (!prev) return false;
      setFocusedEntryId(prev.entryId);
      virtualizer.scrollToIndex(prevIndex, { align: "auto" });
      return true;
    },
    openItem: () => {
      if (!focusedEntry) return false;
      onSelectEntry(focusedEntry.entryId, focusedEntry);
      return true;
    },
    openOriginal: () => {
      const targetUrl = focusedEntry?.originalUrl
        ? normalizeHttpUrlToHttps(focusedEntry.originalUrl)
        : undefined;
      if (!targetUrl) return false;
      window.open(targetUrl, "_blank", OUTBOUND_WINDOW_FEATURES);
      return true;
    },
    toggleRead: () => {
      if (!focusedEntry || !readIndicatorsEnabled) return false;
      const read = effectiveEntryReadState(
        focusedEntry.entryId,
        focusedEntry.isRead,
        isEntryRead,
        pendingEntryReadState,
      );
      if (read) markEntryUnread(focusedEntry.entryId);
      else markEntryRead(focusedEntry.entryId);
      return true;
    },
    saveItem: () => {
      if (!focusedEntry) return false;
      saveLaterMut.mutate({
        entryId: focusedEntry.entryId,
        url: focusedEntry.originalUrl,
        title: focusedEntry.title,
        excerpt: focusedEntry.summary,
      });
      return true;
    },
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      {positionKey && viewerDid && (
        <FeedPositionControl
          did={viewerDid}
          positionKey={positionKey}
          rootRef={parentRef}
          entries={visibleEntries}
          virtualizer={virtualizer}
          hasNextPage={hasNextPage}
          fetching={isFetchingNextPage}
          failed={!!isFetchNextPageError}
          cursor={cursor}
          fetchNextPage={fetchNextPage}
        />
      )}
      <div
        ref={parentRef}
        data-entry-list-scroll
        style={{ overflowAnchor: "none" }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain pt-2"
      >
        <div
          style={{ paddingTop, paddingBottom }}
          className="flex w-full flex-col gap-2"
        >
          <EntryListScrollSnapshot captureScrollTop={captureScrollTop}>
          {items.map((virtualItem) => {
            const isLoaderRow = virtualItem.index === visibleEntries.length;

            if (isLoaderRow) {
              return (
                <div
                  key="loader"
                  ref={loaderRef}
                  data-entry-list-loader
                  style={{
                    height: virtualItem.size,
                  }}
                  className="flex w-full items-center justify-center px-2"
                >
                  {isFetchNextPageError ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void fetchNextPage()}
                    >
                      Could Not Load More — Retry
                    </Button>
                  ) : (
                    <Skeleton className="h-10 w-full rounded-md" />
                  )}
                </div>
              );
            }

            const entry = visibleEntries[virtualItem.index];
            const isKeyboardFocused = focusedEntry?.entryId === entry.entryId;
            return (
              <div
                key={entry.entryId}
                ref={virtualizer.measureElement}
                className={
                  isKeyboardFocused
                    ? "w-full rounded-2xl ring-2 ring-primary/60 ring-offset-2 ring-offset-background"
                    : "w-full"
                }
                data-index={virtualItem.index}
                data-entry-id={entry.entryId}
                data-keyboard-focused={isKeyboardFocused ? "true" : undefined}
              >
                <EntryRow
                  entry={entry}
                  isSelected={selectedEntryId === entry.entryId}
                  isResolving={resolvingEntryId === entry.entryId}
                  onSelect={onSelectEntry}
                  isRead={effectiveEntryReadState(entry.entryId, entry.isRead, isEntryRead, pendingEntryReadState)}
                  readIndicatorsEnabled={readIndicatorsEnabled}
                  onMarkEntryRead={markEntryRead}
                  onMarkEntryUnread={markEntryUnread}
                  publication={
                    entry.publicationId
                      ? publicationById.get(entry.publicationId)
                      : undefined
                  }
                />
              </div>
            );
          })}
          </EntryListScrollSnapshot>
        </div>
      </div>
    </div>
  );
}
