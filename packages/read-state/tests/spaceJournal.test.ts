import { describe, expect, it } from "bun:test";
import { appendSpaceReadStateIntent, loadSpaceReadStateJournal, publishSpaceReadStateBaseline,
  planSpaceJournalAction, recordCID, journalRecordUri, SPACE_JOURNAL_COLLECTION, SPACE_JOURNAL_SHARD_COLLECTION,
  type SpaceReadStateRepository, type SpaceJournalRecord, type RepositoryRecord, type SpaceJournalAction,
  type SpaceJournalBaseline, type SpaceJournalCommit, type Intent, ReadStateError } from "../src";
import { intent, at, viewer } from "./fixture";

const deviceA = "00000000-0000-0000-0000-000000000001", deviceB = "00000000-0000-0000-0000-000000000002";
class SpaceRepository implements SpaceReadStateRepository {
  viewerDid = viewer;
  spaceUri = `at:space/${viewer}/com.atproto.personalspace/self`;
  records = new Map<string, RepositoryRecord>();
  writes: string[] = [];
  failAtWrite?: number;
  loseResponse = false;
  reverse = false;
  pageSize = 2;
  async listRecords(collection: string, cursor?: string) {
    let all = [...this.records.entries()].filter(([key]) => key.startsWith(`${collection}/`)).map(([, value]) => value);
    if (this.reverse) all = all.reverse();
    const offset = Number(cursor ?? 0), end = offset + this.pageSize;
    return { records: structuredClone(all.slice(offset, end)), ...(end < all.length ? { cursor: `${end}` } : {}) };
  }
  async getRecord(collection: string, rkey: string) { return structuredClone(this.records.get(`${collection}/${rkey}`) ?? null); }
  async createRecord(collection: string, rkey: string, value: SpaceJournalRecord) {
    if (this.failAtWrite === this.writes.length) throw new Error("Interrupted");
    const key = `${collection}/${rkey}`;
    if (this.records.has(key)) throw new ReadStateError("conflict");
    const reference = { uri: journalRecordUri(this, collection, rkey), cid: await recordCID(value) };
    this.records.set(key, { ...reference, value: structuredClone(value) }); this.writes.push(collection);
    if (this.loseResponse) { this.loseResponse = false; throw new Error("Lost response"); }
    return reference;
  }
}
const baseline: SpaceJournalBaseline = { operations: [], lastSequence: 0, sources: [] };
function action(id: string, state: "read" | "unread" = "read", deviceId = deviceA, lamport = 1, counter = 1): SpaceJournalAction {
  return { intent: intent(id, state), order: { deviceId, lamport, counter } };
}
const subject = { uri: "at://article/a", authorDid: "did:plc:author", createdAt: at };
async function repository() { const repo = new SpaceRepository(); await publishSpaceReadStateBaseline(repo, baseline); return repo; }

