import { gatewayFetch } from "@/lib/socialWireGatewayClient";
import { awaitWithAbort } from "@/lib/awaitWithAbort";
import { privateDraftRequestFailure } from "@/lib/privateDraftRequestFailure";
import { ArticleDraftRequestError, articleUUID, assertArticleDraftActor, validateDraftDocument } from "./articleDraftValidation";
import type { ArticleDraftActor, ArticleDraftDocument } from "./articleDraftCloudTypes";
async function request(actor: ArticleDraftActor, method: string, init: RequestInit = {}, missing = false): Promise<unknown> {
  assertArticleDraftActor(actor);
  const timeout = new AbortController(), timer = setTimeout(() => timeout.abort(new Error("Article Draft Sync Timed Out. Your Local Copy Is Safe. Retry to Reconcile.")), 30_000);
  const signal = actor.signal ? AbortSignal.any([actor.signal, timeout.signal]) : timeout.signal;
  try {
    return await awaitWithAbort((async () => {
      const response = await gatewayFetch(actor.session, `${prefix}${method}`, { ...init, signal, cache: "no-store", redirect: "error" });
      assertArticleDraftActor(actor);
      if (missing && response.status === 404) {
        const error = await response.clone().json().catch(() => null);
        if (error?.error === "NotFound" && error.message === "Private article draft not found") return undefined;
      }
      if (!response.ok) {
        const operation = ({ get: "Loading the private draft", list: "Loading private drafts", beginSpaceMigration: "Preparing article draft migration" } as Record<string, string>)[method.split("?")[0]] ?? "Private draft sync";
        const failure = await privateDraftRequestFailure(response, operation);
        assertArticleDraftActor(actor);
        throw new ArticleDraftRequestError(failure.message, response.status, failure.code);
      }
      const value = await response.json();
      assertArticleDraftActor(actor);
      return value;
    })(), signal);
  } finally { clearTimeout(timer); assertArticleDraftActor(actor); }
}
const prefix = "/xrpc/app.thesocialwire.articleDraft.";

export async function freezeLegacyArticleDrafts(actor: ArticleDraftActor) {
  const result = await request(actor, "beginSpaceMigration", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }) as { legacyWritesFrozen?: boolean };
  if (result?.legacyWritesFrozen !== true) throw new Error("Could not confirm the article draft migration. Retry before editing.");
}
export async function getLegacyArticleDraft(actor: ArticleDraftActor, draftId: string): Promise<ArticleDraftDocument | undefined> {
  if (!articleUUID.test(draftId)) throw new Error("Invalid Article Draft ID.");
  const result = await request(actor, `get?draftId=${encodeURIComponent(draftId)}`, {}, true);
  return result === undefined ? undefined : validateDraftDocument(result, draftId);
}
export async function listLegacyArticleDrafts(actor: ArticleDraftActor): Promise<ArticleDraftDocument[]> {
  const records = new Map<string, ArticleDraftDocument>(), cursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 100; page++) {
    const query = new URLSearchParams({ limit: "20" }); if (cursor) query.set("cursor", cursor);
    const result = await request(actor, `list?${query}`) as { drafts: unknown[]; cursor?: string };
    if (!Array.isArray(result.drafts) || result.drafts.length > 20 || result.cursor !== undefined && !articleUUID.test(result.cursor)) throw new Error("Invalid Article Draft List Response.");
    for (const value of result.drafts) {
      const row = validateDraftDocument(value);
      if (records.has(row.draftId)) throw new Error("Private article draft inventory repeated a draft.");
      records.set(row.draftId, row);
    }
    cursor = result.cursor;
    if (!cursor) return [...records.values()];
    if (cursors.has(cursor)) throw new Error("Article Draft Pagination Repeated. Your Local Copy Is Safe.");
    cursors.add(cursor);
  }
  throw new Error("Article Draft Pagination Did Not Finish.");
}

/** Frozen SQL drafts predate PDS Spaces. A private preference alone cannot prove they were imported. */
export async function hasLegacyArticleDrafts(actor: ArticleDraftActor): Promise<boolean> {
  await freezeLegacyArticleDrafts(actor);
  const result = await request(actor, "list?limit=1") as { drafts?: unknown[]; cursor?: string };
  if (!Array.isArray(result?.drafts) || result.drafts.length > 1 || result.cursor !== undefined && !articleUUID.test(result.cursor))
    throw new Error("Invalid article draft migration inventory.");
  return result.drafts.length > 0 || result.cursor !== undefined;
}
