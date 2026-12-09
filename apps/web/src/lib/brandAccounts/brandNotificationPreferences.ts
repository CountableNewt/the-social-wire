import { brandAccountsEnabled } from "@/lib/brandAccountsEnabled";

const PREFIX = "the-social-wire.brand-notifications.v1:";
const listeners = new Set<() => void>();

/** The preference is local to the personal account and never stores credentials. */
export function includeBrandNotifications(ownerDid: string): boolean {
  if (!brandAccountsEnabled()) return false;
  if (typeof window === "undefined") return true;
  try { return window.localStorage.getItem(PREFIX + ownerDid) !== "false"; }
  catch { return true; }
}

export function setIncludeBrandNotifications(ownerDid: string, included: boolean): void {
  if (!brandAccountsEnabled()) return;
  try { window.localStorage.setItem(PREFIX + ownerDid, String(included)); }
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
