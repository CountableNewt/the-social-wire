import type { OAuthSession } from "@atproto/oauth-client-browser";
import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
import { atprotoScopesForNetwork } from "@/lib/atprotoNetwork";
import { personalSpaceAwareScopes } from "@/lib/personalSpaceCapability";
import { coversOAuthScope } from "@/lib/progressiveOAuthScopes";
import { sessionSupportsPersonalSpaces } from "@/lib/sessionPersonalSpaceCapability";

const ATTEMPT_KEY = "the-social-wire.oauth-sign-in-attempt.v1";
const currentCatalog = () => atprotoScopesForNetwork(AT_PROTO_OAUTH_SCOPES);

/** Admit the whole personal account once, before authenticated features mount. */
export async function hasCompleteOAuthSessionScopes(session: OAuthSession): Promise<boolean> {
  const { scope } = await session.getTokenInfo();
  const required = currentCatalog();
  const covers = (catalog: string) => catalog.split(/\s+/).filter(Boolean).every(value => coversOAuthScope(scope, value));
  if (covers(required)) return true;
  // Missing ordinary permissions cannot be repaired by a capability fallback.
  if (!covers(personalSpaceAwareScopes(required, false))) return false;
  // Only confirmed unsupported PDSes may omit either personal Space grant.
  return !(await sessionSupportsPersonalSpaces(session));
}

/** One automatic OAuth round trip per account/catalog; explicit sign-in can retry. */
export function claimCompleteOAuthSignInAttempt(did: string, retry = false): boolean {
  const catalog = currentCatalog();
  const stored = sessionStorage.getItem(ATTEMPT_KEY);
  if (!retry && stored) {
    try {
      const prior = JSON.parse(stored);
      if (prior?.did === did && prior?.catalog === catalog) return false;
    } catch { /* Replace malformed state, never treat it as authorization. */ }
  }
  const record = JSON.stringify({ did, catalog, nonce: crypto.randomUUID() });
  sessionStorage.setItem(ATTEMPT_KEY, record);
  if (sessionStorage.getItem(ATTEMPT_KEY) !== record) throw new Error("Sign-In Could Not Be Started. Please Try Again.");
  return true;
}

export function clearCompleteOAuthSignInAttempt(did?: string): void {
  try {
    if (did) {
      const prior = JSON.parse(sessionStorage.getItem(ATTEMPT_KEY) ?? "null");
      if (prior?.did !== did) return;
    }
    sessionStorage.removeItem(ATTEMPT_KEY);
  } catch { /* Cleanup failure must not reject an otherwise complete sign-in. */ }
}
