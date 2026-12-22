import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { PDSRequestError, ReadStateError, type OutboxState, type ReadStateStatus } from "@samclemente/social-wire-read-state";
import * as Auth from "@/hooks/useAuth";
import * as Runtime from "@/lib/pdsReadStateRuntime";
import type { PDSReadStateSync } from "@/lib/pdsReadStateSync";
import { usePDSReadStateStatus } from "@/hooks/usePDSReadStateStatus";
import { PDSReadStateStatusProvider } from "@/contexts/PDSReadStateStatusContext";
import { Toaster } from "@/components/shared/Toaster";
import { PDSReadStateSyncNotice } from "@/components/Account/PDSReadStateSyncNotice";
import { PDSReadStateSettingsSection } from "@/components/Account/PDSReadStateSettingsSection";
const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });
const ready: ReadStateStatus = { authority: "pds", migrationState: "verified", legacyRevision: 0, projectionReady: true };
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function fixture() {
  let oauth = { did: "did:plc:alice" } as unknown as OAuthSession;
  const getOAuthSession = () => oauth;
  const auth = spyOn(Auth, "useAuth").mockImplementation(() => ({ session: { did: oauth.did }, getOAuthSession, oauthSessionReloadSeq: 0 } as ReturnType<typeof Auth.useAuth>));
  const visibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  const bootstrap = mock(async () => { });
  const status = mock(async (): Promise<ReadStateStatus> => ready);
  const snapshot = mock(async (): Promise<OutboxState> => ({ viewerDid: oauth.did, entries: [] }));
  const release = mock(() => { });
  const runtime = { bootstrap, status, lastKnownStatus: ready, snapshot, retain: () => release } as unknown as PDSReadStateSync;
  const load = spyOn(Runtime, "loadPDSReadStateSync").mockResolvedValue(runtime);
  const enabled = spyOn(Runtime, "pdsReadStateEnabled").mockReturnValue(true);
  const warning = spyOn(console, "warn").mockImplementation(() => { });
  restores.push(() => auth.mockRestore(), () => load.mockRestore(), () => enabled.mockRestore(), () => warning.mockRestore(), () => { if (visibility)
    Object.defineProperty(document, "visibilityState", visibility);
  else
    Reflect.deleteProperty(document, "visibilityState"); });
  const timers: {
    delay: number;
    run: () => void;
  }[] = [];
  const original = globalThis.setTimeout;
  globalThis.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
    if ([5000, 15000, 30000, 300000].includes(delay ?? 0) && typeof handler === "function") {
      timers.push({ delay: delay!, run: () => handler(...args) });
      return original(() => { }, 100000);
    }
    return original(handler, delay, ...args);
  }) as typeof setTimeout;
  restores.push(() => { globalThis.setTimeout = original; });
  return { bootstrap, status, snapshot, release, timers, warning, runtime, load,
    switchAccount() { oauth = { did: "did:plc:bob" } as unknown as OAuthSession; },
    visibility(value: string) { Object.defineProperty(document, "visibilityState", { configurable: true, value }); act(() => document.dispatchEvent(new window.Event("visibilitychange"))); },
    changed(kind?: string) { act(() => window.dispatchEvent(new window.CustomEvent(Runtime.PDS_READ_STATE_SYNC_EVENT, { detail: { viewerDid: oauth.did, kind } }))); },
  };
}
test("cached healthy status cannot clear bootstrap failure; authoritative retry can", async () => {
  const env = fixture();
  env.bootstrap.mockRejectedValueOnce(new PDSRequestError(503));
  const hook = renderHook(usePDSReadStateStatus);
  await waitFor(() => expect(hook.result.current.error).toContain("HTTP 503"));
  env.changed();
  await waitFor(() => expect(env.snapshot.mock.calls.length).toBeGreaterThan(1));
  expect(hook.result.current.error).toContain("HTTP 503");
  expect(env.status).not.toHaveBeenCalled();
  expect(env.timers.map(timer => timer.delay)).toEqual([5000]);
  await act(async () => env.timers[0].run());
  await waitFor(() => expect(hook.result.current.error).toBeUndefined());
  expect(env.bootstrap).toHaveBeenCalledTimes(2);
});
for (const [code, message] of [["reauthorize", "Sign in again"], ["outbox_unavailable", "cannot be saved safely"], ["invalid_cid", "verification failed"], ["invalid_record", "verification failed"], ["invalid_reference", "verification failed"]] as const) {
  test(`preserves ${code} despite healthy cached status without automatic retry`, async () => {
    const env = fixture();
    env.bootstrap.mockRejectedValue(new ReadStateError(code));
    const hook = renderHook(usePDSReadStateStatus);
    await waitFor(() => expect(hook.result.current.error).toContain(message));
    expect(env.timers).toHaveLength(0);
    expect(env.warning).toHaveBeenCalledWith("Read history bootstrap failed", { category: code });
  });
}
test("transient retries slow to five minutes and hidden pages wait for foreground", async () => {
  const env = fixture();
  env.bootstrap.mockRejectedValue(new PDSRequestError(503));
  const hook = renderHook(usePDSReadStateStatus);
  await waitFor(() => expect(env.timers).toHaveLength(1));
  for (let i = 0; i < 4; i++) {
    await act(async () => env.timers[i].run());
    await waitFor(() => expect(env.bootstrap).toHaveBeenCalledTimes(i + 2));
  }
  expect(env.timers.map(timer => timer.delay)).toEqual([5000, 15000, 30000, 300000, 300000]);
  env.visibility("hidden");
  act(() => window.dispatchEvent(new window.Event("online")));
  expect(env.bootstrap).toHaveBeenCalledTimes(5);
  env.bootstrap.mockResolvedValue(undefined);
  env.visibility("visible");
  await waitFor(() => expect(hook.result.current.error).toBeUndefined());
});
test("foreground events share bootstrap and old account failure cannot paint new session", async () => {
  const env = fixture();
  const old = deferred<void>();
  env.bootstrap.mockReturnValueOnce(old.promise);
  const hook = renderHook(usePDSReadStateStatus);
  await waitFor(() => expect(env.bootstrap).toHaveBeenCalledTimes(1));
  act(() => { window.dispatchEvent(new window.Event("online")); document.dispatchEvent(new window.Event("visibilitychange")); });
  expect(env.bootstrap).toHaveBeenCalledTimes(1);
  env.switchAccount();
  hook.rerender();
  await waitFor(() => expect(env.bootstrap).toHaveBeenCalledTimes(2));
  await act(async () => old.reject(new PDSRequestError(503)));
  expect(hook.result.current.error).toBeUndefined();
  expect(env.timers).toHaveLength(0);
  expect(env.release).toHaveBeenCalledTimes(1);
});
test("late cached refresh error cannot replace successful recovery", async () => {
  const env = fixture();
  const old = deferred<OutboxState>();
  const hook = renderHook(usePDSReadStateStatus);
  await waitFor(() => expect(env.snapshot).toHaveBeenCalledTimes(1));
  env.snapshot.mockReturnValueOnce(old.promise);
  env.changed();
  await waitFor(() => expect(env.snapshot).toHaveBeenCalledTimes(2));
  act(() => window.dispatchEvent(new window.Event("online")));
  await waitFor(() => expect(env.snapshot).toHaveBeenCalledTimes(3));
  await act(async () => old.reject(new PDSRequestError(503)));
  expect(hook.result.current.error).toBeUndefined();
});
test("successful bootstrap still reports durable outbox errors", async () => {
  const env = fixture();
  env.snapshot.mockResolvedValue({ viewerDid: "did:plc:alice", entries: [], publication: {} as OutboxState["publication"], lastError: "reauthorize" });
  const hook = renderHook(usePDSReadStateStatus);
  await waitFor(() => expect(hook.result.current.error).toContain("Sign in again"));
});
test("unsaved local action failure outranks bootstrap failure", async () => {
  const env = fixture();
  env.runtime.localError = "Changes could not be saved on this device.";
  env.bootstrap.mockRejectedValue(new PDSRequestError(503));
  const hook = renderHook(usePDSReadStateStatus);
  await waitFor(() => expect(hook.result.current.error).toBe(env.runtime.localError));
});
test("PDS timeout retries authoritatively and cleanup cancels pending retries", async () => {
  const env = fixture();
  env.bootstrap.mockRejectedValueOnce(new DOMException("private endpoint", "TimeoutError"));
  const hook = renderHook(usePDSReadStateStatus);
  await waitFor(() => expect(env.timers).toHaveLength(1));
  expect(env.warning).toHaveBeenCalledWith("Read history bootstrap failed", { category: "TimeoutError" });
  await act(async () => env.timers[0].run());
  await waitFor(() => expect(hook.result.current.error).toBeUndefined());
  hook.unmount();
  await act(async () => env.timers[0].run());
  expect(env.bootstrap).toHaveBeenCalledTimes(2);
});

