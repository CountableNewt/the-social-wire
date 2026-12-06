"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { Button } from "@/components/ui/button";
import { ensureFeatureScopes } from "@/lib/auth";
import { useAuth } from "@/hooks/useAuth";
import { permissionApprovalErrorMessage } from "@/lib/permissionApprovalError";
import { hasSessionFeatureScopes, oauthFeatureForPath, OAUTH_FEATURE_LABELS, type OAuthFeature } from "@/lib/progressiveOAuthScopes";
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
  const [status, setStatus] = useState<{session:OAuthSession;feature:OAuthFeature;revision:number;pending:boolean;error:string|null}|null>(null);
  const generation = useRef(0);
  const currentStatus = status?.session===session && status.feature===feature && status.revision===revision ? status : null;
  const pending=currentStatus?.pending??false;
  const error=currentStatus?.error;
  useEffect(() => {
    generation.current += 1;
    let current = true;
    if (session && feature)
      void Promise.resolve().then(() => hasSessionFeatureScopes(session, feature)).then(allowed => { if (current)
        setChecked({ session, feature, revision, allowed }); }).catch(() => { if (current)
        setChecked({ session, feature, revision, allowed: false }); });
    return () => { current = false; generation.current += 1; };
  }, [session, feature, revision]);
  if (!session || !feature)
    return children;
  // A grant upgrade keeps the viewer and existing permissions. Preserve mounted
  // editors while checking the replacement handle; wire requests still verify
  // its actual grant. Another viewer or feature must pass its own check first.
  const previouslyAllowed = checked?.allowed && checked.session.did === session.did && checked.feature === feature;
  if (!previouslyAllowed && (checked?.session !== session || checked.feature !== feature || checked.revision !== revision))
    return <div role="status" className="p-6">Checking Permissions…</div>;
  if (previouslyAllowed || checked?.allowed)
    return children;
  const authorize = async () => {
    const startedGeneration = generation.current;
    setStatus({session,feature,revision,pending:true,error:null});
    try {
      await ensureFeatureScopes(session, feature);
      const allowed = await hasSessionFeatureScopes(session, feature);
      if (generation.current !== startedGeneration) return;
      setChecked({ session, feature, revision, allowed });
      setStatus({ session, feature, revision, pending: false, error: allowed ? null : "The Requested Permissions Were Not Granted." });
    } catch (error) {
      if (generation.current !== startedGeneration) return;
      setStatus({ session, feature, revision, pending: false, error: permissionApprovalErrorMessage(error) });
    }
  };
  return <section className="mx-auto flex max-w-lg flex-col gap-4 p-8"><h1 className="text-xl font-semibold">Allow {OAUTH_FEATURE_LABELS[feature]}</h1><p>Approve the app’s permissions once to use all features. Your account stays signed in and your existing permissions are preserved.</p>{error && <p role="alert">{error}</p>}<Button disabled={pending} onClick={() => void authorize()}>{pending ? "Opening Permission Approval…" : "Continue To Permission Approval"}</Button><Link href="/read" className="underline">Back To Reader</Link></section>;
}
/** Mount inside user-opened dialogs before their editing controls. */
export function OAuthFeatureGate({ feature, children }: {
  feature: OAuthFeature;
  children: ReactNode;
}) {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const oauth = session?.did ? getOAuthSession() : null;
  return <OAuthFeatureBoundary session={oauth} revision={oauthSessionReloadSeq} requiredFeature={feature}>{children}</OAuthFeatureBoundary>;
}
