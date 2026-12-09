import { afterEach, beforeEach, expect, it, mock, spyOn } from "bun:test";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import type { PersistedClient, Persister } from "@tanstack/react-query-persist-client";
import { createIndexedDbQueryPersister } from "@/lib/indexedDbQueryPersister";

const originalIDB = Object.getOwnPropertyDescriptor(window, "indexedDB");
const restores: (() => void)[] = [];
let timers: Map<number, () => void>;
let factory: IDBFactory;
function snapshot(buster: string): PersistedClient { return { timestamp: Date.now(), buster, clientState: { queries: [], mutations: [] } }; }
function flush() { const callbacks = [...timers.values()]; timers.clear(); callbacks.forEach(callback => callback()); }
async function restored(persister: Persister): Promise<PersistedClient | undefined> {
  let value = await persister.restoreClient();
  for (let attempt = 0; !value && attempt < 30; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 0));
    value = await persister.restoreClient();
  }
  return value;
}
beforeEach(() => {
  factory = new IDBFactory(); timers = new Map();
  Object.defineProperty(window, "indexedDB", { configurable: true, value: factory });
  let id = 0;
  const previousSet = Object.getOwnPropertyDescriptor(window, "setTimeout");
  const previousClear = Object.getOwnPropertyDescriptor(window, "clearTimeout");
  Object.defineProperty(window, "setTimeout", { configurable: true, value: (callback: () => void) => { timers.set(++id, callback); return id; } });
  Object.defineProperty(window, "clearTimeout", { configurable: true, value: (value: number) => { timers.delete(value); } });
  restores.push(() => { if (previousSet) Object.defineProperty(window, "setTimeout", previousSet); if (previousClear) Object.defineProperty(window, "clearTimeout", previousClear); });
});
afterEach(() => {
  restores.splice(0).reverse().forEach(restore => restore());
  if (originalIDB) Object.defineProperty(window, "indexedDB", originalIDB); else Reflect.deleteProperty(window, "indexedDB");
});

it("prepares only the newest snapshot once per write window, including successive bursts", async () => {
  const prepare = mock((client: PersistedClient) => ({ ...client, buster: `prepared:${client.buster}` }));
  const persister = createIndexedDbQueryPersister({ dbName: "coalesced-query-cache", storeName: "cache", key: "snapshot", prepareClient: prepare });
  for (let event = 0; event < 100; event++) await persister.persistClient(snapshot(String(event)));
  expect(prepare).not.toHaveBeenCalled();
  expect(timers.size).toBe(1);
  flush();
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(prepare.mock.calls[0][0].buster).toBe("99");
  expect((await restored(persister))?.buster).toBe("prepared:99");
  await persister.persistClient(snapshot("next"));
  flush();
  expect(prepare).toHaveBeenCalledTimes(2);
  expect((await restored(persister))?.buster).toBe("prepared:next");
});

it("cancels pending preparation and removes saved content without a late buffered rewrite", async () => {
  const prepare = mock((client: PersistedClient) => client);
  const persister = createIndexedDbQueryPersister({ dbName: "removed-query-cache", storeName: "cache", key: "snapshot", prepareClient: prepare });
  await persister.persistClient(snapshot("saved")); flush(); await restored(persister);
  await persister.persistClient(snapshot("buffered"));
  const expiredCallback = [...timers.values()][0];
  await persister.removeClient();
  expect(timers.size).toBe(0);
  expiredCallback();
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(await persister.restoreClient()).toBeUndefined();
});

it("keeps preparation errors best effort and permits the next window to persist", async () => {
  const prepare = mock((client: PersistedClient): PersistedClient => { if (client.buster === "invalid") throw new Error("Cannot serialize"); return client; });
  const persister = createIndexedDbQueryPersister({ dbName: "failed-preparation-cache", storeName: "cache", key: "snapshot", prepareClient: prepare });
  await persister.persistClient(snapshot("invalid"));
  expect(() => flush()).not.toThrow();
  expect(await persister.restoreClient()).toBeUndefined();
  await persister.persistClient(snapshot("recovered")); flush();
  expect((await restored(persister))?.buster).toBe("recovered");
});