test("confirmed correction rechecks full bootstrap while queued and error events retain failure", async () => {
  const env = fixture();
  env.bootstrap.mockRejectedValueOnce(new ReadStateError("invalid_cid"));
  const hook = renderHook(usePDSReadStateStatus);
  await waitFor(() => expect(hook.result.current.error).toContain("verification failed"));
  env.changed("queued");
  env.changed("error");
  await waitFor(() => expect(env.snapshot.mock.calls.length).toBeGreaterThan(1));
  expect(env.bootstrap).toHaveBeenCalledTimes(1);
  expect(env.timers).toHaveLength(0);
  expect(hook.result.current.error).toContain("verification failed");
  const correction = deferred<void>();
  env.bootstrap.mockReturnValueOnce(correction.promise);
  env.changed("confirmed");
  await waitFor(() => expect(env.bootstrap).toHaveBeenCalledTimes(2));
  expect(hook.result.current.error).toContain("verification failed");
  // A confirmation emitted by bootstrap itself cannot recursively start another.
  env.changed("confirmed");
  expect(env.bootstrap).toHaveBeenCalledTimes(2);
  await act(async () => correction.resolve());
  await waitFor(() => expect(hook.result.current.error).toBeUndefined());
  expect(env.bootstrap).toHaveBeenCalledTimes(2);
});

