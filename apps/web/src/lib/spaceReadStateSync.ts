import type { OAuthSession } from "@atproto/oauth-client-browser";
import { appendSpaceReadStateIntent, browserReadStateLock, loadGeneration, loadV2Generation,
  loadSpaceReadStateJournal, migrationIntents, retryStaleReadStateExport, publishSpaceReadStateBaseline, recordCID, validateIntent,
  validateManifest, validateV2Manifest, initialDeviceReceipt, verifyDeviceAcknowledgement, originalIntentHash, packIntent,
  SPACE_JOURNAL_SHARD_COLLECTION, validateSpaceJournalShard, verifySpaceJournalRecord,
  MANIFEST_COLLECTION, CHUNK_COLLECTION, ReadStateError, PDSRequestError, retryDelay,
  type Intent, type OutboxState, type OutboxStore, type ReadStateRepository, type ReadStateStatus,
  type RepositoryRecord, type SpaceReadStateRepository, type SpaceJournalBaseline, type LoadedV2Generation,
  type LoadedGeneration, type OutboxEntry } from "@samclemente/social-wire-read-state";
import { personalSpaceClient } from "./personalSpaceClient";
import { readStateFailureCode } from "./pdsReadStateMessages";
import { spaceFrozenManifest, spaceLegacyRecord } from "./spaceReadStateLegacyArchive";
import type { PDSReadStateGateway } from "./pdsReadStateGateway";

export type SpaceReadStatePhase = "checking" | "reading" | "migrating" | "confirming";

type FrozenManifest = { generation: string; lastSequence: number; $type: typeof MANIFEST_COLLECTION; version: 3; spaceUri: string; source: RepositoryRecord };
type FrozenGeneration = LoadedGeneration | LoadedV2Generation;

function frozenSource(record: RepositoryRecord, viewer: string, spaceUri: string): Promise<RepositoryRecord> {
  return (async () => {
    const marker = record.value as Partial<FrozenManifest>;
    if (record.uri !== `at://${viewer}/${MANIFEST_COLLECTION}/self` || record.cid !== await recordCID(record.value)
      || marker.$type !== MANIFEST_COLLECTION || marker.version !== 3 || marker.spaceUri !== spaceUri || !marker.source
      || marker.source.uri !== record.uri || marker.source.cid !== await recordCID(marker.source.value)) throw new ReadStateError("invalid_reference");
    const value = marker.source.value as { version?: number };
    if (value.version === 2) validateV2Manifest(value, viewer); else validateManifest(value, viewer);
    return marker.source;
  })();
}

// The export revision can advance when sidebar data changes. Reuse the original
// action IDs for a partial upload, but always rebuild from the current fenced
// export. Publishing still requires an exact CID match before reusing any shard.
async function exportActionPrefix(repository: SpaceReadStateRepository, revision: number): Promise<string> {
  const shard = await repository.getRecord(SPACE_JOURNAL_SHARD_COLLECTION, "baseline-0");
  if (shard) {
    await verifySpaceJournalRecord(shard, repository, SPACE_JOURNAL_SHARD_COLLECTION, "baseline-0");
    validateSpaceJournalShard(shard.value, repository);
    if (shard.value.kind === "baseline" && shard.value.ownerKey === "baseline" && shard.value.index === 0) {
      const prior = /^(space-[0-9]+)-0$/.exec(shard.value.operations[0].actionId);
      if (prior) return prior[1];
    }
  }
  return `space-${revision}`;
}

