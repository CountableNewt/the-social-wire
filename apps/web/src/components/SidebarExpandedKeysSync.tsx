"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useAccountPreferences } from "@/hooks/useReadLaterPreferences";
import { useSidebarExpandedKeys } from "@/hooks/useSidebarExpandedKeys";
import { isTemporarySidebarKey } from "@/lib/sidebarExpandedKeysStorage";
import { writePrivatePreferences } from "@/lib/writePrivatePreferences";

export function SidebarExpandedKeysSync() {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const did = session?.did;
  const local = useSidebarExpandedKeys(did);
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
    if (did && data?.space && !local.pending.length) {
      const keys = data.value.sidebarExpandedKeys;
      if (Array.isArray(keys) && keys.every(key => typeof key === "string")) local.accept(keys);
    }
  });
  useEffect(() => { hydrate(); }, [data, did]);

  useEffect(() => {
    const migrate = local.hasStoredKeys && !local.pending.length && data !== undefined && !data?.value.sidebarExpandedKeys;
    if (!did || (!local.pending.length && !migrate)) return;
    const oauth = getOAuthSession();
    if (!oauth || oauth.did !== did) return;
    let cancelled = false;
    const active = () => !cancelled && getOAuthSession() === oauth && local.isCurrent();
    const timer = setTimeout(() => {
      void writePrivatePreferences(oauth, queries, active, previous => {
        if (migrate && previous?.sidebarExpandedKeys) return null;
        // Preserve native-only sections and edits made to other folders offline.
        const merged = new Set(previous?.sidebarExpandedKeys ?? local.keys);
        for (const key of local.pending) {
          if (local.keys.has(key)) merged.add(key);
          else merged.delete(key);
        }
        const sidebarExpandedKeys = [...merged].filter(key => !isTemporarySidebarKey(key)).sort();
        return { sidebarExpandedKeys };
      }, saved => local.accept(saved.sidebarExpandedKeys ?? [])).catch(() => {
        // The pending patch survives reloads and is retried on reconnect or foreground.
      });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [data, did, getOAuthSession, local, oauthSessionReloadSeq, queries, retry]);

  return null;
}
