import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { initialDeviceReceipt, originalIntentHash, packIntent, recordCID, MANIFEST_COLLECTION, ensureV2Generation, publishV2Intents, loadSpaceReadStateJournal, publishSpaceReadStateBaseline, journalRecordUri, PDSRequestError, ReadStateError, type OutboxState, type OutboxStore, type ReadStateStatus, type RepositoryRecord, type SpaceJournalRecord } from "@samclemente/social-wire-read-state";
import { Repository, intent, viewer } from "../../../../packages/read-state/tests/fixture";
import { SpaceReadStateSync, freezePublicReadState } from "@/lib/spaceReadStateSync";
import { spaceFrozenManifest } from "@/lib/spaceReadStateLegacyArchive";
import * as SpaceClient from "@/lib/personalSpaceClient";
import type { PDSReadStateGateway } from "@/lib/pdsReadStateGateway";
const restores: (() => void)[] = [];
afterEach(() => { restores.splice(0).reverse().forEach(restore => restore()); });
const publicStatus: ReadStateStatus = { authority: "pds", migrationState: "verified", legacyRevision: 0 };
const appviewStatus: ReadStateStatus = { authority: "appview", migrationState: "notStarted", legacyRevision: 7 };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { resolve, promise }; }
function fixture(status = publicStatus) {
  const locks = Object.getOwnPropertyDescriptor(navigator, "locks"); let tail: Promise<unknown> = Promise.resolve();
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request: (_key: string, operation: () => Promise<unknown>) => { const result = tail.then(operation); tail = result.catch(() => {}); return result; } } });
  restores.push(() => { if (locks) Object.defineProperty(navigator, "locks", locks); else Reflect.deleteProperty(navigator, "locks"); });
  const legacy = new Repository(); let state: OutboxState = { viewerDid: viewer, entries: [] };
  const store: OutboxStore = { read: async () => structuredClone(state), update: async (_viewer, change) => { state = change(structuredClone(state)); return structuredClone(state); } };
  const spaceUri = `at:space/${viewer}/app.thesocialwire.personal/self`, records = new Map<string, RepositoryRecord>();
  const journal = { viewerDid: viewer, spaceUri,
    async getRecord(collection: string, rkey: string) { return structuredClone(records.get(`${collection}/${rkey}`) ?? null); },
    async listRecords(collection: string) { return { records: [...records.entries()].filter(([key]) => key.startsWith(`${collection}/`)).map(([, value]) => structuredClone(value)) }; },
    async createRecord(collection: string, rkey: string, value: SpaceJournalRecord) {
      const key = `${collection}/${rkey}`; if (records.has(key)) throw new ReadStateError("conflict");
      const ref = { uri: journalRecordUri({ viewerDid: viewer, spaceUri }, collection, rkey), cid: await recordCID(value) };
      records.set(key, { ...ref, value: structuredClone(value) }); return ref;
    } };
  const client = { ...journal, pendingCleanupCollections: new Set<string>(), ensure: mock(async () => spaceUri), getDelegationToken: mock(async () => "delegation"), migrateCollection: mock(async (collection: string) => { void collection; return true; }) };
  const selected = spyOn(SpaceClient, "personalSpaceClient").mockReturnValue(client as unknown as SpaceClient.PersonalSpaceClient); restores.push(() => selected.mockRestore());
  const fetchHandler = mock(async (_input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)), current = legacy.records.get(`${MANIFEST_COLLECTION}/self`);
    if (current?.cid !== body.swapRecord) return Response.json({ error: "InvalidSwap" }, { status: 400 });
    legacy.records.set(`${MANIFEST_COLLECTION}/self`, { uri: `at://${viewer}/${MANIFEST_COLLECTION}/self`, cid: await recordCID(body.record), value: body.record }); return Response.json({});
  });
  const oauth = { did: viewer, fetchHandler } as unknown as OAuthSession; let server = status;
  const confirmed: ReadStateStatus = { ...publicStatus, storage: "space", spaceUri, projectionReady: true };
  const gateway = { status: mock(async () => server), beginSpace: mock(async () => server), exportPage: mock<PDSReadStateGateway["exportPage"]>(async () => ({ legacyRevision: 7, rows: [] })), confirmSpace: mock(async () => { server = confirmed; return confirmed; }) };
  const sync = new SpaceReadStateSync(oauth, legacy, gateway as unknown as PDSReadStateGateway, store, () => {});
  return { sync, store, legacy, client, journal, gateway, oauth, records, fetchHandler, snapshot: () => structuredClone(state), confirmed };
}
async function emptyPublic(f: ReturnType<typeof fixture>) { await f.legacy.putRecord(MANIFEST_COLLECTION, "self", { $type: MANIFEST_COLLECTION, version: 1, generation: "legacy", lastSequence: 0 }, null); }

