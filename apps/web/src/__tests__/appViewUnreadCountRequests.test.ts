import { expect, it } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { invalidateUnreadCountRequests, requestUnreadCountChunk } from "@/lib/appViewUnreadCountRequests";
import { queueReadStateMutation, stopReadStateMutations } from "@/lib/readStateMutationQueue";
const session = () => ({ did: "did:plc:viewer" }) as unknown as OAuthSession;
const gate = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; };
const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const snapshot = { counts: { publication: 5 } };
it("retires count generations at mutation start and completion without affecting another session", async () => {
  const oauth = session(), other = session(), old = gate(), write = gate(), during = gate();
  const stale = requestUnreadCountChunk(oauth, ["a"], async () => { await old.promise; return snapshot; }).catch(error => error);
  await tick(); const mutation = queueReadStateMutation(oauth, async () => { await write.promise; }); await tick();
  const mid = requestUnreadCountChunk(oauth, ["a"], async () => { await during.promise; return snapshot; }).catch(error => error);
  await tick(); write.resolve(); await mutation; old.resolve(); during.resolve();
  expect((await stale).name).toBe("AbortError"); expect((await mid).name).toBe("AbortError");
  const isolated = requestUnreadCountChunk(other, ["a"], async () => snapshot);
  stopReadStateMutations(oauth); expect(await isolated).toEqual(snapshot);
  expect(await requestUnreadCountChunk(oauth, ["a"], async () => snapshot)).toEqual(snapshot);
});
it("cancels queued and last in-flight subscribers and allows a fresh retry", async () => {
  const oauth = session(), gates = [gate(), gate()];
  const running = gates.map((g, i) => requestUnreadCountChunk(oauth, [String(i)], async () => { await g.promise; return snapshot; }));
  let started = false; const abort = new AbortController();
  const queued = requestUnreadCountChunk(oauth, ["q"], async () => { started = true; return snapshot; }, abort.signal).catch(error => error);
  abort.abort(); expect((await queued).name).toBe("AbortError"); gates.forEach(g => g.resolve()); await Promise.all(running); expect(started).toBe(false);
  const final = new AbortController(), g = gate(); let signal!: AbortSignal;
  const abandoned = requestUnreadCountChunk(oauth, ["same"], async value => { signal = value; await g.promise; return snapshot; }, final.signal).catch(error => error);
  await tick(); final.abort(); await abandoned; expect(signal.aborted).toBe(true);
  expect(await requestUnreadCountChunk(oauth, ["same"], async () => snapshot)).toEqual(snapshot); g.resolve(); await tick();
  await expect(requestUnreadCountChunk(oauth, ["failed"], async () => { throw new Error("offline"); })).rejects.toThrow("offline");
  expect(await requestUnreadCountChunk(oauth, ["failed"], async () => snapshot)).toEqual(snapshot);
});
it("caps independent unread calls at two and removes completed snapshots", async () => {
  const oauth = session(), gates = [gate(), gate(), gate()]; let started = 0;
  const requests = gates.map((g, i) => requestUnreadCountChunk(oauth, [String(i)], async () => { started++; await g.promise; return snapshot; }));
  await tick(); expect(started).toBe(2); gates[0].resolve(); await tick(); expect(started).toBe(3);
  gates.forEach(g => g.resolve()); await Promise.all(requests);
  let fresh = false; await requestUnreadCountChunk(oauth, ["0"], async () => { fresh = true; return snapshot; }); expect(fresh).toBe(true);
});
it("coalesces scopes with independent subscriber cancellation", async () => {
  const oauth = session(), g = gate(), abort = new AbortController(); let calls = 0, shared!: AbortSignal;
  const fetcher = async (signal: AbortSignal) => { calls++; shared = signal; await g.promise; return snapshot; };
  const first = requestUnreadCountChunk(oauth, ["b", "a"], fetcher, abort.signal).catch(error => error);
  const second = requestUnreadCountChunk(oauth, ["a", "b", "a"], fetcher);
  await tick(); abort.abort(); expect((await first).name).toBe("AbortError"); expect(shared.aborted).toBe(false);
  g.resolve(); expect(await second).toEqual(snapshot); expect(calls).toBe(1);
});
it("invalidates queued and in-flight requests without reusing stale generations", async () => {
  const oauth = session(), gates = [gate(), gate()];
  const running = gates.map((g, i) => requestUnreadCountChunk(oauth, [String(i)], async () => { await g.promise; return snapshot; }).catch(error => error));
  let started = false; const queued = requestUnreadCountChunk(oauth, ["q"], async () => { started = true; return snapshot; }).catch(error => error);
  await tick(); invalidateUnreadCountRequests(oauth); gates.forEach(g => g.resolve()); await Promise.all(running);
  expect((await queued).name).toBe("AbortError"); expect(started).toBe(false);
  expect(await requestUnreadCountChunk(oauth, ["q"], async () => snapshot)).toEqual(snapshot);
});
