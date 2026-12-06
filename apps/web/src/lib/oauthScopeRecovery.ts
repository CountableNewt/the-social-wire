import { trackOAuthSession, assertCurrentOAuthSession } from "@/lib/oauthSessionUpdates";
import { assertOAuthRequestPermissions, featureForOAuthRequest, MissingFeaturePermissions, type OAuthFeature } from "@/lib/progressiveOAuthScopes";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { hasCompleteOAuthSessionScopes } from "@/lib/oauthSessionAdmission";

export const SCOPE_RECOVERY_MESSAGE = "Your Account Could Not Authorize This Request. Please Try Again.";
const listeners = new Set<(did: string, feature?: OAuthFeature) => void>();
const wrappedSessions = new WeakSet<OAuthSession>();
const RETURN_PATH_KEY = "the-social-wire.oauth-return-path.v1";

export function isMissingOAuthScope(error: unknown): boolean {
  return missingScopeCause(error, 0);
}

function missingScopeCause(error: unknown, depth: number): boolean {
  if (error instanceof MissingFeaturePermissions) return true;
  if (typeof error === "string") return /missing required scope|insufficient_?scope|invalid_?scope/i.test(error);
  if (!error || typeof error !== "object") return false;
  const value = error as { message?: unknown; error?: unknown; code?: unknown; cause?: unknown };
  return [value.message, value.error, value.code].some(value => typeof value === "string" && missingScopeCause(value, depth))
    || (depth < 4 && missingScopeCause(value.cause, depth + 1));
}

export function onOAuthScopeRecovery(listener: (did: string, feature?: OAuthFeature) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function notifyIncompleteOAuthSession(session: OAuthSession, feature?: OAuthFeature): Promise<boolean> {
  let complete: boolean;
  try { complete = await hasCompleteOAuthSessionScopes(session); }
  catch { throw new Error(SCOPE_RECOVERY_MESSAGE); }
  assertCurrentOAuthSession(session);
  if (!complete) listeners.forEach(listener => listener(session.did, feature));
  return !complete;
}

/** Observe every consumer of this session, including direct Agent/PDS writes. Never retry a mutation. */
export function observeOAuthScopeErrors(session: OAuthSession): OAuthSession {
  trackOAuthSession(session);
  if (wrappedSessions.has(session)) return session;
  wrappedSessions.add(session);
  const fetchHandler = session.fetchHandler.bind(session);
  session.fetchHandler = async (url, init) => {
    assertCurrentOAuthSession(session);
    try {
      await assertOAuthRequestPermissions(session, url, init);
      assertCurrentOAuthSession(session);
      const response = await fetchHandler(url, init);
      const mutation = !["GET", "HEAD"].includes((init?.method ?? "GET").toUpperCase());
      if (!response.ok || !mutation) assertCurrentOAuthSession(session);
      if (response.status >= 400 && response.status < 500) {
        const challenge = response.headers.get("WWW-Authenticate");
        const text = await response.clone().text().catch(() => "");
        let failure: unknown = text;
        try { failure = JSON.parse(text); } catch { /* Some PDS responses are plain text. */ }
        if (isMissingOAuthScope(challenge) || isMissingOAuthScope(failure)) {
          await notifyIncompleteOAuthSession(session, featureForOAuthRequest(url, init));
          throw new Error(SCOPE_RECOVERY_MESSAGE);
        }
      }
      return response;
    } catch (error) {
      if (error instanceof MissingFeaturePermissions) {
        if (await notifyIncompleteOAuthSession(session, error.feature)) throw error;
        throw new Error(SCOPE_RECOVERY_MESSAGE);
      }
      if (isMissingOAuthScope(error)) {
        await notifyIncompleteOAuthSession(session, featureForOAuthRequest(url, init));
        throw new Error(SCOPE_RECOVERY_MESSAGE);
      }
      throw error;
    }
  };
  return session;
}

export function rememberOAuthReturnPath(): void {
  try { window.sessionStorage.setItem(RETURN_PATH_KEY, window.location.pathname + window.location.search + window.location.hash); } catch { /* Storage may be unavailable. */ }
}

export function consumeOAuthReturnPath(): string {
  try {
    const path = window.sessionStorage.getItem(RETURN_PATH_KEY);
    window.sessionStorage.removeItem(RETURN_PATH_KEY);
    if (path?.startsWith("/") && !path.startsWith("//") && !path.includes("\\") && !/^\/(login|callback)(?:[/?#]|$)/.test(path)) return path;
  } catch { /* Use the default reader destination. */ }
  return "/read";
}
