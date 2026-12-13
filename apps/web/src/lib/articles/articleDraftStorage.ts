import type { ArticleDraftSyncState } from "./articleDraftCloudTypes";
import type { ArticleDraft } from "./articleDraftTypes";

const DB_NAME = "the-social-wire.article-drafts.v1";
const DRAFTS = "drafts";
const ASSETS = "assets";
const SYNC = "sync";
const connections = new WeakMap<IDBFactory, Promise<IDBDatabase>>();
type DraftRow = { viewerDid: string; draftId: string; draft: ArticleDraft };
type AssetRow = { viewerDid: string; draftId: string; assetId: string; blob: Blob };

function normalizeDraft(draft: ArticleDraft): ArticleDraft {
  return { ...draft, revision: draft.revision ?? 0, assets: draft.assets ?? [] };
}

function requireKey(viewerDid: string, ...ids: string[]) {
  if (!/^did:[a-z]+:[^\s/?#]+$/.test(viewerDid) || ids.some(id => !id || id.length > 512)) throw new Error("A viewer DID and valid draft identifiers are required.");
}

async function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") throw new Error("Private article drafts require IndexedDB. Browser storage is unavailable.");
  const factory = indexedDB;
  let connection = connections.get(factory);
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = factory.open(DB_NAME, 2);
      let failed = false;
      const fail = (error: Error) => { failed = true; connections.delete(factory); reject(error); };
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(DRAFTS)) {
          const drafts = request.result.createObjectStore(DRAFTS, { keyPath: ["viewerDid", "draftId"] });
          drafts.createIndex("viewer", "viewerDid");
          const assets = request.result.createObjectStore(ASSETS, { keyPath: ["viewerDid", "draftId", "assetId"] });
          assets.createIndex("draft", ["viewerDid", "draftId"]);
        }
        const sync = request.result.createObjectStore(SYNC, { keyPath: ["viewerDid", "draftId"] });
        sync.createIndex("viewer", "viewerDid");
      };
      request.onerror = () => fail(request.error ?? new Error("Private draft storage could not be opened."));
      request.onblocked = () => fail(new Error("Private draft storage is blocked by another browser tab. Close that tab and retry."));
      request.onsuccess = () => {
        const db = request.result;
        if (failed) { db.close(); return; }
        db.onversionchange = () => { db.close(); connections.delete(factory); };
        resolve(db);
      };
    });
    connections.set(factory, connection);
  }
  return connection;
}

function transaction<T>(db: IDBDatabase, stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction, result: (value: T) => void, fail: (error: Error) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let value: T;
    const fail = (error: Error) => { reject(error); try { tx.abort(); } catch { /* Already aborted or completed. */ } };
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(tx.error ?? new Error("Private draft storage transaction was aborted. Your previous draft is preserved."));
    tx.onerror = () => reject(tx.error ?? new Error("Private draft storage transaction failed. Your previous draft is preserved."));
    try { work(tx, result => { value = result; }, fail); } catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
  });
}

