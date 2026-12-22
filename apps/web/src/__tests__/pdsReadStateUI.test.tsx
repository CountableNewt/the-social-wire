import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import * as Status from "@/contexts/PDSReadStateStatusContext";
import { PDSReadStateSettingsSection } from "@/components/Account/PDSReadStateSettingsSection";
import { Toaster } from "@/components/shared/Toaster";
import { PDSReadStateSyncNotice } from "@/components/Account/PDSReadStateSyncNotice";
const syncToast = () => screen.findByRole("group", { name: "Read History Sync" });
const notice = () => <><Toaster /><PDSReadStateSyncNotice /></>;
let restore: (() => void) | undefined;
afterEach(() => { cleanup(); restore?.(); });
function snapshot(value: Partial<ReturnType<typeof Status.useWorkspaceReadStateStatus>>) {
  const hook = spyOn(Status, "useWorkspaceReadStateStatus").mockReturnValue({ enabled: true, migrate: async () => {}, validate: async () => {}, validation: undefined, ...value });
  restore = () => hook.mockRestore();
}
test("read-history migration explains automatic Spaces and unsupported public storage", () => {
  snapshot({ enabled: false });
  expect(renderToStaticMarkup(<PDSReadStateSettingsSection />)).toBe("");
  restore?.();
  snapshot({ status: { authority: "appview", migrationState: "notStarted", legacyRevision: 1 } });
  const markup = renderToStaticMarkup(<PDSReadStateSettingsSection />);
  expect(markup).toContain("Read history moves automatically into your personal Space");
  expect(markup).toContain("On other PDSes, history is stored publicly");
  expect(markup).toContain("Retry Read History Sync");
  expect(markup).toContain("Validate Read History Sync");
  expect(markup).toContain("includes your existing read and unread history");
});
test("pending and denied-access history remains visible without claiming synchronization succeeded", async () => {
  snapshot({ status: { authority: "pds", migrationState: "verified", legacyRevision: 1 },
    outbox: { viewerDid: "did:plc:alice", lastError: "reauthorize", entries: [{ intent: { actionId: "pending", state: "unread", actedAt: "2026-09-08T00:00:00Z", selection: "exact", subjectUris: ["article"] }, attempts: 1, retryAt: 0 }] } });
  render(notice());
  expect((await syncToast()).textContent).toContain("Sign in again to synchronize");
  expect(renderToStaticMarkup(<PDSReadStateSettingsSection />)).toContain("1 change is waiting to sync");
  expect(renderToStaticMarkup(<PDSReadStateSettingsSection />)).toContain("Sign in again");
});

test("an unready projection remains visibly restoring with no pending writes", async () => {
  snapshot({ status: { authority: "pds", migrationState: "verified", legacyRevision: 1, projectionReady: false },
    outbox: { viewerDid: "did:plc:alice", entries: [] } });
  const settings = renderToStaticMarkup(<PDSReadStateSettingsSection />);
  expect(settings).toContain("Restoring read history");
  expect(settings).not.toContain("Your PDS stores your read history.");
  render(notice());
  expect((await syncToast()).textContent).toContain("Restoring read history");
});

test("historical errors without queued work do not reappear as an active warning", async () => {
 const outbox = { viewerDid: "did:plc:alice", entries: [], lastError: "unavailable" };
 snapshot({ status: { authority: "pds", migrationState: "verified", legacyRevision: 1, projectionReady: true }, outbox });
 render(notice());
 await act(async () => {});
 expect(screen.queryByRole("group", { name: "Read History Sync" })).toBeNull();
 expect(renderToStaticMarkup(<PDSReadStateSettingsSection />)).not.toContain("could not finish syncing");
 expect(outbox.lastError).toBe("unavailable");
});
test("a retained publication checkpoint keeps failure visible with an empty queue", async () => {
 snapshot({ status: { authority: "pds", migrationState: "verified", legacyRevision: 1, projectionReady: true },
 outbox: { viewerDid: "did:plc:alice", entries: [], lastError: "unavailable", publication: { baseCid: "checkpoint", revision: 2, uploaded: [] } } });
 render(notice());
  expect((await syncToast()).textContent).toContain("could not finish syncing");
 expect(renderToStaticMarkup(<PDSReadStateSettingsSection />)).toContain("could not finish syncing");
});


