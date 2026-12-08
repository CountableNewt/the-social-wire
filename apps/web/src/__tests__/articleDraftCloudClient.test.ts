import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { IDBFactory } from "fake-indexeddb";
import * as Browser from "@/lib/articles/articleDraftStorage";
import { importBrowserArticleDrafts } from "@/lib/articles/browserArticleDraftImport";
import { downloadArticleSpaceAttachment, writeSpaceFile } from "@/lib/articles/articleDraftSpaceBytes";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Gateway from "@/lib/socialWireGatewayClient";
import * as Legacy from "@/lib/articles/articleDraftLegacyClient";
import * as Attachments from "@/lib/socialDraftAttachmentClient";
import { getCloudArticleDraft, listCloudArticleDrafts, putCloudArticleDraft, deleteCloudArticleDraft } from "@/lib/articles/articleDraftCloudClient";
import { getLegacyArticleDraft, listLegacyArticleDrafts } from "@/lib/articles/articleDraftLegacyClient";
import { personalSpaceClient, PersonalSpaceRequestError } from "@/lib/personalSpaceClient";
import { ARTICLE_DRAFT_CHUNK } from "@/lib/articles/articleDraftSpaceBytes";
import { ARTICLE_DRAFT_HEAD, ARTICLE_DRAFT_REVISION } from "@/lib/articles/articleDraftSpaceRepository";
import type { ArticleDraftActor, ArticleDraftDocument, ArticleDraftPut } from "@/lib/articles/articleDraftCloudTypes";

const did = "did:plc:alice", id = "11111111-1111-4111-8111-111111111111", mutationId = "22222222-2222-4222-8222-222222222222";
const draft = { id, title: "Private Article", markdown: "Private body", excerpt: "", path: "", tags: [], assets: [], publicationUri: "", createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-06T00:00:00Z" };
const input: ArticleDraftPut = { draft, expectedRevision: 0, mutationId, attachments: [] };
const document: ArticleDraftDocument = { draftId: id, revision: 1, deleted: false, mutationId, updatedAt: draft.updatedAt, draft, attachments: [] };

function fixture(legacy: ArticleDraftDocument[] = []) {
  const session = { did } as unknown as OAuthSession, actor: ArticleDraftActor = { viewerDid: did, session };
  const client = personalSpaceClient(session);
  const space = `at:space/${did}/app.thesocialwire.personal/self`;
  const rows = new Map<string, Record<string, unknown>>();
  spyOn(client, "ensure").mockResolvedValue(space);
  spyOn(client, "createRecord").mockImplementation(async (collection, key, value) => {
    if (rows.has(collection+"/"+key)) throw new PersonalSpaceRequestError(409, "RecordAlreadyExists");
    rows.set(collection+"/"+key, structuredClone(value as Record<string,unknown>));
    return { uri: space+"/"+did+"/"+collection+"/"+key, cid: "cid" };
  });
  spyOn(client, "getRecord").mockImplementation(async <T>(collection: string, key: string) => {
    const value = rows.get(collection+"/"+key);
    return value ? { value: structuredClone(value) as T, uri: space+"/"+did+"/"+collection+"/"+key, cid: "cid", space } : null;
  });
  spyOn(client, "deleteRecord").mockImplementation(async (collection, key) => { rows.delete(collection+"/"+key); });
  spyOn(client, "listRecords").mockImplementation(async collection => ({ records: [...rows].filter(([key]) => key.startsWith(collection+"/")).map(([key, value]) => ({
    uri: space+"/"+did+"/"+key, cid: "cid", space, value: structuredClone(value),
  })) }));
  const gateway = spyOn(Gateway, "gatewayFetch").mockImplementation(async (_session, path) => {
    if (path.endsWith("beginSpaceMigration")) return Response.json({ legacyWritesFrozen: true });
    if (path.includes(".list?")) return Response.json({ drafts: legacy });
    if (path.includes(".get?")) return legacy.length ? Response.json(legacy[0]) : Response.json({ error: "NotFound", message: "Private article draft not found" }, { status: 404 });
    throw new Error("Unexpected legacy mutation");
  });
  return { rows, actor, client, gateway };
}
const originalDatabase = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
afterEach(() => {
  mock.restore();
  if (originalDatabase) Object.defineProperty(globalThis, "indexedDB", originalDatabase);
  else Reflect.deleteProperty(globalThis, "indexedDB");
});

const cover = { id: mutationId, name: "cover.png", mimeType: "image/png", width: 240, height: 180, alt: "An unpublished cover" };
const withCover = { ...draft, markdown: "Local first draft", coverAssetId: cover.id, assets: [cover] };
async function seedBrowserV1(blob?: Blob) {
  const db = new IDBFactory();
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: db });
  await new Promise<void>((resolve, reject) => {
    const open = db.open("the-social-wire.article-drafts.v1", 1);
    open.onupgradeneeded = () => {
      const drafts = open.result.createObjectStore("drafts", { keyPath: ["viewerDid", "draftId"] });
      drafts.createIndex("viewer", "viewerDid");
      for (const owner of [did, "did:plc:bob"]) drafts.put({ viewerDid: owner, draftId: id, draft: { ...withCover, markdown: owner === did ? withCover.markdown : "Bob's private article" } });
      const assets = open.result.createObjectStore("assets", { keyPath: ["viewerDid", "draftId", "assetId"] });
      assets.createIndex("draft", ["viewerDid", "draftId"]);
      if (blob) assets.put({ viewerDid: did, draftId: id, assetId: cover.id, blob });
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => { open.result.close(); resolve(); };
  });
}

