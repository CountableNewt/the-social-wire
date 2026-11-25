"use client";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { Button } from "@/components/ui/button";
import { ensureFeatureScopes } from "@/lib/auth";
import { useAuth } from "@/hooks/useAuth";
import { hasFeatureScopes, oauthFeatureForPath, OAUTH_FEATURE_LABELS, type OAuthFeature } from "@/lib/progressiveOAuthScopes";
/** Feature routes do not hydrate their background queries before consent. */
export function OAuthFeatureBoundary({ children, session, revision, requiredFeature }: {
  children: ReactNode;
  session: OAuthSession | null;
  revision: number;
  requiredFeature?: OAuthFeature;
}) {
  const path = usePathname();
  const feature = requiredFeature ?? oauthFeatureForPath(path);
  const [checked, setChecked] = useState<{
    session: OAuthSession;
    feature: string;
    revision: number;
    allowed: boolean;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setPending(false);
    setError(null);
    if (session && feature)
      void Promise.resolve().then(() => session.getTokenInfo()).then(info => { if (current)
        setChecked({ session, feature, revision, allowed: hasFeatureScopes(info.scope, feature) }); }).catch(() => { if (current)
        setChecked({ session, feature, revision, allowed: false }); });
    return () => { current = false; };
  }, [session, feature, revision]);
  if (!session || !feature)
    return children;
  if (checked?.session !== session || checked.feature !== feature || checked.revision !== revision)
    return <div role="status" className="p-6">Checking Permissions…</div>;
  if (checked.allowed)
    return children;
  const authorize = async () => { setPending(true); setError(null); try {
    await ensureFeatureScopes(session, feature);
  }
  catch (error) {
    setPending(false);
    setError(error instanceof Error ? error.message : "Couldn’t Open Permission Approval. Please Try Again.");
  } };
  return <section className="mx-auto flex max-w-lg flex-col gap-4 p-8"><h1 className="text-xl font-semibold">Allow {OAUTH_FEATURE_LABELS[feature]}</h1><p>Your reader stays signed in. Continue to your account provider to allow this feature. Your current permissions are preserved.</p>{error && <p role="alert">{error}</p>}<Button disabled={pending} onClick={() => void authorize()}>{pending ? "Opening Permission Approval…" : "Continue To Permission Approval"}</Button><Link href="/read" className="underline">Back To Reader</Link></section>;
}
/** Mount inside user-opened dialogs before their editing controls. */
export function OAuthFeatureGate({ feature, children }: {
  feature: OAuthFeature;
  children: ReactNode;
}) {
  const { getOAuthSession, oauthSessionReloadSeq } = useAuth();
  return <OAuthFeatureBoundary session={getOAuthSession()} revision={oauthSessionReloadSeq} requiredFeature={feature}>{children}</OAuthFeatureBoundary>;
}
