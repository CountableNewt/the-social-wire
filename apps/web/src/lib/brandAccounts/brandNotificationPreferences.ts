
const PREFIX = "the-social-wire.brand-notifications.v1:";
const listeners = new Set<() => void>();

export function notificationSnapshot(ownerDid: string) {
  try { return window.localStorage.getItem(PREFIX + ownerDid); }
  catch { return null; }
}

export function includeBrandNotifications(ownerDid: string): boolean {
  if (typeof window === "undefined") return true;
  return !notificationSnapshot(ownerDid)?.endsWith("false");
}

export function setIncludeBrandNotifications(ownerDid: string, included: boolean, synced = false): void {
  try { window.localStorage.setItem(PREFIX + ownerDid, synced ? "synced:" + included : "pending:" + included); }
  catch { /* Keep the selection usable when browser storage is unavailable. */ }
  for (const listener of [...listeners]) listener();
}

/** Notifies same-tab and cross-tab readers, such as the sidebar badge, of toggle changes. */
export function onBrandNotificationPreferenceChanged(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => { if (event.key === null || event.key.startsWith(PREFIX)) listener(); };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
