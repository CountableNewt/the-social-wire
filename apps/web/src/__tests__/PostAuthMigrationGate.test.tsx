import { PDSRequestError } from "@samclemente/social-wire-read-state";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as Navigation from "next/navigation";
import { StrictMode, useEffect, useState } from "react";
import * as Auth from "@/hooks/useAuth";
import * as Migration from "@/lib/accountSpaceMigration";
import * as Runtime from "@/lib/pdsReadStateRuntime";
import type { PDSReadStateSync } from "@/lib/pdsReadStateSync";
import type { SpaceReadStatePhase } from "@/lib/spaceReadStateSync";
import { PostAuthMigrationGate } from "@/components/PostAuthMigrationGate";

const restore: (() => void)[] = [];
afterEach(() => { cleanup(); restore.splice(0).forEach(reset => reset()); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (failure: unknown) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}
function fixture(ready = false, restoring = false) {
  let path = "/social";
  let oauth = { did: "did:plc:one" } as unknown as OAuthSession;
  let revision = 1;
  const getOAuthSession = () => oauth;
  const auth = spyOn(Auth, "useAuth").mockImplementation(() => ({
    session: { did: oauth.did }, isLoading: restoring, getOAuthSession, oauthSessionReloadSeq: revision,
  }) as unknown as ReturnType<typeof Auth.useAuth>);
  const route = spyOn(Navigation, "usePathname").mockImplementation(() => path);
  const config = deferred<string | undefined>();
  const history = deferred<void>();

  let phase: ((stage: SpaceReadStatePhase) => void) | undefined;
  const prepare = spyOn(Migration, "checkAccountSpaceMigration").mockImplementation(async () =>
    await config.promise ? ready ? { state: "ready" } : { state: "pending", publicCollections: [] } : { state: "unsupported" });
  const migrate = spyOn(Migration, "migrateAccountSpace").mockImplementation(async (_session, _collections, _signal, _report, history) => history());
  const release = mock(() => {});
  const verify = mock(async (onProgress: (stage: SpaceReadStatePhase) => void) => { phase = onProgress; await history.promise; });
  const load = spyOn(Runtime, "loadPDSReadStateSync").mockImplementation(async () => ({
    retain: () => release, prepareWorkspace: verify,
  }) as unknown as PDSReadStateSync);
  restore.push(() => auth.mockRestore(), () => route.mockRestore(), () => prepare.mockRestore(), () => migrate.mockRestore(), () => load.mockRestore());
  const mounted = mock(() => {});
  function Editor() {
    const [draft, setDraft] = useState("");
    useEffect(() => { mounted(); }, []);
    return <input aria-label="Editor" value={draft} onChange={event => setDraft(event.target.value)} />;
  }
  const gate = () => <StrictMode><PostAuthMigrationGate publicContent={<p>Public route</p>}><Editor /></PostAuthMigrationGate></StrictMode>;
  const view = render(gate());
  return {
    view, config, history, prepare, verify, load, release, mounted,
    phase: () => phase,
    finishRestore: () => { restoring = false; view.rerender(gate()); },
    go: (next: string) => { path = next; view.rerender(gate()); },
    renew: (did = oauth.did) => { oauth = { did } as unknown as OAuthSession; revision++; view.rerender(gate()); },
  };
}
test("auth gates workspace work through verified configuration and read history without remounting a renewed viewer's editor", async () => {
  const f = fixture();
  await act(async () => {});
  expect(f.prepare).toHaveBeenCalledTimes(1);
  expect(f.load).not.toHaveBeenCalled();
  expect(f.mounted).not.toHaveBeenCalled();
  await act(async () => f.config.resolve("delegation"));
  expect(f.verify).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("heading", { name: "Moving Data to Your Personal Space" })).toBeTruthy();
  act(() => f.phase()?.("confirming"));
  expect(screen.getByRole("progressbar").hasAttribute("value")).toBe(false);
  expect(screen.getByRole("status").textContent).toContain("Verifying");
  expect(f.mounted).not.toHaveBeenCalled();
  await act(async () => f.history.resolve());
  const editor = screen.getByRole("textbox");
  fireEvent.change(editor, { target: { value: "unfinished post" } });
  f.go("/read");
  f.renew();
  expect(screen.getByRole("textbox")).toBe(editor);
  expect((editor as HTMLInputElement).value).toBe("unfinished post");
  expect(f.prepare).toHaveBeenCalledTimes(1);
  expect(f.release).toHaveBeenCalledTimes(1);
});

test("restoration and slow eligibility checks keep the neutral loader until a migrated workspace can open", async () => {
  const storage = await import("@/lib/articles/articleDraftStorage");
  const localDrafts = deferred<string[]>();
  const inventory = spyOn(storage, "browserDraftsToImport").mockReturnValue(localDrafts.promise);
  restore.push(() => inventory.mockRestore());
  const f = fixture(true, true);
  function expectLoading() {
    expect(screen.getByRole("main", { name: "Loading workspace" })).toBeTruthy();
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(f.mounted).not.toHaveBeenCalled();
  }
  expectLoading();
  expect(f.prepare).not.toHaveBeenCalled();
  await act(async () => f.finishRestore());
  expectLoading();
  expect(f.prepare).toHaveBeenCalledTimes(1);
  await act(async () => f.config.resolve("ready"));
  expectLoading();
  expect(inventory).toHaveBeenCalledTimes(1);
  await act(async () => localDrafts.resolve([]));
  expect(screen.getByRole("textbox")).toBeTruthy();
  expect(f.load).not.toHaveBeenCalled();
});

