import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { IndexedDBReadStateOutbox, V2ReadStateOutbox, recordCID, MANIFEST_COLLECTION, type OutboxState, type ReadStateStatus } from "@samclemente/social-wire-read-state";
import { PDSReadStateSync } from "@/lib/pdsReadStateSync";
import { OAuthReadStateRepository } from "@/lib/pdsReadStateRepository";
import { SpaceReadStateSync } from "@/lib/spaceReadStateSync";
import * as Spaces from "@/lib/personalSpaceClient";

const restores: (() => void)[] = [];
afterEach(() => { restores.splice(0).reverse().forEach(restore => restore()); });
const viewer = "did:plc:runtime-spaces", spaceUri = `at:space/${viewer}/app.thesocialwire.personal/self`;
const privateStatus: ReadStateStatus = { authority: "pds", migrationState: "verified", legacyRevision: 0, storage: "space", spaceUri };
const publicStatus: ReadStateStatus = { authority: "pds", migrationState: "verified", legacyRevision: 0 };
function fixture(privateReceipt = true) {
  const database = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: {} });
  restores.push(() => { if (database) Object.defineProperty(globalThis, "indexedDB", database); else Reflect.deleteProperty(globalThis, "indexedDB"); });
  let state: OutboxState = { viewerDid: viewer, entries: [], verifiedAuthority: privateReceipt ? privateStatus : publicStatus };
  const read = spyOn(IndexedDBReadStateOutbox.prototype, "read").mockImplementation(async () => structuredClone(state));
  const update = spyOn(IndexedDBReadStateOutbox.prototype, "update").mockImplementation(async (_viewer, change) => { state = change(structuredClone(state)); return structuredClone(state); });
  restores.push(() => read.mockRestore(), () => update.mockRestore());
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "CustomEvent");
  Object.defineProperty(globalThis, "CustomEvent", { configurable: true, value: window.CustomEvent });
  restores.push(() => { if (descriptor) Object.defineProperty(globalThis, "CustomEvent", descriptor); else Reflect.deleteProperty(globalThis, "CustomEvent"); });
  const oauth = { did: viewer, fetchHandler: () => { throw new Error("Unexpected network request"); } } as unknown as OAuthSession;
  const runtime = new PDSReadStateSync(oauth); restores.push(() => runtime.stop());
  const status = spyOn(runtime.gateway, "status").mockResolvedValue(publicStatus); restores.push(() => status.mockRestore());
  return { runtime, oauth, update, status, snapshot: () => structuredClone(state), set: (next: OutboxState) => { state = next; } };
}

test("offline Space enqueue uses the durable receipt without authority or capability requests", async () => {
  const f = fixture();
  const client = spyOn(Spaces, "personalSpaceClient").mockImplementation(() => { throw new Error("Offline"); }); restores.push(() => client.mockRestore());
  await f.runtime.exact(["at://article/a"], "unread");
  expect(f.snapshot().entries[0].journalOrder?.counter).toBe(1);
  expect(f.snapshot().entries[0].deviceCounter).toBeUndefined();
  expect(f.status).not.toHaveBeenCalled(); expect(client).not.toHaveBeenCalled();
});

test("forced status cannot downgrade a persisted Space receipt", async () => {
  const f = fixture();
  expect((await f.runtime.status(true)).storage).toBe("space");
  expect((await f.runtime.status()).storage).toBe("space"); expect(f.snapshot().verifiedAuthority?.storage).toBe("space");
});

test("public enqueue interrupted by another tab's migration switches transactionally to Space order", async () => {
  const f = fixture(false), apply = f.update.getMockImplementation()!; let injected = false;
  f.update.mockImplementation(async (viewer, change) => {
    if (!injected) { injected = true; f.set({ ...f.snapshot(), spaceMigration: { spaceUri, cleanupPending: true } }); }
    return apply(viewer, change);
  });
  await f.runtime.exact(["at://article/a"], "unread");
  expect(f.snapshot().entries[0].journalOrder?.counter).toBe(1); expect(f.snapshot().entries[0].deviceCounter).toBeUndefined();
});

