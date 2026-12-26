"use client";

import { useMemo, useSyncExternalStore } from "react";
import {
  acceptSidebarExpandedKeys,
  defaultSidebarExpandedKeys,
  editSidebarExpandedKeys,
  loadSidebarExpandedKeys,
  migrateLegacyFolderUriExpandKeys,
  saveSidebarExpandedKeys,
  SIDEBAR_KEYS_CHANGED,
  sidebarKeysSnapshot,
} from "@/lib/sidebarExpandedKeysStorage";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(SIDEBAR_KEYS_CHANGED, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(SIDEBAR_KEYS_CHANGED, refresh);
  };
}

export function useSidebarExpandedKeys(viewerDid?: string) {
  const did = viewerDid ?? "__anonymous__";
  const raw = useSyncExternalStore(subscribe, () => sidebarKeysSnapshot(did), () => null);
  return useMemo(() => {
    const snapshot = raw && JSON.parse(raw);
    const keys = new Set<string>(Array.isArray(snapshot?.keys) && snapshot.keys.every((k: unknown) => typeof k === "string")
      ? snapshot.keys : defaultSidebarExpandedKeys());
    const pending: string[] = snapshot?.pending ?? [];
    const isCurrent = () => raw === sidebarKeysSnapshot(did);
    return {
      keys, pending, isCurrent, hasStoredKeys: Array.isArray(snapshot?.keys),
      accept(remote: string[]) {
        if (isCurrent()) acceptSidebarExpandedKeys(did, remote);
      },
      toggle(key: string) {
        const next = loadSidebarExpandedKeys(window.localStorage, did);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        editSidebarExpandedKeys(window.localStorage, did, next, [key]);
      },
      migrate(folderUris: string[]) {
        const current = loadSidebarExpandedKeys(window.localStorage, did);
        const next = migrateLegacyFolderUriExpandKeys(current, folderUris);
        if (next !== current) saveSidebarExpandedKeys(window.localStorage, did, next);
      },
    };
  }, [did, raw]);
}
