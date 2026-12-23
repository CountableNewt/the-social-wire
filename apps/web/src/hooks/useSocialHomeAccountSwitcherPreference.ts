"use client";

import { useCallback, useEffect, useState } from "react";
import {
  loadShowHomeAccountSwitcher,
  saveShowHomeAccountSwitcher,
  SOCIAL_HOME_ACCOUNT_SWITCHER_CHANGED_EVENT,
  SOCIAL_HOME_ACCOUNT_SWITCHER_STORAGE_KEY,
} from "@/lib/socialHomeAccountSwitcherStorage";

export function useSocialHomeAccountSwitcherPreference(did: string | undefined) {
  const [state, setState] = useState<{ did: string; enabled: boolean }>(() => ({
    did: did ?? "",
    enabled:
      did && typeof window !== "undefined"
        ? loadShowHomeAccountSwitcher(window.localStorage, did)
        : true,
  }));

  useEffect(() => {
    if (!did || typeof window === "undefined") return;
    const sync = () => {
      setState({
        did,
        enabled: loadShowHomeAccountSwitcher(window.localStorage, did),
      });
    };
    sync();

    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ did?: string }>).detail;
      if (!detail?.did || detail.did === did) sync();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === SOCIAL_HOME_ACCOUNT_SWITCHER_STORAGE_KEY) {
        sync();
      }
    };

    window.addEventListener(SOCIAL_HOME_ACCOUNT_SWITCHER_CHANGED_EVENT, onChanged);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SOCIAL_HOME_ACCOUNT_SWITCHER_CHANGED_EVENT, onChanged);
      window.removeEventListener("storage", onStorage);
    };
  }, [did]);

  const setShowHomeAccountSwitcher = useCallback(
    (enabled: boolean) => {
      if (!did || typeof window === "undefined") return;
      saveShowHomeAccountSwitcher(window.localStorage, did, enabled);
      setState({ did, enabled });
    },
    [did],
  );

  const showHomeAccountSwitcher =
    did && state.did === did ? state.enabled : true;

  return {
    showHomeAccountSwitcher,
    setShowHomeAccountSwitcher,
  };
}
