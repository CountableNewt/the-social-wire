export const legacyEntryMarks = ["app.thesocialwire.entryReadState", "com.thesocialwire.entryReadState"] as const;
export const publicMigrationCollections = [
  "app.thesocialwire.preferences", "com.thesocialwire.preferences",
  "app.thesocialwire.readState", "app.thesocialwire.readStateChunk",
  ...legacyEntryMarks,
  "app.thesocialwire.readStateJournal", "app.thesocialwire.readStateJournalShard",
  "app.thesocialwire.articleDraftChunk", "app.thesocialwire.articleDraftHead", "app.thesocialwire.articleDraftRevision",
  "app.thesocialwire.scheduleRevision", "at.skej.schedule",
] as const;

export function includesMigrationRecord(collection: string, value: Record<string, unknown>): boolean {
  if (collection !== "app.thesocialwire.scheduleRevision") return true;
  if (typeof value.collection !== "string") throw new Error("The PDS returned an invalid schedule revision.");
  return value.collection === "at.skej.schedule";
}
