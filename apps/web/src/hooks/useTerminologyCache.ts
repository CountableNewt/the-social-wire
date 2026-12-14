"use client";

import { useMemo, useSyncExternalStore } from "react";
import { socialTerminology, type SocialTerminology } from "@/lib/socialTerminology";

type Snapshot = { choices: SocialTerminology; pending: Partial<SocialTerminology> };
const changed = "social-terminology-change";
const sessionOnly = new Map<string, string>();

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(changed, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(changed, refresh);
  };
}

function read(key: string) {
  if (sessionOnly.has(key)) return sessionOnly.get(key)!;
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function parse(raw: string | null): Snapshot {
  try {
    const data = raw && JSON.parse(raw);
    const choices = socialTerminology(data?.choices);
    const pending = Object.fromEntries(Object.entries(choices).filter(([key, term]) => data?.pending?.[key] === term));
    return { choices, pending };
  } catch {
    return { choices: socialTerminology(), pending: {} };
  }
}

function store(key: string, snapshot: Snapshot) {
  const encoded = JSON.stringify(snapshot);
  if (encoded === read(key)) return;
  try {
    window.localStorage.setItem(key, encoded);
    sessionOnly.delete(key);
  } catch {
    sessionOnly.set(key, encoded);
  }
  window.dispatchEvent(new window.Event(changed));
}

export function useTerminologyCache(did?: string) {
  const key = `the-social-wire.social-terminology.v1:${did ?? "guest"}`;
  const raw = useSyncExternalStore(subscribe, () => read(key), () => null);
  return useMemo(() => ({
    ...parse(raw),
    update(change: Partial<SocialTerminology>) {
      const current = parse(read(key));
      const choices = socialTerminology({ ...current.choices, ...change });
      store(key, { choices, pending: { ...current.pending, ...change } });
    },
    isCurrent: () => raw === read(key),
    accept(remote: Partial<SocialTerminology>) {
      if (raw === read(key)) store(key, { choices: socialTerminology(remote), pending: {} });
    },
  }), [key, raw]);
}
