import { jsonToLex, stringifyLex } from "@atproto/api";
import type { Query } from "@tanstack/react-query";
import type { PersistedClient } from "@tanstack/react-query-persist-client";
import type { BlueskySocialCatalog, BlueskySocialPage } from "./blueskySocialClient";
import { updateSocialPostPage, type SocialPostOverride } from "./socialPostManagementCache";

const POST_CHANGE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const POST_CHANGES_PER_VIEWER = 100;

/** Persist account-scoped timelines, moderation, and bounded successful post changes. */
export function shouldPersistSocialQuery(query: { queryKey: Query["queryKey"]; state: Pick<Query["state"], "data"> }): boolean {
  const [namespace, did, surface, version] = query.queryKey;
  if (namespace !== "blueskySocial" || typeof did !== "string" || !did.startsWith("did:") || version !== "cache-v1") return false;
  if (surface === "postManagement") {
    const uri = query.queryKey[4];
    const change = query.state.data as SocialPostOverride | undefined;
    return typeof uri === "string" && uri.startsWith(`at://${did}/app.bsky.feed.post/`)
      && !!change && (change.deleted === true || (change.deleted === false && change.post?.uri === uri && change.post.author?.did === did));
  }
  if (surface === "catalog") {
    const data = query.state.data as BlueskySocialCatalog | undefined;
    return data?.moderation?.userDid === did && Array.isArray(data.feeds);
  }
  if (surface !== "timeline") return false;
  const data = query.state.data as { pages?: BlueskySocialPage[]; pageParams?: unknown[] } | undefined;
  return !!data?.pages?.length && Array.isArray(data.pageParams) && data.pages.slice(0, 3).every(page => Array.isArray(page.feed) && page.feed.length <= 50);
}

/** Keep the first three complete pages/cursors, even after a long scrolling session. */
export function prepareSocialQueryPersistence(client: PersistedClient): PersistedClient {
  const social = client.clientState.queries.filter(query => shouldPersistSocialQuery(query))
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
  // Bound the number of remembered feeds as well as their pages.
  const keep = new Set(social.filter(query => query.queryKey[2] === "timeline").slice(0, 10));
  const viewers = new Set([...keep].map(query => query.queryKey[1]));
  const counts = new Map<unknown, number>();
  const changes = social.filter(query => {
    if (query.queryKey[2] !== "postManagement" || !viewers.has(query.queryKey[1]) || Date.now() - query.state.dataUpdatedAt > POST_CHANGE_RETENTION_MS) return false;
    const count = counts.get(query.queryKey[1]) ?? 0;
    counts.set(query.queryKey[1], count + 1);
    return count < POST_CHANGES_PER_VIEWER;
  });
  const keepChanges = new Set(changes);
  return { ...client, clientState: { ...client.clientState, queries: client.clientState.queries.flatMap(query => {
    if (!shouldPersistSocialQuery(query)) return [query];
    if (query.queryKey[2] === "catalog") return [{ ...query, state: { ...query.state, dataUpdatedAt: 1 } }];
    if (query.queryKey[2] === "postManagement") return keepChanges.has(query) ? [{ ...query, state: { ...query.state, data: JSON.parse(stringifyLex(query.state.data)) } }] : [];
    if (!keep.has(query)) return [];
    const data = query.state.data as { pages: BlueskySocialPage[]; pageParams: unknown[] };
    const viewerChanges = changes.filter(change => change.queryKey[1] === query.queryKey[1]);
    const pages = data.pages.slice(0, 3).map(page => viewerChanges.reduce((current, change) => updateSocialPostPage(current, String(change.queryKey[4]), change.state.data as SocialPostOverride), page));
    return [{ ...query, state: { ...query.state, dataUpdatedAt: 1, data: { ...data, pages: pages.map(page => JSON.parse(stringifyLex(page))), pageParams: data.pageParams.slice(0, 3) } } }];
  }) } };
}

/** IndexedDB structured cloning cannot preserve SDK BlobRef/CID prototypes. */
export function restoreSocialQueryData(data: unknown): unknown {
  const change = data as SocialPostOverride | undefined;
  if (change?.deleted === false && change.post?.record) {
    try { return jsonToLex(data); } catch { return data; }
  }
  const value = data as { pages?: BlueskySocialPage[] } | undefined;
  if (!value?.pages?.length || !value.pages.every(page => Array.isArray(page.feed))) return data;
  try { return { ...value, pages: value.pages.map(page => jsonToLex(page)) }; }
  catch { return data; } // Invalid records are still rejected by normal feed validation.
}