test("automatically freezes and resumes the same immutable baseline", async () => {
  const f = fixture(); await emptyPublic(f); await f.sync.bootstrap(publicStatus);
  expect(f.snapshot().verifiedAuthority?.storage).toBe("space"); expect(f.snapshot().spaceMigration?.cleanupPending).toBe(false);
  expect(f.client.migrateCollection.mock.calls.map(call => call[0])).toEqual(["app.thesocialwire.readStateChunk", MANIFEST_COLLECTION]);
  expect(f.fetchHandler).toHaveBeenCalledTimes(1); await f.sync.bootstrap(f.confirmed); expect(f.fetchHandler).toHaveBeenCalledTimes(1);
  expect((await loadSpaceReadStateJournal(f.journal)).baseline?.sources).toHaveLength(1);
});
test("reconfirms verified PDS history when AppView loses its projection", async () => {
  const f = fixture();
  await emptyPublic(f);
  await f.sync.bootstrap(publicStatus);
  await f.sync.enqueue(intent("queued"));
  f.gateway.status.mockResolvedValue(appviewStatus);
  expect(await f.sync.bootstrap(f.confirmed)).toEqual(f.confirmed);
  expect(f.gateway.beginSpace).not.toHaveBeenCalled();
  expect(f.gateway.exportPage).not.toHaveBeenCalled();
  expect(f.snapshot().entries[0].intent.actionId).toBe("queued");
  await f.sync.flush();
  expect((await loadSpaceReadStateJournal(f.journal)).actions[0].intent.actionId).toBe("queued");
  await f.store.update(viewer, state => ({ ...state, lastError: "conflict" }));
  await f.sync.bootstrap(f.confirmed);
  expect(f.snapshot().lastError).toBeUndefined();
});

