import { afterEach, beforeEach, expect, it } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { IDBFactory } from "fake-indexeddb";
import type { ArticleDraftActor, ArticleDraftSyncState } from "@/lib/articles/articleDraftCloudTypes";
import { promoteRecoveryDraft } from "@/lib/articles/articleDraftRecovery";
import { applyRemoteArticleDraftDeletion, cacheRemoteArticleDraft, getArticleDraft, getArticleDraftAsset, getArticleDraftSyncState, listArticleDrafts, saveArticleDraft, saveArticleDraftAsset, tombstoneArticleDraft, updateArticleDraftSyncState } from "@/lib/articles/articleDraftStorage";
import type { ArticleDraft } from "@/lib/articles/articleDraftTypes";

const viewer = "did:plc:alice";
const actor: ArticleDraftActor = { viewerDid: viewer, session: { did: viewer } as unknown as OAuthSession };
const id = "11111111-1111-4111-8111-111111111111";
const asset = { id: "22222222-2222-4222-8222-222222222222", name: "photo.png", mimeType: "image/png", alt: "A view", width: 10, height: 20 };
const local: ArticleDraft = {
  id, title: "Offline draft", markdown: "Changes", path: "", excerpt: "", publicationUri: "", tags: [],
  createdAt: "2026-10-18T10:11:12Z", updatedAt: "2026-11-02T10:11:12Z", assets: [asset], coverAssetId: asset.id,
};
const originalIDB = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
beforeEach(() => Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: new IDBFactory() }));
afterEach(() => {
  if (originalIDB) Object.defineProperty(globalThis, "indexedDB", originalIDB);
  else Reflect.deleteProperty(globalThis, "indexedDB");
});
const blob = (contents: string) => new Blob([contents], { type: asset.mimeType });
const state: ArticleDraftSyncState = { draftId: id, serverRevision: 4, ackedLocalRevision: 0 };

it("preserves the browser's original image when adopting remote bytes under the same asset ID", async () => {
  const saved = await saveArticleDraft(viewer, { ...local, publishedUri: "at://example/article/published", scheduleRecordKey: "past" });
  await saveArticleDraftAsset(viewer, id, asset.id, blob("original private image"));
  await cacheRemoteArticleDraft(viewer, { ...local, title: "Current remote" }, saved.revision,
    { ...state, recoveryDraft: saved }, [{ assetId: asset.id, blob: blob("remote replacement") }]);
  const archived = (await getArticleDraftSyncState(viewer, id))!;
  await Promise.all([promoteRecoveryDraft(actor, archived), promoteRecoveryDraft(actor, archived)]);
  const rows = await listArticleDrafts(viewer);
  expect(rows).toHaveLength(2);
  const recovered = rows.find(row => row.id !== id)!;
  expect(recovered).toMatchObject({ title: "Offline draft (Recovered Copy)", markdown: "Changes", coverAssetId: asset.id });
  expect(recovered.publishedUri).toBeUndefined();
  expect(recovered.scheduleRecordKey).toBeUndefined();
  expect(await (await getArticleDraftAsset(viewer, recovered.id, asset.id))?.text()).toBe("original private image");
  expect(await (await getArticleDraftAsset(viewer, id, asset.id))?.text()).toBe("remote replacement");
  expect((await getArticleDraftSyncState(viewer, id))?.recoveryDraft).toBeUndefined();
  expect((await getArticleDraftSyncState(viewer, id))?.recoveryFiles).toBeUndefined();
  expect(await listArticleDrafts("did:plc:bob")).toEqual([]);
});

it("recovers a legacy tombstone body with its private image without reviving the original", async () => {
  await saveArticleDraft(viewer, local);
  await saveArticleDraftAsset(viewer, id, asset.id, blob("old image"));
  await applyRemoteArticleDraftDeletion(viewer, { ...state, deleted: true });
  await promoteRecoveryDraft(actor, (await getArticleDraftSyncState(viewer, id))!);
  const [recovered] = await listArticleDrafts(viewer);
  expect(await getArticleDraft(viewer, id)).toBeUndefined();
  expect((await getArticleDraftSyncState(viewer, id))?.deleted).toBe(true);
  expect(recovered.id).not.toBe(id);
  expect(await (await getArticleDraftAsset(viewer, recovered.id, asset.id))?.text()).toBe("old image");
});

it("leaves the recovery body available when a required image cannot be recovered", async () => {
  await updateArticleDraftSyncState(viewer, id, () => ({ ...state, deleted: true, recoveryDraft: local }));
  await expect(promoteRecoveryDraft(actor, (await getArticleDraftSyncState(viewer, id))!)).rejects.toThrow("photo.png");
  expect((await getArticleDraftSyncState(viewer, id))?.recoveryDraft).toEqual(local);
  expect(await listArticleDrafts(viewer)).toEqual([]);
});

it("honors an explicit source deletion and a newer recovery written by a second tab", async () => {
  const archived = { ...state, recoveryDraft: { ...local, assets: [], coverAssetId: undefined } };
  await updateArticleDraftSyncState(viewer, id, () => archived);
  await updateArticleDraftSyncState(viewer, id, () => ({ ...archived, recoveryDraft: { ...archived.recoveryDraft, title: "Newer edit" } }));
  await promoteRecoveryDraft(actor, archived);
  expect(await listArticleDrafts(viewer)).toEqual([]);
  expect((await getArticleDraftSyncState(viewer, id))?.recoveryDraft?.title).toBe("Newer edit");
  const latest = (await getArticleDraftSyncState(viewer, id))!;
  await tombstoneArticleDraft(viewer, id, crypto.randomUUID());
  await promoteRecoveryDraft(actor, latest);
  expect(await listArticleDrafts(viewer)).toEqual([]);
});

it("keeps a historical recovery snapshot when the same file ID now identifies a different image", async () => {
  await saveArticleDraft(viewer, { ...local, assets: [{ ...asset, width: 200 }] });
  await saveArticleDraftAsset(viewer, id, asset.id, blob("replacement image"));
  const archived = await updateArticleDraftSyncState(viewer, id, () => ({ ...state, recoveryDraft: local }));
  await expect(promoteRecoveryDraft(actor, archived)).rejects.toThrow("differs from the current draft");
  expect((await getArticleDraftSyncState(viewer, id))?.recoveryDraft).toEqual(local);
  expect(await listArticleDrafts(viewer)).toHaveLength(1);
});

it("does not turn a confirmed publication with identical recovered text into a new draft", async () => {
  const body = { ...local, assets: [], coverAssetId: undefined };
  const published = await saveArticleDraft(viewer, { ...body, publishedUri: "at://example/article/published" });
  const archived = await updateArticleDraftSyncState(viewer, id, () => ({ ...state, ackedLocalRevision: published.revision!, recoveryDraft: body }));
  await promoteRecoveryDraft(actor, archived);
  expect(await listArticleDrafts(viewer)).toEqual([published]);
  expect((await getArticleDraftSyncState(viewer, id))?.recoveryDraft).toBeUndefined();
});
