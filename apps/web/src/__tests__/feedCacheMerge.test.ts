import { describe, expect, it } from "bun:test";
import type { InfiniteData } from "@tanstack/react-query";

import type { EntriesPage } from "@/hooks/useEntries";
import {
  mergeFeedRefreshForFilter,
  mergeVisibleFeedRefresh,
  unreadFeedPlaceholder,
} from "@/lib/feedCacheMerge";

function cachedFeed(): InfiniteData<EntriesPage, string | undefined> {
  return {
    pages: [
      {
        entries: [
          {
            entryId: "at://did:plc:alice/site.standard.document/unread",
            title: "Unread",
            publishedAt: "2026-01-02T00:00:00.000Z",
            isRead: false,
          },
          {
            entryId: "at://did:plc:alice/site.standard.document/read",
            title: "Read",
            publishedAt: "2026-01-01T00:00:00.000Z",
            isRead: true,
          },
        ],
        cursor: "all-cursor",
      },
    ],
    pageParams: [undefined],
  };
}

function doc(title: string, publishedAt: string): EntriesPage["entries"][number] {
  return { entryId: `at://did:plc:alice/site.standard.document/${title}`, title, publishedAt, isRead: false };
}

describe("feed cache filtering", () => {
  const page = (newest: number): EntriesPage => ({
    entries: Array.from({ length: 50 }, (_, index) => {
      const id = newest - index;
      return doc(String(id), new Date(id * 1000).toISOString());
    }),
    cursor: `before-${newest - 49}`,
  });
  const history = { pages: [page(100), page(50)], pageParams: [undefined, "before-51"] };

  it("continues from the refreshed cursor when 60 arrivals separate the head from two cached pages", () => {
    for (const filter of ["all", "unread"] as const) {
      for (const merge of [mergeFeedRefreshForFilter, mergeVisibleFeedRefresh]) {
        const refreshed = merge(history, page(160), filter);
        expect(refreshed.pages.at(-1)?.cursor).toBe("before-111");
        expect(refreshed.pageParams).toEqual([undefined]);
        expect(refreshed.pages).toEqual([page(160)]);
      }
    }
  });

  it("resumes after a disjoint full page even when publication dates predate cached articles", () => {
    const fresh = page(160);
    for (const entry of fresh.entries) entry.publishedAt = "1960-01-01T00:00:00.000Z";
    const refreshed = mergeFeedRefreshForFilter(history, fresh, "all");
    expect(refreshed.pages).toEqual([fresh]);
    expect(refreshed.pageParams).toEqual([undefined]);
  });

  it("retains the loaded All tail and its continuation when the new head overlaps", () => {
    const refreshed = mergeFeedRefreshForFilter(history, page(110), "all");
    expect(refreshed.pages.flatMap(item => item.entries)).toHaveLength(110);
    expect(refreshed.pages.at(-1)).toEqual(history.pages[1]);
    expect(refreshed.pageParams).toEqual(history.pageParams);
  });

  for (const merge of [mergeFeedRefreshForFilter, mergeVisibleFeedRefresh]) {
    it(`${merge.name} preserves unread history without reviving stale cursors on an empty partial result`, () => {
      const refreshed = merge(history, { entries: [], privateRSSPartial: true }, "unread");
      expect(refreshed.pages.flatMap(item => item.entries)).toEqual(history.pages.flatMap(item => item.entries));
      expect(refreshed.pages[0]?.privateRSSPartial).toBe(true);
      expect(refreshed.pages.at(-1)?.cursor).toBeUndefined();
      expect(refreshed.pageParams).toEqual([undefined]);
    });

    it(`${merge.name} keeps cached rows while advancing through out-of-order private windows`, () => {
      for (const flag of ["privateRSSMore", "privateRSSPartial"] as const) {
        const fresh = { ...page(90), cursor: "next-window", [flag]: true };
        const refreshed = merge(history, fresh, "unread");
        expect(refreshed.pages.flatMap(item => item.entries)).toHaveLength(100);
        expect(refreshed.pages[0]?.[flag]).toBe(true);
        expect(refreshed.pages.at(-1)?.cursor).toBe("next-window");
        expect(refreshed.pageParams).toEqual([undefined]);
      }
    });
  }

  it("paints cached unread rows without reusing the All cursor", () => {
    const placeholder = unreadFeedPlaceholder(cachedFeed());

    expect(placeholder?.pages[0].entries.map((entry) => entry.title)).toEqual([
      "Unread",
    ]);
    expect(placeholder?.pages[0].cursor).toBeUndefined();
  });

  it("replaces unread cache pages when the fresh page is the complete unread set", () => {
    const refreshed = mergeVisibleFeedRefresh(
      cachedFeed(),
      { entries: [doc("fresh", "2026-01-03T00:00:00.000Z")], cursor: undefined },
      "unread"
    );

    expect(refreshed.pages).toHaveLength(1);
    expect(refreshed.pages[0].entries.map((entry) => entry.title)).toEqual(["fresh"]);
    expect(refreshed.pages[0].cursor).toBeUndefined();
  });

  it("keeps bootstrap unread snapshots authoritative", () => {
    const refreshed = mergeFeedRefreshForFilter(
      cachedFeed(),
      { entries: [doc("fresh", "2026-01-03T00:00:00.000Z")], cursor: "unread-cursor" },
      "unread"
    );
    expect(refreshed.pages).toEqual([{ entries: [doc("fresh", "2026-01-03T00:00:00.000Z")], cursor: "unread-cursor" }]);
  });

  it("keeps cached unread rows and pages older than the fresh snapshot so scrolling stays put", () => {
    const existing: InfiniteData<EntriesPage, string | undefined> = {
      pages: [
        { entries: [doc("read-elsewhere", "2026-01-05T00:00:00.000Z"), doc("kept", "2026-01-04T00:00:00.000Z"), doc("older", "2026-01-02T00:00:00.000Z")], cursor: "page-2" },
        { entries: [doc("kept", "2026-01-04T00:00:00.000Z"), doc("tail", "2026-01-01T00:00:00.000Z")], cursor: "page-3" },
      ],
      pageParams: [undefined, "page-2"],
    };
    const refreshed = mergeVisibleFeedRefresh(
      existing,
      { entries: [doc("new", "2026-01-06T00:00:00.000Z"), doc("kept", "2026-01-04T00:00:00.000Z")], cursor: "fresh-cursor" },
      "unread"
    );

    expect(refreshed.pages.map((page) => page.entries.map((entry) => entry.title))).toEqual([
      ["new", "kept", "older"],
      ["tail"],
    ]);
    expect(refreshed.pages[0].cursor).toBe("page-2");
    expect(refreshed.pageParams).toEqual([undefined, "page-2"]);
  });
});
