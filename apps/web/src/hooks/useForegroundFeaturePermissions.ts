"use client";

import type { OAuthSession } from "@atproto/oauth-client-browser";
import { useAuth } from "@/hooks/useAuth";
import { assertCurrentOAuthSession } from "@/lib/oauthSessionUpdates";
import type { OAuthFeature } from "@/lib/progressiveOAuthScopes";

/** Call only from an explicit user mutation, never a query or background replay. */
export function useForegroundFeaturePermissions() {
  const { session, getOAuthSession } = useAuth();
  return async (_feature: OAuthFeature, _required: readonly string[], actor?: OAuthSession) => {
    const primary = getOAuthSession();
    const oauth = actor ?? primary;
    if (!oauth || !primary || !session || primary.did !== session.did) throw new Error("Sign In To Continue.");
    if (oauth.did === primary.did && oauth !== primary) throw new Error("Your Account Changed. Retry This Action.");
    assertCurrentOAuthSession(primary);
    assertCurrentOAuthSession(oauth);
    return oauth;
  };
}