test("a missing verified baseline cannot be replaced from an older AppView", async () => {
  const f = fixture(appviewStatus);
  await expect(f.sync.bootstrap(f.confirmed)).rejects.toMatchObject({ code: "incomplete_generation" });
  expect(f.gateway.beginSpace).not.toHaveBeenCalled();
  expect(f.records.size).toBe(0);
});
test("reserves legacy order before concurrent Space enqueue during freeze", async () => {
  const f = fixture(); await emptyPublic(f); await f.store.update(viewer, state => ({ ...state, entries: [{ intent: intent("old"), attempts: 0, retryAt: 0 }] }));
  const entered = deferred<void>(), resume = deferred<void>(), handler = f.fetchHandler.getMockImplementation()!;
  f.fetchHandler.mockImplementation(async (...args) => { entered.resolve(); await resume.promise; return handler(...args); });
  const boot = f.sync.bootstrap(publicStatus); await entered.promise; await f.sync.enqueue(intent("new", "unread"));
  expect(f.snapshot().entries.map(entry => entry.journalOrder?.counter)).toEqual([1, 2]); resume.resolve(); await boot;
  await f.sync.flush(); await f.sync.flush(); const loaded = await loadSpaceReadStateJournal(f.journal);
  expect(loaded.actions.map(action => action.intent.actionId)).toEqual(["old", "new"]);
  expect(loaded.projection.resolve({ uri: "at://article/a", authorDid: "did:plc:author", createdAt: "2026-09-08T10:00:00Z" }).isRead).toBe(false);
});
test("reconciles uncertain V2 receipts before converting the remaining FIFO", async () => {
  const f = fixture(); await emptyPublic(f); const generation = await ensureV2Generation(f.legacy, async () => {});
  const device = await initialDeviceReceipt(viewer, "00000000-0000-0000-0000-000000000001"), one = intent("already-published"), two = intent("not-published", "unread");
  const hashes = await Promise.all([one, two].map(value => originalIntentHash(packIntent(value, 1).flat())));
  await publishV2Intents(f.legacy, generation, [{ intent: one, deviceId: device.deviceId, deviceCounter: 1, intentHash: hashes[0] }], device);
  await f.store.update(viewer, state => ({ ...state, device: { deviceId: device.deviceId, nextCounter: 3, acknowledgedCounter: 0, acknowledgedPrefixHash: device.prefixHash }, entries: [one, two].map((value, index) => ({ intent: value, deviceCounter: index + 1, intentHash: hashes[index], attempts: 1, retryAt: 0 })) }));
  await f.sync.bootstrap(publicStatus); expect(f.snapshot().entries.map(entry => entry.intent.actionId)).toEqual(["not-published"]);
  expect(f.snapshot().entries[0].spaceLegacy).toBeUndefined(); expect(f.snapshot().device).toBeUndefined(); await f.sync.flush();
  expect((await loadSpaceReadStateJournal(f.journal)).actions.map(action => action.intent.actionId)).toEqual(["not-published"]);
});
test("resumes a published public-source baseline with its legacy device receipts when AppView status has regressed", async () => {
  const f = fixture(); await emptyPublic(f);
  const generation = await ensureV2Generation(f.legacy, async () => {});
  const device = await initialDeviceReceipt(viewer, "00000000-0000-0000-0000-000000000001");
  const published = intent("published-before-interruption"), pending = intent("pending-after-interruption", "unread");
  const entries = await Promise.all([published, pending].map(async (value, index) => ({
    intent: value, deviceCounter: index + 1, intentHash: await originalIntentHash(packIntent(value, 1).flat()), attempts: 1, retryAt: 0,
  })));
  await publishV2Intents(f.legacy, generation, [{ ...entries[0], deviceId: device.deviceId }], device);
  await f.store.update(viewer, state => ({ ...state, entries, device: {
    deviceId: device.deviceId, nextCounter: 3, acknowledgedCounter: 0, acknowledgedPrefixHash: device.prefixHash,
  } }));
  const list = spyOn(f.client, "listRecords").mockImplementation(async collection => {
    if (f.records.has("app.thesocialwire.readStateJournal/baseline")) throw new TypeError("interrupted after commit");
    return f.journal.listRecords(collection);
  });
  await expect(f.sync.bootstrap(publicStatus)).rejects.toThrow("interrupted after commit");
  list.mockRestore();
  f.gateway.status.mockResolvedValue(appviewStatus);
  const resumed = new SpaceReadStateSync(f.oauth, f.legacy, f.gateway as unknown as PDSReadStateGateway, f.store, () => {});
  await resumed.bootstrap(appviewStatus);
  expect(f.snapshot().entries.map(entry => entry.intent.actionId)).toEqual([pending.actionId]);
  await resumed.flush();
  expect(f.snapshot().entries).toEqual([]);
  expect((await loadSpaceReadStateJournal(f.journal)).actions.map(action => action.intent.actionId)).toEqual([pending.actionId]);
});

