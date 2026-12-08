import { personalSpaceClient, PersonalSpaceRequestError } from "@/lib/personalSpaceClient";
import { downloadDraftAttachment, draftAttachmentSHA256 } from "@/lib/socialDraftAttachmentClient";
import { freezeLegacyArticleDrafts, getLegacyArticleDraft, listLegacyArticleDrafts } from "./articleDraftLegacyClient";
import { ArticleDraftRequestError, articleUUID, assertArticleDraftActor, validateDraftDocument } from "./articleDraftValidation";
import { getArticleDraftAsset } from "./articleDraftStorage";
import { readAvailableSpaceFile, readSpaceFile, writeSpaceFile, type SpaceFile } from "./articleDraftSpaceBytes";
import type { ArticleDraftActor, ArticleDraftDocument } from "./articleDraftCloudTypes";

export const ARTICLE_DRAFT_HEAD = "app.thesocialwire.articleDraftHead";
export const ARTICLE_DRAFT_REVISION = "app.thesocialwire.articleDraftRevision";
type Pointer = { $type: typeof ARTICLE_DRAFT_HEAD | typeof ARTICLE_DRAFT_REVISION; version: 1; draftId: string; revision: number;
  mutationId: string; updatedAt: string; deleted: boolean; sha256?: string; byteLength?: number };
// A complete frozen inventory cannot gain legacy rows. Keep only IDs for the
// lifetime of this sign-in; an explicit verification always rereads the source.
const importedLegacyIds = new WeakMap<ArticleDraftActor["session"], Set<string>>();
const frozenSessions = new WeakSet<ArticleDraftActor["session"]>();

export const articleConflict = () => new ArticleDraftRequestError("This article draft changed on another device. Retry to reconcile.", 409, "Conflict");

async function requireFrozenSource(actor: ArticleDraftActor) {
  assertArticleDraftActor(actor);
  if (frozenSessions.has(actor.session)) return;
  if (!await personalSpaceClient(actor.session).ensure()) throw new Error("Your PDS must support personal Spaces before article drafts can migrate.");
  assertArticleDraftActor(actor);
  await freezeLegacyArticleDrafts(actor);
  assertArticleDraftActor(actor);
  frozenSessions.add(actor.session);
}

function checkedPointer(pointer: Pointer, collection: Pointer["$type"], draftId: string, expectedRevision?: number) {
  if (!pointer || pointer.$type !== collection || pointer.version !== 1 || pointer.draftId !== draftId || !articleUUID.test(draftId)
    || !Number.isSafeInteger(pointer.revision) || pointer.revision < 1 || expectedRevision !== undefined && pointer.revision !== expectedRevision
    || !articleUUID.test(pointer.mutationId) || !Number.isFinite(Date.parse(pointer.updatedAt)) || typeof pointer.deleted !== "boolean"
    || (pointer.deleted ? pointer.sha256 !== undefined || pointer.byteLength !== undefined : !/^[a-f0-9]{64}$/.test(pointer.sha256 ?? "")
      || !Number.isSafeInteger(pointer.byteLength) || pointer.byteLength! < 1 || pointer.byteLength! > 2 * 1024 * 1024))
    throw new Error("Invalid private article revision in your Space.");
  return pointer;
}

async function readPointer(actor: ArticleDraftActor, draftId: string, revision?: number) {
  assertArticleDraftActor(actor);
  const collection = revision === undefined ? ARTICLE_DRAFT_HEAD : ARTICLE_DRAFT_REVISION;
  const key = revision === undefined ? draftId : `${draftId}:${revision}`;
  const row = await personalSpaceClient(actor.session).getRecord<Pointer>(collection, key);
  assertArticleDraftActor(actor);
  return row && checkedPointer(row.value, collection, draftId, revision);
}

