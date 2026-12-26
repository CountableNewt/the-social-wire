"use client";

import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useAccountPreferences } from "@/hooks/useReadLaterPreferences";
import { notificationSnapshot, onBrandNotificationPreferenceChanged, setIncludeBrandNotifications } from "@/lib/brandAccounts/brandNotificationPreferences";
import { writePrivatePreferences } from "@/lib/writePrivatePreferences";

export function BrandNotificationSync() {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const did = session?.did;
  const raw = useSyncExternalStore(onBrandNotificationPreferenceChanged, () => did ? notificationSnapshot(did) : null, () => null);
  const queries = useQueryClient();
  const { data, dataUpdatedAt } = useAccountPreferences();

  const hydrate = useEffectEvent(() => {
    if (!did || raw !== notificationSnapshot(did)) return;
    const pending = raw?.startsWith("pending:");
    const remote = data?.space ? data.value.socialSettings?.includeBrandNotifications : undefined;
    if (!pending && typeof remote === "boolean") {
      if (raw !== "synced:" + remote) setIncludeBrandNotifications(did, remote, true);
    }
  });
  useEffect(() => { hydrate(); }, [did, data, dataUpdatedAt]);

  useEffect(() => {
    if (!did || raw !== notificationSnapshot(did)) return;
    const pending = raw?.startsWith("pending:");
    if (!raw || raw.startsWith("synced:")) return;
    const oauth = getOAuthSession();
    if (!oauth || oauth.did !== did) return;
    let cancelled = false;
    const active = () => !cancelled && getOAuthSession() === oauth && notificationSnapshot(did) === raw;
    const timer = setTimeout(() => {
      void writePrivatePreferences(oauth, queries, active, previous => {
        if (!pending && typeof previous?.socialSettings?.includeBrandNotifications === "boolean") return null;
        return { socialSettings: { ...previous?.socialSettings, includeBrandNotifications: raw.endsWith("true") } };
      }, saved => setIncludeBrandNotifications(did, saved.socialSettings?.includeBrandNotifications === true, true))
        .catch(() => { /* Keep the edit for the next account refresh. */ });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [data, dataUpdatedAt, did, getOAuthSession, oauthSessionReloadSeq, queries, raw]);
  return null;
}
