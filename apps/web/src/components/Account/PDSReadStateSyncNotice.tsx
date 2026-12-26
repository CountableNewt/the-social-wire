"use client";

import { useEffect } from "react";
import { useWorkspaceReadStateStatus } from "@/contexts/PDSReadStateStatusContext";
import { readStateStatusMessage } from "@/lib/pdsReadStateMessages";
import { toast } from "@/lib/toast";

const SYNC_TOAST = "read-history-sync";

/** Keeps one toast card up while read history needs attention; dismissal lasts until the warning changes. */
export function PDSReadStateSyncNotice() {
  const { viewer, enabled, status, outbox, error } = useWorkspaceReadStateStatus();
  const message = error ?? readStateStatusMessage(status, outbox);
  const visible = enabled && !!(message || outbox?.entries.length);
  // The text omits the queue length so new reads do not revive a dismissed warning.
  const text = !visible ? undefined : message ?? (outbox?.lastError === "reauthorize"
    ? "Sign in again to synchronize your public read history."
    : "Read-history changes are saved on this device and waiting to sync.");
  const account = viewer ?? outbox?.viewerDid;

  useEffect(() => {
    if (!text) return;
    toast.info("Read History Sync", {
      id: SYNC_TOAST, description: text, timeout: 0, action: { label: "Read History Settings", href: "/me#read-history" },
    });
    return () => toast.close(SYNC_TOAST);
  }, [account, text]);

  return null;
}
