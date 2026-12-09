import { hashKey } from "@tanstack/react-query";
import type { ModerationOpts } from "@atproto/api";
import type { SocialFeed } from "./blueskySocialClient";

export function socialLabelerDids(moderation: ModerationOpts | undefined): string[] | undefined {
  return moderation && [...new Set(moderation.prefs.labelers.map(labeler => labeler.did))].sort();
}

// Label definitions can reach megabytes, and every rendered post reads the scope.
const moderationScopes = new WeakMap<ModerationOpts, string>();

/** Includes every safety input that validated catalog names, avatars, and posts. */
export function socialModerationScope(moderation: ModerationOpts | undefined): string {
  if (!moderation) return hashKey([undefined, undefined, undefined]);
  let scope = moderationScopes.get(moderation);
  if (scope === undefined) {
    scope = hashKey([moderation.userDid, {
      ...moderation.prefs,
      labelers: [...moderation.prefs.labelers].sort((a, b) => a.did.localeCompare(b.did)),
    }, moderation.labelDefs]);
    moderationScopes.set(moderation, scope);
  }
  return scope;
}

export function socialTimelineKey(did: string, feed: SocialFeed, moderation: ModerationOpts | undefined) {
  return ["blueskySocial", did, "timeline", "cache-v1", feed.kind, feed.uri, socialLabelerDids(moderation)];
}
