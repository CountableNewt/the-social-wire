import type { OAuthSession } from "@atproto/oauth-client-browser";
import { personalSpaceClient, PersonalSpaceRequestError } from "./personalSpaceClient";
import { includesMigrationRecord, publicMigrationCollections } from "./accountSpaceCollections";

const actorCollection = "app.thesocialwire.actor";
type Actor = { cid: string; value: Record<string, unknown> };
type Session = Pick<OAuthSession, "did" | "fetchHandler">;

async function request(session: Session, method: string, fields: Record<string, unknown>, signal: AbortSignal, write = false) {
  signal.throwIfAborted();
  const query = new URLSearchParams(Object.entries(fields).map(([key, value]) => [key, String(value)]));
  const response = await session.fetchHandler("/xrpc/" + method + (write ? "" : "?" + query), {
    ...(write && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fields) }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]), cache: "no-store",
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new PersonalSpaceRequestError(response.status, body?.error ?? "UnknownError",
    response.headers.get("retry-after") ?? undefined, response.headers.get("ratelimit-reset") ?? undefined, method);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("The PDS returned an invalid migration response.");
  return body;
}

export async function readActor(session: Session, signal: AbortSignal): Promise<Actor | undefined> {
  try {
    const row = await request(session, "com.atproto.repo.getRecord", { repo: session.did, collection: actorCollection, rkey: "self" }, signal);
    if (row.uri !== `at://${session.did}/${actorCollection}/self` || !row.cid || typeof row.cid !== "string" || row.value?.$type !== actorCollection)
      throw new Error("The PDS returned an invalid Social Wire actor record.");
    return row;
  } catch (error) {
    if (error instanceof PersonalSpaceRequestError && error.code === "RecordNotFound") return undefined;
    throw error;
  }
}

export async function writeActor(session: OAuthSession, completed: boolean, signal: AbortSignal, initial?: Actor, swapCommit?: string): Promise<Actor> {
  let current = initial;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (current && (current.value.spacesMigrationCompleted === true || !completed)) return current;
    const record = { ...current?.value, $type: actorCollection, spacesMigrationCompleted: completed };
    try {
      const method = current ? "com.atproto.repo.putRecord" : "com.atproto.repo.createRecord";
      await request(session, method, { repo: session.did, collection: actorCollection, rkey: "self", record,
        ...(current && { swapRecord: current.cid }), ...(swapCommit && { swapCommit }) }, signal, true);
    } catch (error) {
      if (!(error instanceof PersonalSpaceRequestError && ["InvalidSwap", "RecordAlreadyExists"].includes(error.code))) throw error;
    }
    current = await readActor(session, signal);
    if (current && (current.value.spacesMigrationCompleted === true || !completed)) return current;
    if (swapCommit) break;
  }
  throw new Error("The account record changed during migration. Retry to verify the latest update.");
}

export async function hasRecords(session: OAuthSession, collection: string, location: "public" | "private", signal: AbortSignal) {
  let cursor: string | undefined;
  const seen = new Set<string>();
  const limit = collection === "app.thesocialwire.scheduleRevision" ? 100 : 1;
  do {
    signal.throwIfAborted();
    const page = location === "public"
      ? await request(session, "com.atproto.repo.listRecords", { repo: session.did, collection, limit, ...(cursor && { cursor }) }, signal)
      : await personalSpaceClient(session).listRecords(collection, cursor, limit);
    if (!Array.isArray(page.records) || page.records.length > limit || page.cursor !== undefined &&
      (typeof page.cursor !== "string" || !page.cursor || seen.has(page.cursor))) throw new Error("The PDS returned an incomplete migration inventory.");
    for (const row of page.records) {
      if (row?.value?.$type !== collection || typeof row.cid !== "string" || !row.cid ||
        (location === "public" && (typeof row.uri !== "string" || !row.uri.startsWith(`at://${session.did}/${collection}/`))))
        throw new Error("The PDS returned an invalid migration record.");
      if (includesMigrationRecord(collection, row.value)) return true;
    }
    cursor = page.cursor;
    if (cursor) seen.add(cursor);
  } while (cursor);
  return false;
}

export async function repoHead(session: OAuthSession, signal: AbortSignal): Promise<string> {
  const result = await request(session, "com.atproto.sync.getLatestCommit", { did: session.did }, signal);
  if (!result.cid || typeof result.cid !== "string") throw new Error("The PDS returned an invalid repository revision.");
  return result.cid;
}

export async function publicInventory(session: OAuthSession, signal: AbortSignal) {
  const found: string[] = [];
  for (const collection of publicMigrationCollections) {
    if (await hasRecords(session, collection, "public", signal)) found.push(collection);
  }
  return found;
}