test("enqueues offline from durable Space receipt without bootstrap or network", async () => {
  const f = fixture(); await f.store.update(viewer, state => ({ ...state, verifiedAuthority: f.confirmed, journalDevice: { deviceId: "00000000-0000-0000-0000-000000000001", counter: 4, lamport: 12 } }));
  f.client.ensure.mockImplementation(() => { throw new Error("offline"); }); await f.sync.enqueue(intent("offline"));
  expect(f.snapshot().entries[0].journalOrder).toEqual({ deviceId: "00000000-0000-0000-0000-000000000001", counter: 5, lamport: 13 }); expect(f.client.ensure).not.toHaveBeenCalled();
  await expect(f.sync.enqueue(intent("offline", "unread"))).rejects.toMatchObject({ code: "conflicting_sequence" });
});
test("freezes AppView export revision and packs large migration actions", async () => {
  const f = fixture(appviewStatus);
  f.gateway.exportPage.mockResolvedValue({ legacyRevision: 7, rows: Array.from({ length: 600 }, (_, index) => ({ kind: "read", subjectUri: `at://article/${index}`, state: "read", actedAt: "2026-09-08T10:00:00Z" })) } as never);
  await f.sync.bootstrap(appviewStatus); expect(f.gateway.beginSpace).toHaveBeenCalledTimes(1);
  expect((await loadSpaceReadStateJournal(f.journal)).baseline?.operations.flatMap(op => op.subjectUris ?? [])).toHaveLength(600); expect(f.fetchHandler).not.toHaveBeenCalled();
});
test("confirms an existing complete Space baseline without reopening the legacy export", async () => {
  const f = fixture(appviewStatus);
  await publishSpaceReadStateBaseline(f.journal, { operations: [], lastSequence: 0, sources: [] });
  f.gateway.beginSpace.mockRejectedValue(new Error("Database unavailable"));
  expect(await f.sync.bootstrap(appviewStatus)).toEqual(f.confirmed);
  expect(f.gateway.beginSpace).not.toHaveBeenCalled();
  expect(f.gateway.exportPage).not.toHaveBeenCalled();
  expect(f.gateway.confirmSpace).toHaveBeenCalledTimes(1);
});

test("drops partial export pages and starts at the new revision before writing a Space baseline", async () => {
  const f = fixture(appviewStatus);
  const next = { ...appviewStatus, legacyRevision: 8 };
  f.gateway.beginSpace.mockResolvedValueOnce(appviewStatus).mockResolvedValueOnce(next);
  const read = (subjectUri: string) => ({ kind: "read" as const, subjectUri, actedAt: "2026-09-08T10:00:00Z" });
  f.gateway.exportPage
    .mockResolvedValueOnce({ legacyRevision: 7, cursor: "old-page", rows: [read("at://article/old")] })
    .mockRejectedValueOnce(new ReadStateError("stale_migration_export"))
    .mockResolvedValueOnce({ legacyRevision: 8, rows: [read("at://article/current")] });
  await f.sync.bootstrap(appviewStatus);
  expect(f.gateway.exportPage.mock.calls).toEqual([[undefined, 7], ["old-page", 7], [undefined, 8]]);
  expect((await loadSpaceReadStateJournal(f.journal)).baseline?.operations.flatMap(op => op.subjectUris)).toEqual(["at://article/current"]);
});

test("adopts the verified PDS journal when another client migrates during export", async () => {
  const f = fixture(appviewStatus);
  await f.sync.enqueue(intent("queued"));
  f.gateway.exportPage.mockImplementationOnce(async () => {
    await publishSpaceReadStateBaseline(f.journal, { operations: [], lastSequence: 0, sources: [] });
    f.gateway.status.mockResolvedValue(f.confirmed);
    throw new ReadStateError("stale_migration_export");
  });
  await f.sync.bootstrap(appviewStatus);
  expect(f.gateway.exportPage).toHaveBeenCalledTimes(1);
  expect(f.snapshot().entries[0].intent.actionId).toBe("queued");
  await f.sync.flush();
  expect((await loadSpaceReadStateJournal(f.journal)).actions[0].intent.actionId).toBe("queued");
});

test("reloads the journal when another device activates between the first scan and migration fencing", async () => {
  const f = fixture(appviewStatus);
  f.gateway.beginSpace.mockImplementation(async () => {
    await publishSpaceReadStateBaseline(f.journal, { operations: [], lastSequence: 0, sources: [] });
    return f.confirmed;
  });
  expect(await f.sync.bootstrap(appviewStatus)).toEqual(f.confirmed);
  expect(f.gateway.exportPage).not.toHaveBeenCalled();
  expect(f.fetchHandler).not.toHaveBeenCalled();
});

