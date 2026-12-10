import { expect, test } from "bun:test";
import { findFeedResumeIndex, loadReaderFeedPosition, readerFeedPositionKey, storeReaderFeedPosition } from "@/lib/readerFeedPosition";

const position = { entryId: "saved", publishedAt: "2026-12-02T00:00:00Z", updatedAt: "2026-12-03T00:00:00Z" };
const items = [
  { entryId: "newer", title: "New", publishedAt: "2026-12-03T00:00:00Z" },
  { entryId: "older", title: "Old", publishedAt: "2026-12-01T00:00:00Z" },
];

test("positions are independent per account, feed and filter", () => {
  expect(readerFeedPositionKey("folder", "all")).toBeUndefined();
  expect(readerFeedPositionKey("subscribed", "all")).toBe("subscribedAll");
  expect(readerFeedPositionKey("following", "unread")).toBe("followingUnread");
  storeReaderFeedPosition("did:plc:test-reader", "followingUnread", position);
  expect(loadReaderFeedPosition("did:plc:test-reader", "followingUnread")).toEqual(position);
  expect(loadReaderFeedPosition("did:plc:other-reader", "followingUnread")).toBeUndefined();
  expect(loadReaderFeedPosition("did:plc:test-reader", "followingAll")).toBeUndefined();
  expect(loadReaderFeedPosition("did:plc:test-reader", "subscribedUnread")).toBeUndefined();
});

test("resume prefers identity then a surviving older story, paging while necessary", () => {
  expect(findFeedResumeIndex([...items, { ...position, title: "Saved" }], position, false)).toBe(2);
  expect(findFeedResumeIndex(items, position, false)).toBe(-1);
  expect(findFeedResumeIndex(items, position, true)).toBe(1);
  expect(findFeedResumeIndex([...items, { ...items[1], publishedAt: position.publishedAt }], position, true)).toBe(2);
  expect(findFeedResumeIndex(items.slice(0, 1), position, false)).toBe(-1);
  expect(findFeedResumeIndex(items.slice(0, 1), position, true)).toBe(-1);
});