it("imports a v1 owner's browser draft and cover after another device completed migration, then checks only dirty drafts", async () => {
  const bytes = new Blob(["Chrome-only cover"], { type: cover.mimeType });
  await seedBrowserV1(bytes);
  const { actor, client, gateway } = fixture();
  client.accountMigrationComplete = true;
  const pending = await Browser.browserDraftsToImport(did);
  expect(pending).toEqual([id]);
  await importBrowserArticleDrafts(actor, pending, () => {});
  const remote = await getCloudArticleDraft(actor, id);
  expect(remote?.draft).toEqual(withCover);
  expect(await (await downloadArticleSpaceAttachment(actor, remote!.attachments[0].asset, id)).text()).toBe(await bytes.text());
  expect(await Browser.browserDraftsToImport(did)).toEqual([]);
  expect(await Browser.browserDraftsToImport("did:plc:bob")).toEqual([id]);
  expect((await Browser.getArticleDraft("did:plc:bob", id))?.markdown).toBe("Bob's private article");
  const original = await Browser.getArticleDraft(did, id);
  await Browser.saveArticleDraft(did, { ...original!, markdown: "Edited offline", updatedAt: "2027-01-01T00:00:00Z" });
  await importBrowserArticleDrafts(actor, await Browser.browserDraftsToImport(did), () => {});
  expect((await getCloudArticleDraft(actor, id))?.draft?.markdown).toBe("Edited offline");
  expect(await Browser.browserDraftsToImport(did)).toEqual([]);
  expect(gateway).not.toHaveBeenCalled();
  expect(client.listRecords).not.toHaveBeenCalled();
});

it("imports a conflicting browser body and cover as a second private draft without replacing the newer original", async () => {
  await seedBrowserV1(new Blob(["Original cover"], { type: cover.mimeType }));
  const { actor, client, gateway } = fixture();
  client.accountMigrationComplete = true;
  const newer = { ...draft, markdown: "Newer Space body", updatedAt: "2027-01-01T00:00:00Z" };
  await putCloudArticleDraft(actor, { ...input, draft: newer });
  await importBrowserArticleDrafts(actor, [id], () => {});
  const drafts = await Browser.listArticleDrafts(did);
  expect(drafts).toHaveLength(2);
  const restored = drafts.find(draft => draft.id !== id)!;
  expect((await getCloudArticleDraft(actor, id))?.draft).toEqual(newer);
  const copy = await getCloudArticleDraft(actor, restored.id);
  expect(copy?.draft?.markdown).toBe(withCover.markdown);
  expect(await (await downloadArticleSpaceAttachment(actor, copy!.attachments[0].asset, restored.id)).text()).toBe("Original cover");
  expect(await Browser.browserDraftsToImport(did)).toEqual([]);
  expect(client.listRecords).not.toHaveBeenCalled();
  expect(gateway).not.toHaveBeenCalled();
});

