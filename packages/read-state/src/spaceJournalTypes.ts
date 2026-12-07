import type { Intent, Operation, Reference } from "./types.ts";
import type { RepositoryRecord } from "./repository.ts";

export const SPACE_JOURNAL_COLLECTION = "app.thesocialwire.readStateJournal";
export const SPACE_JOURNAL_SHARD_COLLECTION = "app.thesocialwire.readStateJournalShard";
export type SpaceJournalScope = { viewerDid: string; spaceUri: string };
/** Persist this allocation with the outbox before the first network write. */
export type SpaceJournalOrder = { lamport: number; deviceId: string; counter: number };
export type SpaceJournalCommit = {
  $type: typeof SPACE_JOURNAL_COLLECTION; version: 1; scope: SpaceJournalScope;
  payloadHash: string; shards: Reference[]; itemCount: number;
} & ({ kind: "action"; actionId: string; order: SpaceJournalOrder }
  | { kind: "baseline"; lastSequence: number; sources: Reference[] });
export type SpaceJournalShard = {
  $type: typeof SPACE_JOURNAL_SHARD_COLLECTION; version: 1; scope: SpaceJournalScope;
  ownerKey: string; index: number;
} & ({ kind: "action"; parts: Intent[] } | { kind: "baseline"; operations: Operation[] });
export type SpaceJournalRecord = SpaceJournalCommit | SpaceJournalShard;
/** createRecord must be create-only. An existing rkey must never be overwritten. */
export interface SpaceReadStateRepository extends SpaceJournalScope {
  listRecords(collection: string, cursor?: string): Promise<{ records: RepositoryRecord[]; cursor?: string }>;
  getRecord(collection: string, rkey: string): Promise<RepositoryRecord | null>;
  createRecord(collection: string, rkey: string, value: SpaceJournalRecord): Promise<Reference>;
}
export type SpaceJournalAction = { intent: Intent; order: SpaceJournalOrder };
export type SpaceJournalBaseline = { operations: Operation[]; lastSequence: number; sources: Reference[] };
