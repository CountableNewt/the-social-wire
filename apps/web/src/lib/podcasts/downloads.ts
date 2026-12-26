import type { PodcastEpisode } from "./types";

const DB_NAME = "the-social-wire.podcast-downloads.v2";
const STORE = "downloads";
export const MAX_PODCAST_DOWNLOAD_BYTES = 600 * 1024 * 1024;

/** The publisher does not allow this browser to read the file; streaming still works. */
export class DownloadBlockedError extends Error {
  constructor() {
    super("This Publisher Does Not Allow Browser Downloads. The Episode Still Streams Normally.");
    this.name = "DownloadBlockedError";
  }
}

export type StoredDownload = { key: string; viewerDid: string; episodeId: string; title: string; bytes: number; savedAt: string; audio: Blob };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: "key" });
      store.createIndex("viewer", "viewerDid");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

const key = (viewerDid: string, episodeId: string) => `${viewerDid}|${episodeId}`;

export const podcastDownloadQueryKey = (viewerDid: string, episodeId: string) =>
  ["podcasts", viewerDid, "download", episodeId] as const;

/** Check the key only. Rendering a feed must not read the audio for every episode. */
export async function hasDownload(viewerDid: string, episodeId: string): Promise<boolean> {
  try {
    return await transact("readonly", store => store.getKey(key(viewerDid, episodeId))) !== undefined;
  } catch { return false; }
}

export async function getDownload(viewerDid: string, episodeId: string): Promise<StoredDownload | undefined> {
  try { return await transact<StoredDownload | undefined>("readonly", store => store.get(key(viewerDid, episodeId))); }
  catch { return undefined; }
}

export async function listDownloads(viewerDid: string): Promise<Omit<StoredDownload, "audio">[]> {
  try {
    const rows = await transact<StoredDownload[]>("readonly", store => store.index("viewer").getAll(viewerDid));
    return rows.map(row => ({ key: row.key, viewerDid: row.viewerDid, episodeId: row.episodeId, title: row.title, bytes: row.bytes, savedAt: row.savedAt }));
  } catch { return []; }
}

export async function deleteDownload(viewerDid: string, episodeId: string): Promise<void> {
  await transact("readwrite", store => store.delete(key(viewerDid, episodeId)));
}

/**
 * Saves the publisher's file in this browser only. The request goes straight to
 * the publisher; Social Wire never relays episode audio.
 */
export async function downloadEpisode(viewerDid: string, episode: PodcastEpisode, options: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {}): Promise<StoredDownload> {
  let response: Response;
  try { response = await fetch(episode.audioUrl, { mode: "cors", credentials: "omit", signal: options.signal }); }
  catch (error) {
    if (options.signal?.aborted) throw error;
    throw new DownloadBlockedError();
  }
  if (!response.ok || !response.body) throw new DownloadBlockedError();
  const total = Number(response.headers.get("content-length")) || 0;
  if (total > MAX_PODCAST_DOWNLOAD_BYTES) throw new Error("This Episode Is Too Large To Download In The Browser.");
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > MAX_PODCAST_DOWNLOAD_BYTES) { await reader.cancel(); throw new Error("This Episode Is Too Large To Download In The Browser."); }
    chunks.push(value);
    if (total) options.onProgress?.(Math.min(1, received / total));
  }
  const type = response.headers.get("content-type")?.split(";")[0]?.trim() || episode.audioMimeType || "audio/mpeg";
  const row: StoredDownload = {
    key: key(viewerDid, episode.id), viewerDid, episodeId: episode.id, title: episode.title,
    bytes: received, savedAt: new Date().toISOString(), audio: new Blob(chunks, { type }),
  };
  await transact("readwrite", store => store.put(row));
  options.onProgress?.(1);
  return row;
}
