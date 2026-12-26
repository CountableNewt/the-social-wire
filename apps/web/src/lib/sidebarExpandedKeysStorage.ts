import { isOptimisticFolderRkey } from "@/lib/optimisticSidebarFolder";
import {
  SIDEBAR_SEC_FOLDERS,
  SIDEBAR_SEC_PUBLICATIONS,
} from "@/components/AppSidebar/appSidebarConstants";

export const SIDEBAR_EXPANDED_KEYS_STORAGE_KEY =
  "the-social-wire.sidebar-expanded-keys.v1";

export const SIDEBAR_KEYS_CHANGED = "the-social-wire:sidebar-keys-changed";

const FOLDER_EXPAND_PREFIX = "folder:";

export function folderExpandKey(rkey: string): string {
  return `${FOLDER_EXPAND_PREFIX}${rkey}`;
}

export function isFolderExpandKey(key: string): boolean {
  return key.startsWith(FOLDER_EXPAND_PREFIX);
}

export function rkeyFromFolderExpandKey(key: string): string | null {
  return isFolderExpandKey(key) ? key.slice(FOLDER_EXPAND_PREFIX.length) : null;
}

export function defaultSidebarExpandedKeys(): Set<string> {
  return new Set([SIDEBAR_SEC_FOLDERS, SIDEBAR_SEC_PUBLICATIONS]);
}

type ExpandedKeysStore = Record<string, string[]>;
const volatileStores = new WeakMap<object, ExpandedKeysStore>();

export function isTemporarySidebarKey(key: string) {
  return isOptimisticFolderRkey(rkeyFromFolderExpandKey(key) ?? "");
}

function readStore(storage: Pick<Storage, "getItem">): ExpandedKeysStore {
  try {
    const fallback = volatileStores.get(storage);
    if (fallback) return { ...fallback };
    const raw = storage.getItem(SIDEBAR_EXPANDED_KEYS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") return {};
    return parsed as ExpandedKeysStore;
  } catch {
    return {};
  }
}

function writeStore(
  storage: Pick<Storage, "getItem" | "setItem">,
  store: ExpandedKeysStore
): void {
  try {
    storage.setItem(SIDEBAR_EXPANDED_KEYS_STORAGE_KEY, JSON.stringify(store));
    volatileStores.delete(storage);
  } catch {
    volatileStores.set(storage, store);
  }
  if (typeof window !== "undefined") window.dispatchEvent(new window.Event(SIDEBAR_KEYS_CHANGED));
}

export function loadSidebarExpandedKeys(
  storage: Pick<Storage, "getItem">,
  did: string
): Set<string> {
  if (!did) return defaultSidebarExpandedKeys();
  const keys = readStore(storage)[did];
  if (!Array.isArray(keys) || !keys.every(key => typeof key === "string")) return defaultSidebarExpandedKeys();
  return new Set(keys);
}

export function saveSidebarExpandedKeys(
  storage: Pick<Storage, "getItem" | "setItem">,
  did: string,
  keys: Iterable<string>
): void {
  if (!did) return;
  const store = readStore(storage);
  store[did] = [...keys];
  writeStore(storage, store);
}

export function migrateStoredSidebarFolderExpandKey(
  storage: Pick<Storage, "getItem" | "setItem">,
  did: string,
  oldRkey: string,
  newRkey: string
): void {
  if (!did || oldRkey === newRkey) return;

  const current = loadSidebarExpandedKeys(storage, did);
  const oldKey = folderExpandKey(oldRkey);
  if (!current.has(oldKey)) return;

  const next = new Set(current);
  next.delete(oldKey);
  next.add(folderExpandKey(newRkey));
  editSidebarExpandedKeys(storage, did, next, [folderExpandKey(newRkey), oldKey]);
}

// Store dirty keys alongside the snapshot so a reload cannot separate an edit
// from its retry marker. Their membership in the snapshot determines add/remove.
export function editSidebarExpandedKeys(
  storage: Pick<Storage, "getItem" | "setItem">,
  did: string,
  keys: Set<string>,
  changed: string[]
) {
  const store = readStore(storage);
  const saved = store[`pending:${did}`];
  const pending = new Set(Array.isArray(saved) ? saved : []);
  for (const key of changed) {
    if (!isTemporarySidebarKey(key)) pending.add(key);
  }
  store[did] = [...keys];
  store[`pending:${did}`] = [...pending];
  writeStore(storage, store);
}

export function acceptSidebarExpandedKeys(did: string, keys: string[]) {
  const store = readStore(window.localStorage);
  const temporary = [...loadSidebarExpandedKeys(window.localStorage, did)].filter(isTemporarySidebarKey);
  store[did] = [...new Set([...keys, ...temporary])];
  delete store[`pending:${did}`];
  writeStore(window.localStorage, store);
}

export function sidebarKeysSnapshot(did: string) {
  const store = readStore(window.localStorage);
  const pending = store[`pending:${did}`];
  return JSON.stringify({
    keys: store[did],
    pending: Array.isArray(pending) ? pending.filter(key => typeof key === "string") : [],
  });
}

/** Legacy expand keys used folder AT-URIs before rkey-based keys. */
export function migrateLegacyFolderUriExpandKeys(
  keys: Set<string>,
  folderUris: Iterable<string>
): Set<string> {
  let changed = false;
  const next = new Set(keys);
  for (const uri of folderUris) {
    if (!next.has(uri)) continue;
    next.delete(uri);
    const rkey = uri.split("/").pop();
    if (rkey) {
      next.add(folderExpandKey(rkey));
    }
    changed = true;
  }
  return changed ? next : keys;
}
