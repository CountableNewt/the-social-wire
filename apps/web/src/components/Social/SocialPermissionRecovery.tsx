"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { OAUTH_FEATURE_LABELS, type OAuthFeature } from "@/lib/progressiveOAuthScopes";
import { ensureFeatureScopes } from "@/lib/auth";
import { rememberOAuthReturnPath } from "@/lib/oauthScopeRecovery";

export function SocialPermissionRecovery({ feature = "posting" }: { feature?: OAuthFeature }) {
  const { session, getOAuthSession } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  async function recover() {
    if (!session) return;
    setPending(true);
    setError(false);
    rememberOAuthReturnPath();
    try {
      const oauth = getOAuthSession();
      if (!oauth || oauth.did !== session.did) throw new Error("OAuth session unavailable");
      await ensureFeatureScopes(oauth, feature);
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }
  return <div className="mt-2 space-y-2"><Button size="sm" disabled={pending || !session} onClick={() => { void recover(); }}>{pending ? "Opening Permission Approval…" : `Allow ${OAUTH_FEATURE_LABELS[feature]} Permissions`}</Button>{error ? <p role="alert" className="text-xs text-destructive">Permission approval could not be opened. Please try again.</p> : null}</div>;
}
