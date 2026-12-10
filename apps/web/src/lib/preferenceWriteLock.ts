// Serialize read/merge/write operations on the shared preferences singleton.
const queued = new Map<string, Promise<unknown>>();

export async function withPreferenceWriteLock<T>(did: string, write: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request(`the-social-wire.preferences/${did}`, write);
  }
  const current = (queued.get(did) ?? Promise.resolve()).catch(() => {}).then(write);
  queued.set(did, current);
  try {
    return await current;
  } finally {
    if (queued.get(did) === current) queued.delete(did);
  }
}
