"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useAppearance } from "@/hooks/useAppearance";
import { usePDSClient } from "@/hooks/usePDSClient";
import { accountPreferencesQueryKey, useAccountPreferences } from "@/hooks/useReadLaterPreferences";
import { DEFAULT_ACCENT_COLOR, isAccentColorPreference, isFontFamilyPreference, isFontPreference, isThemePreference, normalizeGlowIntensity } from "@/lib/appearance";
import type { PreferencesRecord } from "@/lib/pdsClient";

function valid(value: PreferencesRecord["webAppearance"]): value is NonNullable<PreferencesRecord["webAppearance"]> {
  return !!value && isThemePreference(value.theme) && isFontPreference(value.font) && isFontFamilyPreference(value.fontFamily) && typeof value.boldText === "boolean";
}

type WebAppearance = NonNullable<PreferencesRecord["webAppearance"]>;
/** Apply defaults to older snapshots before comparing local and remote settings. */
function portable(value: WebAppearance): Required<WebAppearance> {
  return {
    theme: value.theme,
    lightSepia: value.lightSepia === true,
    darkCharcoal: value.darkCharcoal === true,
    font: value.font,
    fontFamily: value.fontFamily,
    boldText: value.boldText,
    lowercaseUi: value.lowercaseUi === true,
    accentColor: isAccentColorPreference(value.accentColor) ? value.accentColor : DEFAULT_ACCENT_COLOR,
    glowIntensity: normalizeGlowIntensity(value.glowIntensity),
    showCompanions: value.showCompanions === true,
  };
}

/** Only the account record persists appearance choices. */
export function PortableAppearanceSync() {
  const { session, getOAuthSession } = useAuth();
  const appearance = useAppearance(), pds = usePDSClient(), account = useAccountPreferences(), cache = useQueryClient();
  const [error, setError] = useState(false);
  const [retryEpoch, setRetryEpoch] = useState(0);
  useEffect(() => { const retry = () => setRetryEpoch(value => value + 1); window.addEventListener("online",retry); return () => window.removeEventListener("online",retry); },[]);
  const writes = useRef<{ viewer?: string; tail: Promise<void> }>({ tail: Promise.resolve() });
  const hydrated = useRef<{ viewer: string; initial: string; pending: boolean; remote: string; saved: string } | undefined>(undefined);
  const current = portable(appearance);
  const signature = JSON.stringify(current), remote = account.data?.value.webAppearance, remoteSignature = valid(remote) ? JSON.stringify(portable(remote)) : "";
  const did = session?.did;

  useEffect(() => {
    if (!did || !pds || account.isPending || account.isError) return;
    const state = hydrated.current;
    if (!state || state.viewer !== did || remoteSignature && remoteSignature !== state.remote) {
      const next = portable(valid(remote) ? remote : {
        theme: "system", font: "sans", fontFamily: "system", boldText: false,
      });
      hydrated.current = { viewer: did, initial: JSON.stringify(next), pending: true, remote: remoteSignature, saved: remoteSignature };
      appearance.setTheme(next.theme); appearance.setFont(next.font);
      appearance.setFontFamily(next.fontFamily); appearance.setBoldText(next.boldText);
      appearance.setLightSepia(next.lightSepia);
      appearance.setDarkCharcoal(next.darkCharcoal);
      appearance.setLowercaseUi(next.lowercaseUi);
      appearance.setAccentColor(next.accentColor);
      appearance.setGlowIntensity(next.glowIntensity);
      appearance.setShowCompanions(next.showCompanions);
    }
    // Hook setters are stable; the canonical remote snapshot owns hydration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [did, pds, account.isPending, account.isError, remoteSignature]);

  useEffect(() => {
    const state = hydrated.current, oauth = getOAuthSession();
    if (!did || !pds || oauth?.did !== did || state?.viewer !== did || account.isError || account.isPending) return;
    if (state.pending && state.initial !== signature) return;
    state.pending = false;
    if (state.saved === signature) return;
    let cancelled = false;
    if (writes.current.viewer !== did) writes.current = { viewer: did, tail: Promise.resolve() };
    const queue = writes.current;
    const timer = setTimeout(() => {
      // Serialize writes so an older slow save cannot finish after a newer choice.
      queue.tail = queue.tail.catch(() => {}).then(async () => {
        if (cancelled || getOAuthSession() !== oauth || hydrated.current !== state) return;
        try {
          const existing = await pds.getPreferences();
          if (cancelled || getOAuthSession() !== oauth || hydrated.current !== state) return;
          // First migration discovers authoritative remote settings without
          // writing local defaults over them or issuing a redundant update.
          const remoteWins = !state.remote && valid(existing?.value.webAppearance);
          const value = remoteWins ? portable(existing!.value.webAppearance!) : current;
          const saved = remoteWins ? existing! : await pds.upsertPreferences({ webAppearance: value }, existing);
          if (cancelled || getOAuthSession() !== oauth || hydrated.current !== state) return;
          state.saved = JSON.stringify(value); if (state.saved === signature) state.remote = state.saved;
          cache.setQueryData(accountPreferencesQueryKey(did), saved); setError(false);
        } catch { if (!cancelled && getOAuthSession() === oauth) setError(true); }
      });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
    // Persist the complete validated platform snapshot after hydration settles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [did, pds, signature, account.isPending, account.isError, retryEpoch]);
  return error ? <p role="status" className="sr-only">Appearance changes are unsaved. Keep this tab open to retry when you reconnect.</p> : null;
}
