"use client";
import { useEffect, useMemo, useState } from "react";
import type { OutboxState } from "@samclemente/social-wire-read-state";
import { useAuth } from "@/hooks/useAuth";
import { pendingReadBoundaryPublications, pendingReadStateOverlay } from "@/lib/pendingReadStateOverlay";
import { PDS_READ_STATE_SYNC_EVENT, loadPDSReadStateSync, pdsReadStateEnabled } from "@/lib/pdsReadStateRuntime";

function usePendingPDSReadStateSnapshot(): { enabled: boolean; viewer?: string; snapshot?: OutboxState } {
  const { session, getOAuthSession, oauthSessionReloadSeq } = useAuth();
  const viewer = session?.did; const enabled = pdsReadStateEnabled();
  const [snapshot, setSnapshot] = useState<OutboxState>();
  useEffect(() => {
    if (!enabled) return;
    const oauth = getOAuthSession(); if (!oauth || oauth.did !== viewer) return;
    let current = true; let revision = 0;
    const refresh = async () => {
      const requested = ++revision;
      try {
        const next = await (await loadPDSReadStateSync(oauth)).snapshot();
        if (current && requested === revision && getOAuthSession() === oauth) setSnapshot(next);
      } catch { /* Keep the last durable snapshot while local storage is unavailable. */ }
    };
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ viewerDid: string }>).detail?.viewerDid === viewer) void refresh();
    };
    const visible = () => { if (document.visibilityState === "visible") void refresh(); };
    void refresh(); window.addEventListener(PDS_READ_STATE_SYNC_EVENT, changed);
    document.addEventListener("visibilitychange", visible);
    return () => { current = false; window.removeEventListener(PDS_READ_STATE_SYNC_EVENT, changed); document.removeEventListener("visibilitychange", visible); };
  }, [enabled, getOAuthSession, oauthSessionReloadSeq, viewer]);
  return { enabled, viewer, snapshot };
}

/** Restore pending intent on mount and foreground, independent of feed refreshes. */
export function usePendingPDSReadState() {
  const { enabled, viewer, snapshot } = usePendingPDSReadStateSnapshot();
  return useMemo(() => pendingReadStateOverlay(enabled ? snapshot : undefined, viewer), [enabled, snapshot, viewer]);
}

/** Restore both pending per-entry overrides and pending bulk mark-all-read publication boundaries. */
export function usePendingPDSReadStateDetails() {
  const { enabled, viewer, snapshot } = usePendingPDSReadStateSnapshot();
  const pendingEntries = useMemo(() => pendingReadStateOverlay(enabled ? snapshot : undefined, viewer), [enabled, snapshot, viewer]);
  const pendingReadPublications = useMemo(() => pendingReadBoundaryPublications(enabled ? snapshot : undefined, viewer), [enabled, snapshot, viewer]);
  return { pendingEntries, pendingReadPublications };
}
