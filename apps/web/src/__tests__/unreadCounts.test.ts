import { describe, expect, it, spyOn } from "bun:test";

import { QueryClient, QueryObserver, type InfiniteData } from "@tanstack/react-query";

import { ENTRIES_QUERY_KEY, type EntriesPage } from "@/hooks/useEntries";
import type { EntryListItem } from "@/lib/atprotoClient";
import {
  countUnreadCachedEntries,
  distinctCachedEntryIdsForPublications,
  effectivePublicationUnreadCount,
  flattenCachedInfiniteEntries,
  findUnreadCountInMap,
  sidebarPublicationUnreadCounts,
  publicationEntryIsCached,
  sumUnreadForPublications,
  completeUnreadTotalForPublications,
} from "@/lib/unreadCounts";

const makeEntry = (entryId: string): EntryListItem => ({
  entryId,
  title: "T",
  publishedAt: "2026-01-01T00:00:00.000Z",
});
const viewerDid = "did:plc:viewer";

describe("flattenCachedInfiniteEntries", () => {
  it("returns empty for undefined or empty pages", () => {
    expect(flattenCachedInfiniteEntries(undefined)).toEqual([]);
    expect(
      flattenCachedInfiniteEntries({
        pages: [],
        pageParams: [],
      } as InfiniteData<EntriesPage>)
    ).toEqual([]);
  });

  it("concatenates all pages", () => {
    const a = makeEntry("at://did/a/x/1");
    const b = makeEntry("at://did/a/x/2");
    const data: InfiniteData<EntriesPage> = {
      pages: [
        { entries: [a], cursor: "c1" },
        { entries: [b], cursor: undefined },
      ],
      pageParams: [undefined, "c1"],
    };
    expect(flattenCachedInfiniteEntries(data)).toEqual([a, b]);
  });
});

describe("countUnreadCachedEntries", () => {
  it("counts only unread and deduplicates by entryId", () => {
    const a = makeEntry("at://did/a/x/1");
    const b = makeEntry("at://did/a/x/2");
    const isRead = (id: string) => id === a.entryId;
    expect(
      countUnreadCachedEntries([a, b, a, b], isRead)
    ).toBe(1);
  });

  it("honors authoritative read flags without requiring local marks", () => {
    const read = { ...makeEntry("at://did/a/x/read"), isRead: true };
    const unread = { ...makeEntry("at://did/a/x/new"), isRead: false };
    expect(countUnreadCachedEntries([read, unread], () => false)).toBe(1);
  });

  it("keeps pending unread intents ahead of authoritative read flags", () => {
    const read = { ...makeEntry("at://did/a/x/read"), isRead: true };
    expect(countUnreadCachedEntries([read], () => true, () => false)).toBe(1);
  });

  it("returns zero when all read", () => {
    const a = makeEntry("at://did/a/x/1");
    expect(countUnreadCachedEntries([a], () => true)).toBe(0);
  });
});

