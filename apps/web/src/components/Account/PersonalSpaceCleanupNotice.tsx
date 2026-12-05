"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { ensureFeatureScopes } from "@/lib/auth";
import { personalSpaceClient } from "@/lib/personalSpaceClient";
import { Button } from "@/components/ui/button";

export function PersonalSpaceCleanupNotice() {
  const { session, getOAuthSession } = useAuth();
  const [pending, setPending] = useState(false), [error, setError] = useState(false);
  useEffect(() => {
    const update = () => { const oauth = getOAuthSession(); setPending(!!oauth && personalSpaceClient(oauth).pendingCleanupCollections.size > 0); };
    update(); window.addEventListener("socialwire:personal-space-cleanup",update);
    return () => window.removeEventListener("socialwire:personal-space-cleanup",update);
  },[session?.did,getOAuthSession]);
  if (!pending) return null;
  return <div role="status" className="mx-4 rounded-xl border p-3 text-sm">
    <p>Your personal Space copy is verified. An old public copy remains until you allow cleanup permission.</p>
    <Button className="mt-2" variant="outline" onClick={() => { const oauth = getOAuthSession(); if (oauth) void ensureFeatureScopes(oauth,"reader").catch(() => setError(true)); }}>Allow Cleanup</Button>
    {error ? <p role="alert">Cleanup permission could not be updated. Please retry.</p> : null}
  </div>;
}