test("failed preparation stays gated until retry succeeds, including a PDS without Spaces", async () => {
  const f = fixture();
  await act(async () => {});
  await act(async () => f.config.reject(new Error("network unavailable")));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Couldn’t Open Your Workspace" })).toBeTruthy();
  expect(f.mounted).not.toHaveBeenCalled();
  expect(f.load).not.toHaveBeenCalled();
  f.prepare.mockResolvedValue({ state: "unsupported" });
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await act(async () => f.history.resolve());
  expect(screen.getByRole("textbox")).toBeTruthy();
  expect(f.prepare).toHaveBeenCalledTimes(2);
  expect(f.verify).not.toHaveBeenCalled();
});

test("a pending viewer's completion cannot open the next account or intercept its OAuth callback", async () => {
  const f = fixture();
  await act(async () => f.config.resolve("ready"));
  const next = deferred<string>();
  f.prepare.mockImplementationOnce(async () => { await next.promise; return { state: "ready" }; });
  f.renew("did:plc:two");
  await act(async () => f.history.resolve());
  expect(f.mounted).not.toHaveBeenCalled();
  expect(screen.getByRole("main", { name: "Loading workspace" })).toBeTruthy();
  expect(screen.queryByRole("progressbar")).toBeNull();
  f.go("/callback");
  expect(screen.getByText("Public route")).toBeTruthy();
  await act(async () => next.resolve("ok"));
  f.go("/login");
  expect(screen.getByText("Public route")).toBeTruthy();
  expect(f.verify).toHaveBeenCalledTimes(1);
});


test("a Space confirmation failure allows manual retry and keeps the workspace closed", async () => {
  const f = fixture();
  await act(async () => f.config.resolve("ready"));
  await act(async () => f.history.reject(new PDSRequestError(503, undefined, undefined, "confirmSpaceReadState")));
  expect((await screen.findByRole("alert")).textContent).toContain("The server could not confirm it for your feed.");
  expect(screen.getByRole("link", { name: "Sign In Again" })).toBeTruthy();
  expect(f.mounted).not.toHaveBeenCalled();
  f.verify.mockResolvedValue(undefined);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("textbox")).toBeTruthy();
});

function trackRetryTimer(delay: number) {
  let now = Date.now();
  const clock = spyOn(Date, "now").mockImplementation(() => now);
  const original = globalThis.setTimeout;
  let scheduled: (() => void) | undefined;
  globalThis.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
    if (ms === delay && typeof fn === "function") {
      scheduled = () => fn(...args);
      return original(() => {}, 100_000);
    }
    return original(fn, ms, ...args);
  }) as typeof setTimeout;
  restore.push(() => clock.mockRestore(), () => { globalThis.setTimeout = original; });
  return {
    scheduled: () => !!scheduled,
    advance: () => { now += delay; scheduled?.(); },
  };
}

test("a rate-limited migration waits through reconnect, then rechecks the actor before resuming history", async () => {
  const timer = trackRetryTimer(120_000);
  const f = fixture();
  await act(async () => f.config.resolve("ready"));
  await act(async () => f.history.reject(new PDSRequestError(429, "120", undefined, "beginSpaceReadState")));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(timer.scheduled()).toBe(true);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  act(() => window.dispatchEvent(new window.Event("online")));
  expect(f.verify).toHaveBeenCalledTimes(1);
  f.verify.mockResolvedValue(undefined);
  await act(async () => timer.advance());
  expect(await screen.findByRole("textbox")).toBeTruthy();
  expect(f.verify).toHaveBeenCalledTimes(2);
  expect(f.prepare).toHaveBeenCalledTimes(2);
});

test("leaving a failed migration cancels pending automatic retry", async () => {
  const timer = trackRetryTimer(5_000);
  const f = fixture();
  await act(async () => f.config.resolve("ready"));
  await act(async () => f.history.reject(new PDSRequestError(503, undefined, undefined, "beginSpaceReadState")));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(timer.scheduled()).toBe(true);
  f.go("/login");
  await act(async () => timer.advance());
  expect(f.verify).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Public route")).toBeTruthy();
});


test("completed accounts import only this browser's outstanding drafts before opening the workspace", async () => {
  const storage = await import("@/lib/articles/articleDraftStorage");
  const importer = await import("@/lib/articles/browserArticleDraftImport");
  const inventory = spyOn(storage, "browserDraftsToImport").mockResolvedValue(["local-draft"]);
  const finish = deferred<void>();
  const local = spyOn(importer, "importBrowserArticleDrafts").mockImplementation(async (_actor, _ids, progress) => {
    progress("Moving browser article draft…");
    await finish.promise;
  });
  restore.push(() => inventory.mockRestore(), () => local.mockRestore());
  const f = fixture(true);
  await act(async () => f.config.resolve("ready"));
  expect(f.mounted).not.toHaveBeenCalled();
  expect(inventory).toHaveBeenCalledWith("did:plc:one");
  expect(screen.getByRole("status").textContent).toContain("Moving browser article draft");
  expect(local.mock.calls[0][0].session.did).toBe("did:plc:one");
  expect(local.mock.calls[0][1]).toEqual(["local-draft"]);
  await act(async () => finish.resolve());
  expect(screen.getByRole("textbox")).toBeTruthy();
  inventory.mockResolvedValue([]);
  f.renew("did:plc:two");
  await act(async () => {});
  expect(screen.getByRole("textbox")).toBeTruthy();
  expect(inventory).toHaveBeenCalledWith("did:plc:two");
  expect(local).toHaveBeenCalledTimes(1);
  expect(f.load).not.toHaveBeenCalled();
  expect(f.verify).not.toHaveBeenCalled();
});
