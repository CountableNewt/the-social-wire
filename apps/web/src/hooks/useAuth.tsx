"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import {
  createAuthFetch,
  onOAuthSessionUpdated,
  restoreUpdatedOAuthSession,
  clearStoredOAuthSessionHint,
  getSession,
  getStoredOAuthDid,
  onOAuthSessionInvalidated,
  localLoopbackCanonicalHref,
  pathnameIsOAuthCallbackRoute,
  signIn as authSignIn,
  signOut as authSignOut,
} from "@/lib/auth";
import { observeOAuthScopeErrors } from "@/lib/oauthScopeRecovery";
import { oauthSessionRevision, isCurrentOAuthSession } from "@/lib/oauthSessionUpdates";

// ── Types ─────────────────────────────────────────────────────────────────────

interface AuthSession {
  /** The user's ATProto DID */
  did: string;
}

type AuthFetch = (url: string, init?: RequestInit) => Promise<Response>;

interface AuthContextValue {
  /** Minimal serialisable session info, or null when signed out */
  session: AuthSession | null;
  /** True while the initial session restore is in progress */
  isLoading: boolean;
  /**
   * Bumps whenever the in-memory OAuth handle may change. Included in {@link usePDSClient}
   * deps so a fresh {@link PDSClient} builds after IndexedDB/session sync fixes.
   */
  oauthSessionReloadSeq: number;
  /**
   * Sets the OAuth session after a successful OAuth callback (client-side callback route).
   * Required because handleCallback resolves outside AuthProvider lifecycle;
   * without this, IndexedDB holds the session but context stays null until a full reload.
   */
  applyOAuthSession: (oauthSession: OAuthSession) => void;
  /**
   * Returns the raw OAuthSession for constructing PDSClient.
   * Returns null when not signed in.
   */
  getOAuthSession: () => OAuthSession | null;
  /**
   * Returns a DPoP-signed fetch function for the current session.
   * Suitable for use with getServiceClient().
   * Returns null when not signed in.
   */
  getAuthFetch: () => AuthFetch | null;
  /**
   * Clear the cached OAuthSession instance and reload from IndexedDB via `getSession()`.
   * Use after PDS errors that indicate oauth-client-browser storage/session drift.
   *
   * Returns true when a session was restored; false when none (caller may prompt re-login).
   */
  reconcileOAuthSession: () => Promise<boolean>;
  signIn: (handle: string) => Promise<void>;
  signOut: () => Promise<void>;
}

// ── Context ───────────────────────────────────────────────────────────────────

const AuthContext = createContext<AuthContextValue | null>(null);

// ── Provider ──────────────────────────────────────────────────────────────────

