import { resumeReadStateMutations, stopReadStateMutations } from "./readStateMutationQueue";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { IndexedDBReadStateOutbox, ReadStateError, V2ReadStateOutbox, browserReadStateLock, migrateReadState,
  MANIFEST_COLLECTION, collectReadStateGarbage, recordCID, validateManifest, validateV2Manifest, type Intent, type MigrationCheckpointStore, type OutboxState, type OutboxStore, type ReadStateStatus } from "@thesocialwire/read-state";
import { IndexedDBReadStateGarbageCollectionStore, OAuthReadStateGarbageCollection, pdsReadStateGarbageCollectionEnabled } from "./pdsReadStateGarbageCollection";
import { OAuthReadStateRepository } from "./pdsReadStateRepository";
import { PDSReadStateGateway } from "./pdsReadStateGateway";
import type { GatewayMarkAllReadScope } from "./publicationProjectionClient";
import { invalidateUnreadCountRequests } from "./appViewUnreadCountRequests";

import { PDS_READ_STATE_SYNC_EVENT, pdsReadStateEnabled } from "./pdsReadStateRuntime";

export { PDS_READ_HISTORY_NOTICE, PDS_READ_STATE_SYNC_EVENT, pdsReadStateEnabled } from "./pdsReadStateRuntime";
const runtimes = new WeakMap<OAuthSession, PDSReadStateSync>();

