import type { ArticleDraftActor, ArticleDraftDocument, ArticleDraftPayload } from "./articleDraftCloudTypes";

export const articleUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function assertArticleDraftActor(actor: ArticleDraftActor): void {
  actor.signal?.throwIfAborted();
  if (!actor.viewerDid || actor.viewerDid !== actor.session.did) throw new Error("Your Account Changed. Reopen Articles.");
  actor.assertCurrentActor?.();
}
export class ArticleDraftRequestError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) { super(message); }
}
export function validateArticleDraftPayload(value: unknown): ArticleDraftPayload {
  const draft = value as ArticleDraftPayload;
  if (!draft || !articleUUID.test(draft.id) || ![draft.title, draft.markdown, draft.excerpt, draft.path, draft.publicationUri, draft.createdAt, draft.updatedAt].every(value => typeof value === "string") || !Number.isFinite(Date.parse(draft.createdAt)) || !Number.isFinite(Date.parse(draft.updatedAt)) || !Array.isArray(draft.tags) || !draft.tags.every(value => typeof value === "string") || !Array.isArray(draft.assets)) throw new Error("Invalid Private Article Draft.");
  for (const value of [draft.coverAssetId, draft.publishedUri, draft.scheduleRecordKey, draft.scheduleUri, draft.publishingRecordKey, draft.publicationClaimId]) if (value !== undefined && typeof value !== "string") throw new Error("Invalid Private Article Draft Metadata.");
  if (draft.publicationClaimId !== undefined && !articleUUID.test(draft.publicationClaimId)) throw new Error("Invalid Article Publication Claim.");
  if (draft.publishingRecordKey && !draft.publicationClaimId) throw new Error("The publication claim is missing.");
  if (draft.tags.length > 100 || draft.tags.some(tag => new TextEncoder().encode(tag).length > 256) || draft.assets.length > 200) throw new Error("Invalid private article draft metadata limits.");
  const assetIds = new Set(draft.assets.map(asset => asset?.id));
  if (assetIds.size !== draft.assets.length || draft.coverAssetId !== undefined && !assetIds.has(draft.coverAssetId)) throw new Error("Invalid private article cover or duplicate asset.");
  if (draft.assets.some(asset => !asset || !articleUUID.test(asset.id) || ![asset.alt, asset.name, asset.mimeType].every(value => typeof value === "string") || !Number.isFinite(asset.width) || !Number.isFinite(asset.height) || asset.width <= 0 || asset.height <= 0 || asset.width > 100_000 || asset.height > 100_000 || !["image/jpeg", "image/png", "image/gif", "image/webp"].includes(asset.mimeType))) throw new Error("Invalid Private Article Draft Assets.");
  if (new TextEncoder().encode(JSON.stringify(draft)).length > 512 * 1024) throw new Error("This Private Article Draft Exceeds the Sync Size Limit. Your Local Copy Is Safe.");
  return draft;
}
export function validateDraftDocument(value: unknown, expectedId?: string): ArticleDraftDocument {
  const result = value as ArticleDraftDocument;
  if (!result || !articleUUID.test(result.draftId) || expectedId && expectedId !== result.draftId || !Number.isSafeInteger(result.revision) || result.revision < 1 || typeof result.deleted !== "boolean" || !articleUUID.test(result.mutationId) || !Number.isFinite(Date.parse(result.updatedAt)) || !Array.isArray(result.attachments)) throw new Error("Invalid Private Article Draft Response.");
  if (result.deleted) {
    if (result.draft !== undefined || result.attachments.length) throw new Error("Invalid Deleted Article Draft Response.");
  } else {
    if (validateArticleDraftPayload(result.draft).id !== result.draftId) throw new Error("Private Article Draft Identity Does Not Match.");
    const descriptors = new Map(result.draft!.assets.map(asset => [asset.id, asset]));
    const ids = new Set<string>();
    for (const binding of result.attachments) {
      const asset = binding.asset;
      if (!articleUUID.test(binding.localAssetId) || ids.has(binding.localAssetId) || !asset || !articleUUID.test(asset.assetId) || asset.state !== "ready" || typeof asset.name !== "string" || typeof asset.contentType !== "string" || !/^[\w.+-]+\/[\w.+-]+$/.test(asset.contentType) || !["photo", "video", "gif", "poster", "caption"].includes(asset.kind) || !Number.isSafeInteger(asset.byteLength) || asset.byteLength <= 0 || !/^[0-9a-f]{64}$/.test(asset.sha256)) throw new Error("Invalid Private Article Draft Attachment.");
      const descriptor = descriptors.get(binding.localAssetId);
      if (!descriptor || descriptor.mimeType !== asset.contentType || descriptor.name !== asset.name || asset.kind !== "photo" || asset.byteLength > 1_000_000) throw new Error("The private article image differs from its draft binding.");
      ids.add(binding.localAssetId);
    }
    if (result.draft!.assets.some(asset => !ids.has(asset.id)) || ids.size !== result.draft!.assets.length) throw new Error("Private Article Draft Attachments Are Incomplete.");
  }
  return result;
}
