export const MIGRATION_SPACE_COLLECTIONS = [
  "app.thesocialwire.articleDraftHead", "app.thesocialwire.articleDraftRevision", "app.thesocialwire.articleDraftChunk",
  "app.thesocialwire.entryReadState", "com.thesocialwire.entryReadState", "com.thesocialwire.preferences",
];
export const MIGRATION_SPACE_SCOPE = "space:app.thesocialwire.personal?" + MIGRATION_SPACE_COLLECTIONS.map(collection => "collection=" + collection).join("&");

export const SPACES_MIGRATION_REPO_SCOPES = [
  "repo:app.thesocialwire.actor?action=create&action=update",
  "repo:app.thesocialwire.articleDraftHead?action=delete",
  "repo:app.thesocialwire.articleDraftRevision?action=delete",
  "repo:app.thesocialwire.articleDraftChunk?action=delete",
  "repo:app.thesocialwire.readStateJournal?action=delete",
  "repo:app.thesocialwire.readStateJournalShard?action=delete",
  "repo:app.thesocialwire.entryReadState?action=delete",
  "repo:com.thesocialwire.entryReadState?action=delete",
  "repo:com.thesocialwire.preferences?action=delete",
  "repo:app.thesocialwire.scheduleRevision?action=delete",
] as const;