it("moves a v1 draft colliding with a remote tombstone exactly once and leaves the original deleted", async () => {
  await seedBrowserV1(new Blob(["Surviving cover"], { type: cover.mimeType }));
  const { actor, client } = fixture();
  client.accountMigrationComplete = true;
  await putCloudArticleDraft(actor, input);
  await deleteCloudArticleDraft(actor, { draftId: id, expectedRevision: 1, mutationId: crypto.randomUUID() });
  await importBrowserArticleDrafts(actor, [id], () => {});
  const drafts = await Browser.listArticleDrafts(did);
  expect(drafts).toHaveLength(1);
  expect(drafts[0].id).not.toBe(id);
  const recovered = await getCloudArticleDraft(actor, drafts[0].id);
  expect(recovered?.draft?.markdown).toBe(withCover.markdown);
  expect((await getCloudArticleDraft(actor, id))?.deleted).toBe(true);
  expect(await (await downloadArticleSpaceAttachment(actor, recovered!.attachments[0].asset, drafts[0].id)).text()).toBe("Surviving cover");
  expect(await Browser.browserDraftsToImport(did)).toEqual([]);
});

it("retains a missing attachment and an old AppView receipt for retry without claiming a successful import", async () => {
  await seedBrowserV1();
  const { actor, client, gateway } = fixture();
  client.accountMigrationComplete = true;
  await Browser.updateArticleDraftSyncState(did, id, () => ({ draftId: id, serverRevision: 7, ackedLocalRevision: 0 }));
  await expect(importBrowserArticleDrafts(actor, [id], () => {})).rejects.toThrow(/missing/i);
  expect(await Browser.browserDraftsToImport(did)).toEqual([id]);
  expect((await Browser.getArticleDraft(did, id))?.markdown).toBe(withCover.markdown);
  expect(await getCloudArticleDraft(actor, id)).toBeUndefined();
  expect((await Browser.getArticleDraftSyncState(did, id))?.verifiedSpaceRevision).toBeUndefined();
  await Browser.saveArticleDraftAsset(did, id, cover.id, new Blob(["Restored"], { type: cover.mimeType }));
  await importBrowserArticleDrafts(actor, [id], () => {});
  expect((await getCloudArticleDraft(actor, id))?.revision).toBe(1);
  expect(await Browser.browserDraftsToImport(did)).toEqual([]);
  expect(gateway).not.toHaveBeenCalled();
  expect(client.listRecords).not.toHaveBeenCalled();
});


it("exposes legacy HTTP failures and cannot mistake a missing endpoint for an absent draft", async () => {
  const { actor, gateway } = fixture();
  for (const body of [null, "<html>Proxy Error</html>"]) {
    gateway.mockResolvedValueOnce(new Response(body, { status: 404 }));
    await expect(getLegacyArticleDraft(actor, id)).rejects.toMatchObject({ status: 404 });
  }
  gateway.mockResolvedValueOnce(Response.json({ error: "Quota", message: "Private quota exceeded" }, { status: 413 }));
  await expect(listLegacyArticleDrafts(actor)).rejects.toMatchObject({ status: 413, code: "Quota" });
  gateway.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(listLegacyArticleDrafts(actor)).rejects.toThrow("Sign in again");
});

