"use client";

import { readStateStatusMessage } from "@/lib/pdsReadStateMessages";
import { X } from "lucide-react";
import { useState } from "react";
import Link from "next/link";
import { useWorkspaceReadStateStatus } from "@/contexts/PDSReadStateStatusContext";

export function PDSReadStateSyncNotice() {
  const { viewer, enabled, status, outbox, error } = useWorkspaceReadStateStatus();
  const message = error ?? readStateStatusMessage(status, outbox);
  if (!enabled || (!message && !outbox?.entries.length)) return null;
  const text = message ?? (outbox?.lastError === "reauthorize" ? "Sign in again to synchronize your public read history."
      : `${outbox?.entries.length ?? 0} read-history ${outbox?.entries.length === 1 ? "change" : "changes"} saved on this device and waiting to sync.`);
  return <SyncWarning key={JSON.stringify([viewer ?? outbox?.viewerDid, message ?? outbox?.lastError])} text={text} />;
}

function SyncWarning({ text }: { text: string }) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return <aside role="status" className="relative rounded-xl border bg-background p-3 pr-12 text-sm shadow-md">
    <button type="button" aria-label="Dismiss Read History Warning" title="Dismiss this warning. Sync will continue in the background." onClick={() => setDismissed(true)}
      className="absolute right-1 top-1 grid size-9 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
      <X aria-hidden="true" className="size-4" />
    </button>
    <p>{text}</p>
    <Link className="mt-1 inline-block underline" href="/me#read-history">Read History Settings</Link>
  </aside>;
}
