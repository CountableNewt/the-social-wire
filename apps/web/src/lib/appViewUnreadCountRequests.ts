import type { OAuthSession } from "@atproto/oauth-client-browser";
import type { AppViewUnreadCountsResponse } from "@/lib/thinAppViewClient";

type PendingRequest = {
  controller: AbortController;
  promise: Promise<AppViewUnreadCountsResponse>;
  consumers: number;
  settled: boolean;
};
type RequestLane = {
  active: number;
  waiting: Array<() => void>;
  pending: Map<string, PendingRequest>;
};
const lanes = new WeakMap<OAuthSession, RequestLane>();

function laneFor(oauth: OAuthSession): RequestLane {
  let lane = lanes.get(oauth);
  if (!lane) { lane = { active: 0, waiting: [], pending: new Map() }; lanes.set(oauth, lane); }
  return lane;
}

function acquire(lane: RequestLane, signal: AbortSignal): Promise<() => void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const start = () => {
      signal.removeEventListener("abort", aborted);
      lane.active++;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        lane.active--;
        lane.waiting.shift()?.();
      });
    };
    const aborted = () => {
      const index = lane.waiting.indexOf(start);
      if (index >= 0) lane.waiting.splice(index, 1);
      reject(signal.reason);
    };
    if (lane.active < 2) start();
    else { lane.waiting.push(start); signal.addEventListener("abort", aborted, { once: true }); }
  });
}

/** A write boundary retires in-flight count snapshots, not just completed caches. */
export function invalidateUnreadCountRequests(oauth: OAuthSession): void {
  const lane = lanes.get(oauth);
  if (!lane) return;
  const pending = [...lane.pending.values()];
  lane.pending.clear();
  for (const request of pending) request.controller.abort(new DOMException("Read state changed", "AbortError"));
}

/** Share only current in-flight reads; every caller keeps independent cancellation. */
export function requestUnreadCountChunk(
  oauth: OAuthSession,
  publicationIds: readonly string[],
  fetchSnapshot: (signal: AbortSignal) => Promise<AppViewUnreadCountsResponse>,
  signal?: AbortSignal,
): Promise<AppViewUnreadCountsResponse> {
  signal?.throwIfAborted();
  const lane = laneFor(oauth);
  const key = JSON.stringify([...new Set(publicationIds)].sort());
  let request = lane.pending.get(key);
  if (!request) {
    const current: PendingRequest = { controller: new AbortController(), consumers: 0, settled: false, promise: Promise.resolve({ counts: {} }) };
    current.promise = (async () => {
      const release = await acquire(lane, current.controller.signal);
      try {
        current.controller.signal.throwIfAborted();
        const snapshot = await fetchSnapshot(current.controller.signal);
        current.controller.signal.throwIfAborted();
        return snapshot;
      } finally { release(); }
    })().finally(() => {
      current.settled = true;
      if (lane.pending.get(key) === current) lane.pending.delete(key);
    });
    request = current;
    lane.pending.set(key, current);
  }
  const current = request;
  current.consumers++;
  return new Promise((resolve, reject) => {
    let finished = false;
    const finish = () => {
      if (finished) return false;
      finished = true;
      signal?.removeEventListener("abort", aborted);
      if (--current.consumers === 0 && !current.settled) {
        if (lane.pending.get(key) === current) lane.pending.delete(key);
        current.controller.abort();
      }
      return true;
    };
    const aborted = () => { if (finish()) reject(signal?.reason); };
    signal?.addEventListener("abort", aborted, { once: true });
    current.promise.then(value => { if (finish()) resolve(value); }, error => { if (finish()) reject(error); });
  });
}