describe("append-only Space journal", () => {
  it("converges for simultaneous devices regardless of publication and pagination order", async () => {
    const first = await repository(), second = await repository();
    const read = action("read", "read"), unread = action("unread", "unread", deviceB);
    await Promise.all([appendSpaceReadStateIntent(first, read), appendSpaceReadStateIntent(first, unread)]);
    await appendSpaceReadStateIntent(second, unread); await appendSpaceReadStateIntent(second, read);
    first.reverse = true; first.pageSize = 1;
    const a = await loadSpaceReadStateJournal(first), b = await loadSpaceReadStateJournal(second);
    expect(a.projection.operations).toEqual(b.projection.operations);
    expect(a.projection.resolve(subject).isRead).toBe(false);
    expect(a.actions.map(item => item.intent.actionId)).toEqual(["read", "unread"]);
    expect(a.maxLamport).toBe(1);
  });
  it("uses Lamport order instead of wall clock and enforces device counter identity", async () => {
    const repo = await repository();
    await appendSpaceReadStateIntent(repo, action("one"));
    const later = action("two", "unread", deviceB, 2);
    later.intent.actedAt = "2020-01-01T00:00:00Z";
    await appendSpaceReadStateIntent(repo, later);
    expect((await loadSpaceReadStateJournal(repo)).projection.resolve(subject).isRead).toBe(false);
    await expect(appendSpaceReadStateIntent(repo, action("counter-reuse"))).rejects.toThrow("conflicting_sequence");
    await expect(appendSpaceReadStateIntent(repo, action("clock-regression", "read", deviceA, 1, 2))).rejects.toThrow("conflicting_sequence");
  });
  it("retries unknown successful writes idempotently and rejects changed action payloads", async () => {
    const repo = await repository(); repo.loseResponse = true;
    const reference = await appendSpaceReadStateIntent(repo, action("retry"));
    const count = repo.writes.length;
    expect(await appendSpaceReadStateIntent(repo, action("retry"))).toEqual(reference);
    expect(repo.writes).toHaveLength(count);
    await expect(appendSpaceReadStateIntent(repo, action("retry", "unread"))).rejects.toThrow("Immutable read-state identity");
    await expect(appendSpaceReadStateIntent(repo, action("retry", "read", deviceB))).rejects.toThrow("Immutable read-state identity");
  });
  it("publishes shards before a commit and never projects an interrupted large action", async () => {
    const repo = await repository(), large = action("large");
    const uris = Array.from({ length: 1000 }, (_, index) => `at://article/${index}/${"x".repeat(300)}`);
    large.intent = intent("large", "read", uris);
    repo.failAtWrite = repo.writes.length + 2;
    await expect(appendSpaceReadStateIntent(repo, large)).rejects.toThrow("Interrupted");
    expect((await loadSpaceReadStateJournal(repo)).actions).toHaveLength(0);
    repo.failAtWrite = undefined;
    await appendSpaceReadStateIntent(repo, large);
    const loaded = await loadSpaceReadStateJournal(repo);
    expect(loaded.actions[0].intent.selection === "exact" && loaded.actions[0].intent.subjectUris).toEqual(uris);
    expect(repo.writes.at(-1)).toBe(SPACE_JOURNAL_COLLECTION);
    for (const record of repo.records.values()) expect(new TextEncoder().encode(JSON.stringify(record.value)).length).toBeLessThanOrEqual(65_536);
  });
  it("fails closed on missing committed shards, altered CIDs, and foreign scopes", async () => {
    const repo = await repository(); await appendSpaceReadStateIntent(repo, action("one"));
    const key = [...repo.records.keys()].find(key => key.startsWith(`${SPACE_JOURNAL_SHARD_COLLECTION}/`))!;
    const shard = repo.records.get(key)!;
    repo.records.delete(key);
    await expect(loadSpaceReadStateJournal(repo)).rejects.toThrow("incomplete_generation");
    repo.records.set(key, { ...shard, value: { ...(shard.value as object), index: 2 } });
    await expect(loadSpaceReadStateJournal(repo)).rejects.toThrow("invalid_cid");
    const foreign = structuredClone(shard);
    (foreign.value as { scope: { viewerDid: string } }).scope.viewerDid = "did:plc:mallory";
    foreign.cid = await recordCID(foreign.value); repo.records.set(key, foreign);
    // CID mismatch with the authentic commit rejects it before trusting payload scope.
    await expect(loadSpaceReadStateJournal(repo)).rejects.toThrow("invalid_reference");
  });
  it("preserves sparse legacy baseline fragments, boundary ties and explicit unread overrides", async () => {
    const repo = new SpaceRepository();
    const older = intent("legacy", "read");
    await publishSpaceReadStateBaseline(repo, { operations: [{ ...older, sequence: 3 }, { ...intent("legacy", "read", ["at://article/b"]), sequence: 3 }], lastSequence: 9,
      sources: [{ uri: `at://${viewer}/app.thesocialwire.readState/self`, cid: "legacy-revision" }] });
    const boundary: Intent = { actionId: "boundary", state: "read", selection: "boundaries", actedAt: at,
      boundaries: [{ scope: { publicationId: "publication", authorDid: subject.authorDid, publicationSiteKeys: ["https://example.test"] }, createdAt: at, entryId: subject.uri }] };
    await appendSpaceReadStateIntent(repo, { intent: boundary, order: { lamport: 1, counter: 1, deviceId: deviceA } });
    await appendSpaceReadStateIntent(repo, action("explicit-unread", "unread", deviceA, 2, 2));
    const loaded = await loadSpaceReadStateJournal(repo);
    expect(loaded.projection.lastSequence).toBe(11);
    expect(loaded.projection.resolve({ ...subject, publicationSite: "https://example.test" }).isRead).toBe(false);
    expect(loaded.projection.resolve({ ...subject, uri: "at://article/0", publicationSite: "https://example.test" }).isRead).toBe(true);
    expect(loaded.projection.resolve({ ...subject, uri: "at://article/z", publicationSite: "https://example.test" }).isRead).toBe(false);
    expect(loaded.projection.resolve({ ...subject, uri: "at://article/0", publicationSite: "https://elsewhere.test" }).isRead).toBe(false);
    await expect(appendSpaceReadStateIntent(repo, action("legacy"))).rejects.toThrow("conflict");
  });
  it("requires a verified baseline and detects repeat pagination cursors", async () => {
    const repo = new SpaceRepository();
    await expect(appendSpaceReadStateIntent(repo, action("one"))).rejects.toThrow("incomplete_generation");
    repo.listRecords = async () => ({ records: [], cursor: "repeat" });
    await expect(loadSpaceReadStateJournal(repo)).rejects.toThrow("invalid_reference");
  });
  it("rejects malformed allocation and duplicate selections before any write", async () => {
    const repo = await repository(), count = repo.writes.length;
    await expect(appendSpaceReadStateIntent(repo, action("bad", "read", deviceA, NaN))).rejects.toThrow("invalid_record");
    const duplicate = action("duplicate"); duplicate.intent = intent("duplicate", "read", [subject.uri, subject.uri]);
    await expect(planSpaceJournalAction(repo, duplicate)).rejects.toThrow("invalid_record");
    expect(repo.writes).toHaveLength(count);
  });
  it("rejects authenticated incomplete selection counts and wrong deterministic commit keys", async () => {
    const repo = await repository(); await appendSpaceReadStateIntent(repo, action("one"));
    const key = [...repo.records.keys()].find(key => key.startsWith(`${SPACE_JOURNAL_COLLECTION}/`) && key !== `${SPACE_JOURNAL_COLLECTION}/baseline`)!;
    const record = repo.records.get(key)!;
    (record.value as SpaceJournalCommit).itemCount = 5; record.cid = await recordCID(record.value);
    await expect(loadSpaceReadStateJournal(repo)).rejects.toThrow("invalid_record");
    record.uri = record.uri.slice(0, record.uri.lastIndexOf("/")) + "/wrong";
    await expect(loadSpaceReadStateJournal(repo)).rejects.toThrow("invalid_reference");
  });
});

