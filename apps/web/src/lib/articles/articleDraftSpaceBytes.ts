import { personalSpaceClient, PersonalSpaceRequestError } from "@/lib/personalSpaceClient";
import { draftAttachmentSHA256, PRIVATE_DRAFT_FILE_LIMIT, type DraftAttachment } from "@/lib/socialDraftAttachmentClient";
import { assertArticleDraftActor } from "./articleDraftValidation";
import type { ArticleDraftActor } from "./articleDraftCloudTypes";

export const ARTICLE_DRAFT_CHUNK = "app.thesocialwire.articleDraftChunk";
const chunkSize = 32 * 1024;
export type SpaceFile = { sha256: string; byteLength: number };
type StoredChunk = { $type: typeof ARTICLE_DRAFT_CHUNK; version: 1; draftId: string; sha256: string; part: number; data: string };

function assertFile(file: SpaceFile) {
  if (!/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.byteLength) || file.byteLength < 1 || file.byteLength > PRIVATE_DRAFT_FILE_LIMIT)
    throw new Error("Invalid private article file size or checksum.");
}
function chunkKey(draftId: string, file: SpaceFile, part: number) { return `${draftId}:${file.sha256}:${part}`; }
function sameChunk(value: StoredChunk | undefined, expected: StoredChunk) {
  return value?.$type === ARTICLE_DRAFT_CHUNK && value.version === 1 && value.draftId === expected.draftId
    && value.sha256 === expected.sha256 && value.part === expected.part && value.data === expected.data;
}

export async function writeSpaceFile(actor: ArticleDraftActor, draftId: string, blob: Blob, file: SpaceFile) {
  assertFile(file);
  if (blob.size !== file.byteLength || await draftAttachmentSHA256(blob) !== file.sha256)
    throw new Error("Article draft bytes changed. Retry with the original file.");
  const client = personalSpaceClient(actor.session);
  for (let offset = 0, part = 0; offset < blob.size; offset += chunkSize, part++) {
    const slice = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer());
    const value: StoredChunk = { $type: ARTICLE_DRAFT_CHUNK, version: 1, draftId, sha256: file.sha256, part, data: btoa(String.fromCharCode(...slice)) };
    const key = chunkKey(draftId, file, part);
    assertArticleDraftActor(actor);
    let saved = await client.getRecord<StoredChunk>(ARTICLE_DRAFT_CHUNK, key);
    if (!saved) {
      assertArticleDraftActor(actor);
      try { await client.createRecord(ARTICLE_DRAFT_CHUNK, key, value); }
      catch (error) { if (!(error instanceof PersonalSpaceRequestError && error.code === "RecordAlreadyExists")) throw error; }
      assertArticleDraftActor(actor);
      saved = await client.getRecord<StoredChunk>(ARTICLE_DRAFT_CHUNK, key);
    }
    if (!sameChunk(saved?.value, value)) throw new Error("Private article file readback failed. The original is preserved.");
  }
  assertArticleDraftActor(actor);
}

export async function readAvailableSpaceFile(actor: ArticleDraftActor, draftId: string, file: SpaceFile, type: string): Promise<Blob | undefined> {
  assertFile(file);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const client = personalSpaceClient(actor.session);
  for (let offset = 0, part = 0; offset < file.byteLength; offset += chunkSize, part++) {
    assertArticleDraftActor(actor);
    const result = await client.getRecord<StoredChunk>(ARTICLE_DRAFT_CHUNK, chunkKey(draftId, file, part));
    assertArticleDraftActor(actor);
    if (!result) return undefined;
    const value = result.value;
    const size = Math.min(chunkSize, file.byteLength - offset);
    if (!value || value.$type !== ARTICLE_DRAFT_CHUNK || value.version !== 1 || value.draftId !== draftId || value.sha256 !== file.sha256 || value.part !== part
      || typeof value.data !== "string" || value.data.length !== Math.ceil(size / 3) * 4) throw new Error("Private article file is incomplete in your Space.");
    const bytes = Uint8Array.from(atob(value.data), char => char.charCodeAt(0));
    if (bytes.length !== size) throw new Error("Private article chunk has an incorrect length.");
    parts.push(bytes);
  }
  const blob = new Blob(parts, { type });
  if (await draftAttachmentSHA256(blob) !== file.sha256) throw new Error("Private article file checksum differs in your Space.");
  assertArticleDraftActor(actor);
  return blob;
}

export async function readSpaceFile(actor: ArticleDraftActor, draftId: string, file: SpaceFile, type: string): Promise<Blob> {
  const blob = await readAvailableSpaceFile(actor, draftId, file, type);
  if (!blob) throw new Error("Private article file is incomplete in your Space.");
  return blob;
}

export async function uploadArticleSpaceAttachment(actor: ArticleDraftActor, asset: DraftAttachment, blob: Blob, draftId: string) {
  if (blob.type !== asset.contentType) throw new Error("Private article image type changed.");
  await writeSpaceFile(actor, draftId, blob, asset);
  return { ...asset, state: "ready" as const };
}
export function downloadArticleSpaceAttachment(actor: ArticleDraftActor, asset: DraftAttachment, draftId: string) {
  return readSpaceFile(actor, draftId, asset, asset.contentType);
}

/** The immutable tombstone closes this draft ID to new accepted revisions. Only
 * bytes namespaced to that ID are retired. Other drafts can use the same image. */
export async function purgeDeletedArticleFiles(actor: ArticleDraftActor, draftId: string) {
  const client = personalSpaceClient(actor.session);
  const keys: string[] = [], cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    assertArticleDraftActor(actor);
    const page = await client.listRecords(ARTICLE_DRAFT_CHUNK, cursor);
    for (const row of page.records) {
      const key = row.uri.split("/").at(-1)!;
      if (!key.startsWith(draftId + ":")) continue;
      if (row.value.draftId !== draftId || key !== draftId + ":" + row.value.sha256 + ":" + row.value.part)
        throw new Error("Private article file ownership could not be verified.");
      keys.push(key);
    }
    cursor = page.cursor;
    if (cursor && cursors.has(cursor)) throw new Error("Private article file inventory repeated a cursor.");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  for (const key of keys) {
    assertArticleDraftActor(actor);
    try { await client.deleteRecord(ARTICLE_DRAFT_CHUNK, key); }
    catch (error) { if (!(error instanceof PersonalSpaceRequestError && error.code === "RecordNotFound")) throw error; }
    if (await client.getRecord(ARTICLE_DRAFT_CHUNK, key)) throw new Error("Deleted article bytes are still present. Retry cleanup.");
  }
  assertArticleDraftActor(actor);
}