test("supported-PDS bootstrap delegates migration without publicly draining pending work", async () => {
  const f = fixture(false);
  const client = spyOn(Spaces, "personalSpaceClient").mockReturnValue({ ensure: async () => spaceUri } as unknown as Spaces.PersonalSpaceClient);
  const bootstrap = spyOn(SpaceReadStateSync.prototype, "bootstrap").mockResolvedValue(privateStatus);
  const spaceFlush = spyOn(SpaceReadStateSync.prototype, "flush").mockResolvedValue(undefined);
  const publicFlush = spyOn(V2ReadStateOutbox.prototype, "flushOnce").mockImplementation(() => { throw new Error("Public flush after capability discovery"); });
  restores.push(() => client.mockRestore(), () => bootstrap.mockRestore(), () => spaceFlush.mockRestore(), () => publicFlush.mockRestore());
  await f.runtime.bootstrap();
  expect(bootstrap).toHaveBeenCalledTimes(1); expect(publicFlush).not.toHaveBeenCalled(); expect((await f.runtime.status()).storage).toBe("space");
});

test("workspace preparation shares verified migration, reports progress, and leaves queued edits to normal sync", async () => {
  const f = fixture(false);
  const client = spyOn(Spaces, "personalSpaceClient").mockReturnValue({ ensure: async () => spaceUri } as unknown as Spaces.PersonalSpaceClient);
  let resume!: () => void;
  const paused = new Promise<void>(resolve => { resume = resolve; });
  const bootstrap = spyOn(SpaceReadStateSync.prototype, "bootstrap").mockImplementation(async (_status, progress) => {
    progress?.("reading");
    await paused;
    progress?.("confirming");
    return privateStatus;
  });
  const flush = spyOn(SpaceReadStateSync.prototype, "flush").mockResolvedValue(undefined);
  restores.push(() => client.mockRestore(), () => bootstrap.mockRestore(), () => flush.mockRestore());
  const firstProgress = mock(), secondProgress = mock();
  const first = f.runtime.prepareWorkspace(firstProgress, true);
  await new Promise(resolve => setTimeout(resolve, 0));
  const second = f.runtime.prepareWorkspace(secondProgress, true);
  resume();
  await Promise.all([first, second]);
  expect(bootstrap).toHaveBeenCalledTimes(1);
  expect(firstProgress.mock.calls).toEqual([["checking"], ["reading"], ["confirming"]]);
  expect(secondProgress.mock.calls).toEqual([["reading"], ["confirming"]]);
  expect(flush).not.toHaveBeenCalled();
  await f.runtime.bootstrap();
  expect(bootstrap).toHaveBeenCalledTimes(1);
  expect(flush).toHaveBeenCalledTimes(1);
  await f.runtime.bootstrap();
  expect(bootstrap).toHaveBeenCalledTimes(2);
});

test("matching fresh and durable Space receipts release the workspace before ordinary reconciliation", async () => {
  const f = fixture();
  f.set({ ...f.snapshot(), spaceMigration: { spaceUri, cleanupPending: false } });
  f.status.mockResolvedValue({ ...privateStatus, manifestCid: "newer-on-another-device" });
  const verify = spyOn(SpaceReadStateSync.prototype, "bootstrap").mockResolvedValue(privateStatus);
  const flush = spyOn(SpaceReadStateSync.prototype, "flush").mockResolvedValue(undefined);
  restores.push(() => verify.mockRestore(), () => flush.mockRestore());
  await f.runtime.prepareWorkspace(() => {}, true);
  expect(f.status).toHaveBeenCalledTimes(1);
  expect(verify).not.toHaveBeenCalled();
  expect(flush).not.toHaveBeenCalled();
  await f.runtime.bootstrap();
  expect(verify).toHaveBeenCalledTimes(1);
  expect(flush).toHaveBeenCalledTimes(1);
});