it("loads the paired TS/Go wire fixture and canonical digest", async () => {
  const fixture = await Bun.file(new URL("../fixtures/space-journal.json", import.meta.url)).json();
  const repo = new SpaceRepository();
  repo.viewerDid = fixture.scope.viewerDid; repo.spaceUri = fixture.scope.spaceUri;
  for (const record of fixture.records as RepositoryRecord[]) {
    const suffix = record.uri.slice(`${repo.spaceUri}/${repo.viewerDid}/`.length);
    repo.records.set(suffix, record);
  }
  repo.reverse = true; repo.pageSize = 1;
  const loaded = await loadSpaceReadStateJournal(repo);
  expect(loaded.digest).toBe(fixture.expected.digest);
  expect(loaded.maxLamport).toBe(fixture.expected.maxLamport);
  expect(loaded.projection.lastSequence).toBe(fixture.expected.lastSequence);
  expect(loaded.actions.map(action => action.intent.actionId)).toEqual(fixture.expected.actionIds);
  for (const { subject, resolution } of fixture.expected.subjects) expect(loaded.projection.resolve(subject)).toEqual(resolution);
});

it("loads many Space journal shards via paginated listRecords without per-shard getRecord calls", async () => {
  const repo = await repository();
  for (let i = 1; i <= 12; i++) {
    await appendSpaceReadStateIntent(repo, action(`action-${i}`, "read", deviceA, i, i));
  }
  let getCalls = 0;
  let shardListCalls = 0;
  const originalList = repo.listRecords.bind(repo);
  repo.pageSize = 100;
  repo.getRecord = async () => { getCalls++; throw new Error("unexpected per-shard getRecord"); };
  repo.listRecords = async (collection, cursor) => {
    if (collection === SPACE_JOURNAL_SHARD_COLLECTION) shardListCalls++;
    return originalList(collection, cursor);
  };
  const loaded = await loadSpaceReadStateJournal(repo);
  expect(loaded.actions).toHaveLength(12);
  expect(getCalls).toBe(0);
  expect(shardListCalls).toBe(1);
});