it("freezes legacy writes first, copies metadata and private files, and verifies file contents independently", async () => {
  const data = new Blob(["private image".repeat(5000)], { type: "image/png" });
  const asset = { assetId: mutationId, name: "cover.png", contentType: data.type, byteLength: data.size, sha256: await Attachments.draftAttachmentSHA256(data), kind: "photo" as const, state: "ready" as const };
  const previous = { ...document, revision: 7, attachments: [{ localAssetId: mutationId, asset }], draft: { ...draft, coverAssetId: mutationId,
    assets: [{ id: mutationId, alt: "cover", name: asset.name, mimeType: asset.contentType, width: 100, height: 100 }] } };
  const { actor, rows, gateway } = fixture([previous]);
  const download = spyOn(Attachments, "downloadDraftAttachment").mockResolvedValue(data);
  expect(await listCloudArticleDrafts(actor, true)).toEqual([previous]);
  expect(gateway.mock.calls[0][1]).toEndWith(".beginSpaceMigration");
  expect([...rows.keys()].filter(key => key.includes(asset.sha256))).toHaveLength(2);
  expect(await listCloudArticleDrafts(actor, true)).toEqual([previous]);
  expect(download).toHaveBeenCalledTimes(1);
  rows.delete(ARTICLE_DRAFT_CHUNK+"/"+id+":"+asset.sha256+":1");
  await expect(listCloudArticleDrafts(actor, true)).rejects.toThrow("incomplete");
});

async function legacyWithCover(bytes: Blob): Promise<ArticleDraftDocument> {
  const asset = { assetId: "77777777-7777-4777-8777-777777777777", name: cover.name, contentType: cover.mimeType,
    byteLength: bytes.size, sha256: await Attachments.draftAttachmentSHA256(bytes), kind: "photo" as const, state: "ready" as const };
  return { ...document, draft: withCover, attachments: [{ localAssetId: cover.id, asset }] };
}

it("resumes from verified Space bytes when a previous attempt stopped before the draft head", async () => {
  const bytes = new Blob(["a".repeat(40000)], { type: cover.mimeType });
  const legacy = await legacyWithCover(bytes);
  const { rows, actor, client } = fixture([legacy]);
  const asset = legacy.attachments[0].asset;
  await writeSpaceFile(actor, id, bytes, asset);
  const download = spyOn(Attachments, "downloadDraftAttachment").mockRejectedValue(new Error("Legacy bytes are unavailable"));
  const create = spyOn(client, "createRecord");
  create.mockClear();
  expect(await listCloudArticleDrafts(actor, true)).toEqual([legacy]);
  expect(download).not.toHaveBeenCalled();
  expect(create.mock.calls.some(([collection, key]) => collection === ARTICLE_DRAFT_CHUNK && key.includes(asset.sha256))).toBe(false);
  expect(rows.has(ARTICLE_DRAFT_HEAD + "/" + id)).toBe(true);
});

it("refuses an existing unverified Space file even when its chunk keys and length match", async () => {
  const bytes = new Blob(["abc"], { type: cover.mimeType });
  const legacy = await legacyWithCover(bytes);
  const { rows, actor } = fixture([legacy]);
  const asset = legacy.attachments[0].asset;
  await writeSpaceFile(actor, id, bytes, asset);
  rows.get(ARTICLE_DRAFT_CHUNK + "/" + id + ":" + asset.sha256 + ":0")!.data = btoa("bad");
  await expect(listCloudArticleDrafts(actor, true)).rejects.toThrow("checksum differs");
  expect(rows.has(ARTICLE_DRAFT_HEAD + "/" + id)).toBe(false);
  expect(await getLegacyArticleDraft(actor, id)).toEqual(legacy);
});

it("propagates Space transport errors and resumes a partial file without replacing its verified chunks", async () => {
  const bytes = new Blob(["a".repeat(40000)], { type: cover.mimeType });
  const legacy = await legacyWithCover(bytes);
  const { rows, actor, client } = fixture([legacy]);
  const asset = legacy.attachments[0].asset;
  const key = id + ":" + asset.sha256 + ":";
  await writeSpaceFile(actor, id, bytes, asset);
  rows.delete(ARTICLE_DRAFT_CHUNK + "/" + key + "1");
  const get = (client.getRecord as ReturnType<typeof mock<typeof client.getRecord>>).getMockImplementation()!;
  let interrupted = true;
  spyOn(client, "getRecord").mockImplementation(async (collection, rkey) => {
    if (collection === ARTICLE_DRAFT_CHUNK && rkey === key+"1" && interrupted) throw new PersonalSpaceRequestError(503, "Unavailable");
    return get(collection, rkey);
  });
  const download = spyOn(Attachments, "downloadDraftAttachment").mockResolvedValue(bytes);
  await expect(listCloudArticleDrafts(actor, true)).rejects.toBeInstanceOf(PersonalSpaceRequestError);
  expect(download).not.toHaveBeenCalled();
  expect(rows.has(ARTICLE_DRAFT_HEAD + "/" + id)).toBe(false);
  interrupted = false;
  const create = spyOn(client, "createRecord");
  create.mockClear();
  expect(await listCloudArticleDrafts(actor, true)).toEqual([legacy]);
  const writtenParts = create.mock.calls.filter(([collection, rkey]) => collection === ARTICLE_DRAFT_CHUNK && rkey.startsWith(key));
  expect(writtenParts.map(([, rkey]) => rkey)).toEqual([key+"1"]);
  expect(download).toHaveBeenCalledTimes(1);
});

