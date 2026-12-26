"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useCallback, useState, useSyncExternalStore } from "react";
import { calendarBackfillCandidates, type CalendarBackfillAccount } from "@/lib/skej/calendarBackfill";
import { Button } from "@/components/ui/button";
import { CalendarBackfillDialog } from "./CalendarBackfillDialog";

const serverDismissed = () => true;
function subscribeStorage(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

export function CalendarBackfillPrompt({ ownerDid, accounts, loading }: { ownerDid: string; accounts: CalendarBackfillAccount[]; loading: boolean }) {
  const terms = useSocialTerminology();
  const key = `the-social-wire.calendar-backfill-prompt.v1:${ownerDid}`;
  const [dismissedKey, setDismissedKey] = useState<string>();
  const [open, setOpen] = useState(false);
  const snapshot = useCallback(() => {
    try { return localStorage.getItem(key) === "dismissed"; } catch { return false; }
  }, [key]);
  const storedDismissed = useSyncExternalStore(subscribeStorage, snapshot, serverDismissed);
  const dismissed = storedDismissed || dismissedKey === key;
  const available = calendarBackfillCandidates(accounts, ownerDid).candidates.length > 0;
  function dismiss() {
    setDismissedKey(key);
    try { localStorage.setItem(key, "dismissed"); } catch { /* The prompt remains usable without storage. */ }
  }
  return <div className="space-y-3">
    {!loading && available && !dismissed ? <section aria-label="Calendar Backfill" className="space-y-2 rounded-xl border bg-card p-3">
      <p className="text-sm">Add Existing Calendar Holds to Your Calendar?</p>
      <p className="text-sm text-muted-foreground">Existing scheduled {terms.posts} from your connected accounts can also appear in your calendar. Choose the target account before copying them.</p>
      <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => { dismiss(); setOpen(true); }}>Review Holds</Button><Button size="sm" variant="ghost" onClick={dismiss}>Not Now</Button></div>
    </section> : null}
    <Button size="sm" variant="outline" disabled={loading || accounts.length < 2} onClick={() => { dismiss(); setOpen(true); }}>Backfill Calendar Holds</Button>
    {open ? <CalendarBackfillDialog key={ownerDid} ownerDid={ownerDid} accounts={accounts} close={() => setOpen(false)} /> : null}
  </div>;
}
