"use client";

import { useEffect } from "react";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "@/lib/toast";

/** Drops one account's feedback, including cards without a timeout, when the viewer changes. */
export function ToastViewerCleanup() {
  const { session } = useAuth();
  const viewerDid = session?.did;
  // Cleanup runs before the next viewer's effects, so their own notices survive.
  useEffect(() => viewerDid ? () => toast.closeAll() : undefined, [viewerDid]);
  return null;
}
