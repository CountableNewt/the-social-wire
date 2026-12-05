import type { SkejScheduleSummary } from "./skejSchedulingClient";

export type CalendarBackfillAccount = { did: string; label: string; items: SkejScheduleSummary[] };

/** Only copy holds with a canonical source; never manufacture a publishing job. */
export function calendarBackfillCandidates(accounts: CalendarBackfillAccount[], targetDid: string) {
  const candidates = new Map<string, { account: CalendarBackfillAccount; item: SkejScheduleSummary }>();
  const unavailable = new Set<string>();
  const seen = new Set<string>();
  for (const account of accounts) for (const item of account.items) {
    if (item.did === targetDid || item.did !== account.did || seen.has(item.scheduleUri)) continue;
    const event = item.record.calendarEventUri;
    if (item.scheduleUri !== `at://${item.did}/at.skej.schedule/${item.rkey}` || typeof event !== "string" || !event.startsWith(`at://${item.did}/community.lexicon.calendar.event/`) || !/^[^/?#]+$/.test(event.slice(`at://${item.did}/community.lexicon.calendar.event/`.length))) {
      unavailable.add(item.scheduleUri);
      continue;
    }
    seen.add(item.scheduleUri);
    unavailable.delete(item.scheduleUri);
    candidates.set(item.scheduleUri, { account, item });
  }
  return { candidates: [...candidates.values()].sort((a, b) => Date.parse(a.item.scheduledAt) - Date.parse(b.item.scheduledAt)), unavailable: unavailable.size };
}