test("repeatedly changing revisions stop after one automatic retry without publishing a baseline", async () => {
  const f = fixture(appviewStatus);
  f.gateway.exportPage.mockRejectedValue(new ReadStateError("stale_migration_export"));
  await expect(f.sync.bootstrap(appviewStatus)).rejects.toMatchObject({ code: "stale_migration_export" });
  expect(f.gateway.exportPage).toHaveBeenCalledTimes(2);
  expect(f.records.size).toBe(0);
  expect(f.gateway.confirmSpace).not.toHaveBeenCalled();
});

test("cleanup denial retains private authority and retry state", async () => {
  const f = fixture(); await emptyPublic(f); f.client.migrateCollection.mockRejectedValueOnce(new SpaceClient.PersonalSpaceRequestError(403, "AuthRequired"));
  expect(await f.sync.bootstrap(publicStatus)).toEqual(f.confirmed);
  expect(f.snapshot().verifiedAuthority?.storage).toBe("space"); expect(f.snapshot().spaceMigration?.cleanupPending).toBe(true);
  await f.sync.enqueue(intent("still-private")); await f.sync.flush(); expect((await loadSpaceReadStateJournal(f.journal)).actions).toHaveLength(1);
  await f.sync.bootstrap(f.confirmed); expect(f.snapshot().spaceMigration?.cleanupPending).toBe(false);
});
test("committed action stays queued until confirmation and respects backoff", async () => {
  const f = fixture(); await emptyPublic(f); await f.sync.bootstrap(publicStatus); await f.sync.enqueue(intent("retry"));
  const scans = spyOn(f.client, "listRecords");
  const invalidate = mock(() => {});
  f.gateway.confirmSpace.mockRejectedValueOnce(new PDSRequestError(503, "120", undefined, "confirmSpaceReadState"));
  await expect(f.sync.flush(invalidate)).rejects.toMatchObject({ status: 503 });
  expect(invalidate).toHaveBeenCalledTimes(2);
  expect(f.snapshot().lastError).toBe("confirmSpaceReadState/503");
  expect(scans).toHaveBeenCalledTimes(1);
  const pending = f.snapshot().entries[0]; expect(pending.attempts).toBe(1); expect(pending.retryAt).toBeGreaterThan(Date.now());
  const calls = f.gateway.confirmSpace.mock.calls.length; expect(await f.sync.flush(invalidate)).toBeUndefined(); expect(invalidate).toHaveBeenCalledTimes(2); expect(f.gateway.confirmSpace).toHaveBeenCalledTimes(calls);
  await f.store.update(viewer, state => ({ ...state, entries: state.entries.map(entry => ({ ...entry, retryAt: 0 })) })); await f.sync.flush();
  expect(f.snapshot().entries).toHaveLength(0); expect((await loadSpaceReadStateJournal(f.journal)).actions).toHaveLength(1);
});
test("lost successful public fence response recovers verified source", async () => {
  const f = fixture(); await emptyPublic(f); const before = f.legacy.manifest(), handler = f.fetchHandler.getMockImplementation()!;
  f.fetchHandler.mockImplementation(async (...args) => { await handler(...args); throw new Error("Lost response"); });
  expect(await freezePublicReadState(f.oauth, f.legacy, f.journal.spaceUri)).toEqual(before);
});


