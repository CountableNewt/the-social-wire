import { draftAttachmentSHA256 } from "../socialDraftAttachmentClient";
import type { ArticleDraftActor, ArticleDraftDocument, ArticleDraftSyncState } from "./articleDraftCloudTypes";
import { articleDraftContent, sameArticleDraftContent } from "./articleDraftPublicationGuard";
import { clearMatchingArticleDraftRecovery, getArticleDraft, getArticleDraftAsset, saveRecoveredArticleDraft } from "./articleDraftStorage";
import type { ArticleDraft } from "./articleDraftTypes";
import { assertArticleDraftActor } from "./articleDraftValidation";

export async function localAssets(actor: ArticleDraftActor, draft: ArticleDraft, backups?: ArticleDraftSyncState["recoveryFiles"]) {
  const files = [];
  for (const asset of draft.assets ?? []) {
    const stored = backups?.find(file => file.assetId === asset.id);
    const blob = stored?.blob ?? await getArticleDraftAsset(actor.viewerDid, draft.id, asset.id);
    assertArticleDraftActor(actor);
    if (!blob || !blob.size || blob.type !== asset.mimeType) {
      throw new Error(`The browser copy of “${asset.name}” is missing or differs from its draft. Restore the original image and retry.`);
    }
    files.push({ assetId: asset.id, blob, sha256: await draftAttachmentSHA256(blob) });
  }
  return files;
}

/** Retries and simultaneous tabs recover exactly one copy of each distinct body and its image bytes. */
export async function preserveBrowserDraft(actor: ArticleDraftActor, draft: ArticleDraft, remote?: ArticleDraftDocument, recovery?: ArticleDraftSyncState) {
  assertArticleDraftActor(actor);
  if (recovery?.deleteRequested) return;
  const files = await localAssets(actor, draft, recovery?.recoveryFiles);
  if (remote?.draft && sameArticleDraftContent(remote.draft, draft) && files.every(file =>
    remote.attachments.some(binding => binding.localAssetId === file.assetId && binding.asset.sha256 === file.sha256))) return;

  const snapshot = JSON.stringify([actor.viewerDid, articleDraftContent(draft), files.map(file => file.sha256)]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(snapshot))).slice(0, 16);
  digest[6] = (digest[6] & 15) | 0x80;
  digest[8] = (digest[8] & 63) | 0x80;
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  const copy: ArticleDraft = { ...draft, id, title: draft.title ? draft.title + " (Recovered Copy)" : "Recovered Draft", revision: 1 };
  delete copy.publishedUri;
  delete copy.publishingRecordKey;
  delete copy.publicationClaimId;
  delete copy.scheduleRecordKey;
  delete copy.scheduleUri;
  assertArticleDraftActor(actor);
  await saveRecoveredArticleDraft(actor.viewerDid, copy, files, draft, !!recovery);
}

export async function promoteRecoveryDraft(actor: ArticleDraftActor, state: ArticleDraftSyncState) {
  if (!state.recoveryDraft || state.deleteRequested) return;
  assertArticleDraftActor(actor);
  const snapshot = state.recoveryDraft;
  if (state.draftId !== snapshot.id) throw new Error("The browser recovery belongs to a different draft.");
  // Before byte backups existed, a remote image could replace one stored under the same ID.
  // An incompatible descriptor cannot establish that the remaining bytes belong to this snapshot.
  const current = await getArticleDraft(actor.viewerDid, snapshot.id);
  for (const asset of snapshot.assets ?? []) {
    if (state.recoveryFiles?.some(file => file.assetId === asset.id)) continue;
    const other = current?.assets?.find(file => file.id === asset.id);
    if (other && (other.width !== asset.width || other.height !== asset.height || other.mimeType !== asset.mimeType)) {
      throw new Error(`The original browser image “${asset.name}” differs from the current draft. Restore the original image and retry.`);
    }
  }
  if (current?.revision !== undefined && current.revision === state.ackedLocalRevision && sameArticleDraftContent(current, snapshot)) {
    const files = await localAssets(actor, snapshot, state.recoveryFiles);
    if (files.every(file => state.assets?.some(binding => binding.localAssetId === file.assetId && binding.asset.sha256 === file.sha256))) {
      assertArticleDraftActor(actor);
      await clearMatchingArticleDraftRecovery(actor.viewerDid, snapshot, current.revision, state.serverRevision);
      return;
    }
  }
  await preserveBrowserDraft(actor, snapshot, undefined, state);
}
