import type { OAuthSession } from "@atproto/oauth-client-browser";
import { isValidDid, isValidRecordKey, isValidTid } from "@atproto/syntax";
import { createOAuthAgent } from "@/lib/atprotoClient";
import { assertCurrentOAuthSession } from "@/lib/oauthSessionUpdates";
import type { ForgeRepoEmbed } from "./forgeEmbedTypes";

const TANGLED = "org.tangled.feed.star";
const KNOTLESS = "dev.knotless.star";
type StarTarget =
  | { collection: typeof TANGLED; id: string; subject: { $type: "org.tangled.feed.star#repo"; identity: string } }
  | { collection: typeof KNOTLESS; id: string; subject: { uri: string; key: string } };
export type ViewerStar = { id: string; rkey: string; cid: string };

// A rename changes the Knotless record URI. The same name can later belong to a
// different repository, so only match the original owner and stable key.
function knotlessId(uri: string, key: string) {
  const match = /^at:\/\/([^/]+)\/dev\.knotless\.repo\/([^/]+)$/.exec(uri);
  if (!match || !isValidDid(match[1]) || !isValidRecordKey(match[2]) || !isValidTid(key)) return;
  return `${match[1]}/${key}`;
}

export function forgeStarTarget(data: ForgeRepoEmbed): StarTarget | undefined {
  if (!data.repoUri) return;
  if (data.provider === "tangled") {
    const identity = /^at:\/\/([^/]+)\/org\.tangled\.repo\.manifest\/self$/.exec(data.repoUri)?.[1];
    if (identity && isValidDid(identity)) {
      return { collection: TANGLED, id: identity, subject: { $type: "org.tangled.feed.star#repo", identity } };
    }
  } else if (data.repoKey && data.repoUri === `at://${data.ownerDid}/dev.knotless.repo/${data.name}`) {
    const id = knotlessId(data.repoUri, data.repoKey);
    if (id) return { collection: KNOTLESS, id, subject: { uri: data.repoUri, key: data.repoKey } };
  }
}

function starId(collection: StarTarget["collection"], subject: unknown) {
  if (!subject || typeof subject !== "object") return;
  if (collection === TANGLED) {
    if ("$type" in subject && subject.$type === "org.tangled.feed.star#repo" &&
        "identity" in subject && typeof subject.identity === "string" && isValidDid(subject.identity)) return subject.identity;
  } else if ("uri" in subject && typeof subject.uri === "string" && "key" in subject && typeof subject.key === "string") {
    return knotlessId(subject.uri, subject.key);
  }
}

function starKey(uri: string, viewer: string, collection: StarTarget["collection"]) {
  const prefix = `at://${viewer}/${collection}/`;
  const rkey = uri.startsWith(prefix) ? uri.slice(prefix.length) : "";
  if (!isValidTid(rkey)) throw new Error("Invalid repository star reference.");
  return rkey;
}

/** One viewer-scoped read shared across every embed for the same forge. */
export async function listForgeStars(oauth: OAuthSession, collection: StarTarget["collection"], signal: AbortSignal) {
  const repo = createOAuthAgent(oauth).com.atproto.repo;
  const stars: ViewerStar[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    assertCurrentOAuthSession(oauth);
    const { data } = await repo.listRecords({ repo: oauth.did, collection, limit: 100, cursor }, { signal });
    for (const { uri, cid, value } of data.records) {
      if (value.$type !== collection) continue;
      const id = starId(collection, value.subject);
      if (id) stars.push({ id, rkey: starKey(uri, oauth.did, collection), cid });
    }
    cursor = data.cursor;
    if (cursor && seen.has(cursor)) throw new Error("Repeated repository star cursor.");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return stars;
}

export async function updateForgeStar(oauth: OAuthSession, target: StarTarget, existing: ViewerStar[]) {
  const repo = createOAuthAgent(oauth).com.atproto.repo;
  const { collection, subject, id } = target;
  assertCurrentOAuthSession(oauth);
  if (existing.length) {
    // Both forges can have multiple TID records for one star. A changed record
    // must never be removed on the strength of an outdated list response.
    for (const star of existing) {
      if (star.id !== id || !isValidTid(star.rkey) || !star.cid) throw new Error("Invalid repository star.");
      assertCurrentOAuthSession(oauth);
      await repo.deleteRecord({ repo: oauth.did, collection, rkey: star.rkey, swapRecord: star.cid });
    }
    return;
  }
  const { data } = await repo.createRecord({
    repo: oauth.did, collection, record: { $type: collection, subject, createdAt: new Date().toISOString() },
  });
  return { id, rkey: starKey(data.uri, oauth.did, collection), cid: data.cid };
}