test("status receipts from an interrupted first verification cannot bypass the journal check on retry", async () => {
  const f = fixture();
  f.set({ ...f.snapshot(), spaceMigration: { spaceUri, cleanupPending: true } });
  f.status.mockResolvedValue(privateStatus);
  const verify = spyOn(SpaceReadStateSync.prototype, "bootstrap").mockRejectedValue(new Error("journal unavailable"));
  restores.push(() => verify.mockRestore());
  await expect(f.runtime.prepareWorkspace(() => {}, true)).rejects.toThrow("journal unavailable");
  await expect(f.runtime.prepareWorkspace(() => {}, true)).rejects.toThrow("journal unavailable");
  expect(verify).toHaveBeenCalledTimes(2);
});

test("an old private receipt cannot open the workspace when the fresh server reports AppView authority", async () => {
  const f = fixture();
  f.status.mockResolvedValue({ authority: "appview", migrationState: "notStarted", legacyRevision: 5 });
  const verify = spyOn(SpaceReadStateSync.prototype, "bootstrap").mockRejectedValue(new Error("awaiting recovery"));
  restores.push(() => verify.mockRestore());
  await expect(f.runtime.prepareWorkspace(() => {}, true)).rejects.toThrow("awaiting recovery");
  expect(verify).toHaveBeenCalledTimes(1);
});

test("failed workspace preparation does not release a subsequent bootstrap from verification", async () => {
  const f = fixture(false);
  const client = spyOn(Spaces, "personalSpaceClient").mockReturnValue({ ensure: async () => spaceUri } as unknown as Spaces.PersonalSpaceClient);
  const verify = spyOn(SpaceReadStateSync.prototype, "bootstrap").mockRejectedValueOnce(new Error("offline")).mockResolvedValue(privateStatus);
  const flush = spyOn(SpaceReadStateSync.prototype, "flush").mockResolvedValue(undefined);
  restores.push(() => client.mockRestore(), () => verify.mockRestore(), () => flush.mockRestore());
  await expect(f.runtime.prepareWorkspace(() => {}, true)).rejects.toThrow("offline");
  await f.runtime.bootstrap();
  expect(verify).toHaveBeenCalledTimes(2);
  expect(flush).toHaveBeenCalledTimes(1);
});

test("unsupported PDS opens the workspace before public manifest verification", async () => {
  const f = fixture(false);
  const client = spyOn(Spaces, "personalSpaceClient").mockImplementation(() => { throw new Error("Unexpected capability check"); });
  const get = spyOn(OAuthReadStateRepository.prototype, "getRecord").mockRejectedValue(new Error("Public manifest offline"));
  restores.push(() => client.mockRestore(), () => get.mockRestore());
  await f.runtime.prepareWorkspace(() => {}, false);
  expect(f.status).toHaveBeenCalledTimes(1);
  expect(client).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
});

test("unsupported capability cannot override server-known Space authority on a new device", async () => {
  const f = fixture(false);
  f.status.mockResolvedValue(privateStatus);
  const verify = spyOn(SpaceReadStateSync.prototype, "bootstrap").mockRejectedValue(new Error("Space unavailable"));
  const get = spyOn(OAuthReadStateRepository.prototype, "getRecord");
  restores.push(() => verify.mockRestore(), () => get.mockRestore());
  await expect(f.runtime.prepareWorkspace(() => {}, false)).rejects.toThrow("Space unavailable");
  expect(verify).toHaveBeenCalledTimes(1);
  expect(get).not.toHaveBeenCalled();
  expect(f.snapshot().verifiedAuthority?.storage).toBe("space");
});

test("positively unsupported PDS retains the existing public read-state path", async () => {
  const f = fixture(false);
  const value = { $type: MANIFEST_COLLECTION, version: 1, generation: "legacy", lastSequence: 0 }, cid = await recordCID(value);
  f.status.mockResolvedValue({ ...publicStatus, manifestCid: cid });
  const client = spyOn(Spaces, "personalSpaceClient").mockReturnValue({ ensure: async () => null } as unknown as Spaces.PersonalSpaceClient);
  const get = spyOn(OAuthReadStateRepository.prototype, "getRecord").mockResolvedValue({ uri: `at://${viewer}/${MANIFEST_COLLECTION}/self`, cid, value });
  const publicFlush = spyOn(V2ReadStateOutbox.prototype, "flushOnce").mockResolvedValue(false);
  restores.push(() => client.mockRestore(), () => get.mockRestore(), () => publicFlush.mockRestore());
  await f.runtime.bootstrap();
  expect(get).toHaveBeenCalledTimes(1); expect(publicFlush).toHaveBeenCalledTimes(1); expect((await f.runtime.status()).storage).not.toBe("space");
});