test("later devices reconcile uncertain public receipts from private archive after cleanup", async () => {
  const f = fixture(); await emptyPublic(f);
  const generation = await ensureV2Generation(f.legacy, async () => {});
  const device = await initialDeviceReceipt(viewer, "00000000-0000-0000-0000-000000000001");
  const one = intent("old-published"), two = intent("old-offline", "unread");
  const hashes = await Promise.all([one, two].map(value => originalIntentHash(packIntent(value, 1).flat())));
  await publishV2Intents(f.legacy, generation, [{ intent: one, deviceId: device.deviceId, deviceCounter: 1, intentHash: hashes[0] }], device);
  f.client.migrateCollection.mockImplementation(async collection => {
    for (const [key, record] of [...f.legacy.records]) if (key.startsWith(collection + "/")) {
      f.records.set(key, { ...record, uri: `${f.journal.spaceUri}/${viewer}/${key}` }); f.legacy.records.delete(key);
    }
    return true;
  });
  await f.sync.bootstrap(publicStatus);
  expect(f.legacy.records.size).toBe(0);
  await f.store.update(viewer, state => ({ ...state, device: { deviceId: device.deviceId, nextCounter: 3, acknowledgedCounter: 0, acknowledgedPrefixHash: device.prefixHash },
    entries: [one, two].map((value, index) => ({ intent: value, deviceCounter: index + 1, intentHash: hashes[index], attempts: 1, retryAt: 0 })) }));
  await f.sync.bootstrap(f.confirmed);
  expect(f.snapshot().entries.map(entry => entry.intent.actionId)).toEqual(["old-offline"]);
  expect(f.fetchHandler).toHaveBeenCalledTimes(1);
  await f.sync.flush();
  expect((await loadSpaceReadStateJournal(f.journal)).actions.map(action => action.intent.actionId)).toEqual(["old-offline"]);
});

test("missing delete grant retains an explicit cleanup notice without blocking private sync", async () => {
  const f = fixture(); await emptyPublic(f);
  f.client.pendingCleanupCollections.add(MANIFEST_COLLECTION);
  await f.sync.bootstrap(publicStatus);
  expect(f.snapshot().spaceMigration?.cleanupPending).toBe(true);
  expect(f.snapshot().verifiedAuthority?.storage).toBe("space");
  await f.sync.enqueue(intent("private-write")); await f.sync.flush();
  expect((await loadSpaceReadStateJournal(f.journal)).actions).toHaveLength(1);
});


test("a conflicting private manifest destination resolves the exact frozen archive instead", async () => {
  const f = fixture(); await emptyPublic(f);
  const source = f.legacy.manifest();
  const marker = { $type: MANIFEST_COLLECTION, version: 3, generation: "space-migration", lastSequence: 0, spaceUri: f.journal.spaceUri, source };
  const markerCid = await recordCID(marker);
  const conflict = { $type: MANIFEST_COLLECTION, version: 1, generation: "different", lastSequence: 0 };
  f.records.set(`${MANIFEST_COLLECTION}/self`, { uri: `${f.journal.spaceUri}/${viewer}/${MANIFEST_COLLECTION}/self`, cid: await recordCID(conflict), value: conflict });
  const archived = { $type: "app.thesocialwire.migrationRecord", source: { uri: source.uri, cid: markerCid }, value: marker };
  f.records.set("app.thesocialwire.migrationRecord/archived", { uri: `${f.journal.spaceUri}/${viewer}/app.thesocialwire.migrationRecord/archived`, cid: await recordCID(archived), value: archived });
  const result = await spaceFrozenManifest(f.client as unknown as SpaceClient.PersonalSpaceClient, viewer, f.journal.spaceUri, { uri: source.uri, cid: source.cid });
  expect(result?.cid).toBe(markerCid); expect(result?.uri).toBe(source.uri); expect(result?.value).toEqual(marker);
  expect(f.fetchHandler).not.toHaveBeenCalled();
});

