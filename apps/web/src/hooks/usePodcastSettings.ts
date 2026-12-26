"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "./useAuth";
import { normalizeSettings, readPodcastSettings, writePodcastSettings } from "@/lib/podcasts/spaceState";
import type { PodcastSettingsRecord } from "@/lib/podcasts/types";

type Change = (previous: PodcastSettingsRecord) => PodcastSettingsRecord;
type Status = "loading" | "ready" | "saving" | "unavailable" | "unsaved";

export function usePodcastSettings() {
  const { session, getOAuthSession } = useAuth();
  const viewer = session?.did;
  const [settings, setSettings] = useState(() => normalizeSettings(null));
  const [settingsStatus, setStatus] = useState<Status>("loading");
  const settingsRef = useRef(settings);
  const writes = useRef(Promise.resolve());
  // The queue and playback defaults share a record. Replay early edits on top
  // of the saved record so a slow or failed read cannot erase Up Next.
  const pending = useRef<Change[] | null>([]);
  const [attempt, setAttempt] = useState(0);

  const save = useCallback((next: PodcastSettingsRecord) => {
    const oauth = getOAuthSession();
    if (!oauth || oauth.did !== viewer) {
      setStatus("unsaved");
      return;
    }
    setStatus("saving");
    writes.current = writes.current.then(async () => {
      if (getOAuthSession() !== oauth) throw new Error("Account changed");
      await writePodcastSettings(oauth, next);
      if (settingsRef.current === next) setStatus("ready");
    }).catch(() => {
      if (settingsRef.current === next) setStatus("unsaved");
    });
  }, [getOAuthSession, viewer]);

  useEffect(() => () => {
    pending.current = [];
    settingsRef.current = normalizeSettings(null);
    setSettings(settingsRef.current);
    setStatus("loading");
  }, [viewer]);

  useEffect(() => {
    const oauth = getOAuthSession();
    let cancelled = false;
    const read = oauth && oauth.did === viewer ? readPodcastSettings(oauth) : Promise.reject(new Error("Sign in to load settings"));
    read.then(value => {
      if (cancelled) return;
      const edits = pending.current ?? [];
      pending.current = null;
      const next = edits.reduce((previous, change) => change(previous), value);
      settingsRef.current = next;
      setSettings(next);
      if (edits.length) save(next);
      else setStatus("ready");
    }, () => { if (!cancelled) setStatus("unavailable"); });
    return () => { cancelled = true; };
  }, [viewer, getOAuthSession, attempt, save]);

  const persistSettings = useCallback((change: Change) => {
    const next = change(settingsRef.current);
    settingsRef.current = next;
    setSettings(next);
    if (pending.current) pending.current.push(change);
    else save(next);
  }, [save]);

  const retrySettings = useCallback(() => {
    if (pending.current) {
      setStatus("loading");
      setAttempt(previous => previous + 1);
    } else save(settingsRef.current);
  }, [save]);

  return { settings, settingsRef, settingsStatus, retrySettings, persistSettings };
}
