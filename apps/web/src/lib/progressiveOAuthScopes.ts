import { ScopePermissionsTransition, RepoPermission, RpcPermission, BlobPermission, SpacePermission, normalizeAtprotoOauthScopeValue } from "@atproto/oauth-scopes";
import personalSpaceSchema from "../../../../packages/lexicons/app/thesocialwire/personal.json";
import { atprotoScopesForNetwork } from "@/lib/atprotoNetwork";
import { AT_PROTO_OAUTH_SCOPES, AT_PROTO_OAUTH_METADATA_SCOPES, ARTICLE_PUBLISHING_SCOPES, BLUESKY_CHAT_RPC_SCOPES, BLUESKY_DRAFT_RPC_SCOPES, BLUESKY_MODERATION_RPC_SCOPES, BLUESKY_MUTE_RPC_SCOPES, BLUESKY_SOCIAL_REPO_SCOPES, BLUESKY_SOCIAL_RPC_SCOPES, BLUESKY_VIDEO_SCOPES, CALENDAR_RSVP_REPO_SCOPES, PDS_READ_STATE_REPO_SCOPES, SEMBLE_REPO_OAUTH_SCOPES, SKYREADER_REPO_SCOPES, SOCIAL_WIRE_REPO_SCOPES, STREAMPLACE_REPO_SCOPES, STANDARD_SITE_SOCIAL_PERMISSION_SCOPE, STANDARD_SITE_SUBSCRIPTION_SCOPE } from "@/lib/atprotoOAuthScopes";
import { PERSONAL_SPACE_SCOPE, PERSONAL_SPACE_TYPE } from "@/lib/personalSpaceClient";
import { LATR_REPO_OAUTH_SCOPES } from "@/lib/latrCollections";
import { STANDARD_READER_LIST_SAVE_SCOPE, STANDARD_READER_LIST_WRITE_SCOPE } from "@/lib/standardReaderList";
import { USER_INPUT_OAUTH_SCOPE, USER_INPUT_UPVOTE_OAUTH_SCOPE, USER_INPUT_BLOB_OAUTH_SCOPE } from "@/lib/userInputFeedback";
export const READER_OAUTH_SCOPES = ["atproto", STANDARD_SITE_SUBSCRIPTION_SCOPE, ...SOCIAL_WIRE_REPO_SCOPES.filter(scope => !scope.startsWith("repo:app.thesocialwire.liveEvent?")), ...PDS_READ_STATE_REPO_SCOPES, ...SKYREADER_REPO_SCOPES].join(" ");
export const OAUTH_FEATURE_SCOPES = {
  reader: READER_OAUTH_SCOPES.split(" "),
  personalSpace: [PERSONAL_SPACE_SCOPE],
  socialRead: [...BLUESKY_SOCIAL_RPC_SCOPES, ...BLUESKY_MODERATION_RPC_SCOPES],
  profile: [...BLUESKY_SOCIAL_REPO_SCOPES.filter(scope => scope.startsWith("repo:app.bsky.actor.profile?")), USER_INPUT_BLOB_OAUTH_SCOPE],
  posting: [...BLUESKY_SOCIAL_REPO_SCOPES.filter(scope => !scope.startsWith("repo:app.bsky.actor.profile?")), ...ARTICLE_PUBLISHING_SCOPES, ...BLUESKY_DRAFT_RPC_SCOPES, ...BLUESKY_VIDEO_SCOPES, ...CALENDAR_RSVP_REPO_SCOPES, USER_INPUT_BLOB_OAUTH_SCOPE, STANDARD_SITE_SOCIAL_PERMISSION_SCOPE],
  readLater: [...LATR_REPO_OAUTH_SCOPES, STANDARD_READER_LIST_SAVE_SCOPE, STANDARD_READER_LIST_WRITE_SCOPE],
  semble: [...SEMBLE_REPO_OAUTH_SCOPES],
  feedback: [USER_INPUT_OAUTH_SCOPE, USER_INPUT_UPVOTE_OAUTH_SCOPE, USER_INPUT_BLOB_OAUTH_SCOPE],
  livestream: [...STREAMPLACE_REPO_SCOPES, USER_INPUT_BLOB_OAUTH_SCOPE],
  livePosts: SOCIAL_WIRE_REPO_SCOPES.filter(scope => scope.startsWith("repo:app.thesocialwire.liveEvent?")),
  chat: [...BLUESKY_CHAT_RPC_SCOPES],
  mutes: [...BLUESKY_MUTE_RPC_SCOPES],
} as const;
export type OAuthFeature = keyof typeof OAUTH_FEATURE_SCOPES;
export const OAUTH_FEATURE_LABELS: Record<OAuthFeature, string> = { reader: "Reader", personalSpace: "Personal Data", profile: "Profile", socialRead: "Social", posting: "Posting", readLater: "Read Later", semble: "Semble", feedback: "Feedback", livestream: "Livestream", livePosts: "Live Posts", chat: "Messages", mutes: "Muting" };
export function unionOAuthScopes(granted: string, required: readonly string[]): string {
  return [...new Set([...granted.split(/\s+/), ...required].filter(Boolean))].join(" ");
}
/** Existing limited sessions approve the full catalog once, preserving prior grants. */
export function fullOAuthPermissionUpgradeScope(granted: string): string {
  const current = atprotoScopesForNetwork(AT_PROTO_OAUTH_SCOPES).split(/\s+/);
  return additiveOAuthPermissionScope(granted, current);
}

type AdditiveOAuthScopeOptions = {
  declaredScopes?: string;
  viewerDid?: string;
};

const PERSONAL_SPACE_COLLECTIONS = new Set<string>(personalSpaceSchema.defs.main.collections);