/** Public CAS freezes the exact source before any immutable baseline shard is written. */
export async function freezePublicReadState(oauth: OAuthSession, repository: ReadStateRepository, spaceUri: string): Promise<RepositoryRecord> {
  const uri = `at://${oauth.did}/${MANIFEST_COLLECTION}/self`;
  if (repository.viewerDid !== oauth.did) throw new ReadStateError("invalid_reference");
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await repository.getRecord(MANIFEST_COLLECTION, "self");
    if (!current || current.uri !== uri || current.cid !== await recordCID(current.value)) throw new ReadStateError("invalid_cid");
    const candidate = current.value as Partial<FrozenManifest>;
    if (candidate.version === 3) return frozenSource(current, oauth.did, spaceUri);
    if (candidate.version === 2) validateV2Manifest(current.value, oauth.did); else validateManifest(current.value, oauth.did);
    const value: FrozenManifest = { $type: MANIFEST_COLLECTION, version: 3, generation: "space-migration", lastSequence: candidate.lastSequence!, spaceUri, source: current };
    try {
      const response = await oauth.fetchHandler("/xrpc/com.atproto.repo.putRecord", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repo: oauth.did, collection: MANIFEST_COLLECTION, rkey: "self", swapRecord: current.cid, record: value }), signal: AbortSignal.timeout(20_000) });
      if (!response.ok) {
        if ([401, 403].includes(response.status)) throw new ReadStateError("reauthorize");
        const failure = await response.json().catch(() => null) as { error?: string } | null;
        if (response.status === 409 || failure?.error === "InvalidSwap") continue;
        throw new PDSRequestError(response.status, response.headers.get("retry-after") ?? undefined, response.headers.get("ratelimit-reset") ?? undefined);
      }
    } catch (error) {
      // Network failure may follow a successful CAS. Recover only a CID-verified marker.
      const recovered = await repository.getRecord(MANIFEST_COLLECTION, "self").catch(() => null);
      if ((recovered?.value as Partial<FrozenManifest> | undefined)?.version === 3) return frozenSource(recovered!, oauth.did, spaceUri);
      throw error;
    }
    const frozen = await repository.getRecord(MANIFEST_COLLECTION, "self");
    if (!frozen || frozen.cid !== await recordCID(value)) throw new ReadStateError("conflict");
    return frozenSource(frozen, oauth.did, spaceUri);
  }
  throw new ReadStateError("conflict");
}

export const hasSpaceReadState = (state: OutboxState): boolean => Boolean(state.spaceMigration || state.verifiedAuthority?.storage === "space");

export class SpaceReadStateSync {
  private repository?: SpaceReadStateRepository;
  private initialized = false;
  private flushing = false;
  constructor(private readonly oauth: OAuthSession, private readonly legacy: ReadStateRepository,
    private readonly gateway: PDSReadStateGateway, private readonly store: OutboxStore, private readonly assertCurrent: () => void) {}

  private async repo(): Promise<SpaceReadStateRepository> {
    if (this.repository) return this.repository;
    const client = personalSpaceClient(this.oauth), spaceUri = await client.ensure();
    this.assertCurrent();
    if (!spaceUri) throw new ReadStateError("unavailable");
    return this.repository = { viewerDid: this.oauth.did, spaceUri,
      getRecord: async (...args) => { this.assertCurrent(); const result = await client.getRecord(...args); this.assertCurrent(); return result; },
      listRecords: async (...args) => { this.assertCurrent(); const result = await client.listRecords(...args); this.assertCurrent(); return result; },
      createRecord: async (...args) => { this.assertCurrent(); const result = await client.createRecord(...args); this.assertCurrent(); return result; } };
  }

