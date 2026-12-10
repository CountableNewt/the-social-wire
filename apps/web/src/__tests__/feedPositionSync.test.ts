import { describe, expect, it } from "bun:test";
import { mergePrivateFeedPosition } from "@/lib/feedPositionSync";
import { mergePreferencesRecord, type PreferencesRecord } from "@/lib/pdsClient";
import { PersonalSpaceRequestError, type PersonalSpaceClient } from "@/lib/personalSpaceClient";

const anchor = { entryId: "article", publishedAt: "2026-11-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" };
const previous = {
  $type: "app.thesocialwire.preferences", createdAt: anchor.publishedAt, updatedAt: anchor.updatedAt,
  showSocial: false, feedPositions: { followingUnread: anchor },
} satisfies PreferencesRecord;

function fixture(initial: PreferencesRecord | null | undefined, race = false) {
  let stored = initial;
  let writes = 0;
  const client = {
    async getPreferencesIfSupported() { return stored && { value: stored }; },
    async putRecord(_collection: string, _key: string, record: PreferencesRecord) { stored = record; writes++; },
    async createRecord(_collection: string, _key: string, record: PreferencesRecord) {
      if (race) {
        stored = previous;
        throw new PersonalSpaceRequestError(400, "RecordAlreadyExists");
      }
      stored = record;
      writes++;
    },
  } as unknown as PersonalSpaceClient;
  return { client, record: () => stored, writes: () => writes };
}

describe("private feed position sync", () => {
  it("merges a racing create with unrelated settings and positions", async () => {
    const state = fixture(null, true);
    await mergePrivateFeedPosition(state.client, "subscribedAll", anchor, () => true);
    expect(state.record()).toMatchObject({ showSocial: false, feedPositions: { followingUnread: anchor, subscribedAll: anchor } });
    expect(mergePreferencesRecord({ showSocial: true }, state.record()).feedPositions).toEqual(state.record()?.feedPositions);
  });
  it("keeps newer positions and skips unsupported or changed accounts", async () => {
    for (const initial of [previous, undefined]) {
      const state = fixture(initial);
      await mergePrivateFeedPosition(state.client, "followingUnread", { ...anchor, updatedAt: anchor.publishedAt }, () => true);
      expect(state.writes()).toBe(0);
    }
    const changed = fixture(null);
    await mergePrivateFeedPosition(changed.client, "followingAll", anchor, () => false);
    expect(changed.writes()).toBe(0);
  });
});
