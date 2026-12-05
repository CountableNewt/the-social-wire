import { afterEach, expect, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { IndexedDBReadStateOutbox, V2ReadStateOutbox, recordCID, MANIFEST_COLLECTION, type OutboxState, type ReadStateStatus } from "@thesocialwire/read-state";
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
  await expect(f.runtime.status(true)).rejects.toMatchObject({ code: "conflict" });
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