describe("distinctCachedEntryIdsForPublications", () => {
  it("returns distinct entry IDs across publications and filters", () => {
    const pubDid = "did:plc:alice";
    const otherDid = "did:plc:bob";
    const e1 = makeEntry("at://did/a/site.standard.entry/1");
    const e2 = makeEntry("at://did/a/site.standard.entry/2");
    const eDup = makeEntry("at://did/a/site.standard.entry/1");
    const store = new Map<string, InfiniteData<EntriesPage>>();
    store.set(JSON.stringify([...ENTRIES_QUERY_KEY(viewerDid, pubDid), "all"]), {
      pages: [{ entries: [e1, e2], cursor: undefined }],
      pageParams: [undefined],
    });
    store.set(JSON.stringify([...ENTRIES_QUERY_KEY(viewerDid, otherDid), "unread"]), {
      pages: [{ entries: [eDup], cursor: undefined }],
      pageParams: [undefined],
    });
    store.set(
      JSON.stringify([
        ...ENTRIES_QUERY_KEY("did:plc:other-viewer", pubDid),
        "all",
      ]),
      {
        pages: [
          {
            entries: [makeEntry("at://did/a/site.standard.entry/private")],
            cursor: undefined,
          },
        ],
        pageParams: [undefined],
      }
    );
    const queryClient = new QueryClient();
    for (const [key, data] of store) queryClient.setQueryData(JSON.parse(key), data);
    const ids = distinctCachedEntryIdsForPublications(queryClient, viewerDid, [
      { publicationId: pubDid },
      { publicationId: otherDid },
    ]);
    expect(ids).toEqual([e1.entryId, e2.entryId]);
  });

  it("scopes aggregate rows and normalized publication caches to the current viewer", () => {
    const queryClient = new QueryClient();
    const publicationId = "at://did:plc:alice/site.standard.publication/main";
    const selected = { ...makeEntry("at://alice/doc/one"), publicationId };
    const other = { ...makeEntry("at://bob/doc/two"), publicationId: "did:plc:bob" };
    queryClient.setQueryData(["aggregateEntries", viewerDid, "subscribed", "", "all"], {
      pages: [{ entries: [selected, other] }], pageParams: [undefined],
    });
    queryClient.setQueryData(["entries", viewerDid, encodeURIComponent(publicationId), "unread"], {
      pages: [{ entries: [makeEntry("at://alice/doc/three")] }], pageParams: [undefined],
    });
    queryClient.setQueryData(["entries", "did:plc:someone-else", publicationId, "all"], {
      pages: [{ entries: [makeEntry("at://alice/doc/private")] }], pageParams: [undefined],
    });
    expect(distinctCachedEntryIdsForPublications(queryClient, viewerDid, [{ publicationId }]))
      .toEqual([selected.entryId, "at://alice/doc/three"]);
  });

  it("prioritizes active rows over older prefetched feeds for bounded previews", () => {
    const client = new QueryClient();
    const publicationId = "did:plc:alice";
    const key = ["entries", viewerDid, publicationId];
    client.setQueryData([...key, "all"], { pages: [{ entries: [makeEntry("older")] }] });
    client.setQueryData([...key, "unread"], { pages: [{ entries: [makeEntry("visible")] }] });
    const observer = new QueryObserver(client, { queryKey: [...key, "unread"], staleTime: Infinity });
    const unsubscribe = observer.subscribe(() => {});
    try {
      expect(distinctCachedEntryIdsForPublications(client, viewerDid, [{ publicationId }]))
        .toEqual(["visible", "older"]);
    } finally { unsubscribe(); }
  });

  it("returns empty when cache is missing", () => {
    const queryClient = new QueryClient();
    expect(
      distinctCachedEntryIdsForPublications(queryClient, viewerDid, [
        { publicationId: "did:plc:none" },
      ])
    ).toEqual([]);
  });
});

