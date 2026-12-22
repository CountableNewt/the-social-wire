"use client";

import { LoaderCircle } from "lucide-react";
import { READ_STATE_RESTORING_MESSAGE, readStateStatusMessage } from "@/lib/pdsReadStateMessages";
import { Button } from "@/components/ui/button";
import { useWorkspaceReadStateStatus } from "@/contexts/PDSReadStateStatusContext";
import { toast } from "@/lib/toast";
import { PDS_READ_HISTORY_NOTICE, PDS_PUBLIC_READ_HISTORY_NOTICE, PDS_SPACE_READ_HISTORY_NOTICE } from "@/lib/pdsReadStateRuntime";

const VALIDATION_TOAST = "read-history-validation";

export function PDSReadStateSettingsSection() {
  const { enabled, status, outbox, error, migrating, migrate, validate, validation } = useWorkspaceReadStateStatus();
  if (!enabled) return null;
  const message = error ?? readStateStatusMessage(status, outbox);
  const inSpace = status?.storage === "space";
  const movingToSpace = Boolean(outbox?.spaceMigration && !inSpace);
  return <section id="read-history" className="rounded-2xl border bg-card p-4">
    <h2 className="text-sm font-bold">Read History</h2>
    <p className="mt-2 text-sm text-muted-foreground">{inSpace ? PDS_SPACE_READ_HISTORY_NOTICE : status?.authority === "pds" && !movingToSpace ? PDS_PUBLIC_READ_HISTORY_NOTICE : PDS_READ_HISTORY_NOTICE}</p>
    {status?.authority === "pds" ? <p className="mt-2 text-sm">{outbox?.entries.length
      ? `${outbox.entries.length} ${outbox.entries.length === 1 ? "change is" : "changes are"} waiting to sync.` : status.projectionReady === false ? READ_STATE_RESTORING_MESSAGE : inSpace ? "Your personal Space stores your read history." : "Your PDS stores your read history."}</p>
      : <p className="mt-2 text-sm text-muted-foreground">Migration includes your existing read and unread history and is verified before your PDS becomes authoritative.</p>}
    <div className="mt-3 flex flex-wrap items-center gap-3">
      {(status?.authority !== "pds" || migrating) && (
        <Button className="h-auto min-h-8 max-w-full whitespace-normal" aria-busy={migrating || undefined} disabled={!status || migrating || validation?.pending} onClick={() => { void migrate(); }}>
          {migrating && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
          {migrating ? "Retrying Read History Sync…" : "Retry Read History Sync"}
        </Button>
      )}
      <Button className="h-auto min-h-8 max-w-full whitespace-normal" variant="outline" aria-busy={validation?.pending || undefined} disabled={migrating || validation?.pending} onClick={() => {
        toast.close(VALIDATION_TOAST);
        void validate(({ message, failed }) => {
          if (failed) toast.error("Read History Validation Failed", { id: VALIDATION_TOAST, description: message });
          else toast.info("Read History Validation", { id: VALIDATION_TOAST, description: message, timeout: 10_000 });
        });
      }}>
        {validation?.pending && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
        {validation?.pending ? "Validating Read History…" : "Validate Read History Sync"}
      </Button>
    </div>
    {validation?.pending && <p role="status" className="mt-2 text-sm">{validation.message}</p>}
    {outbox?.spaceMigration?.cleanupPending ? <p role="status" className="mt-2 text-sm text-muted-foreground">Finishing migration of the previous public history. It remains public until cleanup succeeds.</p> : null}
    {message && !(message === READ_STATE_RESTORING_MESSAGE && !outbox?.entries.length && status?.authority === "pds")
      && <p role="alert" className="mt-2 text-sm text-destructive">{message}</p>}
  </section>;
}
