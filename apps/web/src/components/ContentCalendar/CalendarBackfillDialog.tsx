"use client";

import { useSocialTerminology } from "@/hooks/useSocialTerminology";
import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useSkejScheduling } from "@/hooks/useSkejScheduling";
import { calendarBackfillCandidates, type CalendarBackfillAccount } from "@/lib/skej/calendarBackfill";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { SchedulingReadiness } from "@/components/Social/SchedulingReadiness";

type Outcome = { state: "shared" | "pending" | "failed"; message?: string };

export function CalendarBackfillDialog({ ownerDid, accounts, close }: {
  ownerDid: string; accounts: CalendarBackfillAccount[]; close: () => void;
}) {
  const terms = useSocialTerminology();
  const [targetDid, setTargetDid] = useState(ownerDid);
  const scheduler = useSkejScheduling(ownerDid, targetDid, { includeSchedules: false });
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [pending, setPending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const stop = useRef(false);
  const busy = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const { candidates, unavailable } = calendarBackfillCandidates(accounts, targetDid);
  const targets = [...new Map([{ did: ownerDid, label: "Signed-In Account", items: [] }, ...accounts].map(account => [account.did, account])).values()];
  const validTarget = targets.some(account => account.did === targetDid);
  const remaining = candidates.filter(({ item }) => outcomes[item.scheduleUri]?.state !== "shared");
  const shared = Object.values(outcomes).filter(outcome => outcome.state === "shared").length;
  const queued = Object.values(outcomes).filter(outcome => outcome.state === "pending").length;
  const failed = Object.values(outcomes).filter(outcome => outcome.state === "failed").length;

  async function backfill() {
    if (busy.current || !remaining.length || !validTarget || !scheduler.readiness.data?.connected || scheduler.readiness.isError) return;
    busy.current = true;
    stop.current = false;
    setStopping(false);
    setPending(true);
    try {
      for (const { item } of remaining) {
        if (!active.current || stop.current) break;
        try {
          const result = await scheduler.shareCalendarHold(item);
          if (!active.current) break;
          setOutcomes(current => ({ ...current, [item.scheduleUri]: { state: result.sharingStatus } }));
        } catch (error) {
          if (!active.current) break;
          setOutcomes(current => ({ ...current, [item.scheduleUri]: { state: "failed", message: error instanceof Error ? error.message : "This Hold Could Not Be Shared." } }));
        }
      }
    } finally {
      busy.current = false;
      if (active.current) setPending(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !pending) close(); }}>
    <DialogContent showCloseButton={!pending} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
      <DialogTitle>Backfill Calendar Holds?</DialogTitle>
      <DialogDescription>Copy existing holds from your connected accounts into the selected calendar. Each copy links to the original schedule and stays in sync. No {terms.posts} will be scheduled again.</DialogDescription>
      <label className="grid gap-2 text-sm">Target Calendar
        <span className="relative"><select name="targetCalendar" aria-label="Target Calendar" value={targetDid} disabled={pending} onChange={event => { setTargetDid(event.target.value); setOutcomes({}); }} className="w-full appearance-none rounded-xl border bg-background py-2 pl-3 pr-9">
          {targets.map(account => <option key={account.did} value={account.did}>{account.label}{account.did === ownerDid ? " (Signed In)" : ""}</option>)}
        </select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2" aria-hidden="true" /></span>
      </label>
      <SchedulingReadiness purpose="calendar" connected={scheduler.readiness.data?.connected} pending={scheduler.readiness.isPending} failed={scheduler.readiness.isError} connectUrl={scheduler.connectUrl} retry={() => { void scheduler.readiness.refetch(); }} />
      <p>{candidates.length} Existing {candidates.length === 1 ? "Hold" : "Holds"} to Sync</p>
      {unavailable ? <p className="text-sm text-muted-foreground">{unavailable} {unavailable === 1 ? "Schedule Has" : "Schedules Have"} No Canonical Calendar Hold and Will Be Skipped.</p> : null}
      {candidates.length ? <details className="text-sm"><summary className="cursor-pointer">Review Holds</summary><ul className="mt-2 max-h-48 space-y-2 overflow-y-auto">{candidates.map(({ account, item }) => <li key={item.scheduleUri} className="break-words">{account.label} · {new Date(item.scheduledAt).toLocaleString()} · {item.status}</li>)}</ul></details> : null}
      {Object.keys(outcomes).length ? <p role="status">{shared} Shared · {queued} Pending · {failed} Failed</p> : null}
      {queued ? <p className="text-sm text-muted-foreground">Pending holds will retry automatically. You can also retry them here.</p> : null}
      {Object.entries(outcomes).filter(([, outcome]) => outcome.state === "failed").slice(0, 3).map(([uri, outcome]) => <p key={uri} role="alert" className="text-sm text-destructive">{outcome.message}</p>)}
      <DialogFooter>
        {pending ? <Button variant="outline" disabled={stopping} onClick={() => { stop.current = true; setStopping(true); }}>{stopping ? "Stopping…" : "Stop After Current Hold"}</Button> : null}
        <DialogClose disabled={pending} className="rounded-xl border px-3 py-2">{shared || queued ? "Done" : "Not Now"}</DialogClose>
        <Button disabled={pending || !remaining.length || !validTarget || !scheduler.readiness.data?.connected || scheduler.readiness.isError} onClick={() => { void backfill(); }}>{pending ? "Syncing Holds…" : failed || queued ? "Retry Sharing" : "Backfill Holds"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