describe("effectivePublicationUnreadCount", () => {
  function mockQueryClientWithEntries(
    publicationId: string,
    entries: EntryListItem[]
  ) {
    const store = new Map<string, InfiniteData<EntriesPage>>();
    for (const filter of ["all", "unread"]) {
      store.set(JSON.stringify([...ENTRIES_QUERY_KEY(viewerDid, publicationId), filter]), {
        pages: [{ entries, cursor: undefined }],
        pageParams: [undefined],
      });
    }
    return {
      getQueriesData: <T,>({ queryKey }: { queryKey: readonly unknown[] }) => {
        const prefix = JSON.stringify(queryKey).slice(0, -1);
        const out: [unknown, T][] = [];
        for (const [key, value] of store) {
          if (key.startsWith(prefix)) {
            out.push([JSON.parse(key), value as T]);
          }
        }
        return out;
      },
    } as unknown as import("@tanstack/react-query").QueryClient;
  }

  it("lowers server count when cached entries are locally read", () => {
    const publicationId =
      "at://did:plc:author/site.standard.publication/main";
    const readId = "at://did:plc:author/site.standard.document/read";
    const unreadId = "at://did:plc:author/site.standard.document/unread";
    const queryClient = mockQueryClientWithEntries(publicationId, [
      makeEntry(readId),
      makeEntry(unreadId),
    ]);
    const isRead = (id: string) => id === readId;

    expect(
      effectivePublicationUnreadCount(5, queryClient, viewerDid, publicationId, isRead)
    ).toBe(4);
  });

  it("does not subtract acknowledged server reads from a partial-cache baseline", () => {
    const queryClient = mockQueryClientWithEntries("pub", [{ ...makeEntry("read"), isRead: true }, makeEntry("unread")]);
    expect(effectivePublicationUnreadCount(10, queryClient, viewerDid, "pub", id => id === "read", { capRaiseToServerCount: true })).toBe(10);
  });
  it("still subtracts pending reads after optimistic cache patching", () => {
    const queryClient = mockQueryClientWithEntries("pub", [{ ...makeEntry("read"), isRead: true }, makeEntry("unread")]);
    expect(effectivePublicationUnreadCount(10, queryClient, viewerDid, "pub", id => id === "read", { pendingEntryReadState: id => id === "read" ? true : undefined })).toBe(9);
  });
  it("does not subtract a local read superseded by a pending unread action", () => {
    const queryClient = mockQueryClientWithEntries("pub", [makeEntry("read"), makeEntry("unread")]);
    expect(effectivePublicationUnreadCount(10, queryClient, viewerDid, "pub", id => id === "read", { pendingEntryReadState: id => id === "read" ? false : undefined })).toBe(10);
  });

  it("raises count when cache shows unread but server reports zero", () => {
    const publicationId =
      "at://did:plc:author/site.standard.publication/main";
    const unreadId = "at://did:plc:author/site.standard.document/unread";
    const queryClient = mockQueryClientWithEntries(publicationId, [
      makeEntry(unreadId),
    ]);

    expect(
      effectivePublicationUnreadCount(0, queryClient, viewerDid, publicationId, () => false)
    ).toBe(1);
  });

  it("raises a known zero baseline when newly cached unread rows arrive", () => {
    const publicationId =
      "at://did:plc:author/site.standard.publication/main";
    const unreadId = "at://did:plc:author/site.standard.document/unread";
    const queryClient = mockQueryClientWithEntries(publicationId, [
      makeEntry(unreadId),
    ]);

    expect(
      effectivePublicationUnreadCount(0, queryClient, viewerDid, publicationId, () => false, {
        capRaiseToServerCount: true,
      })
    ).toBe(1);
  });

  it("does not raise above server baseline when capRaiseToServerCount is set", () => {
    const publicationId = "rss:https://example.com/feed.xml";
    const queryClient = mockQueryClientWithEntries(
      publicationId,
      Array.from({ length: 20 }, (_, i) =>
        makeEntry(`rssentry:https://example.com/post-${i}`)
      )
    );

    expect(
      effectivePublicationUnreadCount(3, queryClient, viewerDid, publicationId, () => false, {
        capRaiseToServerCount: true,
      })
    ).toBe(3);
  });

  it("still lowers server count when capRaiseToServerCount is set", () => {
    const publicationId =
      "at://did:plc:author/site.standard.publication/main";
    const readId = "at://did:plc:author/site.standard.document/read";
    const unreadId = "at://did:plc:author/site.standard.document/unread";
    const queryClient = mockQueryClientWithEntries(publicationId, [
      makeEntry(readId),
      makeEntry(unreadId),
    ]);
    const isRead = (id: string) => id === readId;

    expect(
      effectivePublicationUnreadCount(5, queryClient, viewerDid, publicationId, isRead, {
        capRaiseToServerCount: true,
      })
    ).toBe(4);
  });

  it("does not subtract a cached local read the server baseline already counted", () => {
    const publicationId =
      "at://did:plc:author/site.standard.publication/main";
    const earlier = "at://did:plc:author/site.standard.document/earlier";
    const later = "at://did:plc:author/site.standard.document/later";
    const queryClient = mockQueryClientWithEntries(publicationId, [
      makeEntry(earlier),
      makeEntry(later),
    ]);
    const readAt: Record<string, string> = {
      [earlier]: "2026-11-18T10:00:00.000Z",
      [later]: "2026-11-18T12:00:00.000Z",
    };
    const options = {
      capRaiseToServerCount: true,
      countedAt: "2026-11-18T11:00:00.000Z",
      entryReadAt: (id: string) => readAt[id],
    };

    // Only the read after the count is pending, so evicting `earlier` cannot move the badge.
    expect(
      effectivePublicationUnreadCount(5, queryClient, viewerDid, publicationId, id => id in readAt, options)
    ).toBe(4);
    const withoutEarlier = mockQueryClientWithEntries(publicationId, [makeEntry(later)]);
    expect(
      effectivePublicationUnreadCount(5, withoutEarlier, viewerDid, publicationId, id => id in readAt, options)
    ).toBe(4);
  });

  it("detects when an entry is present in the entries cache", () => {
    const publicationId =
      "at://did:plc:author/site.standard.publication/main";
    const entryId = "at://did:plc:author/site.standard.document/abc";
    const queryClient = mockQueryClientWithEntries(publicationId, [
      makeEntry(entryId),
    ]);

    expect(
      publicationEntryIsCached(queryClient, viewerDid, publicationId, entryId)
    ).toBe(true);
    expect(
      publicationEntryIsCached(
        queryClient,
        viewerDid,
        publicationId,
        "at://did:plc:author/site.standard.document/other"
      )
    ).toBe(false);
  });
});