export async function listArticleDrafts(viewerDid: string): Promise<ArticleDraft[]> {
  requireKey(viewerDid);
  return transaction(await openDatabase(), [DRAFTS], "readonly", (tx, result) => {
    const request = tx.objectStore(DRAFTS).index("viewer").getAll(viewerDid);
    request.onsuccess = () => result((request.result as DraftRow[]).map(row => normalizeDraft(row.draft)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  });
}

export async function getArticleDraft(viewerDid: string, draftId: string): Promise<ArticleDraft | undefined> {
  requireKey(viewerDid, draftId);
  return transaction(await openDatabase(), [DRAFTS], "readonly", (tx, result) => {
    const request = tx.objectStore(DRAFTS).get([viewerDid, draftId]);
    request.onsuccess = () => { const draft = (request.result as DraftRow | undefined)?.draft; result(draft ? normalizeDraft(draft) : undefined); };
  });
}

export async function saveArticleDraft(viewerDid: string, draft: ArticleDraft, newAssets?: ReadonlyMap<string, Blob>): Promise<ArticleDraft> {
  requireKey(viewerDid, draft.id);
  if (![draft.title, draft.markdown, draft.excerpt, draft.path, draft.publicationUri, draft.createdAt, draft.updatedAt].every(value => typeof value === "string") || !Array.isArray(draft.tags) || !draft.tags.every(tag => typeof tag === "string") || !Number.isFinite(Date.parse(draft.createdAt)) || !Number.isFinite(Date.parse(draft.updatedAt))) throw new Error("The article draft is invalid.");
  // Snapshot before opening storage; edits to the caller's object cannot change the queued save.
  if (draft.assets?.some(asset => !asset.id || typeof asset.alt !== "string" || typeof asset.name !== "string" || typeof asset.mimeType !== "string" || !Number.isFinite(asset.width) || !Number.isFinite(asset.height) || asset.width < 0 || asset.height < 0)) throw new Error("The article draft assets are invalid.");
  const snapshot = normalizeDraft(structuredClone(draft));
  const files = [...(newAssets ?? [])];
  if (files.some(([id, blob]) => !(blob instanceof Blob) || !snapshot.assets?.some(asset => asset.id === id))) {
    throw new Error("The article contains an invalid attachment.");
  }
  let deleted = false;
  return transaction<ArticleDraft>(await openDatabase(), files.length ? [DRAFTS, SYNC, ASSETS] : [DRAFTS, SYNC], "readwrite", (tx, result, fail) => {
    const store = tx.objectStore(DRAFTS);
    const request = store.get([viewerDid, snapshot.id]);
    request.onsuccess = () => {
      const previous = (request.result as DraftRow | undefined)?.draft;
      const sync = tx.objectStore(SYNC).get([viewerDid, snapshot.id]);
      sync.onsuccess = () => {
        try {
          if (sync.result?.state?.deleted) {
            // An in-flight editor must not resurrect a deleted row, but its last
            // typed snapshot still deserves durable private recovery.
            deleted = true;
            if (!sync.result.state.deleteRequested) tx.objectStore(SYNC).put({ ...sync.result, state: { ...sync.result.state, recoveryDraft: snapshot } });
            result(snapshot); return;
          }
          if (snapshot.revision !== (previous?.revision ?? 0)) { fail(new Error("This draft changed in another tab. Reload it before saving to preserve both edits.")); return; }
          const saved = { ...snapshot, createdAt: previous?.createdAt ?? snapshot.createdAt, revision: (previous?.revision ?? 0) + 1 };
          store.put({ viewerDid, draftId: saved.id, draft: saved } satisfies DraftRow);
          for (const [assetId, blob] of files) {
            tx.objectStore(ASSETS).add({ viewerDid, draftId: saved.id, assetId, blob } satisfies AssetRow);
          }
          result(saved);
        } catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
      };
    };
  }).then(saved => {
    if (deleted) throw new Error("This draft was deleted. Your local recovery is preserved.");
    return saved;
  });
}

/** Caller confirms deletion; draft and its private assets are removed atomically. */
export async function deleteArticleDraft(viewerDid: string, draftId: string): Promise<void> {
  requireKey(viewerDid, draftId);
  return transaction(await openDatabase(), [DRAFTS, ASSETS], "readwrite", (tx, _result, fail) => {
    tx.objectStore(DRAFTS).delete([viewerDid, draftId]);
    const request = tx.objectStore(ASSETS).index("draft").openCursor([viewerDid, draftId]);
    request.onsuccess = () => {
      try { const cursor = request.result; if (cursor) { cursor.delete(); cursor.continue(); } }
      catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
    };
  });
}

/** Save the draft first; assets cannot be written into an absent or deleted draft. */
export async function saveArticleDraftAsset(viewerDid: string, draftId: string, assetId: string, blob: Blob): Promise<void> {
  requireKey(viewerDid, draftId, assetId);
  if (!(blob instanceof Blob)) throw new Error("A private draft asset must be a Blob.");
  return transaction(await openDatabase(), [DRAFTS, ASSETS], "readwrite", (tx, _result, fail) => {
    const request = tx.objectStore(DRAFTS).get([viewerDid, draftId]);
    request.onsuccess = () => {
      if (!request.result) { fail(new Error("Save the draft before adding private assets.")); return; }
      try { tx.objectStore(ASSETS).put({ viewerDid, draftId, assetId, blob } satisfies AssetRow); }
      catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
    };
  });
}

export async function getArticleDraftAsset(viewerDid: string, draftId: string, assetId: string): Promise<Blob | undefined> {
  requireKey(viewerDid, draftId, assetId);
  return transaction(await openDatabase(), [ASSETS], "readonly", (tx, result) => {
    const request = tx.objectStore(ASSETS).get([viewerDid, draftId, assetId]);
    request.onsuccess = () => result((request.result as AssetRow | undefined)?.blob);
  });
}


export async function getArticleDraftSyncState(viewerDid: string, draftId: string): Promise<ArticleDraftSyncState | undefined> {
  requireKey(viewerDid, draftId);
  return transaction(await openDatabase(), [SYNC], "readonly", (tx, result) => {
    const request = tx.objectStore(SYNC).get([viewerDid, draftId]);
    request.onsuccess = () => result(request.result?.state);
  });
}

export async function listArticleDraftSyncStates(viewerDid: string): Promise<ArticleDraftSyncState[]> {
  requireKey(viewerDid);
  return transaction(await openDatabase(), [SYNC], "readonly", (tx, result) => {
    const request = tx.objectStore(SYNC).index("viewer").getAll(viewerDid);
    request.onsuccess = () => result(request.result.map((row: { state: ArticleDraftSyncState }) => row.state));
  });
}

/** Serializes journal changes across browser tabs; the updater must be synchronous. */
export async function updateArticleDraftSyncState(viewerDid: string, draftId: string, update: (state: ArticleDraftSyncState | undefined) => ArticleDraftSyncState): Promise<ArticleDraftSyncState> {
  requireKey(viewerDid, draftId);
  return transaction(await openDatabase(), [SYNC], "readwrite", (tx, result, fail) => {
    const store = tx.objectStore(SYNC), request = store.get([viewerDid, draftId]);
    request.onsuccess = () => {
      try {
        const state = update(request.result?.state);
        store.put({ viewerDid, draftId, state }); result(state);
      } catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
    };
  });
}

/** Adopt a remote snapshot only if no local writer changed the observed revision. */
export async function cacheRemoteArticleDraft(viewerDid: string, draft: ArticleDraft, expectedLocalRevision: number | undefined, state: ArticleDraftSyncState, blobs: { assetId: string; blob: Blob }[] = [], replacePendingMutationId?: string): Promise<ArticleDraft> {
  requireKey(viewerDid, draft.id);
  return transaction(await openDatabase(), [DRAFTS, ASSETS, SYNC], "readwrite", (tx, result, fail) => {
    const store = tx.objectStore(DRAFTS), request = store.get([viewerDid, draft.id]);
    request.onsuccess = () => {
      const previous = (request.result as DraftRow | undefined)?.draft;
      if ((previous ? previous.revision ?? 0 : undefined) !== expectedLocalRevision) { fail(new Error("This draft changed in another tab. Your local edits are preserved.")); return; }
      const syncRequest = tx.objectStore(SYNC).get([viewerDid, draft.id]);
      syncRequest.onsuccess = () => {
        const latest = syncRequest.result?.state as ArticleDraftSyncState | undefined;
        if (latest?.pending && latest.pending.request.mutationId !== replacePendingMutationId || latest?.deleted || (latest?.serverRevision ?? 0) > state.serverRevision) { fail(new Error("This draft changed while syncing. Your local copy is safe.")); return; }
        const saved = normalizeDraft({ ...draft, revision: (previous?.revision ?? 0) + 1 });
        const recoveryDraft = previous && state.recoveryDraft?.revision === previous.revision
          && previous.revision !== latest?.ackedLocalRevision ? state.recoveryDraft : latest?.recoveryDraft;
        const recoveryFiles = [...(latest?.recoveryFiles ?? [])];
        // Save any colliding local bytes before putting a verified remote image under the same asset ID.
        const assets = tx.objectStore(ASSETS);
        for (const file of blobs) {
          const needsBackup = recoveryDraft?.assets?.some(asset => asset.id === file.assetId)
            && !recoveryFiles.some(backup => backup.assetId === file.assetId);
          if (needsBackup) {
            const original = assets.get([viewerDid, draft.id, file.assetId]);
            original.onsuccess = () => {
              if (!original.result?.blob) { fail(new Error("The original browser image is missing. Restore it before syncing this draft.")); return; }
              recoveryFiles.push({ assetId: file.assetId, blob: original.result.blob });
            };
          }
          assets.put({ viewerDid, draftId: draft.id, assetId: file.assetId, blob: file.blob } satisfies AssetRow);
        }
        // Queue this read behind the backup reads so every Blob is available when IndexedDB clones the sync row.
        const write = store.put({ viewerDid, draftId: draft.id, draft: saved } satisfies DraftRow);
        write.onsuccess = () => {
          const synced = { ...state, ackedLocalRevision: saved.revision, recoveryDraft, recoveryFiles: recoveryDraft ? recoveryFiles : undefined };
          tx.objectStore(SYNC).put({ viewerDid, draftId: draft.id, state: synced });
          result(saved);
        };
      };
    };
  });
}

/** A durable tombstone hides a deleted draft before attempting any network mutation. */
export async function tombstoneArticleDraft(viewerDid: string, draftId: string, mutationId: string): Promise<ArticleDraftSyncState> {
  requireKey(viewerDid, draftId);
  return transaction(await openDatabase(), [DRAFTS, SYNC], "readwrite", (tx, result) => {
    const store = tx.objectStore(SYNC), request = store.get([viewerDid, draftId]);
    request.onsuccess = () => {
      const previous = request.result?.state as ArticleDraftSyncState | undefined;
      const state: ArticleDraftSyncState = { ...previous, draftId, serverRevision: previous?.serverRevision ?? 0, ackedLocalRevision: previous?.ackedLocalRevision ?? 0, deleted: true, deleteRequested: true, recoveryDraft: undefined, recoveryFiles: undefined, pending: previous?.pending ?? { kind: "delete", request: { draftId, expectedRevision: previous?.serverRevision ?? 0, mutationId } } };
      tx.objectStore(DRAFTS).delete([viewerDid, draftId]);
      store.put({ viewerDid, draftId, state }); result(state);
    };
  });
}

/** Apply a remote tombstone without deleting unacknowledged local edits. */
export async function applyRemoteArticleDraftDeletion(viewerDid: string, state: ArticleDraftSyncState): Promise<void> {
  requireKey(viewerDid, state.draftId);
  return transaction(await openDatabase(), [DRAFTS, ASSETS, SYNC], "readwrite", (tx, _result, fail) => {
    const request = tx.objectStore(DRAFTS).get([viewerDid, state.draftId]);
    request.onsuccess = () => {
      const draft = (request.result as DraftRow | undefined)?.draft;
      const syncRequest = tx.objectStore(SYNC).get([viewerDid, state.draftId]);
      syncRequest.onsuccess = () => {
        const previous = syncRequest.result?.state as ArticleDraftSyncState | undefined;
        const recoveryDraft = previous?.deleteRequested ? undefined : draft && (previous?.pending?.kind === "put" || draft.revision !== previous?.ackedLocalRevision) ? draft : previous?.recoveryDraft;
        if ((previous?.serverRevision ?? 0) > state.serverRevision) { fail(new Error("A newer draft deletion is already cached.")); return; }
        tx.objectStore(DRAFTS).delete([viewerDid, state.draftId]);
        tx.objectStore(SYNC).put({ viewerDid, draftId: state.draftId, state: { ...state, deleteRequested: previous?.deleteRequested, recoveryDraft, recoveryFiles: recoveryDraft ? previous?.recoveryFiles : undefined } });
        if (recoveryDraft) return;
        const assets = tx.objectStore(ASSETS).index("draft").openCursor([viewerDid, state.draftId]);
        assets.onsuccess = () => { const cursor = assets.result; if (cursor) { cursor.delete(); cursor.continue(); } };
      };
    };
  });
}

/** A previously journaled snapshot can match the live draft once another browser finishes syncing. */
export async function clearMatchingArticleDraftRecovery(viewerDid: string, snapshot: ArticleDraft, liveRevision: number, serverRevision: number): Promise<void> {
  requireKey(viewerDid, snapshot.id);
  await transaction<void>(await openDatabase(), [DRAFTS, SYNC], "readwrite", tx => {
    const key = [viewerDid, snapshot.id], sync = tx.objectStore(SYNC);
    const live = tx.objectStore(DRAFTS).get(key), journal = sync.get(key);
    journal.onsuccess = () => {
      const state = journal.result?.state as ArticleDraftSyncState | undefined;
      if (state?.serverRevision === serverRevision && live.result?.draft.revision === liveRevision
        && state.ackedLocalRevision === liveRevision && JSON.stringify(state.recoveryDraft) === JSON.stringify(snapshot)) {
        sync.put({ viewerDid, draftId: snapshot.id, state: { ...state, recoveryDraft: undefined, recoveryFiles: undefined } });
      }
    };
  });
}

/** Install the copy and consume the exact source journal entry in one transaction across tabs. */
export async function saveRecoveredArticleDraft(viewerDid: string, draft: ArticleDraft, files: { assetId: string; blob: Blob }[], source: ArticleDraft, fromJournal: boolean): Promise<void> {
  requireKey(viewerDid, draft.id, source.id);
  await transaction<void>(await openDatabase(), [DRAFTS, ASSETS, SYNC], "readwrite", (tx, _result, fail) => {
    const drafts = tx.objectStore(DRAFTS), sync = tx.objectStore(SYNC);
    const sourceKey = [viewerDid, source.id], copyKey = [viewerDid, draft.id];
    const sourceState = sync.get(sourceKey), sourceDraft = drafts.get(sourceKey);
    const copyState = sync.get(copyKey), existingCopy = drafts.getKey(copyKey);
    existingCopy.onsuccess = () => {
      const state: ArticleDraftSyncState | undefined = sourceState.result?.state;
      if (state?.deleteRequested) return;
      if (fromJournal) {
        if (!state?.recoveryDraft || JSON.stringify(state.recoveryDraft) !== JSON.stringify(source)) return;
        sync.put({ viewerDid, draftId: source.id, state: { ...state, recoveryDraft: undefined, recoveryFiles: undefined } });
      } else if (!sourceDraft.result || (sourceDraft.result.draft.revision ?? 0) !== (source.revision ?? 0)) {
        fail(new Error("The browser draft changed during recovery. Retry to recover the latest edit."));
        return;
      }
      if (existingCopy.result || copyState.result?.state?.deleted) return;
      drafts.add({ viewerDid, draftId: draft.id, draft } satisfies DraftRow);
      for (const file of files) tx.objectStore(ASSETS).add({ viewerDid, draftId: draft.id, assetId: file.assetId, blob: file.blob } satisfies AssetRow);
    };
  });
}

/** A legacy AppView acknowledgement does not prove that this browser's bytes reached the private Space. */
export async function browserDraftsToImport(viewerDid: string): Promise<string[]> {
  const [drafts, states] = await Promise.all([listArticleDrafts(viewerDid), listArticleDraftSyncStates(viewerDid)]);
  const receipts = new Map(states.map(state => [state.draftId, state]));
  const candidates = new Set(states.filter(state => state.pending || (state.recoveryDraft && !state.deleteRequested)).map(state => state.draftId));
  for (const draft of drafts) {
    const state = receipts.get(draft.id);
    if (!state?.deleted && (!state?.verifiedSpaceRevision || state.verifiedSpaceRevision !== state.serverRevision || draft.revision !== state.ackedLocalRevision)) {
      candidates.add(draft.id);
    }
  }
  return [...candidates];
}
