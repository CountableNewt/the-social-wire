"use client";

import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { subscribeVerification } from "@/contexts/SocialVerificationContext";
import { useAuth } from "@/hooks/useAuth";
import { useAccountPreferences } from "@/hooks/useReadLaterPreferences";
import { writePrivatePreferences } from "@/lib/writePrivatePreferences";
import { VERIFICATION_STORAGE_PREFIX, parseVerificationPreferences, type VerificationPreferences } from "@/lib/socialVerification";
import { mergeVerification, readVerificationCache, verificationChange } from "@/lib/verificationSync";

function read(key: string) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function accept(key: string, raw: string | null, value: VerificationPreferences) {
  const encoded = JSON.stringify({ ...parseVerificationPreferences(JSON.stringify(value)), synced: true });
  if (encoded === raw || read(key) !== raw) return;
  try { window.localStorage.setItem(key, encoded); } catch { return; }
  window.dispatchEvent(new window.Event(verificationChange));
}

export function VerificationSync() {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const did = session?.did;
  const key = VERIFICATION_STORAGE_PREFIX + did;
  const raw = useSyncExternalStore(subscribeVerification, () => read(key), () => null);
  const queries = useQueryClient();
  // SocialTerminologySync refreshes this shared query on foreground and reconnect.
  const { data, dataUpdatedAt } = useAccountPreferences();

  const hydrate = useEffectEvent(() => {
    if (did && data?.space && data.value.verification && !readVerificationCache(raw).base) {
      accept(key, raw, data.value.verification);
    }
  });
  useEffect(() => { hydrate(); }, [did, data, dataUpdatedAt]);

  useEffect(() => {
    if (!did) return;
    const local = readVerificationCache(raw);
    if (!local.base && !local.legacy) return;
    const oauth = getOAuthSession();
    if (!oauth || oauth.did !== did) return;
    let cancelled = false;
    const active = () => !cancelled && getOAuthSession() === oauth && read(key) === raw;
    const timer = setTimeout(() => {
      void writePrivatePreferences(oauth, queries, active, previous => {
        if (local.legacy && previous?.verification) return null;
        const verification = mergeVerification(local, previous?.verification);
        return { verification };
      }, saved => { if (saved.verification) accept(key, raw, saved.verification); }).catch(() => {
        // Leave the original baseline and edits intact for the next refresh.
      });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [data, dataUpdatedAt, did, getOAuthSession, key, oauthSessionReloadSeq, queries, raw]);

  return null;
}
