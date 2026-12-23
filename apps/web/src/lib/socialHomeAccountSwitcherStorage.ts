export const SOCIAL_HOME_ACCOUNT_SWITCHER_STORAGE_KEY =
  "the-social-wire.social-home-account-switcher.v1";

export const SOCIAL_HOME_ACCOUNT_SWITCHER_CHANGED_EVENT =
  "the-social-wire:social-home-account-switcher-changed";

type PreferenceStore = Record<string, boolean>;

function readStore(storage: Pick<Storage, "getItem">): PreferenceStore {
  try {
    const raw = storage.getItem(SOCIAL_HOME_ACCOUNT_SWITCHER_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as PreferenceStore;
  } catch {
    return {};
  }
}

function writeStore(
  storage: Pick<Storage, "getItem" | "setItem">,
  store: PreferenceStore,
): void {
  try {
    storage.setItem(SOCIAL_HOME_ACCOUNT_SWITCHER_STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* quota / private mode */
  }
}

export function loadShowHomeAccountSwitcher(
  storage: Pick<Storage, "getItem">,
  did: string,
): boolean {
  if (!did) return true;
  const value = readStore(storage)[did];
  return typeof value === "boolean" ? value : true;
}

export function saveShowHomeAccountSwitcher(
  storage: Pick<Storage, "getItem" | "setItem">,
  did: string,
  enabled: boolean,
): void {
  if (!did) return;
  const store = readStore(storage);
  store[did] = enabled;
  writeStore(storage, store);

  if (typeof window !== "undefined") {
    try {
      const EventCtor = window.CustomEvent;
      if (typeof EventCtor === "function") {
        window.dispatchEvent(
          new EventCtor(SOCIAL_HOME_ACCOUNT_SWITCHER_CHANGED_EVENT, {
            detail: { did, enabled },
          }),
        );
      } else {
        window.dispatchEvent(new window.Event(SOCIAL_HOME_ACCOUNT_SWITCHER_CHANGED_EVENT));
      }
    } catch {
      /* minimal runtimes may lack Event constructors */
    }
  }
}
