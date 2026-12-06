import { trackOAuthSession, assertCurrentOAuthSession } from "@/lib/oauthSessionUpdates";
import type { OAuthSession } from "@atproto/oauth-client-browser";

export const SCOPE_RECOVERY_MESSAGE = "Your Account Could Not Authorize This Request. Please Try Again.";
export class OAuthRequestAuthorizationError extends Error {
  constructor(readonly status: number | undefined, readonly code: "insufficient_scope" | "invalid_scope") {
    super(SCOPE_RECOVERY_MESSAGE);
    this.name = "OAuthRequestAuthorizationError";
  }
}

function authorizationCode(error: unknown): "insufficient_scope" | "invalid_scope" {
  if (typeof error === "string") return /invalid_?scope/i.test(error) ? "invalid_scope" : "insufficient_scope";
  if (error && typeof error === "object") {
    const value = error as { error?: unknown; code?: unknown };
    if ([value.error, value.code].some(code => typeof code === "string" && /invalid_?scope/i.test(code))) return "invalid_scope";
  }
  return "insufficient_scope";
}

const wrappedSessions = new WeakSet<OAuthSession>();
const RETURN_PATH_KEY = "the-social-wire.oauth-return-path.v1";

export function isMissingOAuthScope(error: unknown): boolean {
  return missingScopeCause(error, 0);
}

function missingScopeCause(error: unknown, depth: number): boolean {
  if (typeof error === "string") return /missing required scope|insufficient_?scope|invalid_?scope/i.test(error);
  if (!error || typeof error !== "object") return false;
  const value = error as { message?: unknown; error?: unknown; code?: unknown; cause?: unknown };
  return [value.message, value.error, value.code].some(value => typeof value === "string" && missingScopeCause(value, depth))
    || (depth < 4 && missingScopeCause(value.cause, depth + 1));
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
      const response = await fetchHandler(url, init);
      const mutation = !["GET", "HEAD"].includes((init?.method ?? "GET").toUpperCase());
      if (!response.ok || !mutation) assertCurrentOAuthSession(session);
      if (response.status >= 400 && response.status < 500) {
        const challenge = response.headers.get("WWW-Authenticate");
        const text = await response.clone().text().catch(() => "");
        let failure: unknown = text;
        try { failure = JSON.parse(text); } catch { /* Some PDS responses are plain text. */ }
        if (isMissingOAuthScope(challenge) || isMissingOAuthScope(failure)) {
          throw new OAuthRequestAuthorizationError(response.status, authorizationCode(isMissingOAuthScope(failure) ? failure : challenge));
        }
      }
      return response;
    } catch (error) {
      if (error instanceof OAuthRequestAuthorizationError) throw error;
      if (isMissingOAuthScope(error)) {
        const status = error && typeof error === "object" && "status" in error && typeof error.status === "number"
          && Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : undefined;
        throw new OAuthRequestAuthorizationError(status, authorizationCode(error));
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
