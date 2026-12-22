"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { PDSRequestError, ReadStateError, type OutboxState, type ReadStateStatus } from "@samclemente/social-wire-read-state";
import { readStateErrorMessage, readStateStatusMessage, readStateRecoveryDelay } from "@/lib/pdsReadStateMessages";
import { useAuth } from "@/hooks/useAuth";
import type { PDSReadStateSync } from "@/lib/pdsReadStateSync";
import { PDS_READ_STATE_SYNC_EVENT, loadPDSReadStateSync, pdsReadStateEnabled } from "@/lib/pdsReadStateRuntime";
export function usePDSReadStateStatus() {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const viewer = session?.did;
  const [snapshot, setSnapshot] = useState<{
    viewer?: string;
    status?: ReadStateStatus;
    outbox?: OutboxState;
    error?: string;
    migrating?: boolean;
  }>({});
  const validationRun = useRef<object | undefined>(undefined);
  const [validation, setValidation] = useState<{
    viewer?: string; sessionRevision: number; pending: boolean; message: string; failed?: boolean;
  }>();
  useEffect(() => () => { validationRun.current = undefined; }, [viewer, oauthSessionReloadSeq]);
  /** `onSettled` receives the outcome only while the account that asked is still current. */
  const validate = useCallback(async (onSettled?: (result: { message: string; failed: boolean }) => void) => {
    const oauth = getOAuthSession();
    if (!viewer || validationRun.current) return;
    const signInAgain = () => {
      const message = "Sign in again to validate read history sync. Pending changes remain on this device.";
      setValidation({ viewer, sessionRevision: oauthSessionReloadSeq, pending: false, failed: true, message });
      onSettled?.({ message, failed: true });
    };
    if (!oauth || oauth.did !== viewer) {
      signInAgain();
      return;
    }
    const run = {};
    validationRun.current = run;
    const current = () => validationRun.current === run && getOAuthSession() === oauth;
    const stage = { checking: "Checking read history authority…", reading: "Verifying records on your PDS…", confirming: "Confirming the AppView projection…" };
    const update = (message: string, pending: boolean, failed = false) => {
      if (!current()) return;
      setValidation({ viewer, sessionRevision: oauthSessionReloadSeq, pending, message, failed });
      if (!pending) onSettled?.({ message, failed });
    };
    let phase: keyof typeof stage = "checking";
    update(stage[phase], true);
    try {
      const runtime = await loadPDSReadStateSync(oauth);
      if (!current()) return;
      const { status, outbox } = await runtime.validateSync(value => { phase = value; update(stage[value], true); });
      if (!current()) return;
      setSnapshot(previous => ({ ...previous, viewer, status, outbox, error: readStateStatusMessage(status, outbox) }));
      if (status.authority === "appview") {
        update("Read history migration to your PDS has not finished. Use Retry Read History Sync to continue.", false);
        return;
      }
      const location = status.storage === "space" ? "personal Space" : "public PDS repository";
      const pending = outbox.entries.length;
      const detail = pending ? ` ${pending} local ${pending === 1 ? "change is" : "changes are"} still waiting to sync.`
        : outbox.publication ? " A local publication checkpoint is still waiting to sync." : " No local changes are waiting to sync.";
      update(`Verified your ${location} read history against the AppView projection.${detail}`, false);
    } catch (error) {
      const failedStage = { checking: "Read history authority check failed.", reading: "PDS record verification failed.", confirming: "AppView confirmation failed." };
      update(`${failedStage[phase]} ${readStateErrorMessage(error) ?? "Please retry validation."}`, false, true);
    } finally {
      if (validationRun.current === run) {
        validationRun.current = undefined;
        if (getOAuthSession() !== oauth) signInAgain();
      }
    }
  }, [viewer, getOAuthSession, oauthSessionReloadSeq]);
  const enabled = pdsReadStateEnabled();
  useEffect(() => {
    if (!enabled)
      return;
    const oauth = getOAuthSession();
    if (!oauth || oauth.did !== viewer)
      return;
    let current = true;
    let release: (() => void) | undefined;
    let revision = 0;
    let bootstrapFailure: string | undefined;
    let reconnecting: Promise<void> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retryAttempt = 0;
    const clearRetry = () => { clearTimeout(retryTimer); retryTimer = undefined; };
    // Retain only after the lazily loaded runtime arrives, and never after cleanup.
    let loaded: Promise<PDSReadStateSync | undefined> | undefined;
    const load = () => loaded ??= loadPDSReadStateSync(oauth).then(runtime => {
      if (!current)
        return undefined;
      release = runtime.retain();
      return runtime;
    }).catch(error => { loaded = undefined; throw error; });
    const refresh = async () => {
      const request = ++revision;
      let runtime: PDSReadStateSync | undefined;
      try {
        runtime = await load();
        if (!runtime)
          return;
        // Bootstrap and sync events already update this receipt. Rendering the
        // notice must not repeat a failed status lookup during an outage.
        const outbox = await runtime.snapshot();
        const status = runtime.lastKnownStatus ?? outbox.verifiedAuthority;
        if (current && request === revision) {
          const error = runtime.localError ?? bootstrapFailure ?? readStateStatusMessage(status, outbox);
          setSnapshot(previous => ({ viewer, status, outbox, error, migrating: previous.viewer === viewer && previous.migrating }));
        }
      }
      catch (error) {
        if (current && request === revision)
          setSnapshot(previous => ({ ...previous, viewer,
            error: runtime?.localError ?? bootstrapFailure ?? readStateErrorMessage(error) ?? "Reopen the reader to retry the read-history check." }));
      }
    };
    const reconnect = (): Promise<void> => {
      if (!current || document.visibilityState !== "visible")
        return Promise.resolve();
      if (reconnecting)
        return reconnecting;
      clearRetry();
      // A cached status refresh is not proof that bootstrap's PDS/manifest checks recovered.
      ++revision;
      reconnecting = (async () => {
        try {
          const runtime = await load();
          if (!runtime || !current)
            return;
          await runtime.bootstrap();
          if (!current)
            return;
          bootstrapFailure = undefined;
          retryAttempt = 0;
          await refresh();
        }
        catch (error) {
          if (!current)
            return;
          console.warn("Read history bootstrap failed", { category: readStateFailureCategory(error) });
          bootstrapFailure = readStateErrorMessage(error) ?? "Reopen the reader to retry the read-history check.";
          await refresh();
          const recovery = readStateRecoveryDelay(error, retryAttempt);
          if (current && recovery && document.visibilityState === "visible") {
            retryAttempt++;
            retryTimer = setTimeout(() => { retryTimer = undefined; void reconnect(); }, Math.min(recovery.delay, 2_147_483_647));
          }
        }
      })().finally(() => { reconnecting = undefined; });
      return reconnecting;
    };
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ viewerDid: string; kind?: string }>).detail;
      if (detail?.viewerDid !== viewer) return;
      // Migration/acknowledgement may repair the failed bootstrap prerequisite.
      // Recheck the whole bootstrap; the event itself is never recovery proof.
      if (bootstrapFailure && detail.kind === "confirmed" && !reconnecting) {
        void reconnect();
      } else {
        void refresh();
      }
    };
    const foreground = () => { retryAttempt = 0; void reconnect(); };
    const visible = () => {
      if (document.visibilityState === "visible")
        foreground();
      else
        clearRetry();
    };
    void reconnect();
    window.addEventListener(PDS_READ_STATE_SYNC_EVENT, changed);
    window.addEventListener("online", foreground);
    document.addEventListener("visibilitychange", visible);
    return () => {
      current = false;
      ++revision;
      clearRetry();
      release?.();
      window.removeEventListener(PDS_READ_STATE_SYNC_EVENT, changed);
      window.removeEventListener("online", foreground);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [enabled, getOAuthSession, oauthSessionReloadSeq, viewer]);
  const migrate = useCallback(async () => {
    const oauth = getOAuthSession();
    if (!oauth || oauth.did !== viewer)
      return;
    setSnapshot(previous => ({ ...previous, viewer, migrating: true, error: undefined }));
    try {
      const status = await (await loadPDSReadStateSync(oauth)).migrate();
      if (getOAuthSession() === oauth)
        setSnapshot(previous => ({ ...previous, viewer, status, migrating: false }));
    }
    catch (error) {
      if (getOAuthSession() === oauth)
        setSnapshot(previous => ({ ...previous, viewer, migrating: false,
          error: readStateErrorMessage(error) ?? "Migration is not complete. Existing read history remains protected. Please retry when the service is available." }));
    }
  }, [getOAuthSession, viewer]);
  return { enabled, ...(snapshot.viewer === viewer ? snapshot : {}), migrate, validate, validation: validation?.viewer === viewer && validation?.sessionRevision === oauthSessionReloadSeq ? validation : undefined };
}
function readStateFailureCategory(error: unknown): string {
  if (error instanceof PDSRequestError)
    return `http_${error.status}`;
  if (error instanceof ReadStateError)
    return error.code;
  if (error instanceof TypeError)
    return "network_or_response";
  if (error instanceof DOMException && ["AbortError", "TimeoutError"].includes(error.name))
    return error.name;
  return "unknown";
}
