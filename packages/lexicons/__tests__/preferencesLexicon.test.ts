import { expect, test } from "bun:test";
import { Lexicons } from "@atproto/lexicon";
import preferences from "../app/thesocialwire/preferences.json";

const lexicons = new Lexicons([preferences as never]);
const record = { $type: "app.thesocialwire.preferences", createdAt: "2026-11-10T00:00:00Z", updatedAt: "2026-11-10T00:00:00Z" };

test("Personal Space terminology accepts independent, case-sensitive singular choices", () => {
  const validate = (socialTerminology: unknown) => lexicons.assertValidRecord(record.$type, { ...record, socialTerminology });
  for (const post of ["Post", "Poast", "Skeet"]) {
    for (const follower of ["Follower", "oomf"]) {
      for (const mutual of ["Mutual", "moot"]) {
        expect(() => validate({ post, follower, mutual })).not.toThrow();
      }
    }
  }
  expect(() => validate({ follower: "oomf" })).not.toThrow();
  for (const invalid of [{ post: "post" }, { post: "Poasts" }, { follower: "Oomf" }, { mutual: "Moot" }, { mutual: "moots" }, "Skeet"]) {
    expect(() => validate(invalid)).toThrow();
  }
});

test("automatic read preference is an optional boolean for compatible existing records", () => {
  expect(() => lexicons.assertValidRecord(record.$type, record)).not.toThrow();
  for (const automaticallyMarkAsRead of [true, false]) expect(() => lexicons.assertValidRecord(record.$type, { ...record, automaticallyMarkAsRead })).not.toThrow();
  expect(() => lexicons.assertValidRecord(record.$type, { ...record, automaticallyMarkAsRead: "false" })).toThrow();
});

test("each feed and filter accepts its own optional semantic position", () => {
  const anchor = { entryId: "rss:opaque-item", publishedAt: record.createdAt, updatedAt: record.updatedAt };
  for (const key of ["subscribedAll", "subscribedUnread", "followingAll", "followingUnread"]) {
    const validate = (position: unknown) => lexicons.assertValidRecord(record.$type, {
      ...record,
      feedPositions: { [key]: position },
    });
    expect(() => validate(anchor)).not.toThrow();
    expect(() => validate({ ...anchor, entryId: "" })).toThrow();
    expect(() => validate({ ...anchor, publishedAt: "yesterday" })).toThrow();
    expect(() => validate({ entryId: anchor.entryId, publishedAt: anchor.publishedAt })).toThrow();
  }
});

test("tool visibility accepts independent section and per-tool choices", () => {
  const validate = (fields: Record<string, unknown>) => lexicons.assertValidRecord(record.$type, { ...record, ...fields });
  expect(() => validate({ showToolsSection: false, hiddenTools: ["livePost", "analytics"] })).not.toThrow();
  expect(() => validate({ hiddenTools: [] })).not.toThrow();
  expect(() => validate({ showToolsSection: "true" })).toThrow();
  expect(() => validate({ hiddenTools: [false] })).toThrow();
});

test("saved feed mixing accepts an optional boolean", () => {
  for (const savedFeedPosts of [true, false]) {
    expect(() => lexicons.assertValidRecord(record.$type, { ...record, savedFeedPosts })).not.toThrow();
  }
  expect(() => lexicons.assertValidRecord(record.$type, { ...record, savedFeedPosts: "false" })).toThrow();
});

test("webAppearance accepts optional showCompanions boolean", () => {
  for (const showCompanions of [true, false]) {
    expect(() => lexicons.assertValidRecord(record.$type, { ...record, webAppearance: { theme: "system", showCompanions } })).not.toThrow();
  }
  expect(() => lexicons.assertValidRecord(record.$type, { ...record, webAppearance: { theme: "system", showCompanions: "yes" } })).toThrow();
});