test("a fresh client resumes an interrupted baseline upload without recreating verified shards", async () => {
  const f = fixture(appviewStatus);
  f.gateway.exportPage.mockResolvedValue({
    legacyRevision: 7,
    rows: Array.from({ length: 300 }, (_, index) => ({
      kind: "read" as const, subjectUri: `at://article/${index}`, state: "read" as const, actedAt: "2026-09-08T10:00:00Z",
    })),
  });
  const create = f.client.createRecord.bind(f.client);
  const uploaded: string[] = [];
  let interrupt = true;
  f.client.createRecord = async (collection, key, value) => {
    if (interrupt && key === "baseline-1") throw new TypeError("Network interrupted");
    const result = await create(collection, key, value);
    uploaded.push(key);
    return result;
  };
  await expect(f.sync.bootstrap(appviewStatus)).rejects.toThrow("Network interrupted");
  expect(uploaded).toEqual(["baseline-0"]);
  expect(f.gateway.confirmSpace).not.toHaveBeenCalled();
  expect(f.snapshot().verifiedAuthority).toBeUndefined();

  interrupt = false;
  // A projection refresh can advance the revision without changing read history.
  const latest = { ...appviewStatus, legacyRevision: 8 };
  f.gateway.status.mockResolvedValue(latest);
  f.gateway.beginSpace.mockResolvedValue(latest);
  const previousPage = await f.gateway.exportPage();
  // Divergent data must never overwrite the already-uploaded first shard.
  f.gateway.exportPage.mockResolvedValue({ ...previousPage, legacyRevision: 8, rows: previousPage.rows.map((row, i) =>
    i === 0 ? { ...row, subjectUri: "at://article/changed" } : row) });
  await expect(f.sync.bootstrap(latest)).rejects.toMatchObject({ code: "conflict" });
  expect(uploaded).toEqual(["baseline-0"]);
  expect(f.gateway.confirmSpace).not.toHaveBeenCalled();
  f.gateway.exportPage.mockResolvedValue({ ...previousPage, legacyRevision: 8 });
  const resumed = new SpaceReadStateSync(f.oauth, f.legacy, f.gateway as unknown as PDSReadStateGateway, f.store, () => {});
  expect(await resumed.bootstrap(appviewStatus)).toEqual(f.confirmed);
  expect(uploaded.filter(key => key === "baseline-0")).toHaveLength(1);
  expect(uploaded.at(-1)).toBe("baseline");
  expect((await loadSpaceReadStateJournal(f.journal)).baseline?.lastSequence).toBe(300);
});

test("validation compares the authenticated private journal digest without writing or draining pending actions", async () => {
  const f = fixture();
  await emptyPublic(f);
  await f.sync.bootstrap(publicStatus);
  await f.sync.enqueue(intent("pending"));
  const records = [...f.records.entries()];
  const state = f.snapshot();
  const { digest } = await loadSpaceReadStateJournal(f.journal);
  f.gateway.confirmSpace.mockResolvedValue({ ...f.confirmed, manifestCid: digest });
  const confirm = mock(() => {});
  expect((await f.sync.validate(confirm)).manifestCid).toBe(digest);
  expect(confirm).toHaveBeenCalledTimes(1);
  f.gateway.confirmSpace.mockResolvedValue({ ...f.confirmed, manifestCid: "different" });
  await expect(f.sync.validate(confirm)).rejects.toMatchObject({ code: "conflict" });
  expect(f.snapshot()).toEqual(state);
  expect([...f.records.entries()]).toEqual(records);
});

test("validation of an interrupted journal never fabricates a baseline", async () => {
  const f = fixture();
  await expect(f.sync.validate(() => {})).rejects.toMatchObject({ code: "incomplete_generation" });
  expect(f.records.size).toBe(0);
  expect(f.gateway.confirmSpace).not.toHaveBeenCalled();
});

test("bootstrap skips confirmSpace when the server projection is already ready at the verified digest", async () => {
  const f = fixture();
  await emptyPublic(f);
  await f.sync.bootstrap(publicStatus);
  const { digest } = await loadSpaceReadStateJournal(f.journal);
  const synced: ReadStateStatus = { ...f.confirmed, manifestCid: digest, projectionReady: true };
  f.gateway.status.mockResolvedValue(synced);
  const before = f.gateway.confirmSpace.mock.calls.length;
  expect(await f.sync.bootstrap(synced)).toEqual(synced);
  expect(f.gateway.confirmSpace).toHaveBeenCalledTimes(before);
});
