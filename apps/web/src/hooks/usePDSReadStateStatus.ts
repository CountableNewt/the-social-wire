"use client";
import { useCallback, useEffect, useState } from "react";
import { PDSRequestError, ReadStateError, type OutboxState, type ReadStateStatus } from "@samclemente/social-wire-read-state";
import { readStateErrorMessage, readStateStatusMessage } from "@/lib/pdsReadStateMessages";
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
    const retryDelays = [5000, 15000, 30000, 300000];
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
        if (current && request === revision)
          setSnapshot({ viewer, status, outbox,
            error: runtime.localError ?? bootstrapFailure ?? readStateStatusMessage(status, outbox) });
      }
      catch (error) {
        if (current && request === revision)
          setSnapshot(previous => ({ ...previous, viewer,
            error: runtime?.localError ?? bootstrapFailure ?? readStateErrorMessage(error) ?? unavailableMessage }));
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
          bootstrapFailure = readStateErrorMessage(error) ?? unavailableMessage;
          await refresh();
          if (current && isTransientReadStateFailure(error)
            && document.visibilityState === "visible") {
            const delay = retryDelays[retryAttempt];
            retryAttempt = Math.min(retryAttempt + 1, retryDelays.length - 1);
            retryTimer = setTimeout(() => { retryTimer = undefined; void reconnect(); }, delay);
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
  return { enabled, ...(snapshot.viewer === viewer ? snapshot : {}), migrate };
}
const unavailableMessage = "Read history sync is unavailable. Saved pending changes remain on this device and will retry.";
function isTransientReadStateFailure(error: unknown): boolean {
  if (error instanceof PDSRequestError)
    return error.status === 408 || error.status === 429 || error.status >= 500;
  if (error instanceof ReadStateError)
    return ["unavailable", "projection_not_ready", "incomplete_generation"].includes(error.code);
  return error instanceof TypeError || (error instanceof DOMException && ["AbortError", "TimeoutError"].includes(error.name));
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
