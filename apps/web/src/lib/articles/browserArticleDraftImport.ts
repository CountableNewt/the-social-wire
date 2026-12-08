import { getCloudArticleDraft } from "./articleDraftCloudClient";
import type { ArticleDraftActor } from "./articleDraftCloudTypes";
import { sameArticleDraftContent } from "./articleDraftPublicationGuard";
import { localAssets, promoteRecoveryDraft } from "./articleDraftRecovery";
import { downloadArticleSpaceAttachment } from "./articleDraftSpaceBytes";
import {
  browserDraftsToImport,
  getArticleDraft,
  getArticleDraftSyncState,
  updateArticleDraftSyncState,
} from "./articleDraftStorage";
import { assertArticleDraftActor } from "./articleDraftValidation";

async function verifyBrowserDraft(actor: ArticleDraftActor, id: string) {
  const [document, local, synced] = await Promise.all([
    getCloudArticleDraft(actor, id),
    getArticleDraft(actor.viewerDid, id),
    getArticleDraftSyncState(actor.viewerDid, id),
  ]);
  assertArticleDraftActor(actor);
  if (!local && synced?.deleted && !synced.pending) return;
  if (!document?.draft || !local || !synced || synced.pending || document.revision !== synced.serverRevision ||
      local.revision !== synced.ackedLocalRevision || !sameArticleDraftContent(local, document.draft)) {
    throw new Error("The browser draft changed during import. Retry to verify its latest edit.");
  }
  for (const file of await localAssets(actor, local)) {
    const binding = document.attachments.find(binding => binding.localAssetId === file.assetId);
    if (!binding || binding.asset.sha256 !== file.sha256) {
      throw new Error("The private attachment differs from the browser copy. The local file is preserved.");
    }
    await downloadArticleSpaceAttachment(actor, binding.asset, id);
  }
  assertArticleDraftActor(actor);
  await updateArticleDraftSyncState(actor.viewerDid, id, current => {
    if (!current || current.pending || current.serverRevision !== synced.serverRevision || current.ackedLocalRevision !== synced.ackedLocalRevision) {
      return current ?? synced;
    }
    return { ...current, verifiedSpaceRevision: document.revision };
  });
}

export async function importBrowserArticleDrafts(actor: ArticleDraftActor, ids: string[], progress: (label: string) => void) {
  const { syncArticleDraft } = await import("./articleDraftSync");
  actor = { ...actor, preserveBrowserConflicts: true };
  let remaining = ids;
  // A conflict can produce a separate recovered draft and another tab can save while we verify.
  for (let pass = 0; remaining.length && pass < 4; pass++) {
    for (const [index, id] of remaining.entries()) {
      assertArticleDraftActor(actor);
      progress(`Moving browser article draft ${index + 1} of ${remaining.length}…`);
      const state = await getArticleDraftSyncState(actor.viewerDid, id);
      if (state?.recoveryDraft) await promoteRecoveryDraft(actor, state);
      if (state?.deleted && !state.pending) continue;
      await syncArticleDraft(actor, id);
      await verifyBrowserDraft(actor, id);
    }
    remaining = await browserDraftsToImport(actor.viewerDid);
  }
  if (remaining.length) throw new Error("Browser drafts are still changing. Retry to finish importing them.");
}
