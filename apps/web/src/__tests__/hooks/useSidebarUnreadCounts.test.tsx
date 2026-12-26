import { describe, expect, it } from "bun:test";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ENTRIES_QUERY_KEY } from "@/hooks/useEntries";
import { useSidebarUnreadController } from "@/hooks/useSidebarUnreadController";
import { useSidebarUnreadCounts } from "@/hooks/useSidebarUnreadCounts";
import type { DiscoveredPublication, EntryListItem } from "@/lib/atprotoClient";

const pub: DiscoveredPublication = {
  publicationId: "did:plc:alice",
  subscriptionPublicationId: "did:plc:alice",
  authorDid: "did:plc:alice",
  authorHandle: "alice.test",
  title: "Alice",
  discoveredAt: "2026-01-01T00:00:00.000Z",
};
const viewerDid = "did:plc:viewer";

function renderWithClient<T>(callback: () => T) {
  const queryClient = new QueryClient();
  return renderHook(callback, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

describe("useSidebarUnreadCounts", () => {
  it("only recalculates badges for changed feed data belonging to the current viewer", async () => {
    const client = new QueryClient();
    const key = ENTRIES_QUERY_KEY(viewerDid, pub.publicationId);
    const data = { pages: [{ entries: [{ entryId: "one" }] }], pageParams: [undefined] };
    client.setQueryData(key, data);
    const options = {
      publications: [pub],
      unreadCountsByPublicationId: new Map([[pub.publicationId, 5]]),
      isEntryRead: (id: string) => id === "one",
    };
    const { result, rerender, unmount } = renderHook(
      (viewer: string) => useSidebarUnreadController({ ...options, viewerDid: viewer }),
      {
        initialProps: viewerDid,
        wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
      }
    );
    const nextFrame = () => new Promise<void>(resolve => {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => resolve());
      else setTimeout(resolve, 0);
    });
    const initial = result.current;
    expect(initial.get(pub.publicationId)).toBe(4);
    await act(async () => {
      client.setQueryData(["aggregateEntries", "other", "subscribed"], data);
      client.setQueryData(["otherQuery", viewerDid], data);
      client.setQueryData(key, { ...data });
      await client.invalidateQueries({ queryKey: key });
      await nextFrame();
    });
    expect(result.current).toBe(initial);
    await act(async () => {
      client.removeQueries({ queryKey: key });
      await nextFrame();
    });
    expect(result.current.get(pub.publicationId)).toBe(5);
    rerender("other");
    const switched = result.current;
    await act(async () => {
      client.setQueryData(key, data);
      await nextFrame();
    });
    expect(result.current).toBe(switched);
    await act(async () => {
      client.setQueryData(ENTRIES_QUERY_KEY("other", pub.publicationId), data);
      await nextFrame();
    });
    expect(result.current.get(pub.publicationId)).toBe(4);
    unmount();
    client.clear();
  });

  it("maps API unread counts by publication id", () => {
    const unreadCountsByPublicationId = new Map([
      ["did:plc:alice", 3],
    ]);

    const { result } = renderWithClient(() =>
      useSidebarUnreadCounts([pub], unreadCountsByPublicationId)
    );

    expect(result.current.get("did:plc:alice")).toBe(3);
  });

  it("leaves totals unknown when no API counts are present", () => {
    const { result } = renderWithClient(() =>
      useSidebarUnreadCounts([pub], undefined)
    );

    expect(result.current.get("did:plc:alice")).toBeUndefined();
  });

  it("does not present the loaded first page as the unread total", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["aggregateEntries", viewerDid, "subscribed", "", "unread"], {
      pages: [{ entries: Array.from({ length: 50 }, (_, index) => ({ entryId: `article-${index}`, publicationId: pub.publicationId })), cursor: "next-page" }],
      pageParams: [undefined],
    });
    const isEntryRead = () => false;
    const { result, rerender } = renderHook(({ counts }: { counts?: Map<string, number> }) => useSidebarUnreadController({
      publications: [pub], unreadCountsByPublicationId: counts, isEntryRead, viewerDid,
    }), {
      initialProps: { counts: undefined as Map<string, number> | undefined },
      wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
    });
    expect(result.current.has(pub.publicationId)).toBe(false);
    rerender({ counts: new Map([[pub.publicationId, 210]]) });
    expect(result.current.get(pub.publicationId)).toBe(210);
    queryClient.clear();
  });

  it("reconciles cached entries when readEpoch bumps", () => {
    const queryClient = new QueryClient();
    const entry: EntryListItem = {
      entryId: "at://did:plc:alice/site.standard.document/1",
      title: "One",
      publishedAt: "2026-01-01T00:00:00.000Z",
    };
    queryClient.setQueryData(ENTRIES_QUERY_KEY(viewerDid, "did:plc:alice"), {
      pages: [{ entries: [entry], cursor: undefined }],
      pageParams: [undefined],
    });

    const unreadCountsByPublicationId = new Map([["did:plc:alice", 1]]);
    const readIds = new Set<string>();
    const isEntryRead = (id: string) => readIds.has(id);

    const { result, rerender } = renderHook(
      ({ readEpoch }: { readEpoch: number }) =>
        useSidebarUnreadController({
          publications: [pub],
          unreadCountsByPublicationId,
          isEntryRead,
          readEpoch,
          viewerDid,
        }),
      {
        initialProps: { readEpoch: 0 },
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        ),
      }
    );

    expect(result.current.get("did:plc:alice")).toBe(1);
    readIds.add(entry.entryId);
    rerender({ readEpoch: 1 });
    expect(result.current.get("did:plc:alice")).toBe(0);
  });

  it("reflects newly cached unread entries after a known zero count", () => {
    const queryClient = new QueryClient();
    const entry: EntryListItem = {
      entryId: "at://did:plc:alice/site.standard.document/1",
      title: "One",
      publishedAt: "2026-01-01T00:00:00.000Z",
    };
    queryClient.setQueryData(
      [...ENTRIES_QUERY_KEY(viewerDid, "did:plc:alice"), "all"],
      {
      pages: [{ entries: [entry], cursor: undefined }],
      pageParams: [undefined],
      }
    );

    const unreadCountsByPublicationId = new Map([["did:plc:alice", 0]]);
    const { result } = renderHook(
      () =>
        useSidebarUnreadController({
          publications: [pub],
          unreadCountsByPublicationId,
          isEntryRead: () => false,
          viewerDid,
        }),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        ),
      }
    );

    expect(result.current.get("did:plc:alice")).toBe(1);
  });

  it("reflects publication rows loaded through an aggregate feed", async () => {
    const queryClient = new QueryClient();
    const unreadCountsByPublicationId = new Map([["did:plc:alice", 0]]);
    const { result } = renderHook(
      () =>
        useSidebarUnreadController({
          publications: [pub],
          unreadCountsByPublicationId,
          isEntryRead: () => false,
          viewerDid,
        }),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        ),
      },
    );

    expect(result.current.get("did:plc:alice")).toBe(0);

    queryClient.setQueryData(
      ["aggregateEntries", viewerDid, "subscribed", "", "all"],
      {
        pages: [
          {
            entries: [
              {
                entryId: "at://did:plc:alice/site.standard.document/new",
                publicationId: "did:plc:alice",
                title: "New",
                publishedAt: "2026-01-02T00:00:00.000Z",
              },
            ],
            cursor: undefined,
          },
        ],
        pageParams: [undefined],
      },
    );

    await waitFor(() => expect(result.current.get("did:plc:alice")).toBe(1));
  });
});