it("recovers a missing legacy attachment from the owner's matching browser bytes and verifies the Space file", async () => {
  const bytes = new Blob(["original"], { type: cover.mimeType });
  await seedBrowserV1(bytes);
  const legacy = await legacyWithCover(bytes);
  const { actor } = fixture([legacy]);
  spyOn(Attachments, "downloadDraftAttachment").mockRejectedValue(Object.assign(new Error("Private draft storage unavailable"), { status: 503, error: "AttachmentBytesMissing" }));
  expect(await listCloudArticleDrafts(actor, true)).toEqual([legacy]);
  expect(await (await downloadArticleSpaceAttachment(actor, legacy.attachments[0].asset, id)).text()).toBe("original");
  expect(await (await Browser.getArticleDraftAsset(did, id, cover.id))?.text()).toBe("original");
});

it.each([
  ["mismatched hash", new Blob(["changed!"], { type: cover.mimeType }), 503],
  ["mismatched length", new Blob(["short"], { type: cover.mimeType }), 503],
  ["mismatched MIME type", new Blob(["original"], { type: "image/jpeg" }), 503],
  ["a lost authorization grant", new Blob(["original"], { type: cover.mimeType }), 403],
] as const)("keeps the frozen and local drafts pending for %s", async (_case, cached, status) => {
  const original = new Blob(["original"], { type: cover.mimeType });
  await seedBrowserV1(cached);
  await Browser.saveArticleDraftAsset("did:plc:bob", id, cover.id, original);
  const legacy = await legacyWithCover(original);
  const { actor, rows } = fixture([legacy]);
  const failure = Object.assign(new Error("Private draft request failed"), { status });
  spyOn(Attachments, "downloadDraftAttachment").mockRejectedValue(failure);
  await expect(listCloudArticleDrafts(actor, true)).rejects.toThrow(failure.message);
  expect(rows.size).toBe(0);
  expect(await getLegacyArticleDraft(actor, id)).toEqual(legacy);
  const preserved = await Browser.getArticleDraftAsset(did, id, cover.id);
  expect(preserved?.type).toBe(cached.type);
  expect(await preserved?.text()).toBe(await cached.text());
});

it("leaves legacy files and draft intact when a chunk fails readback and resumes on retry", async () => {
  const { actor, client, rows } = fixture([document]);
  const get = (client.getRecord as ReturnType<typeof mock<typeof client.getRecord>>).getMockImplementation()!;
  let drop = true;
  spyOn(client, "getRecord").mockImplementation(async (collection, key) => {
    if (drop && collection === ARTICLE_DRAFT_CHUNK && rows.has(collection+"/"+key)) { drop = false; return null; }
    return get(collection,key);
  });
  await expect(listCloudArticleDrafts(actor)).rejects.toThrow("readback failed");
  expect(rows.has(ARTICLE_DRAFT_HEAD+"/"+id)).toBe(false);
  expect(await listCloudArticleDrafts(actor)).toEqual([document]);
});

