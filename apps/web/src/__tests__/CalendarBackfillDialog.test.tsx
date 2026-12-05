import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import * as Scheduling from "@/hooks/useSkejScheduling";
import { CalendarBackfillDialog } from "@/components/ContentCalendar/CalendarBackfillDialog";
import { CalendarBackfillPrompt } from "@/components/ContentCalendar/CalendarBackfillPrompt";
import type { CalendarBackfillAccount } from "@/lib/skej/calendarBackfill";
import type { SkejScheduleSharing, SkejScheduleSummary } from "@/lib/skej/skejSchedulingClient";

const owner = "did:plc:operator", actor = "did:plc:actor";
const restore: (() => void)[] = [];
let connected = true, readinessFailed = false;
const share = mock(async (target: string, item: SkejScheduleSummary): Promise<SkejScheduleSharing> => result(target, item));
const close = mock(() => {});
function result(target: string, item: SkejScheduleSummary, sharingStatus: "shared" | "pending" = "shared"): SkejScheduleSharing {
  return { operatorDid: target, scheduleUri: item.scheduleUri, mirrorEventUri: `at://${target}/community.lexicon.calendar.event/mirror-${item.rkey}`, sharingStatus };
}
function item(did: string, rkey: string): SkejScheduleSummary {
  const scheduledAt = "2026-01-01T12:00:00Z";
  return { did, rkey, scheduleUri: `at://${did}/at.skej.schedule/${rkey}`, scheduledAt, status: "published", attempts: 0,
    record: { $type: "at.skej.schedule", scheduledAt, status: "published", createdAt: scheduledAt, updatedAt: scheduledAt,
      timezonePolicy: "absolute_utc", recordType: "app.bsky.feed.post", publishRkey: rkey, retry: { attemptCount: 0, maxAttempts: 8 },
      posts: [{ text: "Existing Post" }], calendarEventUri: `at://${did}/community.lexicon.calendar.event/${rkey}` } };
}
function accounts(items = [item(actor, "one")]): CalendarBackfillAccount[] {
  return [{ did: owner, label: "Personal", items: [item(owner, "own")] }, { did: actor, label: "Linked Account", items }];
}
function show(values = accounts()) { return render(<CalendarBackfillDialog ownerDid={owner} accounts={values} close={close} />); }
async function dialog() { return within(await screen.findByRole("dialog", { name: "Backfill Calendar Holds?" })); }

beforeEach(() => {
  connected = true; readinessFailed = false; share.mockReset(); share.mockImplementation(async (target, item) => result(target, item)); close.mockClear();
  for (const [name, value] of Object.entries({ HTMLElement: window.HTMLElement, HTMLSelectElement: window.HTMLSelectElement, Element: window.Element, Node: window.Node, MutationObserver: window.MutationObserver, DOMRect: window.DOMRect,
    localStorage: window.localStorage, getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0), cancelAnimationFrame: clearTimeout })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name); Object.defineProperty(globalThis, name, { configurable: true, value });
    restore.push(() => { if (prior) Object.defineProperty(globalThis, name, prior); else Reflect.deleteProperty(globalThis, name); });
  }
  window.localStorage.removeItem(`the-social-wire.calendar-backfill-prompt.v1:${owner}`);
  const hook = spyOn(Scheduling, "useSkejScheduling").mockImplementation((_owner, target) => ({
    readiness: { data: { connected, accountDid: target }, isPending: false, isError: readinessFailed, refetch: async () => {} },
    connectUrl: "https://example.com/connect", shareCalendarHold: (item: SkejScheduleSummary) => share(target, item),
  } as unknown as ReturnType<typeof Scheduling.useSkejScheduling>));
  restore.push(() => hook.mockRestore());
});
afterEach(() => { cleanup(); restore.splice(0).reverse().forEach(fn => fn()); });

test("backfill review defaults to the signed-in target and never writes before confirmation", async () => {
  show(); const modal = await dialog();
  expect((modal.getByRole("combobox", { name: "Target Calendar" }) as HTMLSelectElement).value).toBe(owner);
  expect(modal.getByText("1 Existing Hold to Sync")).toBeTruthy(); expect(share).not.toHaveBeenCalled();
  fireEvent.click(modal.getByRole("button", { name: "Not Now" }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1)); expect(share).not.toHaveBeenCalled();
});

test("changing the linked backfill target routes the hook identity and excludes its own hold", async () => {
  show(); const modal = await dialog();
  fireEvent.change(modal.getByRole("combobox", { name: "Target Calendar" }), { target: { value: actor } });
  expect(Scheduling.useSkejScheduling).toHaveBeenLastCalledWith(owner, actor, { includeSchedules: false }); expect(share).not.toHaveBeenCalled();
  fireEvent.click(modal.getByRole("button", { name: "Backfill Holds" }));
  await waitFor(() => expect(share).toHaveBeenCalledTimes(1)); expect(share.mock.calls[0]![0]).toBe(actor); expect(share.mock.calls[0]![1].did).toBe(owner);
});