it("recovers from unavailable IndexedDB without retaining a failed write window", async () => {
  const persister = createIndexedDbQueryPersister({ dbName: "unavailable-query-cache", storeName: "cache", key: "snapshot" });
  const open = spyOn(factory, "open").mockImplementation(() => { throw new Error("Storage unavailable"); }); restores.push(() => open.mockRestore());
  await persister.persistClient(snapshot("offline-storage")); flush();
  expect(await persister.restoreClient()).toBeUndefined();
  open.mockRestore();
  await persister.persistClient(snapshot("recovered")); flush();
  expect((await restored(persister))?.buster).toBe("recovered");
});

function withRare(buster: string, rare: string): PersistedClient {
  return { ...snapshot(buster), clientState: { queries: [{ queryKey: ["rare"], queryHash: "rare", state: { data: rare } } as never], mutations: [] } };
}
const rareRecord = {
  key: "rare",
  split: (client: PersistedClient) => {
    const rare = client.clientState.queries.filter(query => query.queryKey[0] === "rare");
    return {
      client: { ...client, clientState: { ...client.clientState, queries: client.clientState.queries.filter(query => !rare.includes(query)) } },
      version: rare.map(query => query.state.data),
      value: () => rare,
    };
  },
  join: (client: PersistedClient, value: unknown) => ({ ...client, clientState: { ...client.clientState, queries: [...client.clientState.queries, ...value as PersistedClient["clientState"]["queries"]] } }),
};
async function stored(name: string, key: string): Promise<unknown> {
  const db = await new Promise<IDBDatabase>(resolve => { const request = factory.open(name, 1); request.onsuccess = () => resolve(request.result); });
  return new Promise(resolve => { const request = db.transaction("cache").objectStore("cache").get(key); request.onsuccess = () => { db.close(); resolve(request.result); }; });
}

it("stores a separate record only when its version changes and joins it on restore", async () => {
  const split = mock(rareRecord.split);
  const persister = createIndexedDbQueryPersister({ dbName: "separate-query-cache", storeName: "cache", key: "snapshot", separateRecord: { ...rareRecord, split } });
  await persister.persistClient(withRare("1", "v1")); flush();
  expect((await restored(persister))?.clientState.queries.map(query => query.state.data)).toEqual(["v1"]);
  expect((await stored("separate-query-cache", "snapshot") as PersistedClient).clientState.queries).toEqual([]);
  const put = spyOn(IDBObjectStore.prototype, "put"); restores.push(() => put.mockRestore());
  await persister.persistClient(withRare("2", "v1")); flush();
  await restored(persister);
  expect(put.mock.calls.map(call => call[1])).toEqual(["snapshot"]);
  put.mockClear();
  await persister.persistClient(withRare("3", "v2")); flush();
  await new Promise(resolve => setTimeout(resolve, 0)); await restored(persister);
  expect(put.mock.calls.map(call => call[1]).sort()).toEqual(["rare", "snapshot"]);
  expect((await restored(persister))?.clientState.queries.map(query => query.state.data)).toEqual(["v2"]);
});

it("compares a restored separate record before rewriting it and removes both records", async () => {
  const options = { dbName: "restored-separate-cache", storeName: "cache", key: "snapshot", separateRecord: rareRecord };
  const first = createIndexedDbQueryPersister(options);
  await first.persistClient(withRare("1", "same")); flush(); await restored(first);
  const second = createIndexedDbQueryPersister(options);
  const client = await second.restoreClient();
  expect(client?.clientState.queries.map(query => query.state.data)).toEqual(["same"]);
  const put = spyOn(IDBObjectStore.prototype, "put"); restores.push(() => put.mockRestore());
  await second.persistClient(withRare("2", "same")); flush();
  await restored(second);
  expect(put.mock.calls.map(call => call[1])).toEqual(["snapshot"]);
  await second.removeClient();
  expect(await stored("restored-separate-cache", "snapshot")).toBeUndefined();
  expect(await stored("restored-separate-cache", "rare")).toBeUndefined();
});

it("restores legacy snapshots without a separate record unchanged", async () => {
  const legacy = createIndexedDbQueryPersister({ dbName: "legacy-separate-cache", storeName: "cache", key: "snapshot" });
  await legacy.persistClient(withRare("1", "legacy")); flush(); await restored(legacy);
  const current = createIndexedDbQueryPersister({ dbName: "legacy-separate-cache", storeName: "cache", key: "snapshot", separateRecord: rareRecord });
  expect((await current.restoreClient())?.clientState.queries.map(query => query.state.data)).toEqual(["legacy"]);
});