export class PDSReadStateSync {
  private active = true;
  private intentGeneration = 0;
  private intentTail: Promise<void> = Promise.resolve();
  private cleanupAttemptedAt = 0;
  private consumers = 0;
  localError?: string;
  private readonly store = new IndexedDBReadStateOutbox();
  private readonly repository: OAuthReadStateRepository;
  readonly gateway: PDSReadStateGateway;
  private readonly outbox: V2ReadStateOutbox;
  private readonly migrationStore: MigrationCheckpointStore;
  private statusValue?: ReadStateStatus;
  private timer?: ReturnType<typeof setInterval>;
  constructor(private readonly oauth: OAuthSession) {
    const assertCurrent = () => { if (!this.active) throw new ReadStateError("reauthorize"); };
    this.repository = new OAuthReadStateRepository(oauth, assertCurrent);
    this.gateway = new PDSReadStateGateway(oauth, assertCurrent);
    this.outbox = this.makeOutbox(this.store);
    this.migrationStore = {
      read: async viewer => (await this.store.read(viewer)).migration ?? null,
      write: async (viewer, checkpoint) => { await this.store.update(viewer, state => ({ ...state, migration: checkpoint ?? undefined })); },
    };
  }
  private makeOutbox(store: OutboxStore): V2ReadStateOutbox {
    return new V2ReadStateOutbox(store, this.repository, async reference => {
      const status = await this.confirm(reference);
      if (status.authority !== "pds" || status.migrationState !== "verified") throw new ReadStateError("incomplete_generation");
      this.statusValue = status;
      await this.rememberAuthority(status);
    }, browserReadStateLock);
  }
  private async confirm(reference: Parameters<PDSReadStateGateway["confirm"]>[0]): Promise<ReadStateStatus> {
    invalidateUnreadCountRequests(this.oauth);
    try { return await this.gateway.confirm(reference); }
    finally { invalidateUnreadCountRequests(this.oauth); }
  }
  private queueIntent<T>(operation: (assertCurrent: () => void) => Promise<T>): Promise<T> {
    const generation = this.intentGeneration;
    const assertCurrent = () => {
      if (!this.active || generation !== this.intentGeneration) throw new ReadStateError("reauthorize");
    };
    try { assertCurrent(); } catch (error) { return Promise.reject(error); }
    const result = this.intentTail.then(() => { assertCurrent(); return operation(assertCurrent); });
    // A failed preparation must release subsequent actions. This queue orders
    // local intent creation only; the outbox owns its existing cross-tab lock.
    this.intentTail = result.then(() => {}, () => {});
    return result;
  }
  retain(): () => void {
    this.active = true; resumeReadStateMutations(this.oauth); this.consumers++;
    return () => { if (--this.consumers === 0) this.stop(); };
  }
  stop() { stopReadStateMutations(this.oauth); this.active = false; this.intentGeneration++; this.intentTail = Promise.resolve(); if (this.timer) clearInterval(this.timer); this.timer = undefined; }
  private async rememberAuthority(status: ReadStateStatus): Promise<void> {
    if (status.authority === "pds" && status.migrationState === "verified")
      await this.store.update(this.oauth.did, state => ({ ...state, verifiedAuthority: status }));
  }
  async status(force = false): Promise<ReadStateStatus> {
    if (!this.statusValue && !force) this.statusValue = (await this.store.read(this.oauth.did)).verifiedAuthority;
    // Once verified, authority is monotonic. Keep the server receipt for offline enqueue;
    // bootstrap rechecks the server. This local receipt never grants server authority.
    if (this.statusValue?.authority === "pds" && !force) return this.statusValue;
    this.statusValue = await this.gateway.status();
    await this.rememberAuthority(this.statusValue);
    return this.statusValue;
  }
  snapshot(): Promise<OutboxState> { return this.outbox.snapshot(); }
  async bootstrap(): Promise<void> {
    if (!this.timer) this.timer = setInterval(() => { void this.flush().catch(() => {}); }, 1000);
    const status = await this.status(true);
    if (status.authority === "pds") {
      const current = await this.repository.getRecord(MANIFEST_COLLECTION, "self");
      if (!current) throw new ReadStateError("incomplete_generation");
      if ((current.value as { version?: number }).version === 2) validateV2Manifest(current.value, this.oauth.did);
      else validateManifest(current.value, this.oauth.did);
      if (current.cid !== await recordCID(current.value)) throw new ReadStateError("invalid_cid");
      if (current.cid !== status.manifestCid) this.statusValue = await this.confirm(current);
      this.changed("confirmed");
    }
    await this.flush();
  }
  async flush(): Promise<void> {
    if (!this.active || this.statusValue?.authority !== "pds" || (typeof navigator !== "undefined" && !navigator.onLine)) return;
    const exported = await this.outbox.flushOnce();
    const pending = await this.outbox.snapshot();
    if (exported || pending.lastError) this.changed(exported ? "confirmed" : "error");
    if (pdsReadStateGarbageCollectionEnabled() && Date.now() - this.cleanupAttemptedAt >= 3_600_000
      && Date.now() - (pending.garbageCollection?.observedAt ?? 0) >= 3_600_000) {
      this.cleanupAttemptedAt = Date.now();
      // Cleanup has its own gate and retry cadence; a denied delete scope never blocks reading or normal writes.
      void this.collectGarbage().catch(async error => {
        await this.store.update(this.oauth.did, state => ({ ...state, garbageCollection: {
          ...(state.garbageCollection ?? { viewerDid: this.oauth.did, candidates: [] }),
          lastError: error instanceof ReadStateError ? error.code : "unavailable",
        } })).catch(() => {});
        this.changed("error");
      });
    }
  }
  async collectGarbage(): Promise<void> {
    if (!pdsReadStateGarbageCollectionEnabled() || !this.active || (await this.status()).authority !== "pds") return;
    await browserReadStateLock(this.oauth.did, async () => {
      const [{ readStateProofSession }, { getOAuthClient }] = await Promise.all([import("./pdsReadStateProof"), import("./auth")]);
      const proof = await readStateProofSession(this.oauth.did, async () => {
        const identity = await (await getOAuthClient()).identityResolver.resolve(this.oauth.did, { noCache: true, signal: AbortSignal.timeout(20_000) });
        const keys = identity.didDoc.verificationMethod?.filter(key =>
          (key.id === `${this.oauth.did}#atproto` || key.id === "#atproto") && key.controller === this.oauth.did) ?? [];
        if (identity.did !== this.oauth.did || keys.length !== 1 || keys[0].type !== "Multikey" || !keys[0].publicKeyMultibase?.startsWith("z"))
          throw new ReadStateError("invalid_reference");
        return `did:key:${keys[0].publicKeyMultibase}`;
      });
      const repository = new OAuthReadStateGarbageCollection(this.oauth, () => {
        if (!this.active) throw new ReadStateError("reauthorize");
      }, proof.verify, proof.assertSigningKeyCurrent);
      const pending = await this.outbox.snapshot();
      await collectReadStateGarbage(repository, new IndexedDBReadStateGarbageCollectionStore(this.store), async reference => {
        const status = await this.confirm(reference);
        if (status.projectionReady === false) throw new ReadStateError("projection_not_ready");
        if (status.authority !== "pds" || status.migrationState !== "verified") throw new ReadStateError("incomplete_generation");
        this.statusValue = status; await this.rememberAuthority(status);
      }, { enabled: true, now: Date.now(), protectedUploads: pending.publication?.uploaded });
    });
  }
  async migrate(): Promise<ReadStateStatus> {
    // Uses the same cross-tab/account lock as normal writes; a partial migration never grants authority.
    const status = await browserReadStateLock(this.oauth.did, () => migrateReadState(this.repository, this.gateway, this.migrationStore));
    this.statusValue = status; await this.rememberAuthority(status); this.changed(); return status;
  }
  enqueue(intent: Intent, previewSubjectUris?: string[]): Promise<void> {
    return this.queueIntent(assertCurrent => this.enqueueCurrent(intent, previewSubjectUris, assertCurrent));
  }
  private async enqueueCurrent(intent: Intent, previewSubjectUris: string[] | undefined, assertCurrent: () => void): Promise<void> {
    try {
      assertCurrent();
      if ((await this.status()).authority !== "pds") throw new ReadStateError("incomplete_generation");
      assertCurrent();
      // Guard the actual IndexedDB update as well as network continuations. A
      // stopped generation cannot publish an old intent after retain() restarts.
      const store: OutboxStore = {
        read: async viewer => { assertCurrent(); const state = await this.store.read(viewer); assertCurrent(); return state; },
        update: (viewer, update) => this.store.update(viewer, state => { assertCurrent(); return update(state); }),
      };
      await this.makeOutbox(store).enqueue(intent, previewSubjectUris);
      assertCurrent();
      this.localError = undefined; this.changed("queued");
    } catch (error) {
      // Session cancellation must not paint an old error onto the next session.
      try { assertCurrent(); } catch { throw error; }
      this.localError = "Changes could not be saved on this device. Try again before closing this page.";
      this.changed("error"); throw error;
    }
  }
  exact(subjectUris: string[], state: "read" | "unread", actedAt = new Date().toISOString()): Promise<void> {
    return this.enqueue({ actionId: crypto.randomUUID(), state, actedAt, selection: "exact", subjectUris: [...new Set(subjectUris)] });
  }
  bulk(scope: GatewayMarkAllReadScope, calendar?: { before: string; timeZone: string; referenceDate: string }, previewSubjectUris?: string[]) {
    return this.queueIntent(async assertCurrent => {
      const prepared = await this.gateway.prepare(scope, calendar, previewSubjectUris);
      assertCurrent();
      if ((prepared.selection === "exact" ? prepared.subjectUris.length : prepared.boundaries.length) > 0) {
        const common = { actionId: crypto.randomUUID(), state: "read" as const, actedAt: prepared.actedAt };
        await this.enqueueCurrent(prepared.selection === "exact"
          ? { ...common, selection: "exact", subjectUris: prepared.subjectUris, ...(prepared.calendar ? { calendar: prepared.calendar } : {}) }
          : { ...common, selection: "boundaries", boundaries: prepared.boundaries },
          prepared.selection === "boundaries" ? prepared.previewSubjectUris : undefined, assertCurrent);
      }
      return prepared;
    });
  }
  private changed(kind: "queued" | "confirmed" | "error" = "confirmed") {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(PDS_READ_STATE_SYNC_EVENT, { detail: { viewerDid: this.oauth.did, kind } }));
  }
}
export function pdsReadStateSync(oauth: OAuthSession): PDSReadStateSync {
  let runtime = runtimes.get(oauth);
  if (!runtime) { runtime = new PDSReadStateSync(oauth); runtimes.set(oauth, runtime); }
  return runtime;
}
/** A migrated account fails closed if status is unavailable: never silently fall back to legacy writes. */
export async function usesPDSReadState(oauth: OAuthSession, force = false): Promise<boolean> {
  return pdsReadStateEnabled() && (await pdsReadStateSync(oauth).status(force)).authority === "pds";
}