describe("sumUnreadForPublications", () => {
  it("sums counts for listed publication IDs", () => {
    const counts = new Map<string, number>([
      ["pub-a", 2],
      ["pub-b", 3],
    ]);
    const sum = sumUnreadForPublications(
      [{ publicationId: "pub-a" }, { publicationId: "pub-b" }],
      counts
    );
    expect(sum).toBe(5);
  });

  it("treats missing map entries as zero", () => {
    const sum = sumUnreadForPublications(
      [{ publicationId: "unknown" }],
      new Map()
    );
    expect(sum).toBe(0);
  });
});

describe("completeUnreadTotalForPublications", () => {
  it("keeps aggregate totals unknown when one publication lacks a baseline", () => {
    expect(completeUnreadTotalForPublications([{ publicationId: "known" }, { publicationId: "unknown" }], new Map([["known", 50]]))).toBeUndefined();
  });

  it("uses full known counts and preserves authoritative zeros", () => {
    expect(completeUnreadTotalForPublications([{ publicationId: "one" }, { publicationId: "two" }, { publicationId: "one" }], new Map([["one", 210], ["two", 0]]))).toBe(210);
    expect(completeUnreadTotalForPublications([{ publicationId: "zero" }], new Map([["zero", 0]]))).toBe(0);
  });
});

