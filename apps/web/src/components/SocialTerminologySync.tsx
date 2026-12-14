"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { accountPreferencesQueryKey, useAccountPreferences } from "@/hooks/useReadLaterPreferences";
import { useTerminologyCache } from "@/hooks/useTerminologyCache";
import { COLLECTION_PREFERENCES, type PreferencesRecord } from "@/lib/pdsClient";
import { personalSpaceClient } from "@/lib/personalSpaceClient";
import { withPreferenceWriteLock } from "@/lib/preferenceWriteLock";

export function SocialTerminologySync() {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const did = session?.did;
  const local = useTerminologyCache(did);
  const queries = useQueryClient();
  const { data, refetch } = useAccountPreferences();
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!did) return;
    const refresh = (event: Event) => {
      if (event.type === "visibilitychange" && document.visibilityState === "hidden") return;
      void refetch({ cancelRefetch: false });
      setRetry(previous => previous + 1);
    };
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [did, refetch]);

  // Receiving another tab's local change must not reapply an older query result.
  const hydrate = useEffectEvent(() => {
    if (did && data?.space && !Object.keys(local.pending).length) {
      local.accept(data.value.socialTerminology ?? {});
    }
  });
  useEffect(() => { hydrate(); }, [data, did]);

  useEffect(() => {
    if (!did || !Object.keys(local.pending).length) return;
    const oauth = getOAuthSession();
    if (!oauth || oauth.did !== did) return;
    let cancelled = false;
    const active = () => !cancelled && getOAuthSession() === oauth && local.isCurrent();
    const timer = setTimeout(() => {
      void withPreferenceWriteLock(did, async () => {
        if (!active()) return;
        const client = personalSpaceClient(oauth);
        const previous = await client.getPreferencesIfSupported<PreferencesRecord>(COLLECTION_PREFERENCES, "self");
        if (previous === undefined || !active()) return;
        // Only replay fields changed on this device over the latest private record.
        const choices = { ...previous?.value.socialTerminology, ...local.pending };
        const now = new Date().toISOString();
        const record: PreferencesRecord = {
          $type: COLLECTION_PREFERENCES, createdAt: now, ...previous?.value, updatedAt: now, socialTerminology: choices,
        };
        const saved = previous
          ? await client.putRecord(COLLECTION_PREFERENCES, "self", record)
          : { ...await client.createRecord(COLLECTION_PREFERENCES, "self", record), value: record, space: await client.ensure() };
        if (!saved?.space || !active()) return;
        const queryKey = accountPreferencesQueryKey(did);
        await queries.cancelQueries({ queryKey, exact: true });
        if (!active()) return;
        queries.setQueryData(queryKey, saved);
        local.accept(choices);
      }).catch(() => {
        // The pending patch survives reloads and is retried on reconnect or foreground.
      });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [did, getOAuthSession, local, oauthSessionReloadSeq, queries, retry]);

  return null;
}
