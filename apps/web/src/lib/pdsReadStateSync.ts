import { readStateFailureCode } from "./pdsReadStateMessages";
import { SpaceReadStateSync, hasSpaceReadState, type SpaceReadStatePhase } from "./spaceReadStateSync";
import { personalSpaceClient } from "./personalSpaceClient";
import { resumeReadStateMutations, stopReadStateMutations } from "./readStateMutationQueue";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { IndexedDBReadStateOutbox, ReadStateError, V2ReadStateOutbox, browserReadStateLock, migrateReadState, retryStaleReadStateExport,
  MANIFEST_COLLECTION, loadGeneration, loadV2Generation, collectReadStateGarbage, recordCID, validateManifest, validateV2Manifest, type Intent, type MigrationCheckpointStore, type OutboxState, type OutboxStore, type ReadStateStatus } from "@samclemente/social-wire-read-state";
import { IndexedDBReadStateGarbageCollectionStore, OAuthReadStateGarbageCollection, pdsReadStateGarbageCollectionEnabled } from "./pdsReadStateGarbageCollection";
import { OAuthReadStateRepository } from "./pdsReadStateRepository";
import { PDSReadStateGateway } from "./pdsReadStateGateway";
import type { GatewayBulkSelectionScope } from "./publicationProjectionClient";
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
  private readonly space: SpaceReadStateSync;
  private readonly migrationStore: MigrationCheckpointStore;
  private statusValue?: ReadStateStatus;
  private timer?: ReturnType<typeof setInterval>;
  private bootstrapTask?: Promise<void>;
  private workspacePrepared = false;
  private workspaceTask?: Promise<void>;
  private bootstrapPhase: SpaceReadStatePhase = "checking";
  private readonly progressListeners = new Set<(phase: SpaceReadStatePhase) => void>();
  constructor(private readonly oauth: OAuthSession) {
    const assertCurrent = () => { if (!this.active) throw new ReadStateError("reauthorize"); };
    this.repository = new OAuthReadStateRepository(oauth, assertCurrent);
    this.gateway = new PDSReadStateGateway(oauth, assertCurrent);
    this.outbox = this.makeOutbox(this.store);
    this.space = new SpaceReadStateSync(oauth, this.repository, this.gateway, this.store, assertCurrent);
    this.migrationStore = {
      read: async viewer => (await this.store.read(viewer)).migration ?? null,
      write: async (viewer, checkpoint) => { await this.store.update(viewer, state => ({ ...state, migration: checkpoint ?? undefined })); },
    };
  }
  private makeOutbox(store: OutboxStore): V2ReadStateOutbox {
    const repository: OAuthReadStateRepository = Object.create(this.repository);
    repository.putRecord = async (...args) => {
      if (hasSpaceReadState(await this.store.read(this.oauth.did))) throw new ReadStateError("conflict");
      return this.repository.putRecord(...args);
    };
    return new V2ReadStateOutbox(store, repository, async reference => {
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
      await this.store.update(this.oauth.did, state => {
        if (state.verifiedAuthority?.storage === "space" && status.storage !== "space") throw new ReadStateError("conflict");
        return { ...state, verifiedAuthority: status };
      });
  }
  get lastKnownStatus(): ReadStateStatus | undefined { return this.statusValue; }
  async status(force = false): Promise<ReadStateStatus> {
    if (!this.statusValue) this.statusValue = (await this.store.read(this.oauth.did)).verifiedAuthority;
    // Once verified, authority is monotonic. Keep the server receipt for offline enqueue;
    // bootstrap rechecks the server. This local receipt never grants server authority.
    if (this.statusValue?.authority === "pds" && !force) return this.statusValue;
    return this.acceptStatus(await this.gateway.status());
  }
  private async acceptStatus(current: ReadStateStatus): Promise<ReadStateStatus> {
    if (current.storage !== "space") {
      const receipt = (await this.store.read(this.oauth.did)).verifiedAuthority;
      if (receipt?.storage === "space") return this.statusValue = receipt;
    }
    this.statusValue = current;
    await this.rememberAuthority(this.statusValue);
    return this.statusValue;
  }
  snapshot(): Promise<OutboxState> { return this.outbox.snapshot(); }
  private reportProgress = (phase: SpaceReadStatePhase) => {
    this.bootstrapPhase = phase;
    for (const listener of this.progressListeners) listener(phase);
  };
  private verifyBootstrap(status?: ReadStateStatus, supportsSpaces?: boolean): Promise<void> {
    if (!this.bootstrapTask) {
      if (!status) this.reportProgress("checking");
      this.bootstrapTask = this.bootstrapCurrent(status, supportsSpaces).finally(() => { this.bootstrapTask = undefined; });
    }
    return this.bootstrapTask;
  }
  /** Verify migration before mounting the workspace. Ordinary queued edits are flushed by the workspace. */
  async prepareWorkspace(onProgress: (phase: SpaceReadStatePhase) => void, supportsSpaces: boolean): Promise<void> {
    this.progressListeners.add(onProgress);
    try {
      if (this.workspaceTask) onProgress(this.bootstrapPhase);
      else this.workspaceTask = this.prepareWorkspaceCurrent(supportsSpaces).finally(() => { this.workspaceTask = undefined; });
      await this.workspaceTask;
    } finally {
      this.progressListeners.delete(onProgress);
    }
  }
  private async prepareWorkspaceCurrent(supportsSpaces: boolean): Promise<void> {
    this.workspacePrepared = false;
    this.reportProgress("checking");
    const { verifiedAuthority: receipt, spaceMigration } = await this.store.read(this.oauth.did);
    const fresh = await this.gateway.status();
    if (!this.active) throw new ReadStateError("reauthorize");
    const personalSpace = `at:space/${this.oauth.did}/app.thesocialwire.personal/self`;
    // Older clients only cleared cleanupPending after verifying the whole journal.
    const journalVerified = spaceMigration?.journalVerified || spaceMigration?.cleanupPending === false;
    if (journalVerified && spaceMigration?.spaceUri === personalSpace && receipt?.storage === "space" && receipt.authority === "pds" && receipt.migrationState === "verified"
      && receipt.spaceUri === personalSpace && fresh.storage === "space" && fresh.authority === "pds"
      && fresh.migrationState === "verified" && fresh.spaceUri === personalSpace) {
      // Ordinary projection reconciliation and pending edits belong to mounted
      // workspace sync. A changed journal digest does not require migrating again.
      this.statusValue = fresh;
      return;
    }
    const status = await this.acceptStatus(fresh);
    if (!supportsSpaces && !spaceMigration && status.storage !== "space") {
      // The server and PDS agree this account has no private migration. The
      // normal workspace bootstrap owns public manifest checks and repairs.
      return;
    }
    await this.verifyBootstrap(status, supportsSpaces);
    this.workspacePrepared = true;
  }
  async validateSync(progress: (phase: "checking" | "reading" | "confirming") => void) {
    progress("checking");
    return browserReadStateLock(this.oauth.did, () => this.validateSyncLocked(progress));
  }

  private async validateSyncLocked(progress: (phase: "checking" | "reading" | "confirming") => void) {
    const fresh = await this.gateway.status();
    const local = await this.snapshot();
    if (fresh.storage !== "space" && !hasSpaceReadState(local) && local.verifiedAuthority?.authority !== "pds" && fresh.authority === "appview") {
      this.statusValue = fresh;
      return { status: fresh, outbox: local };
    }
    progress("reading");
    let confirmed: ReadStateStatus;
    if (fresh.storage === "space" || hasSpaceReadState(local)) {
      confirmed = await this.space.validate(() => progress("confirming"));
    } else {
      const manifest = await this.repository.getRecord(MANIFEST_COLLECTION, "self");
      if (!manifest) throw new ReadStateError("incomplete_generation");
      const generation = (manifest.value as { version?: number }).version === 2
        ? await loadV2Generation(this.repository, manifest) : await loadGeneration(this.repository);
      if (!generation.record) throw new ReadStateError("incomplete_generation");
      progress("confirming");
      confirmed = await this.confirm(generation.record);
      if (confirmed.manifestCid !== generation.record.cid || confirmed.storage === "space") throw new ReadStateError("conflict");
    }
    if (confirmed.authority !== "pds" || confirmed.migrationState !== "verified") throw new ReadStateError("incomplete_generation");
    if (confirmed.projectionReady !== true) throw new ReadStateError("projection_not_ready");
    await this.acceptStatus(confirmed);
    const outbox = await this.snapshot();
    this.changed("confirmed");
    return { status: confirmed, outbox };
  }

  async bootstrap(): Promise<void> {
    if (this.workspaceTask) await this.workspaceTask;
    try {
      if (!this.workspacePrepared) await this.verifyBootstrap();
      this.workspacePrepared = false;
    } finally {
      if (this.active && this.statusValue?.storage === "space" && !this.timer)
        this.timer = setInterval(() => { void this.flush().catch(() => {}); }, 1000);
    }
    if (!this.active) return;
    if (!this.timer) this.timer = setInterval(() => { void this.flush().catch(() => {}); }, 1000);
    await this.flush();
  }
  private async bootstrapCurrent(status?: ReadStateStatus, supportsSpaces?: boolean): Promise<void> {
    const prior = this.statusValue;
    status ??= await this.status(true);
    if (hasSpaceReadState(await this.store.read(this.oauth.did)) || status.storage === "space" || (supportsSpaces ?? await personalSpaceClient(this.oauth).ensure())) {
      invalidateUnreadCountRequests(this.oauth);
      try { this.statusValue = await this.space.bootstrap(status, this.reportProgress); }
      catch (error) {
        const receipt = (await this.store.read(this.oauth.did)).verifiedAuthority;
        if (receipt?.storage === "space") this.statusValue = receipt;
        throw error;
      } finally { invalidateUnreadCountRequests(this.oauth); }
      await this.rememberAuthority(this.statusValue);
      const unchanged = prior?.storage === "space" && prior.projectionReady === true
        && this.statusValue.storage === "space" && this.statusValue.projectionReady === true
        && Boolean(prior.manifestCid) && prior.manifestCid === this.statusValue.manifestCid;
      this.changed(unchanged ? "synced" : "confirmed");
      return;
    }
    if (status.authority === "pds") {
      const current = await this.repository.getRecord(MANIFEST_COLLECTION, "self");
      if (!current) throw new ReadStateError("incomplete_generation");
      if ((current.value as { version?: number }).version === 2) validateV2Manifest(current.value, this.oauth.did);
      else validateManifest(current.value, this.oauth.did);
      if (current.cid !== await recordCID(current.value)) throw new ReadStateError("invalid_cid");
      if (current.cid !== status.manifestCid) this.statusValue = await this.confirm(current);
      this.changed("confirmed");
    }
  }
  async flush(): Promise<void> {
    if (this.bootstrapTask || this.workspaceTask) return;
    if (!this.active || this.statusValue?.authority !== "pds" || (typeof navigator !== "undefined" && !navigator.onLine)) return;
    if (hasSpaceReadState(await this.store.read(this.oauth.did)) && this.statusValue?.storage !== "space") {
      await this.bootstrap(); return;
    }
    if (this.statusValue?.storage === "space") {
      const confirmed = await this.space.flush(() => invalidateUnreadCountRequests(this.oauth)).catch(error => {
        this.changed("error");
        throw error;
      });
      if (confirmed) { this.statusValue = confirmed; this.changed("confirmed"); }
      return;
    }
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
          lastError: readStateFailureCode(error),
        } })).catch(() => {});
        this.changed("error");
      });
    }
  }
  async collectGarbage(): Promise<void> {
    if (!pdsReadStateGarbageCollectionEnabled() || !this.active || (await this.status()).authority !== "pds" || hasSpaceReadState(await this.store.read(this.oauth.did))) return;
    await browserReadStateLock(this.oauth.did, async () => {
      if (hasSpaceReadState(await this.store.read(this.oauth.did))) return;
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
    if (hasSpaceReadState(await this.store.read(this.oauth.did)) || await personalSpaceClient(this.oauth).ensure()) {
      await this.bootstrap(); return (await this.status());
    }
    const status = await browserReadStateLock(this.oauth.did, () => retryStaleReadStateExport(() => migrateReadState(this.repository, this.gateway, this.migrationStore)));
    this.statusValue = status; await this.rememberAuthority(status); this.changed(); return status;
  }
  enqueue(intent: Intent, previewSubjectUris?: string[]): Promise<void> {
    return this.queueIntent(assertCurrent => this.enqueueCurrent(intent, previewSubjectUris, assertCurrent));
  }
  private async enqueueCurrent(intent: Intent, previewSubjectUris: string[] | undefined, assertCurrent: () => void): Promise<void> {
    try {
      assertCurrent();
      const local = await this.store.read(this.oauth.did);
      if (!hasSpaceReadState(local) && (await this.status()).authority !== "pds") throw new ReadStateError("incomplete_generation");
      assertCurrent();
      // Guard the actual IndexedDB update as well as network continuations. A
      // stopped generation cannot publish an old intent after retain() restarts.
      const store: OutboxStore = {
        read: async viewer => { assertCurrent(); const state = await this.store.read(viewer); assertCurrent(); return state; },
        update: (viewer, update) => this.store.update(viewer, state => {
          assertCurrent();
          if (hasSpaceReadState(state)) throw new ReadStateError("conflict");
          return update(state);
        }),
      };
      if (this.statusValue?.storage === "space" || hasSpaceReadState(local)) await this.space.enqueue(intent, previewSubjectUris, assertCurrent);
      else try { await this.makeOutbox(store).enqueue(intent, previewSubjectUris); }
      catch (error) {
        assertCurrent();
        if (!hasSpaceReadState(await this.store.read(this.oauth.did))) throw error;
        await this.space.enqueue(intent, previewSubjectUris, assertCurrent);
      }
      assertCurrent();
      this.localError = undefined; this.changed("queued");
      queueMicrotask(() => { void this.flush().catch(() => {}); });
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
  bulk(scope: GatewayBulkSelectionScope, calendar?: { before: string; timeZone: string; referenceDate: string },
    previewSubjectUris?: string[], state: "read" | "unread" = "read") {
    return this.queueIntent(async assertCurrent => {
      let prepared;
      try {
        prepared = await this.gateway.prepare(scope, calendar, previewSubjectUris, state);
      } catch (error) {
        // A concurrent background flush can advance manifestCid mid-selection.
        if (error instanceof ReadStateError && error.code === "conflict") {
          assertCurrent();
          prepared = await this.gateway.prepare(scope, calendar, previewSubjectUris, state);
        } else {
          throw error;
        }
      }
      assertCurrent();
      if ((prepared.selection === "exact" ? prepared.subjectUris.length : prepared.boundaries.length) > 0) {
        const common = { actionId: crypto.randomUUID(), state, actedAt: prepared.actedAt };
        await this.enqueueCurrent(prepared.selection === "exact"
          ? { ...common, selection: "exact", subjectUris: prepared.subjectUris, ...(prepared.calendar ? { calendar: prepared.calendar } : {}) }
          : { ...common, selection: "boundaries", boundaries: prepared.boundaries },
          prepared.selection === "boundaries" ? prepared.previewSubjectUris : undefined, assertCurrent);
      }
      return prepared;
    });
  }
  private changed(kind: "queued" | "confirmed" | "synced" | "error" = "confirmed") {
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
  if (!pdsReadStateEnabled()) return false;
  const runtime = pdsReadStateSync(oauth);
  if (hasSpaceReadState(await runtime.snapshot())) return true;
  return (await runtime.status(force)).authority === "pds";
}
