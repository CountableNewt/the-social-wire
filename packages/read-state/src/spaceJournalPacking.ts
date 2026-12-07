import { MAX_RECORD_BYTES, ReadStateError, type Intent, type Operation, type Reference } from "./types.ts";
import { jsonBytes } from "./validation.ts";
import { packIntent, recordCID } from "./repository.ts";
import { originalIntentHash } from "./v2Foundation.ts";
import { ReadStateProjection } from "./projection.ts";
import { SPACE_JOURNAL_COLLECTION, SPACE_JOURNAL_SHARD_COLLECTION, type SpaceJournalAction,
  type SpaceJournalBaseline, type SpaceJournalCommit, type SpaceJournalScope, type SpaceJournalShard } from "./spaceJournalTypes.ts";
import { journalRecordUri, strictJournalIntent, strictJournalOperation,
  validateSpaceJournalCommit, validateSpaceJournalOrder, validateSpaceJournalScope } from "./spaceJournalValidation.ts";

export const SPACE_JOURNAL_MAX_BYTES = 16 * 1024 * 1024;
export const SPACE_JOURNAL_MAX_RECORDS = 4096;
export type PlannedSpaceJournalRecord = { collection: string; rkey: string; reference: Reference; value: SpaceJournalShard | SpaceJournalCommit };
export type SpaceJournalPlan = { shards: PlannedSpaceJournalRecord[]; commit: PlannedSpaceJournalRecord };
export async function spaceJournalActionKey(scope: SpaceJournalScope, actionId: string): Promise<string> {
  validateSpaceJournalScope(scope);
  return recordCID(["app.thesocialwire.space-read-state/action/v1", { viewerDid: scope.viewerDid, spaceUri: scope.spaceUri }, actionId]);
}
export function compareSpaceJournalOrder(left: SpaceJournalAction["order"], right: SpaceJournalAction["order"]): number {
  return left.lamport - right.lamport || (left.deviceId < right.deviceId ? -1 : left.deviceId > right.deviceId ? 1 : 0) || left.counter - right.counter;
}
export async function canonicalSpaceJournalBaseline(baseline: SpaceJournalBaseline): Promise<SpaceJournalBaseline> {
  if (!baseline || !Array.isArray(baseline.operations) || !Array.isArray(baseline.sources)) throw new ReadStateError("invalid_record");
  if (jsonBytes(baseline) > SPACE_JOURNAL_MAX_BYTES) throw new ReadStateError("size_limit");
  baseline.operations.forEach(strictJournalOperation);
  const fragments = baseline.operations.flatMap(operation => {
    const { sequence, ...intent } = operation;
    return packIntent(intent, sequence).flat();
  });
  const ordered = await Promise.all(fragments.map(async operation => ({ operation, cid: await recordCID(operation) })));
  ordered.sort((a, b) => a.operation.sequence - b.operation.sequence || (a.cid < b.cid ? -1 : a.cid > b.cid ? 1 : 0));
  const result = { operations: ordered.map(item => item.operation), lastSequence: baseline.lastSequence,
    sources: [...baseline.sources].sort((a, b) => a.uri < b.uri ? -1 : a.uri > b.uri ? 1 : a.cid < b.cid ? -1 : a.cid > b.cid ? 1 : 0) };
  new ReadStateProjection(result.operations, result.lastSequence, true);
  return result;
}
async function plan(scope: SpaceJournalScope, ownerKey: string,
  base: Omit<SpaceJournalCommit, "shards" | "$type" | "version" | "scope">,
  values: Intent[] | Operation[]): Promise<SpaceJournalPlan> {
  validateSpaceJournalScope(scope);
  const shards: PlannedSpaceJournalRecord[] = [];
  let items: (Intent | Operation)[] = [];
  const makeShard = (entries: (Intent | Operation)[]): SpaceJournalShard => ({
    $type: SPACE_JOURNAL_SHARD_COLLECTION, version: 1, scope: { viewerDid: scope.viewerDid, spaceUri: scope.spaceUri },
    ownerKey, index: shards.length, ...(base.kind === "action" ? { kind: "action", parts: entries as Intent[] }
      : { kind: "baseline", operations: entries as Operation[] }),
  });
  const flush = async () => {
    if (!items.length) return;
    const value = makeShard(items), rkey = `${ownerKey}-${shards.length}`;
    shards.push({ collection: SPACE_JOURNAL_SHARD_COLLECTION, rkey, value,
      reference: { uri: journalRecordUri(scope, SPACE_JOURNAL_SHARD_COLLECTION, rkey), cid: await recordCID(value) } });
    items = [];
  };
  for (const item of values) {
    if (items.length && (items.length >= 128 || jsonBytes(makeShard([...items, item])) > MAX_RECORD_BYTES)) await flush();
    items.push(item);
    if (jsonBytes(makeShard(items)) > MAX_RECORD_BYTES) throw new ReadStateError("size_limit");
  }
  await flush();
  const value = { $type: SPACE_JOURNAL_COLLECTION, version: 1,
    scope: { viewerDid: scope.viewerDid, spaceUri: scope.spaceUri }, ...base, shards: shards.map(shard => shard.reference) } as SpaceJournalCommit;
  validateSpaceJournalCommit(value, scope);
  const commit = { collection: SPACE_JOURNAL_COLLECTION, rkey: ownerKey, value,
    reference: { uri: journalRecordUri(scope, SPACE_JOURNAL_COLLECTION, ownerKey), cid: await recordCID(value) } };
  if (shards.length + 1 > SPACE_JOURNAL_MAX_RECORDS || [...shards, commit].reduce((bytes, record) => bytes + jsonBytes(record.value), 0) > SPACE_JOURNAL_MAX_BYTES)
    throw new ReadStateError("size_limit");
  return { shards, commit };
}
export async function planSpaceJournalAction(scope: SpaceJournalScope, action: SpaceJournalAction): Promise<SpaceJournalPlan> {
  if (!action) throw new ReadStateError("invalid_record");
  strictJournalIntent(action.intent, false); validateSpaceJournalOrder(action.order);
  if (jsonBytes(action.intent) > SPACE_JOURNAL_MAX_BYTES) throw new ReadStateError("size_limit");
  const operations = packIntent(action.intent, 1).flat();
  const payloadHash = await originalIntentHash(operations);
  const parts = operations.map(({ sequence: _sequence, ...intent }) => intent as Intent);
  return plan(scope, await spaceJournalActionKey(scope, action.intent.actionId), {
    kind: "action", actionId: action.intent.actionId, order: action.order, payloadHash,
    itemCount: action.intent.selection === "exact" ? action.intent.subjectUris.length : action.intent.boundaries.length,
  } as Omit<SpaceJournalCommit, "shards" | "$type" | "version" | "scope">, parts);
}
export async function planSpaceJournalBaseline(scope: SpaceJournalScope, input: SpaceJournalBaseline): Promise<SpaceJournalPlan> {
  const baseline = await canonicalSpaceJournalBaseline(input);
  return plan(scope, "baseline", { kind: "baseline", lastSequence: baseline.lastSequence, sources: baseline.sources,
    payloadHash: await recordCID(baseline), itemCount: baseline.operations.length } as Omit<SpaceJournalCommit, "shards" | "$type" | "version" | "scope">, baseline.operations);
}
