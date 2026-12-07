import { purgeDeletedArticleFiles } from "./articleDraftSpaceBytes";
import { articleConflict, getSpaceArticle, listSpaceArticles, storeSpaceRevision } from "./articleDraftSpaceRepository";
import { articleUUID, assertArticleDraftActor, validateArticleDraftPayload, validateDraftDocument } from "./articleDraftValidation";
import { sameArticleDraftContent } from "./articleDraftPublicationGuard";
import type { ArticleDraftActor, ArticleDraftDelete, ArticleDraftDocument, ArticleDraftPut } from "./articleDraftCloudTypes";

export { ArticleDraftRequestError, assertArticleDraftActor, validateArticleDraftPayload } from "./articleDraftValidation";
export type { ArticleDraftActor, ArticleDraftDocument, ArticleDraftPayload } from "./articleDraftCloudTypes";

export const getCloudArticleDraft = getSpaceArticle;
export const listCloudArticleDrafts = listSpaceArticles;

function sameBindings(doc: ArticleDraftDocument, input: ArticleDraftPut) {
  const ids = new Map(doc.attachments.map(({ localAssetId, asset }) => [localAssetId, asset.assetId]));
  return ids.size === input.attachments.length && input.attachments.every(({ localAssetId, assetId }) => ids.get(localAssetId) === assetId);
}
function locked(document: NonNullable<ArticleDraftDocument["draft"]>) {
  return !!(document.publishedUri || document.scheduleRecordKey || document.publishingRecordKey);
}

export async function putCloudArticleDraft(actor: ArticleDraftActor, input: ArticleDraftPut, attachments: ArticleDraftDocument["attachments"] = []): Promise<ArticleDraftDocument> {
  validateArticleDraftPayload(input.draft);
  if (!articleUUID.test(input.mutationId) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new Error("Invalid Article Draft Mutation.");
  const next = validateDraftDocument({ draftId: input.draft.id, revision: input.expectedRevision + 1, mutationId: input.mutationId,
    updatedAt: input.draft.updatedAt, deleted: false, draft: input.draft, attachments });
  if (!sameBindings(next, input)) throw new Error("Article image bindings differ from the pending save.");
  const previous = await getSpaceArticle(actor, input.draft.id);
  assertArticleDraftActor(actor);
  const old = previous?.draft;
  if (previous?.mutationId === input.mutationId) {
    if (previous.revision !== next.revision || !old || !sameArticleDraftContent(old, input.draft) || !sameBindings(previous, input)
      || old.updatedAt !== input.draft.updatedAt || old.publishedUri !== input.draft.publishedUri || old.publicationClaimId !== input.draft.publicationClaimId
      || old.scheduleRecordKey !== input.draft.scheduleRecordKey || old.scheduleUri !== input.draft.scheduleUri || old.publishingRecordKey !== input.draft.publishingRecordKey) throw articleConflict();
    return previous;
  }
  if (previous?.deleted || (previous?.revision ?? 0) !== input.expectedRevision || (old?.publishedUri && old.publishedUri !== input.draft.publishedUri)
    || (old && locked(old) && (!sameArticleDraftContent(old, input.draft) || !sameBindings(previous!, input)
      || (old.publicationClaimId && locked(input.draft) && old.publicationClaimId !== input.draft.publicationClaimId)))) throw articleConflict();
  return storeSpaceRevision(actor, next, !previous);
}

export async function deleteCloudArticleDraft(actor: ArticleDraftActor, input: ArticleDraftDelete): Promise<ArticleDraftDocument> {
  if (!articleUUID.test(input.draftId) || !articleUUID.test(input.mutationId) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new Error("Invalid Article Draft Deletion.");
  const previous = await getSpaceArticle(actor, input.draftId);
  if (previous?.deleted && previous.mutationId === input.mutationId && previous.revision === input.expectedRevision + 1) {
    await purgeDeletedArticleFiles(actor, input.draftId);
    return previous;
  }
  if (previous?.deleted || previous?.mutationId === input.mutationId || (previous?.revision ?? 0) !== input.expectedRevision) throw articleConflict();
  const removed = await storeSpaceRevision(actor, { draftId: input.draftId, revision: input.expectedRevision + 1, mutationId: input.mutationId,
    updatedAt: new Date().toISOString(), deleted: true, attachments: [] }, !previous);
  await purgeDeletedArticleFiles(actor, input.draftId);
  return removed;
}
