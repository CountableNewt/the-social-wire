import { ReadStateError, type Reference } from "./types.ts";
import { jsonBytes } from "./validation.ts";
import { SPACE_JOURNAL_MAX_BYTES, SPACE_JOURNAL_MAX_RECORDS, planSpaceJournalAction,
  planSpaceJournalBaseline, type PlannedSpaceJournalRecord, type SpaceJournalPlan } from "./spaceJournalPacking.ts";
import { loadSpaceReadStateJournal } from "./spaceJournalLoader.ts";
import { verifySpaceJournalRecord } from "./spaceJournalValidation.ts";
import type { SpaceJournalAction, SpaceJournalBaseline, SpaceReadStateRepository } from "./spaceJournalTypes.ts";

async function createImmutable(repository: SpaceReadStateRepository, planned: PlannedSpaceJournalRecord): Promise<Reference> {
  const existing = await repository.getRecord(planned.collection, planned.rkey);
  if (existing) {
    await verifySpaceJournalRecord(existing, repository, planned.collection, planned.rkey);
    if (existing.cid !== planned.reference.cid) throw new ReadStateError("conflict", "Immutable read-state identity already has different content.");
    return planned.reference;
  }
  let reference: Reference;
  try { reference = await repository.createRecord(planned.collection, planned.rkey, planned.value); }
  catch (error) {
    // A competing create or a lost successful response is safe only with the exact payload CID.
    const recovered = await repository.getRecord(planned.collection, planned.rkey);
    if (!recovered) throw error;
    await verifySpaceJournalRecord(recovered, repository, planned.collection, planned.rkey);
    if (recovered.cid !== planned.reference.cid) throw new ReadStateError("conflict");
    return planned.reference;
  }
  if (reference.uri !== planned.reference.uri) throw new ReadStateError("invalid_reference");
  if (reference.cid !== planned.reference.cid) throw new ReadStateError("invalid_cid");
  return reference;
}
async function upload(repository: SpaceReadStateRepository, plan: SpaceJournalPlan, beforeWrite?: () => Promise<void>): Promise<Reference> {
  for (const shard of plan.shards) { await beforeWrite?.(); await createImmutable(repository, shard); }
  await beforeWrite?.();
  return createImmutable(repository, plan.commit);
}
/** Publish only after the caller has fenced and verified the legacy source revision. */
export async function publishSpaceReadStateBaseline(repository: SpaceReadStateRepository,
  baseline: SpaceJournalBaseline, options: { beforeWrite?: () => Promise<void> } = {}): Promise<Reference> {
  const plan = await planSpaceJournalBaseline(repository, baseline);
  return upload(repository, plan, options.beforeWrite);
}
export async function appendSpaceReadStateIntent(repository: SpaceReadStateRepository,
  action: SpaceJournalAction, options: { beforeWrite?: () => Promise<void>; onVerifiedClock?: (maxLamport: number) => void } = {}): Promise<Reference> {
  const plan = await planSpaceJournalAction(repository, action);
  const loaded = await loadSpaceReadStateJournal(repository);
  if (!loaded.baseline) throw new ReadStateError("incomplete_generation");
  options.onVerifiedClock?.(loaded.maxLamport);
  const existing = loaded.actions.find(entry => entry.intent.actionId === action.intent.actionId);
  if (existing) return createImmutable(repository, plan.commit);
  if (loaded.baseline.operations.some(operation => operation.actionId === action.intent.actionId)) throw new ReadStateError("conflict");
  for (const entry of loaded.actions) {
    if (entry.order.deviceId !== action.order.deviceId) continue;
    if (entry.order.counter === action.order.counter || ((entry.order.counter < action.order.counter) !== (entry.order.lamport < action.order.lamport))
      || entry.order.lamport === action.order.lamport) throw new ReadStateError("conflicting_sequence");
  }
  if (loaded.recordCount + plan.shards.length + 1 > SPACE_JOURNAL_MAX_RECORDS
    || loaded.recordBytes + [...plan.shards, plan.commit].reduce((bytes, item) => bytes + jsonBytes(item.value), 0) > SPACE_JOURNAL_MAX_BYTES)
    throw new ReadStateError("size_limit");
  return upload(repository, plan, options.beforeWrite);
}