test("verified Space history is described as access-controlled and surfaces pending public cleanup", () => {
  snapshot({ status: { authority: "pds", migrationState: "verified", legacyRevision: 1, storage: "space", spaceUri: "at:space/did:plc:alice/app.thesocialwire.personal/self" },
    outbox: { viewerDid: "did:plc:alice", entries: [], spaceMigration: { spaceUri: "at:space/did:plc:alice/app.thesocialwire.personal/self", cleanupPending: true } } });
  const markup = renderToStaticMarkup(<PDSReadStateSettingsSection />);
  expect(markup).toContain("Your personal Space stores your read history.");
  expect(markup).toContain("access limited to you and authorized apps");
  expect(markup).toContain("not end-to-end encryption");
  expect(markup).toContain("It remains public until cleanup succeeds.");
  expect(markup).not.toContain("Read and unread history is public on your PDS.");
  expect(markup).not.toContain("Public Read History");
});

test("a failed status check links directly to the read-history settings", async () => {
  snapshot({ error: "Could not check migration status (HTTP 503)." });
  render(notice());
  await syncToast();
  expect(screen.getByRole("link", { name: "Read History Settings" }).getAttribute("href")).toBe("/me#read-history");
});

test("Settings starts explicit validation and announces the current stage while duplicate clicks are disabled", () => {
  const validate = mock(async () => {});
  snapshot({ validate });
  const view = render(<PDSReadStateSettingsSection />);
  fireEvent.click(screen.getByRole("button", { name: "Validate Read History Sync" }));
  expect(validate).toHaveBeenCalledTimes(1);
  restore?.();
  snapshot({ validate, validation: { viewer: "did:plc:alice", sessionRevision: 0, pending: true, message: "Verifying records on your PDS…" } });
  view.rerender(<PDSReadStateSettingsSection />);
  const busy = screen.getByRole("button", { name: "Validating Read History…" }) as HTMLButtonElement;
  expect(busy.disabled).toBe(true);
  expect(busy.getAttribute("aria-busy")).toBe("true");
  expect(screen.getByRole("status").textContent).toContain("Verifying records");
});

test("retry shows progress and disables validation while migration runs", () => {
  snapshot({ migrating: true });
  render(<PDSReadStateSettingsSection />);
  expect(screen.getByRole("button", { name: "Retrying Read History Sync…" }).getAttribute("aria-busy")).toBe("true");
  expect((screen.getByRole("button", { name: "Validate Read History Sync" }) as HTMLButtonElement).disabled).toBe(true);
});

test("dismissing a sync warning survives retries until recovery or a different error", async () => {
  const error = "The service returned HTTP 503.";
  snapshot({ error });
  const view = render(notice());
  const dismiss = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss Notification" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Read History Sync" }) === null).toBe(true));
  };
  await dismiss();
  view.rerender(notice());
  await act(async () => {});
  expect(screen.queryByRole("group", { name: "Read History Sync" })).toBeNull();
  expect(renderToStaticMarkup(<PDSReadStateSettingsSection />)).toContain(error);
  restore?.();
  snapshot({ error: "Sign in again" });
  view.rerender(notice());
  expect((await syncToast()).textContent).toContain("Sign in again");
  await dismiss();
  restore?.();
  snapshot({});
  view.rerender(notice());
  restore?.();
  snapshot({ error: "Sign in again" });
  view.rerender(notice());
  expect((await syncToast()).textContent).toContain("Sign in again");
});
