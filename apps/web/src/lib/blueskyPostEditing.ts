import type { AppBskyFeedPost } from "@atproto/api";

export const POST_EDIT_WINDOW_MS = 5 * 60 * 1000;
export const POST_EDIT_ACCOUNT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Mu's one-edit policy; absent account creation evidence fails closed. */
export function postEditEligibility(record: unknown, accountCreatedAt?: string, now = Date.now()): boolean {
  if (!record || typeof record !== "object") return false;
  const post = record as Record<string, unknown>;
  const created = typeof post.createdAt === "string" ? Date.parse(post.createdAt) : NaN;
  const accountCreated = accountCreatedAt ? Date.parse(accountCreatedAt) : NaN;
  return typeof post.text === "string" && typeof post.updatedAt !== "string"
    && Number.isFinite(created) && now >= created && now - created <= POST_EDIT_WINDOW_MS
    && Number.isFinite(accountCreated) && now - accountCreated >= POST_EDIT_ACCOUNT_AGE_MS;
}

export function postEditHistory(record: unknown): { originalText: string; updatedAt: string } | undefined {
  if (!record || typeof record !== "object") return undefined;
  const post = record as Record<string, unknown>;
  return typeof post.originalText === "string" && typeof post.updatedAt === "string"
    ? { originalText: post.originalText, updatedAt: post.updatedAt } : undefined;
}

/** Keep custom link/mention facets only when their entire text lies outside the edit. */
export function retainedPostFacets(record: AppBskyFeedPost.Record, text: string): NonNullable<AppBskyFeedPost.Record["facets"]> {
  const before = new TextEncoder().encode(record.text);
  const after = new TextEncoder().encode(text);
  let prefix = 0;
  while (prefix < Math.min(before.length, after.length) && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (suffix < Math.min(before.length, after.length) - prefix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
  return (record.facets ?? []).flatMap(facet => {
    const { byteStart, byteEnd } = facet.index;
    if (byteEnd <= prefix) return [{ ...facet, index: { ...facet.index } }];
    if (byteStart >= before.length - suffix) {
      const delta = after.length - before.length;
      return [{ ...facet, index: { byteStart: byteStart + delta, byteEnd: byteEnd + delta } }];
    }
    return [];
  });
}
