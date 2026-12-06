export type CalendarSharingState = { status: "shared" | "pending" | "failed" };
type States = Record<string, CalendarSharingState>;
const key = (owner: string, source: string, target: string) => `the-social-wire.calendar-sharing.v1:${encodeURIComponent(owner)}:${encodeURIComponent(source)}:${encodeURIComponent(target)}`;

/** Only public schedule references are stored; each operator/actor pair is isolated. */
export function readCalendarSharing(owner: string, source: string, target: string): { states: States; available: boolean } {
  if (typeof window === "undefined") return { states: {}, available: true };
  try {
    const stored = JSON.parse(window.localStorage.getItem(key(owner, source, target)) ?? "{}") as Record<string, unknown>;
    const states: States = {};
    if (stored && typeof stored === "object" && !Array.isArray(stored)) for (const [uri, value] of Object.entries(stored)) {
      const status = (value as CalendarSharingState | null)?.status;
      if (uri.startsWith(`at://${source}/at.skej.schedule/`) && /^at:\/\/did:[^/?#]+\/at\.skej\.schedule\/[^/?#]+$/.test(uri) && (status === "pending" || status === "failed")) states[uri] = { status };
    }
    return { states, available: true };
  } catch { return { states: {}, available: false }; }
}

export function writeCalendarSharing(owner: string, source: string, target: string, states: States): boolean {
  try {
    const pending = Object.fromEntries(Object.entries(states).filter(([, state]) => state.status !== "shared"));
    if (Object.keys(pending).length) window.localStorage.setItem(key(owner, source, target), JSON.stringify(pending));
    else window.localStorage.removeItem(key(owner, source, target));
    return true;
  } catch { return false; }
}