function resolveDeclaredScopeSpelling(
  scope: string,
  declared: readonly string[],
  spellings: ReadonlyMap<string, string>,
  viewerDid?: string,
): string {
  if (declared.includes(scope)) return scope;
  const normalized = normalizeAtprotoOauthScopeValue(scope);
  if (normalized) {
    const direct = spellings.get(normalized);
    if (direct) return direct;
  }
  const space = SpacePermission.fromString(scope);
  if (!space) return scope;
  const selfSpace =
    viewerDid && space.authority === viewerDid
      ? new SpacePermission("self", space.spaceType, space.skey, space.collection, space.action, space.manage)
      : space;
  const selfMatch = spellings.get(selfSpace.toString());
  if (selfMatch) return selfMatch;
  // At token issuance, Spaces PDSes resolve `authority=self` to the viewer DID
  // and materialize a space type's declared default collections onto bare
  // `space:<type>` grants (e.g. `space:app.thesocialwire.personal?manage=create`).
  if (
    selfSpace.spaceType === PERSONAL_SPACE_TYPE &&
    selfSpace.authority === "self" &&
    selfSpace.hasCollections &&
    selfSpace.collection!.every(collection => PERSONAL_SPACE_COLLECTIONS.has(collection))
  ) {
    const bare = new SpacePermission("self", selfSpace.spaceType, selfSpace.skey, undefined, selfSpace.action, selfSpace.manage);
    const bareMatch = spellings.get(bare.toString());
    if (bareMatch) return bareMatch;
  }
  return scope;
}

/** Preserve existing grants without requesting unrelated permissions. */
export function additiveOAuthPermissionScope(
  granted: string,
  required: readonly string[],
  options: AdditiveOAuthScopeOptions = {},
): string {
  const declared = (options.declaredScopes?.trim() || atprotoScopesForNetwork(AT_PROTO_OAUTH_METADATA_SCOPES))
    .split(/\s+/)
    .filter(Boolean);
  const spellings = new Map<string, string>();
  for (const scope of [...required, ...declared]) {
    const normalized = normalizeAtprotoOauthScopeValue(scope);
    if (normalized && !spellings.has(normalized)) spellings.set(normalized, scope);
  }
  // Providers normalize defaults, parameter order, escaping, and issued Space
  // authority/default collections. Send the declared spelling of the same
  // permission without inferring authority, expanding bundles, or dropping
  // unrecognized prior grants.
  const issued = granted.split(/\s+/).filter(Boolean);
  // The PDS can expand include:site.standard.authSocial into a grouped
  // permission or two records. Only restore the bundle for its exact grants.
  const subscription = "repo:site.standard.graph.subscription";
  const recommend = "repo:site.standard.graph.recommend";
  const grouped = "repo?collection=site.standard.graph.recommend&collection=site.standard.graph.subscription";
  const normalizedIssued = new Set(issued.map(normalizeAtprotoOauthScopeValue));
  const hasPair = normalizedIssued.has(subscription) && normalizedIssued.has(recommend);
  const previous = issued
    .map(scope => {
      if (!declared.includes(STANDARD_SITE_SOCIAL_PERMISSION_SCOPE)) return scope;
      const normalized = normalizeAtprotoOauthScopeValue(scope);
      if (normalized === grouped || (hasPair && (normalized === subscription || normalized === recommend))) {
        return STANDARD_SITE_SOCIAL_PERMISSION_SCOPE;
      }
      return scope;
    })
    .map(scope => resolveDeclaredScopeSpelling(scope, declared, spellings, options.viewerDid))
    .join(" ");
  return unionOAuthScopes(previous, required);
}
export function coversOAuthScope(granted: string, required: string): boolean {
  const tokens = new Set(granted.split(/\s+/));
  if (tokens.has(required))
    return true;
  const normalized = normalizeAtprotoOauthScopeValue(required);
  if (normalized && [...tokens].some(scope => normalizeAtprotoOauthScopeValue(scope) === normalized)) return true;
  // Space checks require exact selectors; never infer collections or authority.
  if (SpacePermission.fromString(required)) return false;
  // The publisher documents this exact bundle as CRUD on these two records:
  // https://standard.site/docs/permissions/ . It does not grant document writes.
  let expanded = tokens.has(STANDARD_SITE_SOCIAL_PERMISSION_SCOPE)
    ? granted + " repo:site.standard.graph.subscription repo:site.standard.graph.recommend"
    : granted;
  // Frozen dependency lexicon: latr-packages/packages/lexicons/link.latr.authFull.json.
  // The bundle grants only CRUD on bookmark metadata, not bookmark records.
  if (tokens.has("include:link.latr.authFull")) expanded += " repo:link.latr.bookmarks.metadata";
  const permissions = new ScopePermissionsTransition(expanded);
  if (required === "include:link.latr.authFull") {
    return (["create", "update", "delete"] as const).every(action =>
      permissions.allowsRepo({ collection: "link.latr.bookmarks.metadata", action }));
  }
  if (required === STANDARD_SITE_SOCIAL_PERMISSION_SCOPE) {
    return ["site.standard.graph.subscription", "site.standard.graph.recommend"].every(collection =>
      (["create", "update", "delete"] as const).every(action => permissions.allowsRepo({ collection, action })));
  }
  const repo = RepoPermission.fromString(required);
  if (repo)
    return repo.collection.every(collection => repo.action.every(action => permissions.allowsRepo({ collection, action })));
  const rpc = RpcPermission.fromString(required);
  if (rpc)
    return rpc.lxm.every(lxm => permissions.allowsRpc({ lxm, aud: rpc.aud }));
  const blob = BlobPermission.fromString(required);
  if (blob)
    return blob.accept.every(mime => permissions.allowsBlob({ mime }));
  return false;
}
