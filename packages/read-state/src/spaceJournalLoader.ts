import { ReadStateError, type Intent, type Operation, type Reference } from "./types.ts";
import { jsonBytes } from "./validation.ts";
import { originalIntentHash } from "./v2Foundation.ts";
import { recordCID, type RepositoryRecord } from "./repository.ts";
import { ReadStateProjection } from "./projection.ts";
import { SPACE_JOURNAL_COLLECTION, SPACE_JOURNAL_SHARD_COLLECTION, type SpaceJournalAction,
  type SpaceJournalBaseline, type SpaceJournalCommit, type SpaceReadStateRepository } from "./spaceJournalTypes.ts";
import { SPACE_JOURNAL_MAX_BYTES, SPACE_JOURNAL_MAX_RECORDS, canonicalSpaceJournalBaseline,
  compareSpaceJournalOrder, spaceJournalActionKey } from "./spaceJournalPacking.ts";
import { journalRequire, journalRecordUri, strictJournalIntent, validateSpaceJournalCommit,
  validateSpaceJournalScope, validateSpaceJournalShard, verifySpaceJournalRecord } from "./spaceJournalValidation.ts";

export type LoadedSpaceReadStateJournal = {
  baseline: SpaceJournalBaseline | null; actions: SpaceJournalAction[]; maxLamport: number;
  commitReferences: Reference[]; digest: string;
  projection: ReadStateProjection; recordCount: number; recordBytes: number;
};
/** Scan commits completely before projection. A missing shard rejects the entire view. */
export async function loadSpaceReadStateJournal(repository: SpaceReadStateRepository): Promise<LoadedSpaceReadStateJournal> {
  validateSpaceJournalScope(repository);
  const records: RepositoryRecord[] = [], seen = new Set<string>(), cursors = new Set<string>();
  let cursor: string | undefined, pageCount = 0, recordCount = 0, recordBytes = 0;
  const bound = (record: RepositoryRecord) => {
    recordCount++; recordBytes += jsonBytes(record.value);
    if (recordCount > SPACE_JOURNAL_MAX_RECORDS || recordBytes > SPACE_JOURNAL_MAX_BYTES)
      throw new ReadStateError("size_limit");
  };
  do {
    if (++pageCount > SPACE_JOURNAL_MAX_RECORDS) throw new ReadStateError("size_limit");
    const page = await repository.listRecords(SPACE_JOURNAL_COLLECTION, cursor);
    journalRequire(page && Array.isArray(page.records) && (page.cursor === undefined || (typeof page.cursor === "string" && page.cursor.length > 0 && page.cursor.length <= 4096)));
    for (const record of page.records) {
      journalRequire(record && typeof record.uri === "string" && !seen.has(record.uri));
      seen.add(record.uri); bound(record);
      const key = record.uri.slice(record.uri.lastIndexOf("/") + 1);
      await verifySpaceJournalRecord(record, repository, SPACE_JOURNAL_COLLECTION, key);
      validateSpaceJournalCommit(record.value, repository);
      const expected = record.value.kind === "baseline" ? "baseline" : await spaceJournalActionKey(repository, record.value.actionId);
      if (key !== expected) throw new ReadStateError("invalid_reference");
      records.push(record);
    }
    cursor = page.cursor;
    if (cursor !== undefined && cursors.has(cursor)) throw new ReadStateError("invalid_reference");
    if (cursor !== undefined) cursors.add(cursor);
  } while (cursor !== undefined);
  // List the referenced shards in one paginated pass rather than issuing one
  // sequential getRecord round trip per shard.
  const wanted = new Set<string>();
  for (const record of records) {
    const commit = record.value as SpaceJournalCommit, ownerKey = record.uri.slice(record.uri.lastIndexOf("/") + 1);
    for (const [index, reference] of commit.shards.entries()) {
      const rkey = `${ownerKey}-${index}`;
      const uri = journalRecordUri(repository, SPACE_JOURNAL_SHARD_COLLECTION, rkey);
      if (reference.uri !== uri) throw new ReadStateError("invalid_reference");
      wanted.add(uri);
      if (wanted.size > SPACE_JOURNAL_MAX_RECORDS - recordCount) throw new ReadStateError("size_limit");
    }
  }
  const shards = new Map<string, RepositoryRecord>();
  cursor = undefined; cursors.clear(); pageCount = 0;
  while (shards.size < wanted.size) {
    if (++pageCount > SPACE_JOURNAL_MAX_RECORDS) throw new ReadStateError("size_limit");
    const page = await repository.listRecords(SPACE_JOURNAL_SHARD_COLLECTION, cursor);
    journalRequire(page && Array.isArray(page.records) && (page.cursor === undefined || (typeof page.cursor === "string" && page.cursor.length > 0 && page.cursor.length <= 4096)));
    for (const record of page.records) {
      if (!record || typeof record.uri !== "string" || !wanted.has(record.uri)) continue;
      if (shards.has(record.uri)) throw new ReadStateError("invalid_reference");
      bound(record);
      shards.set(record.uri, record);
    }
    cursor = page.cursor;
    if (cursor === undefined) {
      if (shards.size < wanted.size) throw new ReadStateError("incomplete_generation");
      break;
    }
    if (cursors.has(cursor)) throw new ReadStateError("invalid_reference");
    cursors.add(cursor);
  }
  const actions: SpaceJournalAction[] = [];
  let baseline: SpaceJournalBaseline | null = null;
  for (const record of records) {
    const commit = record.value as SpaceJournalCommit, ownerKey = record.uri.slice(record.uri.lastIndexOf("/") + 1);
    const parts: Intent[] = [], operations: Operation[] = [];
    for (const [index, reference] of commit.shards.entries()) {
      const rkey = `${ownerKey}-${index}`;
      const shard = shards.get(reference.uri);
      if (!shard) throw new ReadStateError("incomplete_generation");
      await verifySpaceJournalRecord(shard, repository, SPACE_JOURNAL_SHARD_COLLECTION, rkey, reference.cid);
      validateSpaceJournalShard(shard.value, repository);
      journalRequire(shard.value.ownerKey === ownerKey && shard.value.index === index && shard.value.kind === commit.kind);
      if (shard.value.kind === "action") parts.push(...shard.value.parts);
      else operations.push(...shard.value.operations);
    }
    if (commit.kind === "baseline") {
      journalRequire(baseline === null && operations.length === commit.itemCount);
      const input = { operations, lastSequence: commit.lastSequence, sources: commit.sources };
      baseline = await canonicalSpaceJournalBaseline(input);
      if (await recordCID(baseline) !== commit.payloadHash) throw new ReadStateError("invalid_cid");
    } else {
      journalRequire(parts.length > 0 && parts.every(part => part.actionId === commit.actionId));
      const first = parts[0];
      const selection = first.selection === "exact" ? { subjectUris: parts.flatMap(part => part.subjectUris ?? []) }
        : { boundaries: parts.flatMap(part => part.boundaries ?? []) };
      const intent = { ...first, ...selection } as Intent;
      strictJournalIntent(intent, false);
      const count = intent.selection === "exact" ? intent.subjectUris.length : intent.boundaries.length;
      journalRequire(count === commit.itemCount);
      const hash = await originalIntentHash(parts.map(part => ({ ...part, sequence: 1 })));
      if (hash !== commit.payloadHash) throw new ReadStateError("invalid_cid");
      actions.push({ intent, order: commit.order });
    }
  }
  if (actions.length && !baseline) throw new ReadStateError("incomplete_generation");
  actions.sort((left, right) => compareSpaceJournalOrder(left.order, right.order));
  const devices = new Map<string, { counter: number; lamport: number }>();
  const baselineActions = new Set(baseline?.operations.map(operation => operation.actionId));
  let lastSequence = baseline?.lastSequence ?? 0, maxLamport = 0;
  const operations = [...baseline?.operations ?? []];
  for (const action of actions) {
    const previous = devices.get(action.order.deviceId);
    journalRequire(!baselineActions.has(action.intent.actionId));
    if (previous && (previous.counter >= action.order.counter || previous.lamport >= action.order.lamport))
      throw new ReadStateError("conflicting_sequence");
    devices.set(action.order.deviceId, action.order);
    maxLamport = Math.max(maxLamport, action.order.lamport);
    lastSequence++;
    if (!Number.isSafeInteger(lastSequence)) throw new ReadStateError("size_limit");
    // Projection accepts bounded fragments, while the commit authenticates the full action.
    const values = action.intent.selection === "exact" ? action.intent.subjectUris : action.intent.boundaries;
    const limit = action.intent.selection === "exact" ? 256 : 128;
    for (let start = 0; start < values.length; start += limit) operations.push({ ...action.intent, sequence: lastSequence,
      ...(action.intent.selection === "exact" ? { subjectUris: action.intent.subjectUris.slice(start, start + limit) }
        : { boundaries: action.intent.boundaries.slice(start, start + limit) }) } as Operation);
  }
  const commitReferences = records.map(({ uri, cid }) => ({ uri, cid })).sort((a, b) => a.uri < b.uri ? -1 : a.uri > b.uri ? 1 : 0);
  return { baseline, actions, maxLamport, commitReferences, digest: await recordCID(commitReferences), projection: new ReadStateProjection(operations, lastSequence, true), recordCount, recordBytes };
}
