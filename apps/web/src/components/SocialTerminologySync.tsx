"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useAccountPreferences } from "@/hooks/useReadLaterPreferences";
import { useTerminologyCache } from "@/hooks/useTerminologyCache";
import { writePrivatePreferences } from "@/lib/writePrivatePreferences";

export function SocialTerminologySync() {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const did = session?.did;
  const local = useTerminologyCache(did);
  const queries = useQueryClient();
  const { data, refetch } = useAccountPreferences();
  const [retry, setRetry] = useState(0);
  const hasPending = Object.keys(local.pending).length > 0 || local.pendingFeedPosts !== undefined;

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
    if (did && data?.space && !hasPending) {
      local.accept(data.value.socialTerminology ?? {}, data.value.savedFeedPosts);
    }
  });
  useEffect(() => { hydrate(); }, [data, did]);

  useEffect(() => {
    if (!did || !hasPending) return;
    const oauth = getOAuthSession();
    if (!oauth || oauth.did !== did) return;
    let cancelled = false;
    const active = () => !cancelled && getOAuthSession() === oauth && local.isCurrent();
    const timer = setTimeout(() => {
      void writePrivatePreferences(oauth, queries, active, previous => {
        // Only replay fields changed on this device over the latest private record.
        return {
          ...(Object.keys(local.pending).length ? { socialTerminology: { ...previous?.socialTerminology, ...local.pending } } : {}),
          ...(local.pendingFeedPosts !== undefined ? { savedFeedPosts: local.pendingFeedPosts } : {}),
        };
      }, saved => local.accept(saved.socialTerminology ?? {}, saved.savedFeedPosts)).catch(() => {
        // The pending patch survives reloads and is retried on reconnect or foreground.
      });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [did, getOAuthSession, local, oauthSessionReloadSeq, queries, retry, hasPending]);

  return null;
}