/** The OAuth SDK owns authentication; application features do not admit grants. */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [oauthSessionReloadSeq, setOAuthSessionReloadSeq] = useState(0);
  // Keep the server and first client render identical. Children remain mounted;
  // authenticated consumers wait for the SDK's initial restoration to finish.
  const [isLoading, setIsLoading] = useState(true);
  const oauthSessionRef = useRef<OAuthSession | null>(null);
  const activeDid = useRef<string | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  const bumpOAuthReloadSeq = useCallback(() => setOAuthSessionReloadSeq(value => value + 1), []);
  const current = useCallback((request: number, did?: string) => mounted.current && generation.current === request
    && (did === undefined || activeDid.current === did), []);

  const clearSession = useCallback(() => {
    oauthSessionRef.current = null;
    activeDid.current = null;
    setSession(null);
    setIsLoading(false);
    bumpOAuthReloadSeq();
  }, [bumpOAuthReloadSeq]);

  const activate = useCallback((oauth: OAuthSession, request: number) => {
    if (!current(request)) return false;
    if (!isCurrentOAuthSession(oauth)) { setIsLoading(false); return false; }
    oauthSessionRef.current = observeOAuthScopeErrors(oauth);
    activeDid.current = oauth.did;
    setSession(previous => previous?.did === oauth.did ? previous : { did: oauth.did });
    setIsLoading(false);
    bumpOAuthReloadSeq();
    return true;
  }, [bumpOAuthReloadSeq, current]);

  const reconcileOAuthSession = useCallback(async (): Promise<boolean> => {
    const request = ++generation.current;
    // A missing routing hint is only an anonymous fast path, never grounds to
    // reject an authenticated SDK session or discard a mounted editor.
    if (!getStoredOAuthDid() && !oauthSessionRef.current) {
      if (current(request)) clearSession();
      return false;
    }
    try {
      const oauth = await getSession();
      if (!current(request)) return false;
      if (oauth) return activate(oauth, request);
      clearSession();
    } catch {
      // A transient restore failure leaves the current SDK handle in place.
      // Retired keys still fail the existing request-epoch checks on the wire.
      if (current(request)) setIsLoading(false);
    }
    return false;
  }, [activate, clearSession, current]);

  const retireProvider = useCallback(() => { mounted.current = false; generation.current++; }, []);
  useEffect(() => { mounted.current = true; return retireProvider; }, [retireProvider]);

  useEffect(() => onOAuthSessionUpdated(did => {
    if (activeDid.current !== did) return;
    const request = ++generation.current;
    const revision = oauthSessionRevision(did);
    bumpOAuthReloadSeq();
    // SDK callbacks run under their storage lock. Restore afterward, preserving
    // the viewer and editor while a replacement handle is being obtained.
    void Promise.resolve().then(() => restoreUpdatedOAuthSession(did)).then(fresh => {
      if (!current(request, did) || oauthSessionRevision(did) !== revision || fresh.did !== did) return;
      activate(fresh, request);
    }).catch(() => { /* Keep the current viewer; request fencing protects retired handles. */ });
  }), [activate, bumpOAuthReloadSeq, current]);

  useEffect(() => onOAuthSessionInvalidated(did => {
    if (activeDid.current !== did) return;
    generation.current++;
    clearSession();
  }), [clearSession]);

  useEffect(() => {
    if (pathnameIsOAuthCallbackRoute(window.location.pathname)) {
      const request = generation.current;
      void Promise.resolve().then(() => { if (current(request)) setIsLoading(false); });
      return;
    }
    if (getStoredOAuthDid()) {
      const canonicalHref = localLoopbackCanonicalHref(window.location.href);
      if (canonicalHref) { window.location.replace(canonicalHref); return; }
    }
    void reconcileOAuthSession();
  }, [current, reconcileOAuthSession]);

  const handleSignIn = useCallback(async (handle: string) => {
    generation.current++;
    // Explicit normal sign-in is the only way this provider starts OAuth.
    // Until navigation succeeds, retain the existing authenticated viewer.
    await authSignIn(handle);
  }, []);

  const handleSignOut = useCallback(async () => {
    const did = oauthSessionRef.current?.did;
    if (!did) return;
    generation.current++;
    clearStoredOAuthSessionHint(did);
    clearSession();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    await authSignOut(did);
  }, [clearSession]);

  const applyOAuthSession = useCallback((oauth: OAuthSession) => {
    activate(oauth, ++generation.current);
  }, [activate]);
  const getOAuthSession = useCallback(() => oauthSessionRef.current, []);
  const getAuthFetch = useCallback((): AuthFetch | null => {
    const oauth = oauthSessionRef.current;
    return oauth ? createAuthFetch(oauth) : null;
  }, []);

  return <AuthContext.Provider value={{ session, isLoading, oauthSessionReloadSeq, applyOAuthSession, getOAuthSession,
    getAuthFetch, reconcileOAuthSession, signIn: handleSignIn, signOut: handleSignOut }}>
    <React.Fragment key={session?.did ?? "anonymous"}>{children}</React.Fragment>
  </AuthContext.Provider>;
}

// ── Hook ──────────────────────────────────────────────────────────────────────

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}
