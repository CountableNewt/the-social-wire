"use client";

import type { OAuthSession } from "@atproto/oauth-client-browser";
import { useAuth } from "@/hooks/useAuth";
import { notifyIncompleteOAuthSession, SCOPE_RECOVERY_MESSAGE } from "@/lib/oauthScopeRecovery";
import { atprotoScopesForNetwork } from "@/lib/atprotoNetwork";
import { coversOAuthScope, MissingFeaturePermissions, type OAuthFeature } from "@/lib/progressiveOAuthScopes";

/** Call only from an explicit user mutation, never a query or background replay. */
export function useForegroundFeaturePermissions() {
  const { session, getOAuthSession } = useAuth();
  return async (feature: OAuthFeature, required: readonly string[], actor?: OAuthSession) => {
    const primary = getOAuthSession();
    const oauth = actor ?? primary;
    if (!oauth || !primary || !session || primary.did !== session.did) throw new MissingFeaturePermissions(feature);
    if (oauth.did === primary.did && oauth !== primary) throw new Error("Your Account Changed. Retry This Action.");
    const assertCurrent = () => {
      if (getOAuthSession() !== primary) throw new Error("Your Account Changed. Retry This Action.");
    };
    const needed = atprotoScopesForNetwork(required.join(" ")).split(/\s+/).filter(Boolean);
    const allowed = async () => {
      const { scope } = await oauth.getTokenInfo();
      assertCurrent();
      return needed.every(permission => coversOAuthScope(scope, permission));
    };
    if (await allowed()) return oauth;
    if (oauth.did !== primary.did) throw new Error("Relink This Delegated Account To Allow This Action.");
    const incomplete = await notifyIncompleteOAuthSession(oauth, feature);
    assertCurrent();
    if (incomplete) throw new MissingFeaturePermissions(feature);
    throw new Error(SCOPE_RECOVERY_MESSAGE);
  };
}
