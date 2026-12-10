import type { EntryListItem } from "./atprotoClient";
import type { AggregateAppViewFeed } from "./thinAppViewClient";
import type { ArticleListFilter } from "./entryArticleFilter";

export type ReaderFeedPosition = Pick<EntryListItem, "entryId" | "publishedAt"> & { updatedAt: string };
export type ReaderFeedPositionKey = `${"subscribed" | "following"}${"All" | "Unread"}`;

export function isReaderFeedPosition(value: unknown): value is ReaderFeedPosition {
  if (!value || typeof value !== "object") return false;
  const position = value as Partial<ReaderFeedPosition>;
  return typeof position.entryId === "string" && position.entryId.length > 0 &&
    typeof position.publishedAt === "string" && Number.isFinite(Date.parse(position.publishedAt)) &&
    typeof position.updatedAt === "string" && Number.isFinite(Date.parse(position.updatedAt));
}

export function readerFeedPositionKey(kind: AggregateAppViewFeed["kind"] | undefined, filter: ArticleListFilter): ReaderFeedPositionKey | undefined {
  if (kind === "subscribed" || kind === "following") return `${kind}${filter === "all" ? "All" : "Unread"}`;
}

function storageKey(did: string, key: ReaderFeedPositionKey) {
  return `the-social-wire.feed-position.v1:${did}:${key}`;
}

export function loadReaderFeedPosition(did: string, key: ReaderFeedPositionKey): ReaderFeedPosition | undefined {
  try {
    const value = JSON.parse(window.localStorage.getItem(storageKey(did, key)) ?? "null");
    if (isReaderFeedPosition(value)) return value;
  } catch { /* Browser storage can be unavailable. */ }
}

export function storeReaderFeedPosition(did: string, key: ReaderFeedPositionKey, position: ReaderFeedPosition) {
  try {
    const existing = loadReaderFeedPosition(did, key);
    if (!existing || Date.parse(position.updatedAt) > Date.parse(existing.updatedAt)) {
      window.localStorage.setItem(storageKey(did, key), JSON.stringify(position));
    }
  } catch { /* Storage may be unavailable in a private browsing session. */ }
}

export function findFeedResumeIndex(entries: EntryListItem[], position: ReaderFeedPosition, searchFinished: boolean): number {
  const exact = entries.findIndex(entry => entry.entryId === position.entryId);
  if (exact >= 0) return exact;
  if (!searchFinished) return -1;
  const targetDate = Date.parse(position.publishedAt);
  let closestDate = -Infinity;
  let closestIndex = -1;
  entries.forEach((entry, index) => {
    const date = Date.parse(entry.publishedAt);
    if (date <= targetDate && date > closestDate) {
      closestDate = date;
      closestIndex = index;
    }
  });
  return closestIndex;
}
