"use client";

import { useEffect, useLayoutEffect, useSyncExternalStore, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useAccountPreferences } from "@/hooks/useReadLaterPreferences";
import {
  acceptAppView, appViewAuthorizedForScopes, appViewFromSettings, appViewSnapshot,
  bindAppViewAccount, getSelectedAppView, pendingAppView, subscribeAppViewChange,
} from "@/lib/appViewSelection";
import { writePrivatePreferences } from "@/lib/writePrivatePreferences";

export function AppViewPreferenceSync() {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const did = session?.did;
  useLayoutEffect(() => {
    bindAppViewAccount(did);
    return () => bindAppViewAccount();
  }, [did]);
  const snapshot = useSyncExternalStore(subscribeAppViewChange, appViewSnapshot, () => null);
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

  useEffect(() => {
    if (!did || !data?.space || pendingAppView(did)) return;
    const config = appViewFromSettings(data.value.socialSettings);
    const oauth = getOAuthSession();
    if (!config || !oauth || oauth.did !== did) return;
    const before = appViewSnapshot();
    let cancelled = false;
    void oauth.getTokenInfo().then(({ scope }) => {
      if (cancelled || getOAuthSession() !== oauth || before !== appViewSnapshot()) return;
      if (appViewAuthorizedForScopes(scope, config.appViewDid)) acceptAppView(did, config);
    }).catch(() => {
      // Leave the local selection intact until authorization can be verified.
    });
    return () => { cancelled = true; };
  }, [data, did, getOAuthSession, oauthSessionReloadSeq, retry]);

  useEffect(() => {
    if (!did || !pendingAppView(did) || snapshot !== appViewSnapshot()) return;
    const oauth = getOAuthSession();
    if (!oauth || oauth.did !== did) return;
    const config = getSelectedAppView();
    let cancelled = false;
    const active = () => !cancelled && getOAuthSession() === oauth && snapshot === appViewSnapshot();
    const timer = setTimeout(() => {
      void writePrivatePreferences(oauth, queries, active, previous => {
        const socialSettings = {
          ...previous?.socialSettings,
          contentProviderProxy: `${config.appViewDid}#bsky_appview`,
          ...(config.id === "custom" ? { customAppView: config } : {}),
        };
        if (config.id !== "custom") delete socialSettings.customAppView;
        return { socialSettings };
      }, () => acceptAppView(did, config)).catch(() => {
        // The pending patch survives reloads and is retried on reconnect or foreground.
      });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [did, getOAuthSession, snapshot, oauthSessionReloadSeq, queries, retry]);

  return null;
}
