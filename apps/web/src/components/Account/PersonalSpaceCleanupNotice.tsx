"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { personalSpaceClient } from "@/lib/personalSpaceClient";

export function PersonalSpaceCleanupNotice() {
  const { session, getOAuthSession } = useAuth();
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const update = () => { const oauth = getOAuthSession(); setPending(!!oauth && personalSpaceClient(oauth).pendingCleanupCollections.size > 0); };
    update(); window.addEventListener("socialwire:personal-space-cleanup",update);
    return () => window.removeEventListener("socialwire:personal-space-cleanup",update);
  },[session?.did,getOAuthSession]);
  if (!pending) return null;
  return <div role="status" className="mx-4 rounded-xl border p-3 text-sm">
    <p>Your personal Space copy is verified. Cleanup of the old public copy is pending.</p>
  </div>;
}
