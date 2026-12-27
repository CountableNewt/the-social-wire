import type { QueryClient } from "@tanstack/react-query";
import type { SocialModerationAction } from "@/lib/socialAccountModerationClient";

type ViewerStateChange =
  | { did: string; viewer: { muted?: boolean; blocking?: string | undefined } }
  | { rootUri: string; viewer: { threadMuted: boolean } };

type JsonObject = Record<string, unknown>;

export function viewerStateChange(action: SocialModerationAction, blockingUri?: string): ViewerStateChange | undefined {
  switch (action.kind) {
    case "muteAccount": return { did: action.did, viewer: { muted: true } };
    case "unmuteAccount": return { did: action.did, viewer: { muted: false } };
    case "blockAccount": return { did: action.did, viewer: { blocking: blockingUri } };
    case "unblockAccount": return { did: action.did, viewer: { blocking: undefined } };
    case "muteThread": return { rootUri: action.rootUri, viewer: { threadMuted: true } };
    case "unmuteThread": return { rootUri: action.rootUri, viewer: { threadMuted: false } };
    case "report": return undefined;
  }
}

/**
 * Apply a confirmed mute or block to every loaded copy of the account or thread.
 * Loaded feeds keep their position; an immediate refetch could also restore the
 * previous state, because the AppView indexes block records asynchronously.
 */
export function rememberViewerState(cache: QueryClient, viewerDid: string, change: ViewerStateChange) {
  const queries = cache.getQueryCache().findAll({
    predicate: ({ queryKey }) => (queryKey[0] === "blueskySocial" && queryKey[1] === viewerDid) || (queryKey[0] === "brandAccounts" && queryKey[2] === viewerDid),
  });
  for (const { queryKey, state } of queries) {
    const next = applyViewerState(state.data, change);
    // Keep the original age: this patch does not make the rest of the response fresh.
    if (next !== state.data) cache.setQueryData(queryKey, next, { updatedAt: state.dataUpdatedAt });
  }
}

/** Returns the same reference when nothing changed, so unrelated queries do not rerender. */
export function applyViewerState<T>(value: T, change: ViewerStateChange): T {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map(item => {
      const result = applyViewerState(item, change);
      if (result !== item) changed = true;
      return result;
    });
    return changed ? next as T : value;
  }
  // SDK records contain CID and BlobRef instances, which must keep their prototypes.
  if (!isPlainObject(value)) return value;
  let next: JsonObject = value;
  for (const [key, child] of Object.entries(value)) {
    const result = applyViewerState(child, change);
    if (result === child) continue;
    if (next === value) next = { ...value };
    next[key] = result;
  }
  if (!matches(value, change)) return next as T;
  return { ...next, viewer: { ...(isPlainObject(next.viewer) ? next.viewer : {}), ...change.viewer } } as T;
}

function matches(value: JsonObject, change: ViewerStateChange): boolean {
  if ("did" in change) return value.did === change.did && typeof value.handle === "string";
  if (typeof value.uri !== "string" || !isPlainObject(value.author)) return false;
  return value.uri === change.rootUri || threadRootUri(value) === change.rootUri;
}

function threadRootUri(post: JsonObject): unknown {
  const reply = isPlainObject(post.record) ? post.record.reply : undefined;
  return isPlainObject(reply) && isPlainObject(reply.root) ? reply.root.uri : undefined;
}

function isPlainObject(value: unknown): value is JsonObject {
  if (!value || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
