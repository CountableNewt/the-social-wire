"use client";

import type {
  PersistedClient,
  Persister,
} from "@tanstack/react-query-persist-client";

/** Rarely changing data kept under its own key and rewritten only when its version changes. */
export type SeparatePersistedRecord = {
  key: string;
  split: (client: PersistedClient) => { client: PersistedClient; version: readonly unknown[]; value: () => unknown };
  join: (client: PersistedClient, value: unknown) => PersistedClient;
};

type IndexedDbQueryPersisterOptions = {
  dbName: string;
  storeName: string;
  key: string;
  throttleTime?: number;
  prepareClient?: (client: PersistedClient) => PersistedClient;
  separateRecord?: SeparatePersistedRecord;
};

function sameVersion(a: readonly unknown[] | undefined, b: readonly unknown[]): boolean {
  return !!a && a.length === b.length && a.every((part, index) => part === b[index]);
}

function canUseIndexedDb(): boolean {
  return typeof window !== "undefined" && "indexedDB" in window;
}

function openDatabase(dbName: string, storeName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(storeName)) {
        db.createObjectStore(storeName);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Runs every request in one transaction and resolves once it commits. */
async function withStore<T>(
  dbName: string,
  storeName: string,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => () => T
): Promise<T> {
  const db = await openDatabase(dbName, storeName);
  return new Promise((resolve, reject) => {
    let result: () => T;
    let transaction: IDBTransaction;
    try {
      transaction = db.transaction(storeName, mode);
      result = operation(transaction.objectStore(storeName));
    } catch (error) {
      db.close();
      reject(error);
      return;
    }
    transaction.oncomplete = () => {
      db.close();
      resolve(result());
    };
    transaction.onabort = () => {
      db.close();
      reject(transaction.error);
    };
  });
}

export function createIndexedDbQueryPersister({
  dbName,
  storeName,
  key,
  throttleTime = 2_000,
  prepareClient = client => client,
  separateRecord,
}: IndexedDbQueryPersisterOptions): Persister {
  let pendingClient: PersistedClient | null = null;
  let pendingTimer: number | null = null;
  // Version of the separate record on disk; restored clients compute it lazily.
  let separateVersion: readonly unknown[] | undefined;
  let restoredClient: PersistedClient | undefined;

  const writePendingClient = () => {
    if (!canUseIndexedDb() || !pendingClient) return;
    const client = pendingClient;
    pendingClient = null;
    try {
      // Preparing bounded feeds can serialize large records. Coalesce that CPU
      // work with disk writes instead of repeating it for every cache event.
      const prepared = prepareClient(client);
      const parts = separateRecord?.split(prepared);
      if (parts && !separateVersion && restoredClient) separateVersion = separateRecord!.split(restoredClient).version;
      restoredClient = undefined;
      const separateValue = parts && !sameVersion(separateVersion, parts.version) ? parts.value() : undefined;
      void withStore(dbName, storeName, "readwrite", (store) => {
        if (parts && separateValue !== undefined) store.put(separateValue, separateRecord!.key);
        store.put(parts ? parts.client : prepared, key);
        return () => undefined;
      }).then(() => {
        if (parts && separateValue !== undefined) separateVersion = parts.version;
      }).catch(() => {
        /* IndexedDB can be unavailable in private mode; persistence is best effort. */
      });
    } catch {
      /* Invalid/unserializable snapshots must not interrupt the active UI. */
    }
  };

  return {
    persistClient: async (client) => {
      if (!canUseIndexedDb()) return;
      pendingClient = client;
      if (pendingTimer != null) return;
      pendingTimer = window.setTimeout(() => {
        pendingTimer = null;
        writePendingClient();
      }, throttleTime);
    },
    restoreClient: async () => {
      if (!canUseIndexedDb()) return undefined;
      try {
        const [client, separate] = await withStore(dbName, storeName, "readonly", (store) => {
          const main = store.get(key);
          const extra = separateRecord ? store.get(separateRecord.key) : undefined;
          return () => [main.result as PersistedClient | undefined, extra?.result] as const;
        });
        if (!client || !separateRecord || separate === undefined) return client;
        restoredClient = separateRecord.join(client, separate);
        separateVersion = undefined;
        return restoredClient;
      } catch {
        return undefined;
      }
    },
    removeClient: async () => {
      pendingClient = null;
      separateVersion = undefined;
      restoredClient = undefined;
      if (pendingTimer != null) {
        window.clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      if (!canUseIndexedDb()) return;
      try {
        await withStore(dbName, storeName, "readwrite", (store) => {
          store.delete(key);
          if (separateRecord) store.delete(separateRecord.key);
          return () => undefined;
        });
      } catch {
        /* best effort */
      }
    },
  };
}