test("post-activation cleanup failure retains private runtime authority and allows outbox retry", async () => {
  const f = fixture(false);
  const client = spyOn(Spaces, "personalSpaceClient").mockReturnValue({ ensure: async () => spaceUri } as unknown as Spaces.PersonalSpaceClient);
  const bootstrap = spyOn(SpaceReadStateSync.prototype, "bootstrap").mockImplementation(async () => {
    f.set({ ...f.snapshot(), verifiedAuthority: privateStatus, spaceMigration: { spaceUri, cleanupPending: true } });
    throw new Error("Cleanup unavailable");
  });
  const spaceFlush = spyOn(SpaceReadStateSync.prototype, "flush").mockResolvedValue(undefined);
  restores.push(() => client.mockRestore(), () => bootstrap.mockRestore(), () => spaceFlush.mockRestore());
  await expect(f.runtime.bootstrap()).rejects.toThrow("Cleanup unavailable");
  expect((await f.runtime.status()).storage).toBe("space");
  await f.runtime.flush();
  expect(spaceFlush).toHaveBeenCalledTimes(1);
});

function validationLock() {
  const old = Object.getOwnPropertyDescriptor(navigator, "locks");
  const request = mock(async (_name: string, run: () => Promise<unknown>) => run());
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  restores.push(() => { if (old) Object.defineProperty(navigator, "locks", old); else Reflect.deleteProperty(navigator, "locks"); });
  return request;
}

test("explicit validation contacts the server despite a verified receipt and rejects an unready projection", async () => {
  const lock = validationLock();
  const f = fixture();
  const validate = spyOn(SpaceReadStateSync.prototype, "validate").mockImplementation(async onConfirm => {
    onConfirm();
    return { ...privateStatus, projectionReady: false };
  });
  restores.push(() => validate.mockRestore());
  const progress = mock((_phase: string) => {});
  await expect(f.runtime.validateSync(progress)).rejects.toMatchObject({ code: "projection_not_ready" });
  expect(f.status).toHaveBeenCalledTimes(1);
  expect(lock.mock.calls[0]?.[0]).toBe(`the-social-wire.read-state:${viewer}`);
  expect(progress.mock.calls).toEqual([["checking"], ["reading"], ["confirming"]]);
});

test("validates public history against the actual manifest and confirmed AppView CID", async () => {
  validationLock();
  const f = fixture(false);
  const value = { $type: MANIFEST_COLLECTION, version: 1, generation: "test", lastSequence: 0 };
  const cid = await recordCID(value);
  const get = spyOn(OAuthReadStateRepository.prototype, "getRecord").mockResolvedValue({ value, cid, uri: `at://${viewer}/${MANIFEST_COLLECTION}/self` });
  const confirm = spyOn(f.runtime.gateway, "confirm").mockResolvedValue({ ...publicStatus, manifestCid: cid, projectionReady: true });
  restores.push(() => get.mockRestore(), () => confirm.mockRestore());
  const result = await f.runtime.validateSync(() => {});
  expect(result.status.manifestCid).toBe(cid);
  expect(result.outbox.entries).toEqual([]);
  confirm.mockResolvedValue({ ...publicStatus, manifestCid: "wrong", projectionReady: true });
  await expect(f.runtime.validateSync(() => {})).rejects.toMatchObject({ code: "conflict" });
});

test("validation can report an account awaiting migration without reading or creating PDS records", async () => {
  validationLock();
  const f = fixture(false);
  f.set({ viewerDid: viewer, entries: [] });
  f.status.mockResolvedValue({ authority: "appview", migrationState: "notStarted", legacyRevision: 0 });
  const progress = mock((_phase: string) => {});
  const result = await f.runtime.validateSync(progress);
  expect(result.status.authority).toBe("appview");
  expect(progress.mock.calls).toEqual([["checking"]]);
});