// The legacy endpoint and PDS may reorder object keys between two reads of the same revision.
function encodeDocument(document: ArticleDraftDocument): Blob {
  const json = JSON.stringify(document, (_key, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return new Blob([json], { type: "application/json" });
}

async function decodePointer(actor: ArticleDraftActor, pointer: Pointer) {
  const { draftId, revision, updatedAt, deleted, mutationId } = pointer;
  if (deleted) return { draftId, revision, updatedAt, deleted, mutationId, attachments: [] } satisfies ArticleDraftDocument;
  const blob = await readSpaceFile(actor, draftId, pointer as SpaceFile, "application/json");
  const doc = validateDraftDocument(JSON.parse(await blob.text()), draftId);
  if (doc.revision !== revision || doc.updatedAt !== updatedAt || doc.deleted || doc.mutationId !== mutationId)
    throw new Error("Private article revision does not match its verified document.");
  return doc;
}

export async function storeSpaceRevision(actor: ArticleDraftActor, document: ArticleDraftDocument, first: boolean) {
  validateDraftDocument(document);
  const { draftId, revision, mutationId, updatedAt, deleted } = document;
  const collection = first ? ARTICLE_DRAFT_HEAD : ARTICLE_DRAFT_REVISION;
  const pointer: Pointer = { $type: collection, version: 1, draftId, revision, mutationId, updatedAt, deleted };
  if (!deleted) {
    const bytes = encodeDocument(document);
    const file = { sha256: await draftAttachmentSHA256(bytes), byteLength: bytes.size };
    await writeSpaceFile(actor, draftId, bytes, file);
    Object.assign(pointer, file);
  }
  const client = personalSpaceClient(actor.session);
  assertArticleDraftActor(actor);
  try { await client.createRecord(collection, first ? draftId : `${draftId}:${revision}`, pointer); }
  catch (error) { if (!(error instanceof PersonalSpaceRequestError && error.code === "RecordAlreadyExists")) throw error; }
  const saved = await readPointer(actor, draftId, first ? undefined : revision);
  if (!saved || saved.mutationId !== mutationId || saved.revision !== revision || saved.deleted !== deleted ||
      saved.sha256 !== pointer.sha256 || saved.byteLength !== pointer.byteLength || saved.updatedAt !== updatedAt) throw articleConflict();
  return decodePointer(actor, saved);
}

async function copyLegacyAttachment(actor: ArticleDraftActor, draftId: string, { asset, localAssetId }: ArticleDraftDocument["attachments"][number]) {
  // A previous attempt can finish the file before it publishes the draft head.
  if (await readAvailableSpaceFile(actor, draftId, asset, asset.contentType)) return;

  let bytes: Blob;
  try {
    bytes = await downloadDraftAttachment(actor, asset);
  } catch (error) {
    if (!(error instanceof Error && "status" in error && (error.status === 503 || error.status === 404))) throw error;
    assertArticleDraftActor(actor);
    const local = await getArticleDraftAsset(actor.viewerDid, draftId, localAssetId).catch(() => undefined);
    assertArticleDraftActor(actor);
    if (!local || local.type !== asset.contentType || local.size !== asset.byteLength || await draftAttachmentSHA256(local) !== asset.sha256) throw error;
    bytes = local;
  }
  await writeSpaceFile(actor, draftId, bytes, asset);
}

async function copyLegacy(actor: ArticleDraftActor, doc: ArticleDraftDocument, existing: Pointer | null) {
  if (existing) {
    const sha = doc.deleted ? undefined : await draftAttachmentSHA256(encodeDocument(doc));
    if (existing.revision !== doc.revision || existing.mutationId !== doc.mutationId || existing.sha256 !== sha
      || existing.deleted !== doc.deleted || existing.updatedAt !== doc.updatedAt) throw articleConflict();
    return existing;
  }
  for (const binding of doc.attachments) await copyLegacyAttachment(actor, doc.draftId, binding);
  await storeSpaceRevision(actor, doc, true);
  const pointer = await readPointer(actor, doc.draftId);
  if (!pointer) throw new Error("The migrated article could not be read back from your Space.");
  return pointer;
}

async function latest(actor: ArticleDraftActor, base: Pointer): Promise<ArticleDraftDocument> {
  // Every new immutable slot requires its predecessor. Probe exponentially to keep
  // reads logarithmic even after years of autosaves.
  let last = base;
  let step = 1;
  while (Number.isSafeInteger(base.revision + step)) {
    const candidate = await readPointer(actor, base.draftId, base.revision + step);
    if (!candidate) break;
    last = candidate;
    step *= 2;
  }
  let high = Math.min(Number.MAX_SAFE_INTEGER, base.revision + step);
  while (last.revision + 1 < high) {
    const mid = last.revision + Math.floor((high - last.revision) / 2);
    const candidate = await readPointer(actor, base.draftId, mid);
    if (candidate) last = candidate;
    else high = mid;
  }
  return decodePointer(actor, last);
}

export async function getSpaceArticle(actor: ArticleDraftActor, draftId: string) {
  if (!articleUUID.test(draftId)) throw new Error("Invalid Article Draft ID.");
  assertArticleDraftActor(actor);
  const accountMigrated = personalSpaceClient(actor.session).accountMigrationComplete;
  if (!accountMigrated) await requireFrozenSource(actor);
  let base = await readPointer(actor, draftId);
  if (!base) {
    if (accountMigrated) return undefined;
    const imported = importedLegacyIds.get(actor.session);
    if (imported && !imported.has(draftId)) return undefined;
    const legacy = await getLegacyArticleDraft(actor, draftId);
    if (!legacy) return undefined;
    base = await copyLegacy(actor, legacy, null);
  }
  return latest(actor, base);
}

export async function listSpaceArticles(actor: ArticleDraftActor, verifyFiles = false,
  onDocument?: (document: ArticleDraftDocument) => Promise<void>) {
  assertArticleDraftActor(actor);
  const checkLegacy = verifyFiles || !personalSpaceClient(actor.session).accountMigrationComplete;
  if (checkLegacy) await requireFrozenSource(actor);
  const heads = new Map<string, Pointer>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    assertArticleDraftActor(actor);
    const page = await personalSpaceClient(actor.session).listRecords(ARTICLE_DRAFT_HEAD, cursor);
    for (const row of page.records) {
      const id = row.uri.split("/").at(-1)!;
      if (heads.has(id)) throw new Error("Private article inventory repeated a draft.");
      heads.set(id, checkedPointer(row.value as Pointer, ARTICLE_DRAFT_HEAD, id));
    }
    cursor = page.cursor;
    if (cursor && cursors.has(cursor)) throw new Error("Private article inventory repeated a cursor.");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  const imported = importedLegacyIds.get(actor.session);
  if (checkLegacy && (verifyFiles || !imported || [...imported].some(id => !heads.has(id)))) {
    const legacy = await listLegacyArticleDrafts(actor);
    for (const doc of legacy) heads.set(doc.draftId, await copyLegacy(actor, doc, heads.get(doc.draftId) ?? null));
    importedLegacyIds.set(actor.session, new Set(legacy.map(doc => doc.draftId)));
  }
  const records: ArticleDraftDocument[] = [];
  const pointers = [...heads.values()];
  // Each draft has an independent revision history. Keep full file audits sequential.
  const batchSize = verifyFiles ? 1 : 4;
  for (let i = 0; i < pointers.length; i += batchSize) {
    assertArticleDraftActor(actor);
    const batch = await Promise.allSettled(pointers.slice(i, i + batchSize).map(async head => {
      const document = await latest(actor, head);
      if (verifyFiles) for (const { asset } of document.attachments)
        await readSpaceFile(actor, document.draftId, asset, asset.contentType);
      assertArticleDraftActor(actor);
      await onDocument?.(document);
      return document;
    }));
    for (const result of batch) {
      if (result.status === "rejected") throw result.reason;
      records.push(result.value);
    }
  }
  assertArticleDraftActor(actor);
  return records;
}