test("manual validation keeps its stage visible and reports pending changes separately from verified remote history", async () => {
  const env = fixture();
  const gate = deferred<void>();
  const validate = mock<PDSReadStateSync["validateSync"]>(async progress => {
    progress("reading");
    await gate.promise;
    progress("confirming");
    return { status: ready, outbox: { viewerDid: "did:plc:alice", entries: [{ intent: { actionId: "pending", selection: "exact", state: "read", subjectUris: ["article"], actedAt: "2026-09-08T00:00:00Z" }, attempts: 0, retryAt: 0 }] } };
  });
  env.runtime.validateSync = validate;
  const hook = renderHook(usePDSReadStateStatus);
  act(() => { void hook.result.current.validate(); void hook.result.current.validate(); });
  await waitFor(() => expect(hook.result.current.validation?.message).toContain("Verifying records"));
  expect(validate).toHaveBeenCalledTimes(1);
  await act(async () => { gate.resolve(); });
  expect(hook.result.current.validation?.message).toContain("1 local change is still waiting");
  expect(hook.result.current.outbox?.entries).toHaveLength(1);
  validate.mockImplementationOnce(async progress => { progress("confirming"); throw new ReadStateError("conflict"); });
  await act(async () => hook.result.current.validate());
  expect(hook.result.current.validation?.message).toContain("AppView confirmation failed");
  expect(hook.result.current.validation?.failed).toBe(true);
  env.switchAccount(); hook.rerender();
  expect(hook.result.current.validation).toBeUndefined();
});

test("validation explains how to recover a signed-in viewer with a missing OAuth session", async () => {
  const auth = spyOn(Auth, "useAuth").mockReturnValue({
    session: { did: "did:plc:alice" }, getOAuthSession: () => null, oauthSessionReloadSeq: 1,
  } as ReturnType<typeof Auth.useAuth>);
  restores.push(() => auth.mockRestore());
  const hook = renderHook(usePDSReadStateStatus);
  await act(async () => hook.result.current.validate());
  expect(hook.result.current.validation?.message).toContain("Sign in again");
  expect(hook.result.current.validation?.failed).toBe(true);
});

test("a fresh incomplete migration result replaces the prior Settings authority and enables retry", async () => {
  const env = fixture();
  const appview: ReadStateStatus = { authority: "appview", migrationState: "notStarted", legacyRevision: 2 };
  env.runtime.validateSync = async () => ({ status: appview, outbox: { viewerDid: "did:plc:alice", entries: [] } });
  const hook = renderHook(usePDSReadStateStatus);
  await waitFor(() => expect(hook.result.current.status).toEqual(ready));
  await act(async () => hook.result.current.validate());
  expect(hook.result.current.status).toEqual(appview);
  expect(hook.result.current.validation?.message).toContain("Retry Read History Sync");
});

test("opening Settings shares the mounted notice's bootstrap and explicit validation still runs fresh", async () => {
  const env = fixture();
  const validate = mock<PDSReadStateSync["validateSync"]>(async () => ({ status: ready, outbox: await env.snapshot() }));
  env.runtime.validateSync = validate;
  function Workspace({ settingsOpen }: { settingsOpen: boolean }) {
    return <PDSReadStateStatusProvider>
      <Toaster />
      <PDSReadStateSyncNotice />
      {settingsOpen && <PDSReadStateSettingsSection />}
    </PDSReadStateStatusProvider>;
  }
  const view = render(<Workspace settingsOpen={false} />);
  await waitFor(() => expect(env.snapshot).toHaveBeenCalledTimes(1));
  view.rerender(<Workspace settingsOpen />);
  view.rerender(<Workspace settingsOpen={false} />);
  view.rerender(<Workspace settingsOpen />);
  expect(env.bootstrap).toHaveBeenCalledTimes(1);
  expect(env.load).toHaveBeenCalledTimes(1);
  expect(validate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Validate Read History Sync" }));
  expect((await screen.findByRole("group", { name: "Read History Validation" })).textContent).toContain("Verified your public PDS");
  expect(screen.queryByRole("status")).toBeNull();
  expect(validate).toHaveBeenCalledTimes(1);
  expect(env.bootstrap).toHaveBeenCalledTimes(1);
  env.visibility("hidden");
  env.visibility("visible");
  await waitFor(() => expect(env.bootstrap).toHaveBeenCalledTimes(2));
});