describe("sidebarPublicationUnreadCounts", () => {
  it("matches individual lookups for every badge while reading each query family once", () => {
    const client = new QueryClient();
    const ids = Array.from({ length: 160 }, (_, i) => `at://did:plc:viewer/site.standard.publication/pub${i}`);
    const [first, second] = ids as [string, string, ...string[]];
    const alias = encodeURIComponent(first);
    const publications = [...ids, alias, "unknown"].map(publicationId => ({ publicationId }));
    const counts = new Map<string, number>([[alias, 10], ...ids.map((id, i): [string, number] => [id, i % 4])]);
    const data = (entries: EntryListItem[]) => ({ pages: [{ entries }], pageParams: [undefined] });
    const duplicate = { ...makeEntry("duplicate"), publicationId: first, isRead: false };
    const fresh = { ...makeEntry("fresh"), publicationId: second };
    const aggregate = ids.map(id => ({ ...makeEntry(id + "/document"), publicationId: encodeURIComponent(id) }));
    // Aggregate first in insertion order, with a conflicting read flag. The
    // single-publication lookup gives its own query family precedence.
    client.setQueryData(["aggregateEntries", viewerDid, "subscribed"], data([{ ...duplicate, isRead: true }, fresh, ...aggregate]));
    client.setQueryData(["aggregateEntries", viewerDid, "following"], data([duplicate, fresh]));
    client.setQueryData(["entries", viewerDid, first, "all"], data([duplicate, makeEntry("no-publication")]));
    client.setQueryData(["entries", viewerDid, second, "all"], data([duplicate]));
    client.setQueryData(["entries", viewerDid, alias, "all"], data([makeEntry("noncanonical-key")]));
    client.setQueryData(["entries", "other-viewer", first, "all"], data([makeEntry("private")]));
    const isEntryRead = (id: string) => id === "duplicate" || id === "no-publication" || id === "noncanonical-key" || id === "private";
    const options = {
      pendingEntryReadState: (id: string) => id === "fresh" ? false : undefined,
      entryReadAt: (id: string) => id === "no-publication" ? "2026-01-01T00:00:00Z" : undefined,
      unreadCountedAt: () => "2026-02-01T00:00:00Z",
    };
    const expected = new Map<string, number>();
    for (const { publicationId } of publications) {
      const count = findUnreadCountInMap(counts, publicationId);
      if (count != null) expected.set(publicationId, effectivePublicationUnreadCount(count, client, viewerDid,
        publicationId, isEntryRead, { ...options, countedAt: options.unreadCountedAt(), capRaiseToServerCount: true }));
    }
    const reads = spyOn(client, "getQueriesData");
    expect([...sidebarPublicationUnreadCounts(client, publications, counts, viewerDid, isEntryRead, options)]).toEqual([...expected]);
    expect(reads).toHaveBeenCalledTimes(2);
    expect(sidebarPublicationUnreadCounts(client, publications, undefined, viewerDid, isEntryRead).size).toBe(0);
    expect(sidebarPublicationUnreadCounts(client, publications, counts).get(first)).toBe(10);
    expect(reads).toHaveBeenCalledTimes(2);
    reads.mockRestore();
    client.clear();
  });

  it("zeros publications covered by a pending bulk read boundary while preserving newer pending unread overrides", () => {
    const client = new QueryClient();
    const viewerDid = "did:plc:viewer";
    const pubA = "at://did:plc:alice/site.standard.publication/a";
    const pubB = "at://did:plc:bob/site.standard.publication/b";
    client.setQueryData([...ENTRIES_QUERY_KEY(viewerDid, pubA), "all"], {
      pages: [{ entries: [{ ...makeEntry("e1"), publicationId: pubA, isRead: true }] }],
      pageParams: [undefined],
    });
    const serverCounts = new Map([
      [pubA, 25],
      [pubB, 14],
    ]);
    const cleared = sidebarPublicationUnreadCounts(
      client,
      [{ publicationId: pubA }, { publicationId: pubB }],
      serverCounts,
      viewerDid,
      () => false,
      { pendingReadPublications: new Set([pubA, pubB]) }
    );
    expect(cleared.get(pubA)).toBe(0);
    expect(cleared.get(pubB)).toBe(0);

    const withExplicitUnread = sidebarPublicationUnreadCounts(
      client,
      [{ publicationId: pubA }, { publicationId: pubB }],
      serverCounts,
      viewerDid,
      () => false,
      {
        pendingReadPublications: new Set([pubA, pubB]),
        pendingEntryReadState: (entryId) => (entryId === "e1" ? false : undefined),
      }
    );
    expect(withExplicitUnread.get(pubA)).toBe(1);
    expect(withExplicitUnread.get(pubB)).toBe(0);
    client.clear();
  });
});