test("confirmed backfill serializes canonical unique holds and prevents duplicate submissions", async () => {
  let finish!: () => void;
  share.mockImplementation((target, item) => new Promise(resolve => { finish = () => resolve(result(target, item)); }));
  const first = item(actor, "one"), second = item(actor, "two"), missing = item(actor, "missing"); delete missing.record.calendarEventUri;
  show(accounts([first, first, second, missing])); const modal = await dialog();
  expect(modal.getByText(/1 Schedule Has No Canonical Calendar Hold/)).toBeTruthy();
  const submit = modal.getByRole("button", { name: "Backfill Holds" }); fireEvent.click(submit); fireEvent.click(submit);
  await waitFor(() => expect(share).toHaveBeenCalledTimes(1)); expect(modal.getByRole("combobox").hasAttribute("disabled")).toBe(true);
  expect(modal.getByRole("button", { name: "Syncing Holds…" }).hasAttribute("disabled")).toBe(true);
  finish(); await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
  expect(share.mock.calls.map(call => call[1].scheduleUri)).toEqual([first.scheduleUri, second.scheduleUri]);
  finish(); await waitFor(() => expect(modal.getByRole("status").textContent).toBe("2 Shared · 0 Pending · 0 Failed")); expect(share).toHaveBeenCalledTimes(2);
});

test("pending backfill delivery and partial failures retry only unfinished canonical holds", async () => {
  const first = item(actor, "one"), pending = item(actor, "two"), failed = item(actor, "three");
  share.mockImplementation(async (target, item) => {
    if (item.rkey === "two") return result(target, item, "pending");
    if (item.rkey === "three") throw new Error("Hold Delivery Failed");
    return result(target, item);
  });
  show(accounts([first, pending, failed])); const modal = await dialog(); fireEvent.click(modal.getByRole("button", { name: "Backfill Holds" }));
  await waitFor(() => expect(modal.getByRole("status").textContent).toBe("1 Shared · 1 Pending · 1 Failed")); expect(modal.getByRole("alert").textContent).toBe("Hold Delivery Failed");
  share.mockImplementation(async (target, item) => result(target, item)); fireEvent.click(modal.getByRole("button", { name: "Retry Sharing" }));
  await waitFor(() => expect(modal.getByRole("status").textContent).toBe("3 Shared · 0 Pending · 0 Failed"));
  expect(share.mock.calls.map(call => call[1].rkey)).toEqual(["one", "two", "three", "two", "three"]);
});

test("stop waits for the current backfill hold and leaves remaining holds ready for review", async () => {
  let finish!: () => void;
  share.mockImplementation((target, item) => new Promise(resolve => { finish = () => resolve(result(target, item)); }));
  show(accounts([item(actor, "one"), item(actor, "two")])); const modal = await dialog(); fireEvent.click(modal.getByRole("button", { name: "Backfill Holds" }));
  await waitFor(() => expect(share).toHaveBeenCalledTimes(1)); fireEvent.click(modal.getByRole("button", { name: "Stop After Current Hold" }));
  expect(close).not.toHaveBeenCalled(); finish();
  await waitFor(() => expect(modal.getByRole("button", { name: "Backfill Holds" }).hasAttribute("disabled")).toBe(false)); expect(share).toHaveBeenCalledTimes(1);
  expect(modal.getByRole("status").textContent).toBe("1 Shared · 0 Pending · 0 Failed");
});

for (const reason of ["disconnected", "failed"] as const) test(`backfill readiness ${reason} prevents confirmation writes`, async () => {
  connected = reason !== "disconnected"; readinessFailed = reason === "failed";
  show(); const modal = await dialog(); const submit = modal.getByRole("button", { name: "Backfill Holds" }); expect(submit.hasAttribute("disabled")).toBe(true); fireEvent.click(submit); expect(share).not.toHaveBeenCalled();
});

test("dismissing the backfill prompt persists a per-viewer choice without writes", async () => {
  const view = render(<CalendarBackfillPrompt ownerDid={owner} accounts={accounts()} loading={false} />);
  const prompt = await screen.findByRole("region", { name: "Calendar Backfill" }); fireEvent.click(within(prompt).getByRole("button", { name: "Not Now" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "Calendar Backfill" })).toBeNull());
  expect(window.localStorage.getItem(`the-social-wire.calendar-backfill-prompt.v1:${owner}`)).toBe("dismissed");
  view.unmount(); render(<CalendarBackfillPrompt ownerDid={owner} accounts={accounts()} loading={false} />);
  expect(screen.queryByRole("region", { name: "Calendar Backfill" })).toBeNull(); expect(share).not.toHaveBeenCalled();
  cleanup();
  const anotherViewer = "did:plc:another-viewer";
  window.localStorage.removeItem(`the-social-wire.calendar-backfill-prompt.v1:${anotherViewer}`);
  render(<CalendarBackfillPrompt ownerDid={anotherViewer} accounts={accounts()} loading={false} />);
  expect(await screen.findByRole("region", { name: "Calendar Backfill" })).toBeTruthy();
  expect(share).not.toHaveBeenCalled();
});

test("opening the backfill prompt only reviews holds until explicitly confirmed", async () => {
  render(<CalendarBackfillPrompt ownerDid={owner} accounts={accounts()} loading={false} />);
  const prompt = await screen.findByRole("region", { name: "Calendar Backfill" }); fireEvent.click(within(prompt).getByRole("button", { name: "Review Holds" }));
  const modal = await dialog(); expect(share).not.toHaveBeenCalled(); fireEvent.click(modal.getByRole("button", { name: "Not Now" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); expect(share).not.toHaveBeenCalled();
});
