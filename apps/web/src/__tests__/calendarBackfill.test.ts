import { expect, test } from "bun:test";
import { calendarBackfillCandidates, type CalendarBackfillAccount } from "@/lib/skej/calendarBackfill";
import type { SkejScheduleSummary } from "@/lib/skej/skejSchedulingClient";

function backfillItem(did: string, rkey: string, scheduledAt = "2026-01-01T12:00:00Z"): SkejScheduleSummary {
  return { did, rkey, scheduleUri: `at://${did}/at.skej.schedule/${rkey}`, scheduledAt, status: "published", attempts: 0,
    record: { $type: "at.skej.schedule", scheduledAt, status: "published", createdAt: scheduledAt, updatedAt: scheduledAt,
      timezonePolicy: "absolute_utc", recordType: "app.bsky.feed.post", publishRkey: rkey, retry: { attemptCount: 0, maxAttempts: 8 },
      posts: [{ text: "Existing Post" }], calendarEventUri: `at://${did}/community.lexicon.calendar.event/${rkey}` } };
}
function account(did: string, items: SkejScheduleSummary[]): CalendarBackfillAccount { return { did, label: did, items }; }

test("backfill deduplicates full canonical schedule identities and excludes the target's own holds", () => {
  const owner = "did:plc:operator", actor = "did:plc:actor", other = "did:plc:other";
  const first = backfillItem(actor, "same-key"), second = backfillItem(other, "same-key");
  const result = calendarBackfillCandidates([account(owner, [backfillItem(owner, "own")]), account(actor, [first, first]), account(other, [second])], owner);
  expect(result.candidates.map(candidate => candidate.item.scheduleUri)).toEqual([first.scheduleUri, second.scheduleUri]);
  expect(result.unavailable).toBe(0);
  const changed = calendarBackfillCandidates([account(owner, [backfillItem(owner, "own")]), account(actor, [first])], actor);
  expect(changed.candidates.map(candidate => candidate.item.did)).toEqual([owner]);
});

test("backfill accepts historical published and canceled holds sorted by source time", () => {
  const actor = "did:plc:actor", later = backfillItem(actor, "later", "2026-02-01T12:00:00Z"); later.status = "canceled";
  const earlier = backfillItem(actor, "earlier");
  const result = calendarBackfillCandidates([account(actor, [later, earlier])], "did:plc:operator");
  expect(result.candidates.map(candidate => candidate.item.rkey)).toEqual(["earlier", "later"]);
  expect(result.unavailable).toBe(0);
});

test("backfill skips missing, cross-account, malformed, and noncanonical calendar sources", () => {
  const actor = "did:plc:actor", missing = backfillItem(actor, "missing"); delete missing.record.calendarEventUri;
  const wrongOwner = backfillItem(actor, "wrong-owner"); wrongOwner.record.calendarEventUri = "at://did:plc:other/community.lexicon.calendar.event/key";
  const malformed = backfillItem(actor, "malformed"); malformed.record.calendarEventUri = `at://${actor}/community.lexicon.calendar.event/key?query`;
  const wrongCollection = backfillItem(actor, "wrong-collection"); wrongCollection.scheduleUri = `at://${actor}/app.bsky.feed.post/wrong-collection`;
  const result = calendarBackfillCandidates([account(actor, [missing, missing, wrongOwner, malformed, wrongCollection, backfillItem("did:plc:other", "foreign")])], "did:plc:operator");
  expect(result.candidates).toEqual([]); expect(result.unavailable).toBe(4);
});

test("a malformed duplicate cannot hide a later canonical calendar hold", () => {
  const actor = "did:plc:actor", missing = backfillItem(actor, "same"); delete missing.record.calendarEventUri;
  const valid = backfillItem(actor, "same");
  const result = calendarBackfillCandidates([account(actor, [missing, valid])], "did:plc:operator");
  expect(result.candidates.map(candidate => candidate.item)).toEqual([valid]);
  expect(result.unavailable).toBe(0);
});

test("backfill review sorts equivalent source timezones by actual instant", () => {
  const actor = "did:plc:actor";
  const earlier = backfillItem(actor, "earlier", "2026-01-01T12:00:00+02:00");
  const later = backfillItem(actor, "later", "2026-01-01T11:00:00Z");
  const result = calendarBackfillCandidates([account(actor, [later, earlier])], "did:plc:operator");
  expect(result.candidates.map(candidate => candidate.item.rkey)).toEqual(["earlier", "later"]);
});
