import { ReadStateError, type OutboxState, type ReadStateStatus } from "@samclemente/social-wire-read-state";

export const READ_STATE_RESTORING_MESSAGE = "Restoring read history. Your PDS history and pending changes remain protected. Please try again shortly.";
export const READ_STATE_SCOPE_CONFLICT_MESSAGE = "Overlapping publications have different read boundaries. Your existing history has not changed. If you want all articles in those publications marked read, use Mark All As Read, then retry. If the conflict remains, those publications need further reconciliation before migration can continue.";

export function readStateErrorMessage(error: unknown): string | undefined {
  const code = error instanceof ReadStateError ? error.code : error;
  if (code === "invalid_cid" || code === "invalid_record" || code === "invalid_reference") return "Read history verification failed. Your existing history and pending changes remain protected. Refresh to retry; if this continues, the saved history needs investigation.";
  if (code === "stale_migration_export") return "Read history changed during migration. Reopen the reader to resume from the latest history.";
  if (code === "legacy_scope_unavailable") return "Read history migration is paused because the publication for an older read boundary could not be identified. Your existing history and pending changes are preserved.";
  if (code === "migration_scope_conflict") return READ_STATE_SCOPE_CONFLICT_MESSAGE;
  if (code === "projection_not_ready") return READ_STATE_RESTORING_MESSAGE;
  if (code === "reauthorize") return "Sign in again to synchronize your public read history. Pending changes remain on this device.";
  if (code === "conflicting_sequence") return "This device could not verify its saved retry history. Pending changes remain protected; keep this browser data while the conflict is investigated.";
  if (code === "outbox_unavailable") return "Read history cannot be saved safely right now. Close other Social Wire tabs and retry. Existing pending changes are preserved.";
  if (code === "conflict") return "Read history could not be reconciled with the PDS. Your existing history and pending changes are preserved.";
  if (code === "incomplete_generation" || code === "unavailable") return "Read history sync is unavailable. Saved pending changes remain on this device and will retry.";
  return undefined;
}

export function readStateStatusMessage(status?: ReadStateStatus, outbox?: OutboxState): string | undefined {
  // Historical failures describe pending publication work, not server health.
  // A retained checkpoint remains actionable even without queue entries.
  const pendingFailure = outbox && (outbox.entries.length > 0 || outbox.publication)
    ? readStateErrorMessage(outbox.lastError) : undefined;
  return pendingFailure
    ?? (status?.projectionReady === false ? READ_STATE_RESTORING_MESSAGE : undefined)
    ?? (outbox?.garbageCollection?.lastError === "reauthorize"
      ? "Sign in again to allow cleanup of obsolete public history records. Ordinary reading and pending changes remain protected."
      : undefined);
}