it("uses immutable revision slots for concurrent saves, retries, publication claims and deletion", async () => {
  const { actor, rows } = fixture();
  expect(await putCloudArticleDraft(actor, input)).toEqual(document);
  expect(await putCloudArticleDraft(actor, input)).toEqual(document);
  await expect(putCloudArticleDraft(actor, { ...input, draft: { ...draft, markdown: "different" } })).rejects.toMatchObject({ code: "Conflict" });
  const claim = { ...input, expectedRevision: 1, mutationId: crypto.randomUUID(), draft: { ...draft, publishingRecordKey: "post", publicationClaimId: crypto.randomUUID() } };
  const alternate = { ...claim, mutationId: crypto.randomUUID() };
  const results = await Promise.allSettled([putCloudArticleDraft(actor, claim), putCloudArticleDraft(actor, alternate)]);
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect(rows.has(ARTICLE_DRAFT_REVISION+"/"+id+":2")).toBe(true);
  await expect(putCloudArticleDraft(actor, { ...claim, expectedRevision: 2, mutationId: crypto.randomUUID(), draft: { ...draft, markdown: "other writer" } })).rejects.toMatchObject({ status: 409 });
  const deletion = { draftId: id, expectedRevision: 2, mutationId: crypto.randomUUID() };
  const deleted = await deleteCloudArticleDraft(actor, deletion);
  expect(deleted.deleted).toBe(true);
  expect([...rows.keys()].filter(key => key.startsWith(ARTICLE_DRAFT_CHUNK+"/"))).toHaveLength(0);
  expect(await deleteCloudArticleDraft(actor, deletion)).toEqual(deleted);
  expect(await getCloudArticleDraft(actor,id)).toEqual(deleted);
  await expect(putCloudArticleDraft(actor, { ...input, expectedRevision: 3 })).rejects.toMatchObject({ status: 409 });
});

it("refuses unsupported Spaces, missing fences, divergent imported revisions, and ambiguous inventories", async () => {
  const { actor, client, gateway } = fixture([document]);
  spyOn(client, "ensure").mockResolvedValueOnce(null);
  await expect(listCloudArticleDrafts(actor)).rejects.toThrow("must support");
  expect(gateway).not.toHaveBeenCalled();
  gateway.mockResolvedValueOnce(Response.json({}));
  await expect(listCloudArticleDrafts(actor)).rejects.toThrow("confirm");
  expect(await listCloudArticleDrafts(actor)).toEqual([document]);
  spyOn(Legacy, "listLegacyArticleDrafts").mockResolvedValue([{ ...document, draft: { ...draft, markdown: "changed legacy content" } }]);
  await expect(listCloudArticleDrafts(actor, true)).rejects.toMatchObject({ status: 409 });
  mock.restore();
  const retry = fixture();
  retry.gateway.mockImplementation(async () => Response.json({ drafts: [], cursor: id }));
  await expect(listLegacyArticleDrafts(retry.actor)).rejects.toThrow("Pagination Repeated");
});

it("streams independent private drafts in bounded batches after migration and still audits the legacy source on request", async () => {
  const { actor, client, rows, gateway } = fixture();
  client.accountMigrationComplete = true;
  const ids = Array.from({ length: 6 }, () => crypto.randomUUID());
  for (const draftId of ids) rows.set(ARTICLE_DRAFT_HEAD + "/" + draftId, {
    $type: ARTICLE_DRAFT_HEAD, version: 1, draftId, revision: 1, mutationId, updatedAt: draft.updatedAt, deleted: true,
  });

  let release!: () => void, batchStarted!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const firstBatch = new Promise<void>(resolve => { batchStarted = resolve; });
  const observed = new Set<string>();
  const listing = listCloudArticleDrafts(actor, false, async doc => {
    observed.add(doc.draftId);
    if (observed.size === 4) batchStarted();
    await blocked;
  });
  await firstBatch;
  expect([...observed].sort()).toEqual(ids.slice(0, 4).sort());
  release();
  expect((await listing).map(doc => doc.draftId)).toEqual(ids);
  expect(gateway).not.toHaveBeenCalled();
  await listCloudArticleDrafts(actor, true);
  expect(gateway.mock.calls.some(([, path]) => path.endsWith("beginSpaceMigration"))).toBe(true);
  expect(gateway.mock.calls.some(([, path]) => path.includes(".list?"))).toBe(true);
});
