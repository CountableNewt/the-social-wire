import { MAX_RECORD_BYTES, ReadStateError, type Intent, type Operation } from "./types.ts";
import { jsonBytes, validateIntent, validateOperation } from "./validation.ts";
import { recordCID, type RepositoryRecord } from "./repository.ts";
import { SPACE_JOURNAL_COLLECTION, SPACE_JOURNAL_SHARD_COLLECTION, type SpaceJournalCommit,
  type SpaceJournalOrder, type SpaceJournalScope, type SpaceJournalShard } from "./spaceJournalTypes.ts";

export function journalRequire(value: unknown): asserts value {
  if (!value) throw new ReadStateError("invalid_record");
}
export function journalKnown(value: object, keys: string[]): void {
  journalRequire(Object.keys(value).every(key => keys.includes(key)));
}
export function validateSpaceJournalScope(scope: SpaceJournalScope): void {
  journalRequire(scope && typeof scope.viewerDid === "string" && /^did:[a-z]+:[^\s/?#]+$/.test(scope.viewerDid)
    && scope.viewerDid.length <= 2048 && typeof scope.spaceUri === "string"
    && /^at:space\/did:[a-z]+:[^\s/?#]+\/[a-zA-Z][a-zA-Z0-9.-]+\/[a-zA-Z0-9._~:-]+$/.test(scope.spaceUri)
    && scope.spaceUri.length <= 4096);
}
export function validateSpaceJournalOrder(order: SpaceJournalOrder): void {
  journalRequire(order && Number.isSafeInteger(order.lamport) && order.lamport > 0
    && Number.isSafeInteger(order.counter) && order.counter > 0
    && typeof order.deviceId === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(order.deviceId));
  journalKnown(order, ["lamport", "deviceId", "counter"]);
}
export function journalRecordUri(scope: SpaceJournalScope, collection: string, rkey: string): string {
  validateSpaceJournalScope(scope);
  journalRequire(/^[a-zA-Z0-9._~:-]{1,512}$/.test(rkey) && rkey !== "." && rkey !== "..");
  return `${scope.spaceUri}/${scope.viewerDid}/${collection}/${rkey}`;
}
export async function verifySpaceJournalRecord(record: RepositoryRecord, scope: SpaceJournalScope,
  collection: string, rkey: string, expectedCid?: string): Promise<void> {
  if (record.uri !== journalRecordUri(scope, collection, rkey) || (expectedCid !== undefined && record.cid !== expectedCid))
    throw new ReadStateError("invalid_reference");
  if (await recordCID(record.value) !== record.cid) throw new ReadStateError("invalid_cid");
  if (jsonBytes(record.value) > MAX_RECORD_BYTES) throw new ReadStateError("size_limit");
}
export function strictJournalIntent(value: Intent, bounded: boolean): void {
  validateIntent(value, bounded);
  journalKnown(value, ["actionId", "state", "actedAt", "calendar", "selection", "subjectUris", "boundaries"]);
  if (value.calendar) journalKnown(value.calendar, ["cutoff", "timeZone", "referenceDate"]);
  for (const boundary of value.boundaries ?? []) {
    journalKnown(boundary, ["scope", "createdAt", "entryId"]);
    journalKnown(boundary.scope, ["publicationId", "authorDid", "publicationSiteKeys"]);
  }
}
export function strictJournalOperation(operation: Operation): void {
  validateOperation(operation);
  const { sequence: _sequence, ...intent } = operation;
  strictJournalIntent(intent, true);
}
function recordScope(value: { scope: SpaceJournalScope; version: number }, scope: SpaceJournalScope): void {
  validateSpaceJournalScope(value.scope);
  journalKnown(value.scope, ["viewerDid", "spaceUri"]);
  journalRequire(value.version === 1 && value.scope.viewerDid === scope.viewerDid && value.scope.spaceUri === scope.spaceUri);
}
export function validateSpaceJournalCommit(value: unknown, scope: SpaceJournalScope): asserts value is SpaceJournalCommit {
  const commit = value as SpaceJournalCommit;
  journalRequire(commit && typeof commit === "object" && commit.$type === SPACE_JOURNAL_COLLECTION);
  recordScope(commit, scope);
  journalRequire(typeof commit.payloadHash === "string" && commit.payloadHash.length <= 256
    && Array.isArray(commit.shards) && commit.shards.length <= 4096
    && Number.isSafeInteger(commit.itemCount) && commit.itemCount >= 0 && commit.itemCount <= 1_000_000);
  journalKnown(commit, ["$type", "version", "scope", "payloadHash", "shards", "itemCount", "kind",
    ...(commit.kind === "action" ? ["actionId", "order"] : ["lastSequence", "sources"])]);
  if (commit.kind === "action") {
    journalRequire(typeof commit.actionId === "string" && commit.actionId.length > 0 && commit.actionId.length <= 128
      && commit.itemCount > 0 && commit.shards.length > 0);
    validateSpaceJournalOrder(commit.order);
  } else {
    journalRequire(commit.kind === "baseline" && Number.isSafeInteger(commit.lastSequence) && commit.lastSequence >= 0
      && Array.isArray(commit.sources) && commit.sources.length <= 4096);
    for (const source of commit.sources) {
      journalRequire(source && typeof source.uri === "string"
        && source.uri.startsWith(`at://${scope.viewerDid}/`) && typeof source.cid === "string" && source.cid.length > 0 && source.cid.length <= 256);
      journalKnown(source, ["uri", "cid"]);
    }
  }
  const seen = new Set<string>();
  for (const reference of commit.shards) {
    journalRequire(reference && typeof reference.uri === "string" && typeof reference.cid === "string"
      && reference.cid.length > 0 && reference.cid.length <= 256 && !seen.has(reference.uri));
    journalKnown(reference, ["uri", "cid"]); seen.add(reference.uri);
    if (!reference.uri.startsWith(`${scope.spaceUri}/${scope.viewerDid}/${SPACE_JOURNAL_SHARD_COLLECTION}/`))
      throw new ReadStateError("invalid_reference");
  }
  if (jsonBytes(commit) > MAX_RECORD_BYTES) throw new ReadStateError("size_limit");
}
export function validateSpaceJournalShard(value: unknown, scope: SpaceJournalScope): asserts value is SpaceJournalShard {
  const shard = value as SpaceJournalShard;
  journalRequire(shard && typeof shard === "object" && shard.$type === SPACE_JOURNAL_SHARD_COLLECTION);
  recordScope(shard, scope);
  journalRequire(typeof shard.ownerKey === "string" && shard.ownerKey.length > 0 && shard.ownerKey.length <= 256
    && Number.isSafeInteger(shard.index) && shard.index >= 0 && shard.index < 4096);
  journalKnown(shard, ["$type", "version", "scope", "ownerKey", "index", "kind", shard.kind === "action" ? "parts" : "operations"]);
  if (shard.kind === "action") {
    journalRequire(Array.isArray(shard.parts) && shard.parts.length > 0 && shard.parts.length <= 128);
    shard.parts.forEach(part => strictJournalIntent(part, true));
  } else {
    journalRequire(shard.kind === "baseline" && Array.isArray(shard.operations) && shard.operations.length > 0 && shard.operations.length <= 128);
    shard.operations.forEach(strictJournalOperation);
  }
  if (jsonBytes(shard) > MAX_RECORD_BYTES) throw new ReadStateError("size_limit");
}
