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
  hasCompleteOAuthSessionScopes,
  completeOAuthSignIn,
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

import { observeOAuthScopeErrors, onOAuthScopeRecovery } from "@/lib/oauthScopeRecovery";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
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

const SIGN_IN_MESSAGE = "Sign In Again To Continue. Your Pending Changes Remain On This Device.";
const SIGN_IN_FAILURE = "Sign-In Could Not Be Completed. Try Again. Your Pending Changes Remain On This Device.";

type AdmissionState = { checking: boolean; preserveChildren: boolean; message: string | null };

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const publicRoute = pathnameIsOAuthCallbackRoute(pathname ?? (typeof window === "undefined" ? "/" : window.location.pathname))
    || /^\/login(?:\/|$)/.test(pathname ?? (typeof window === "undefined" ? "/" : window.location.pathname));
  const [session, setSession] = useState<AuthSession | null>(null);
  const [oauthSessionReloadSeq, setOAuthSessionReloadSeq] = useState(0);
  // Server and first client render must agree before browser storage is read.
  // No authenticated viewer is exposed until mount-time admission completes.
  const [isLoading, setIsLoading] = useState(!publicRoute);
  const [admission, setAdmission] = useState<AdmissionState>({ checking: false, preserveChildren: false, message: null });
  const oauthSessionRef = useRef<OAuthSession | null>(null);
  const candidateRef = useRef<OAuthSession | null>(null);
  const [hasCandidate, setHasCandidate] = useState(false);
  const activeDid = useRef<string | null>(null);
  const admittedDid = useRef<string | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);

  const bumpOAuthReloadSeq = useCallback(() => setOAuthSessionReloadSeq(value => value + 1), []);
  const current = useCallback((request: number, did?: string) => mounted.current && generation.current === request
    && (did === undefined || activeDid.current === did), []);

  const begin = useCallback((did?: string) => {
    const preserveChildren = admittedDid.current !== null && (did === undefined || admittedDid.current === did);
    const request = ++generation.current;
    oauthSessionRef.current = null;
    if (did !== undefined) activeDid.current = did;
    if (!preserveChildren) {
      admittedDid.current = null;
      setSession(null);
      setIsLoading(true);
    }
    setAdmission({ checking: true, preserveChildren, message: null });
    bumpOAuthReloadSeq();
    return { request, preserveChildren };
  }, [bumpOAuthReloadSeq]);

  const admit = useCallback(async (oauth: OAuthSession, request: number, preserveChildren: boolean, redirect: "initial" | "retry" | false): Promise<boolean> => {
    if (!current(request)) return false;
    if (admittedDid.current !== null && admittedDid.current !== oauth.did) {
      admittedDid.current = null;
      setSession(null);
      setIsLoading(true);
      setAdmission({ checking: true, preserveChildren: false, message: null });
      preserveChildren = false;
    }
    activeDid.current = oauth.did;
    candidateRef.current = oauth;
    setHasCandidate(true);
    const revision = oauthSessionRevision(oauth.did);
    const stillCurrent = () => {
      if (!current(request, oauth.did)) return false;
      if (oauthSessionRevision(oauth.did) === revision && isCurrentOAuthSession(oauth) && getStoredOAuthDid() === oauth.did) return true;
      setIsLoading(false);
      setAdmission({ checking: false, preserveChildren, message: SIGN_IN_FAILURE });
      return false;
    };
    const accept = () => {
      if (!stillCurrent()) return false;
      oauthSessionRef.current = observeOAuthScopeErrors(oauth);
      admittedDid.current = oauth.did;
      setSession(previous => previous?.did === oauth.did ? previous : { did: oauth.did });
      setIsLoading(false);
      setAdmission({ checking: false, preserveChildren: true, message: null });
      bumpOAuthReloadSeq();
      return true;
    };
    try {
      if (!stillCurrent()) return false;
      if (await hasCompleteOAuthSessionScopes(oauth)) return accept();
      if (!stillCurrent()) return false;
      // Initial admission may finish normal sign-in once. A background update
      // must keep the editor mounted and wait for an explicit Sign In Again.
      if (redirect !== false) {
        await completeOAuthSignIn(oauth, redirect === "retry" ? { retry: true } : {});
        if (!stillCurrent()) return false;
        if (await hasCompleteOAuthSessionScopes(oauth)) return accept();
        if (!stillCurrent()) return false;
      }
      if (current(request, oauth.did)) {
        setIsLoading(false);
        setAdmission({ checking: false, preserveChildren, message: SIGN_IN_MESSAGE });
      }
    } catch {
      if (current(request, oauth.did)) {
        setIsLoading(false);
        setAdmission({ checking: false, preserveChildren, message: SIGN_IN_FAILURE });
      }
    }
    return false;
  }, [bumpOAuthReloadSeq, current]);

  const restore = useCallback(async (): Promise<boolean> => {
    // Anonymous content has no account to admit. Avoid SDK restoration and its
    // loading boundary until a stored personal account actually exists.
    if (!getStoredOAuthDid() && admittedDid.current === null) {
      generation.current++;
      oauthSessionRef.current = null;
      candidateRef.current = null;
      setHasCandidate(false);
      activeDid.current = null;
      setSession(null);
      setIsLoading(false);
      setAdmission({ checking: false, preserveChildren: false, message: null });
      return false;
    }
    const { request, preserveChildren } = begin();
    try {
      const oauth = await getSession();
      if (!current(request)) return false;
      if (oauth) {
        const publicEntry = pathnameIsOAuthCallbackRoute(window.location.pathname) || /^\/login(?:\/|$)/.test(window.location.pathname);
        return await admit(oauth, request, preserveChildren && admittedDid.current === oauth.did, preserveChildren || publicEntry ? false : "initial");
      }
      if (preserveChildren) {
        setAdmission({ checking: false, preserveChildren: true, message: SIGN_IN_FAILURE });
      } else {
        activeDid.current = null;
        candidateRef.current = null;
        setHasCandidate(false);
        setSession(null);
        setAdmission({ checking: false, preserveChildren: false, message: null });
      }
      setIsLoading(false);
    } catch {
      if (current(request)) {
        setIsLoading(false);
        setAdmission({ checking: false, preserveChildren, message: SIGN_IN_FAILURE });
      }
    }
    return false;
  }, [admit, begin, current]);

  const retireProvider = useCallback(() => { mounted.current = false; generation.current++; }, []);
  useEffect(() => {
    mounted.current = true;
    return retireProvider;
  }, [retireProvider]);

  useEffect(() => onOAuthSessionUpdated(did => {
    if (activeDid.current !== did) return;
    const { request, preserveChildren } = begin(did);
    const revision = oauthSessionRevision(did);
    // SDK updates run under its storage lock. Restore afterward without opening
    // OAuth or tearing down an editor whose viewer has not changed.
    void Promise.resolve().then(() => restoreUpdatedOAuthSession(did)).then(fresh => {
      if (!current(request, did) || oauthSessionRevision(did) !== revision) return;
      if (fresh.did !== did) throw new Error("Account Changed");
      return admit(fresh, request, preserveChildren, false);
    }).catch(() => {
      if (current(request, did)) {
        setIsLoading(false);
        setAdmission({ checking: false, preserveChildren, message: SIGN_IN_FAILURE });
      }
    });
  }), [admit, begin, current]);

  useEffect(() => onOAuthScopeRecovery(did => {
    const oauth = candidateRef.current;
    if (!oauth || activeDid.current !== did || oauth.did !== did) return;
    const { request, preserveChildren } = begin(did);
    void admit(oauth, request, preserveChildren, false);
  }), [admit, begin]);

  useEffect(() => onOAuthSessionInvalidated(did => {
    if (activeDid.current !== did) return;
    generation.current++;
    oauthSessionRef.current = null;
    candidateRef.current = null;
    setHasCandidate(false);
    activeDid.current = null;
    admittedDid.current = null;
    setSession(null);
    setIsLoading(false);
    setAdmission({ checking: false, preserveChildren: false, message: null });
    bumpOAuthReloadSeq();
  }), [bumpOAuthReloadSeq]);

  useEffect(() => {
    if (pathnameIsOAuthCallbackRoute(window.location.pathname)) return;
    if (!getStoredOAuthDid() && admittedDid.current === null) { void restore(); return; }
    const canonicalHref = localLoopbackCanonicalHref(window.location.href);
    if (canonicalHref) { window.location.replace(canonicalHref); return; }
    void restore();
    // Restore once on mount. Route changes must not restart an admission attempt.
  }, [restore]);

  const handleSignIn = useCallback(async (handle: string) => {
    const previous = candidateRef.current;
    const { request, preserveChildren } = begin();
    try { await authSignIn(handle); }
    catch (error) {
      if (previous && current(request)) await admit(previous, request, preserveChildren, false);
      else if (current(request)) {
        setIsLoading(false);
        setAdmission({ checking: false, preserveChildren, message: SIGN_IN_FAILURE });
      }
      throw error;
    }
  }, [admit, begin, current]);

  const handleSignOut = useCallback(async () => {
    const did = activeDid.current;
    if (!did) return;
    generation.current++;
    clearStoredOAuthSessionHint();
    oauthSessionRef.current = null;
    candidateRef.current = null;
    setHasCandidate(false);
    activeDid.current = null;
    admittedDid.current = null;
    setSession(null);
    setIsLoading(false);
    setAdmission({ checking: false, preserveChildren: false, message: null });
    bumpOAuthReloadSeq();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    await authSignOut(did);
  }, [bumpOAuthReloadSeq]);

  const applyOAuthSession = useCallback((oauth: OAuthSession) => {
    const { request, preserveChildren } = begin(oauth.did);
    void admit(oauth, request, preserveChildren, false);
  }, [admit, begin]);

  const retrySignIn = async () => {
    const oauth = candidateRef.current;
    if (!oauth || oauth.did !== activeDid.current) return;
    const did = oauth.did;
    const { request, preserveChildren } = begin(did);
    try {
      const fresh = await restoreUpdatedOAuthSession(did);
      if (!current(request, did)) return;
      if (fresh.did !== did) throw new Error("Account Changed");
      await admit(fresh, request, preserveChildren, "retry");
    } catch {
      if (current(request, did)) setAdmission({ checking: false, preserveChildren, message: SIGN_IN_FAILURE });
    }
  };
  const getOAuthSession = useCallback(() => oauthSessionRef.current, []);
  const getAuthFetch = useCallback((): AuthFetch | null => {
    const oauth = oauthSessionRef.current;
    return oauth ? createAuthFetch(oauth) : null;
  }, []);
  const renderChildren = publicRoute || admission.preserveChildren || (!admission.checking && !admission.message);

  return <AuthContext.Provider value={{ session, isLoading, oauthSessionReloadSeq, applyOAuthSession, getOAuthSession, getAuthFetch,
    reconcileOAuthSession: restore, signIn: handleSignIn, signOut: handleSignOut }}>
    {!publicRoute && (admission.checking || admission.message) && <section className="mx-auto flex max-w-lg flex-col gap-3 p-6" aria-label="Sign In">
      {admission.checking ? <p role="status">Completing Sign-In…</p> : <><p role="alert">{admission.message}</p>{hasCandidate ? <Button onClick={() => void retrySignIn()}>Sign In Again</Button> : <Link href="/login" className="underline">Sign In Again</Link>}</>}
    </section>}
    {renderChildren ? children : null}
  </AuthContext.Provider>;
}

// ── Hook ──────────────────────────────────────────────────────────────────────

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}
