"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useBrandAccounts } from "@/hooks/useBrandAccounts";
import { listBrandAccounts } from "@/lib/brandAccounts/brandAccountSessions";
import type { AccountContentCheck } from "@/lib/privateContentMigration";

type Report = { rows: AccountContentCheck[]; running: boolean; checkedAt?: number; error?: string };
const initial: Report = { rows: [], running: false };
const Context = createContext<{ viewer?: string; report: Report; verify: () => void } | undefined>(undefined);

export function PrivateContentMigrationProvider({ children }: { children: ReactNode }) {
  const { session, oauthSessionReloadSeq, getOAuthSession } = useAuth();
  const viewer = session?.did;
  const accounts = useBrandAccounts(viewer ?? "");
  const accountKey = JSON.stringify([viewer, ...accounts]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ accountKey: "", report: initial });
  const verify = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    const owner = getOAuthSession();
    if (!viewer || !owner || viewer !== owner.did) return;
    const controller = new AbortController();
    const report: Report = { rows: [], running: true };
    const update = () => {
      if (!controller.signal.aborted && getOAuthSession() === owner) setResult({ accountKey, report: { ...report, rows: [...report.rows] } });
    };
    const run = async () => {
      update();
      try {
        const { verifyPrivateContent } = await import("@/lib/privateContentMigration");
        await verifyPrivateContent(owner, listBrandAccounts(viewer), controller.signal, did => {
          if (getOAuthSession() !== owner || (did !== viewer && !listBrandAccounts(viewer).includes(did))) throw new Error("The account changed. Retry verification.");
        }, row => {
          report.rows = [...report.rows.filter(previous => previous.did !== row.did), row];
          update();
        });
        report.checkedAt = Date.now();
      } catch { report.error = "Verification was interrupted. Retry to check current storage."; }
      finally { report.running = false; update(); }
    };
    // Keep delegate restores and attachment reads off the first workspace render.
    const timer = setTimeout(() => { void run(); }, attempt ? 0 : 5000);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [accountKey, viewer, oauthSessionReloadSeq, getOAuthSession, attempt]);
  return <Context.Provider value={{ viewer, report: result.accountKey === accountKey ? result.report : initial, verify }}>{children}</Context.Provider>;
}

export function usePrivateContentMigration() { return useContext(Context); }