  private async generation(spaceUri: string, baseline?: SpaceJournalBaseline): Promise<FrozenGeneration> {
    const client = personalSpaceClient(this.oauth);
    let source: RepositoryRecord | undefined;
    if (baseline?.sources.length === 1) {
      const archived = await spaceFrozenManifest(client, this.oauth.did, spaceUri, baseline.sources[0]);
      if (archived) source = (archived.value as { version?: number }).version === 3
        ? await frozenSource(archived, this.oauth.did, spaceUri) : archived;
    }
    source ??= await freezePublicReadState(this.oauth, this.legacy, spaceUri);
    if (baseline?.sources.length && (source.uri !== baseline.sources[0].uri || source.cid !== baseline.sources[0].cid)) throw new ReadStateError("conflict");
    const repository: ReadStateRepository = { viewerDid: this.legacy.viewerDid,
      getRecord: async (collection, key, cid) => {
        if (collection === MANIFEST_COLLECTION && key === "self") return source!;
        if (cid) {
          const archived = await spaceLegacyRecord(client, this.oauth.did, { uri: `at://${this.oauth.did}/${collection}/${key}`, cid });
          if (archived) return archived;
        }
        return this.legacy.getRecord(collection, key, cid);
      },
      putRecord: async () => { throw new ReadStateError("conflict"); } };
    return (source.value as { version?: number }).version === 2 ? loadV2Generation(repository, source) : loadGeneration(repository);
  }

