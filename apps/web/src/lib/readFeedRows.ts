import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type { EntriesPage } from "@/hooks/useEntries";

export const isViewerReadFeed = (key: readonly unknown[], viewer: string) =>
  key[1] === viewer && (key[0] === "entries" || key[0] === "aggregateEntries");

/** Update matching rows without publishing unrelated feeds or replacing their timestamps. */
export function patchReadFeedRows(client: QueryClient, viewer: string, states: ReadonlyMap<string, boolean>) {
  if (!states.size) return;
  const feeds = client.getQueriesData<InfiniteData<EntriesPage>>({
    predicate: query => isViewerReadFeed(query.queryKey, viewer),
  });
  for (const [key, data] of feeds) {
    if (!data) continue;
    let changed = false;
    const pages = data.pages.map(page => {
      if (!page.entries.some(row => states.has(row.entryId) && states.get(row.entryId) !== row.isRead)) return page;
      changed = true;
      return { ...page, entries: page.entries.map(row => {
        const isRead = states.get(row.entryId);
        return isRead === undefined || row.isRead === isRead ? row : { ...row, isRead };
      }) };
    });
    if (changed) client.setQueryData(key, { ...data, pages });
  }
}
