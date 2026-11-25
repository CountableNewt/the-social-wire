"use client";

import { brandAccountsEnabled } from "@/lib/brandAccountsEnabled";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { listBrandAccounts, onBrandAccountsChanged, restoreBrandAccount } from "@/lib/brandAccounts/brandAccountSessions";
import { getStoredOAuthDid, onOAuthSessionUpdated } from "@/lib/auth";

export function useBrandAccounts(ownerDid: string, active = true) {
  const enabled = active && brandAccountsEnabled() && !!ownerDid;
  const [accounts, setAccounts] = useState(() => ({ ownerDid, dids: enabled ? listBrandAccounts(ownerDid) : [] }));
  useEffect(() => { if (!enabled) return; const update = () => setAccounts({ ownerDid, dids: brandAccountsEnabled() ? listBrandAccounts(ownerDid) : [] }); update(); return onBrandAccountsChanged(update); }, [ownerDid, enabled]);
  return enabled && accounts.ownerDid === ownerDid ? accounts.dids : [];
}

/** OAuth objects remain in memory, outside the persisted React Query cache. */
export function useBrandAccountSession(ownerDid: string, brandDid: string, active = true) {
  const enabled = active && brandAccountsEnabled() && !!ownerDid;
  const access = useRef(enabled);
  useLayoutEffect(() => { access.current = enabled; }, [enabled]);
  const epoch = useRef({ value: 0 });
  const current = useRef({ ownerDid, brandDid });
  const [connection, setConnection] = useState<{ scope: string; session?: OAuthSession; error?: string }>({ scope: "" });
  const [retry, setRetry] = useState(0);
  const scope = JSON.stringify([ownerDid, brandDid, retry]);
  useLayoutEffect(() => { const state = epoch.current; current.current = { ownerDid, brandDid }; state.value++; return () => { state.value++; }; }, [ownerDid, brandDid]);
  useEffect(() => {
    const state = epoch.current;
    const generation = ++state.value;
    if (!enabled) return;
    void restoreBrandAccount(ownerDid, brandDid).then(session => {
      if (epoch.current.value !== generation) return;
      if (session.did !== brandDid) throw new Error("The Linked Account Identity Does Not Match.");
      setConnection({ scope, session });
    }).catch(error => { if (epoch.current.value === generation) setConnection({ scope, error: error instanceof Error ? error.message : "This Delegated Account Could Not Be Restored." }); });
    return () => { state.value++; };
  }, [ownerDid, brandDid, scope, enabled]);
  useEffect(() => { if (enabled) return onBrandAccountsChanged(() => setRetry(value => value + 1)); }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    return onOAuthSessionUpdated((did) => {
      if (did !== brandDid) return;
      epoch.current.value++;
      setRetry(value => value + 1);
    });
  }, [enabled, brandDid]);
  const session = enabled && connection.scope === scope ? connection.session : undefined;
  function assertCurrentActor() {
    if (!brandAccountsEnabled() || !access.current || !session || getStoredOAuthDid() !== ownerDid || current.current.ownerDid !== ownerDid || current.current.brandDid !== brandDid || !listBrandAccounts(ownerDid).includes(brandDid)) throw new Error("The Acting Account Changed. Reopen Delegated Accounts.");
    if (session.did !== brandDid || connection.scope !== scope) throw new Error("The Acting Account Changed. Reopen Delegated Accounts.");
  }
  const generation = epoch.current.value;
  return { session, error: enabled && connection.scope === scope ? connection.error : undefined, retry: () => setRetry(value => value + 1), assertCurrentActor: () => { if (generation !== epoch.current.value) throw new Error("The Acting Account Changed. Reopen Delegated Accounts."); assertCurrentActor(); }, generation: retry };
}
