import { PersonalSpaceRequestError } from "./personalSpaceClient";
import { PDSRequestError, ReadStateError, retryDelay, type OutboxState, type ReadStateStatus } from "@samclemente/social-wire-read-state";

export const READ_STATE_RESTORING_MESSAGE = "Restoring read history. Your PDS history and pending changes remain protected. Please try again shortly.";
export const READ_STATE_SCOPE_CONFLICT_MESSAGE = "Overlapping publications have different read boundaries. Your existing history has not changed. If you want all articles in those publications marked read, use Mark All As Read, then retry. If the conflict remains, those publications need further reconciliation before migration can continue.";

const requestSteps = {
  beginSpaceReadState: "The server could not start or resume your read-history migration.",
  confirmSpaceReadState: "Read history is saved in your personal Space. The server could not confirm it for your feed.",
  getReadStateStatus: "The server could not check your read-history migration status.",
  exportReadState: "The server could not export the next page of your older read history.",
  prepareReadState: "The server could not prepare your read-history change.",
  confirmReadState: "The server could not confirm your read-history update.",
  "com.atproto.space.getSpace": "Your PDS could not open your personal Space.",
  "com.atproto.space.createSpace": "Your PDS could not create your personal Space.",
  "com.atproto.space.getDelegationToken": "Your PDS could not grant the app access to your personal Space.",
  "com.atproto.space.listRecords": "Your PDS could not list the records already in your personal Space.",
  "com.atproto.space.getRecord": "Your PDS could not read a saved Space record.",
  "com.atproto.space.createRecord": "Your PDS could not confirm a new Space record.",
  "com.atproto.space.putRecord": "Your PDS could not confirm an updated Space record.",
  personalSpace: "Your personal Space could not complete the read-history request.",
  pds: "Your PDS could not complete the read-history request.",
};

export function readStateFailureCode(error: unknown): string {
  if (error instanceof ReadStateError) return error.code;
  if (error instanceof PersonalSpaceRequestError || error instanceof PDSRequestError) {
    if ([401, 403].includes(error.status)) return "reauthorize";
    const method = error instanceof PersonalSpaceRequestError ? error.method : error.code;
    const step = method && Object.hasOwn(requestSteps, method) ? method
      : error instanceof PersonalSpaceRequestError ? "personalSpace" : "pds";
    return `${step}/${error.status}`;
  }
  if (error instanceof DOMException && ["TimeoutError", "AbortError"].includes(error.name)) return error.name;
  if (error instanceof TypeError) return "connection_or_response";
  return "unavailable";
}

export function readStateRecoveryDelay(error: unknown, attempt: number) {
  const request = error instanceof PersonalSpaceRequestError
    ? new PDSRequestError(error.status, error.retryAfter, error.rateLimitReset)
    : error instanceof PDSRequestError ? error : undefined;
  const transient = request ? request.status === 408 || request.status === 429 || request.status >= 500
    : error instanceof ReadStateError ? ["unavailable", "projection_not_ready", "incomplete_generation"].includes(error.code)
    : error instanceof TypeError || (error instanceof DOMException && ["AbortError", "TimeoutError"].includes(error.name));
  if (!transient) return;
  const delays = [5_000, 15_000, 30_000, 300_000];
  const delay = Math.max(delays[Math.min(attempt, delays.length - 1)]!, retryDelay(request, 0, Date.now(), 0));
  return { delay, waitForServer: !!(request?.retryAfter || request?.rateLimitReset) };
}

export function readStateErrorMessage(error: unknown): string | undefined {
  const code = typeof error === "string" ? error : readStateFailureCode(error);
  if (code === "unavailable" && typeof error !== "string" && !(error instanceof ReadStateError)) return undefined;
  const [step, status] = code.split("/");
  if (step && Object.hasOwn(requestSteps, step) && (!status || /^\d{3}$/.test(status))) {
    const explanation = requestSteps[step as keyof typeof requestSteps];
    const detail = status === "429" ? "The service is limiting requests (HTTP 429)."
      : status ? `The service returned HTTP ${status}.` : "";
    return [explanation, detail, "Pending changes stay on this device."].filter(Boolean).join(" ");
  }
  if (code === "TimeoutError") return "The read-history request timed out. Pending changes stay on this device.";
  if (code === "AbortError") return "The read-history request was interrupted. Reopen the reader to retry.";
  if (code === "connection_or_response") return "This device could not complete the read-history request. Check your connection and reopen the reader.";
  if (code === "invalid_cid" || code === "invalid_record" || code === "invalid_reference") return "Read history verification failed. Your existing history and pending changes remain protected. Refresh to retry; if this continues, the saved history needs investigation.";
  if (code === "stale_migration_export") return "Read history changed during migration. Reopen the reader to resume from the latest history.";
  if (code === "legacy_scope_unavailable") return "Read history migration is paused because the publication for an older read boundary could not be identified. Your existing history and pending changes are preserved.";
  if (code === "migration_scope_conflict") return READ_STATE_SCOPE_CONFLICT_MESSAGE;
  if (code === "projection_not_ready") return READ_STATE_RESTORING_MESSAGE;
  if (code === "reauthorize") return "Sign in again to synchronize your public read history. Pending changes remain on this device.";
  if (code === "conflicting_sequence") return "This device could not verify its saved retry history. Pending changes remain protected; keep this browser data while the conflict is investigated.";
  if (code === "outbox_unavailable") return "Read history cannot be saved safely right now. Close other Social Wire tabs and retry. Existing pending changes are preserved.";
  if (code === "conflict") return "Read history could not be reconciled with the PDS. Your existing history and pending changes are preserved.";
  if (code === "incomplete_generation") return "Some records needed to verify your saved read history are missing. Migration will retry verification before applying pending changes.";
  if (code === "size_limit") return "Your saved read history reached the per-sync record limit. Pending changes remain protected on this device.";
  if (code === "unavailable") return "Read history could not finish syncing. Keep this browser’s data to preserve pending changes and reopen the reader to retry.";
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