  /** Only authenticated frozen receipts can discard uncertain public publications. */
  private async convertPending(maxLamport: number, generation?: FrozenGeneration): Promise<void> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const snapshot = await this.store.read(this.oauth.did);
      const old = snapshot.entries.filter(entry => entry.spaceLegacy || !entry.journalOrder);
      const signature = JSON.stringify(old);
      const acknowledged = new Set<string>();
      if (generation && old.length) {
        const hashes = await Promise.all(old.map(entry => originalIntentHash(packIntent(entry.intent, 1).flat())));
        if ("devices" in generation && snapshot.device) {
          const device = snapshot.device;
          if (old.some((entry, index) => entry.deviceCounter !== device.acknowledgedCounter + index + 1 || entry.intentHash !== hashes[index])) throw new ReadStateError("conflicting_sequence");
          const remote = generation.devices.find(item => item.deviceId === device.deviceId) ?? await initialDeviceReceipt(this.oauth.did, device.deviceId);
          const count = await verifyDeviceAcknowledgement({ deviceId: device.deviceId, committedCounter: device.acknowledgedCounter, prefixHash: device.acknowledgedPrefixHash }, remote, hashes);
          old.slice(0, count).forEach(entry => acknowledged.add(entry.intent.actionId));
        } else {
          for (const [index, entry] of old.entries()) {
            const receipt = "legacyReceipts" in generation ? generation.legacyReceipts.find(item => item.actionId === entry.intent.actionId) : undefined;
            const parts = generation.projection.operations.filter(operation => operation.actionId === entry.intent.actionId);
            const committedHash = receipt?.originalIntentHash ?? (parts.length ? await originalIntentHash(parts) : undefined);
            if (committedHash && committedHash !== hashes[index]) throw new ReadStateError("conflicting_sequence");
            if (committedHash) acknowledged.add(entry.intent.actionId);
          }
        }
      }
      let retry = false;
      await this.store.update(this.oauth.did, state => {
        this.assertCurrent();
        if (JSON.stringify(state.entries.filter(entry => entry.spaceLegacy || !entry.journalOrder)) !== signature) { retry = true; return state; }
        let device = state.journalDevice ?? { deviceId: crypto.randomUUID(), counter: 0, lamport: maxLamport };
        device = { ...device, lamport: Math.max(device.lamport, maxLamport) };
        // New Space intents may arrive while migration uploads. Allocate all
        // remaining legacy entries before them, preserving the original FIFO.
        const entries: OutboxEntry[] = [];
        for (const entry of state.entries) {
          if (acknowledged.has(entry.intent.actionId)) continue;
          if (entry.journalOrder) {
            const pending = { ...entry };
            delete pending.committed; delete pending.deviceCounter; delete pending.intentHash; delete pending.spaceLegacy;
            entries.push(pending); continue;
          }
          device = { ...device, counter: device.counter + 1, lamport: device.lamport + 1 };
          if (!Number.isSafeInteger(device.counter) || !Number.isSafeInteger(device.lamport)) throw new ReadStateError("size_limit");
          const pending = { ...entry };
          delete pending.committed; delete pending.deviceCounter; delete pending.intentHash; delete pending.spaceLegacy;
          entries.push({ ...pending, journalOrder: { ...device }, attempts: 0, retryAt: 0 });
        }
        return { ...state, entries, journalDevice: device, device: undefined, publication: undefined };
      });
      if (!retry) return;
    }
    throw new ReadStateError("outbox_unavailable");
  }

  async validate(onConfirm: () => void): Promise<ReadStateStatus> {
    const repository = await this.repo();
    const journal = await loadSpaceReadStateJournal(repository);
    if (!journal.baseline) throw new ReadStateError("incomplete_generation");
    onConfirm();
    const confirmed = await this.gateway.confirmSpace(await personalSpaceClient(this.oauth).getDelegationToken());
    this.assertCurrent();
    if (confirmed.storage !== "space" || confirmed.spaceUri !== repository.spaceUri || confirmed.manifestCid !== journal.digest)
      throw new ReadStateError("conflict");
    return confirmed;
  }

  async bootstrap(status: ReadStateStatus, progress?: (phase: SpaceReadStatePhase) => void): Promise<ReadStateStatus> {
    return browserReadStateLock(this.oauth.did, () => retryStaleReadStateExport(async () => {
      progress?.("reading");
      const repository = await this.repo();
      let loaded = await loadSpaceReadStateJournal(repository);
      await this.store.update(this.oauth.did, state => {
        this.assertCurrent();
        if (state.spaceMigration && state.spaceMigration.spaceUri !== repository.spaceUri) throw new ReadStateError("invalid_reference");
        const device = state.journalDevice ?? { deviceId: crypto.randomUUID(), counter: 0, lamport: 0 };
        let allocation = { ...device, lamport: Math.max(device.lamport, loaded.maxLamport) };
        const entries = state.entries.map(entry => {
          if (entry.journalOrder) return entry;
          allocation = { ...allocation, counter: allocation.counter + 1, lamport: allocation.lamport + 1 };
          if (!Number.isSafeInteger(allocation.counter) || !Number.isSafeInteger(allocation.lamport)) throw new ReadStateError("size_limit");
          return { ...entry, spaceLegacy: true as const, journalOrder: { ...allocation } };
        });
        return { ...state, entries, spaceMigration: { ...state.spaceMigration, spaceUri: repository.spaceUri, cleanupPending: state.spaceMigration?.cleanupPending ?? true }, journalDevice: allocation };
      });
      // Status can change while capability discovery or another tab completes migration.
      const fresh = await this.gateway.status(); this.assertCurrent();
      const verifiedSpace = status.storage === "space" ? status : (await this.store.read(this.oauth.did)).verifiedAuthority;
      // A restored AppView can lag behind the authenticated PDS journal.
      status = fresh.storage !== "space" && verifiedSpace?.storage === "space" ? verifiedSpace : fresh;
      if (!loaded.baseline) progress?.("migrating");
      // Begin fences a new legacy export. An existing verified journal can go directly to server-side parity verification.
      if (!loaded.baseline && status.authority === "appview") status = await this.gateway.beginSpace(await personalSpaceClient(this.oauth).getDelegationToken());
      if (status.storage === "space" && !loaded.baseline) {
        // Another device can finish migration between our journal scan and the status/begin request.
        loaded = await loadSpaceReadStateJournal(repository);
        if (!loaded.baseline) throw new ReadStateError("incomplete_generation");
      }
      let generation: FrozenGeneration | undefined;
      // On resume, the verified baseline identifies the frozen source even if
      // AppView still reports legacy authority. Reconcile its device receipts
      // before converting any pending actions from that source.
      const needsFrozenGeneration = loaded.baseline
        ? loaded.baseline.sources.length > 0 && (await this.store.read(this.oauth.did)).entries.some(entry => entry.spaceLegacy || !entry.journalOrder)
        : status.authority === "pds";
      if (needsFrozenGeneration) generation = await this.generation(repository.spaceUri, loaded.baseline ?? undefined);
      if (!loaded.baseline) {
        let baseline: SpaceJournalBaseline;
        if (generation) baseline = { operations: [...generation.projection.operations], lastSequence: generation.projection.lastSequence, sources: [{ uri: generation.record!.uri, cid: generation.record!.cid }] };
        else {
          const rows: Parameters<typeof migrationIntents>[0]["rows"] = [], cursors = new Set<string>();
          let cursor: string | undefined, pages = 0;
          do {
            if (++pages > 4096) throw new ReadStateError("size_limit");
            const page = await this.gateway.exportPage(cursor, status.legacyRevision);
            this.assertCurrent();
            if (page.legacyRevision !== status.legacyRevision) throw new ReadStateError("stale_migration_export");
            if (rows.length + page.rows.length > 100_000) throw new ReadStateError("size_limit");
            rows.push(...page.rows); cursor = page.cursor;
            if (cursor && (typeof cursor !== "string" || cursor.length > 4096 || cursors.has(cursor))) throw new ReadStateError("invalid_reference");
            if (cursor) cursors.add(cursor);
          } while (cursor);
          const intents = migrationIntents({ id: await exportActionPrefix(repository, status.legacyRevision), viewerDid: this.oauth.did, expectedManifestCid: null, rows, exportComplete: true });
          baseline = { operations: intents.flatMap((intent, index) => packIntent(intent, index + 1).flat()), lastSequence: intents.length, sources: [] };
        }
        this.assertCurrent();
        await publishSpaceReadStateBaseline(repository, baseline, { beforeWrite: async () => { this.assertCurrent(); } });
        loaded = await loadSpaceReadStateJournal(repository);
      }
      if (!loaded.baseline) throw new ReadStateError("incomplete_generation");
      await this.convertPending(loaded.maxLamport, generation);
      const alreadyConfirmed = status.authority === "pds" && status.storage === "space"
        && status.migrationState === "verified" && status.projectionReady === true
        && status.spaceUri === repository.spaceUri && status.manifestCid === loaded.digest;
      let confirmed: ReadStateStatus;
      if (alreadyConfirmed) {
        confirmed = status;
      } else {
        progress?.("confirming");
        confirmed = await this.gateway.confirmSpace(await personalSpaceClient(this.oauth).getDelegationToken());
        this.assertCurrent();
      }
      if (confirmed.authority !== "pds" || confirmed.storage !== "space" || confirmed.migrationState !== "verified") throw new ReadStateError("incomplete_generation");
      await this.store.update(this.oauth.did, state => ({ ...state, lastError: state.entries.length ? state.lastError : undefined,
        verifiedAuthority: confirmed, spaceMigration: { ...state.spaceMigration, spaceUri: repository.spaceUri, journalVerified: true } }));
      this.initialized = true;
      try {
        await this.cleanupPublicHistory();
      } catch {
        // Activation succeeded. Keep cleanupPending for the next bootstrap; the
        // settings page already identifies the public records awaiting cleanup.
        this.assertCurrent();
      }
      return confirmed;
    }));
  }

  private async cleanupPublicHistory(): Promise<void> {
    const state = await this.store.read(this.oauth.did);
    if (!state.spaceMigration?.cleanupPending) return;
    const client = personalSpaceClient(this.oauth);
    // Archive the complete frozen legacy chain privately before retiring the
    // public fence. A denied delete remains visible and retryable after activation.
    if (!client.accountMigrationComplete) {
      for (const collection of [CHUNK_COLLECTION, MANIFEST_COLLECTION]) {
        if (!await client.migrateCollection(collection)) throw new ReadStateError("unavailable");
        this.assertCurrent();
        if (client.pendingCleanupCollections.has(collection)) return;
      }
    }
    await this.store.update(this.oauth.did, current => ({ ...current,
      spaceMigration: { ...current.spaceMigration!, cleanupPending: false } }));
  }

  async enqueue(intent: Intent, previewSubjectUris?: string[], assertEnqueueCurrent: () => void = this.assertCurrent): Promise<void> {
    validateIntent(intent); this.assertCurrent(); assertEnqueueCurrent();
    if (previewSubjectUris && (intent.selection !== "boundaries" || previewSubjectUris.length > 1000
      || previewSubjectUris.some(uri => typeof uri !== "string" || !uri || new TextEncoder().encode(uri).length > 2048))) throw new ReadStateError("invalid_record");
    const hash = await originalIntentHash(packIntent(intent, 1).flat());
    await this.store.update(this.oauth.did, state => {
      this.assertCurrent(); assertEnqueueCurrent();
      const existing = state.entries.find(entry => entry.intent.actionId === intent.actionId);
      if (existing) {
        if (JSON.stringify(existing.intent) !== JSON.stringify(intent)) throw new ReadStateError("conflicting_sequence");
        return state;
      }
      const device = state.journalDevice ?? { deviceId: crypto.randomUUID(), counter: 0, lamport: 0 };
      const order = { deviceId: device.deviceId, counter: device.counter + 1, lamport: device.lamport + 1 };
      if (!Number.isSafeInteger(order.counter) || !Number.isSafeInteger(order.lamport)) throw new ReadStateError("size_limit");
      return { ...state, journalDevice: order, entries: [...state.entries, { intent, intentHash: hash, journalOrder: order, attempts: 0, retryAt: 0,
        ...(previewSubjectUris ? { previewSubjectUris: [...new Set(previewSubjectUris)] } : {}) }] };
    });
  }

  async flush(invalidateUnreadCounts?: () => void): Promise<ReadStateStatus | undefined> {
    if (!this.initialized || this.flushing) return undefined;
    this.flushing = true;
    try { return await browserReadStateLock(this.oauth.did, async () => {
      const repository = await this.repo(), current = await this.store.read(this.oauth.did), entry = current.entries[0];
      if (!entry || entry.retryAt > Date.now()) return undefined;
      try {
        if (!entry.journalOrder) throw new ReadStateError("conflict");
        let maxLamport = entry.journalOrder.lamport;
        await appendSpaceReadStateIntent(repository, { intent: entry.intent, order: entry.journalOrder }, {
          beforeWrite: async () => { this.assertCurrent(); },
          onVerifiedClock: value => { maxLamport = Math.max(maxLamport, value); },
        });
        const token = await personalSpaceClient(this.oauth).getDelegationToken();
        invalidateUnreadCounts?.();
        let confirmed: ReadStateStatus;
        try { confirmed = await this.gateway.confirmSpace(token); }
        finally { invalidateUnreadCounts?.(); }
        this.assertCurrent();
        if (confirmed.authority !== "pds" || confirmed.storage !== "space") throw new ReadStateError("incomplete_generation");
        await this.store.update(this.oauth.did, state => ({ ...state, lastError: undefined, verifiedAuthority: confirmed,
          entries: state.entries.filter(item => item.intent.actionId !== entry.intent.actionId),
          journalDevice: state.journalDevice ? { ...state.journalDevice, lamport: Math.max(state.journalDevice.lamport, maxLamport) } : state.journalDevice }));
        return confirmed;
      } catch (error) {
        this.assertCurrent();
        const reason = readStateFailureCode(error);
        await this.store.update(this.oauth.did, state => ({ ...state, lastError: reason,
          entries: state.entries.map(item => item.intent.actionId === entry.intent.actionId ? { ...item, attempts: item.attempts + 1,
            retryAt: Date.now() + (reason === "reauthorize" ? 60_000 : retryDelay(error, item.attempts + 1, Date.now(), Math.random())) } : item) }));
        throw error;
      }
    }); } finally { this.flushing = false; }
  }
}
