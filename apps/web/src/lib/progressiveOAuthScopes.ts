import { ScopePermissionsTransition, RepoPermission, RpcPermission, BlobPermission, SpacePermission, normalizeAtprotoOauthScopeValue } from "@atproto/oauth-scopes";
import { atprotoScopesForNetwork } from "@/lib/atprotoNetwork";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { AT_PROTO_OAUTH_SCOPES, AT_PROTO_OAUTH_METADATA_SCOPES, ARTICLE_PUBLISHING_SCOPES, BLUESKY_CHAT_RPC_SCOPES, BLUESKY_DRAFT_RPC_SCOPES, BLUESKY_MODERATION_RPC_SCOPES, BLUESKY_SOCIAL_REPO_SCOPES, BLUESKY_SOCIAL_RPC_SCOPES, BLUESKY_VIDEO_SCOPES, CALENDAR_RSVP_REPO_SCOPES, PDS_READ_STATE_REPO_SCOPES, SEMBLE_REPO_OAUTH_SCOPES, SKYREADER_REPO_SCOPES, SOCIAL_WIRE_REPO_SCOPES, STREAMPLACE_REPO_SCOPES, STANDARD_SITE_SOCIAL_PERMISSION_SCOPE, STANDARD_SITE_SUBSCRIPTION_SCOPE } from "@/lib/atprotoOAuthScopes";
import { PERSONAL_SPACE_SCOPE } from "@/lib/personalSpaceClient";
import { LATR_PERSONAL_SPACE_OAUTH_SCOPE } from "latr-packages/gateway-client";
import { LATR_REPO_OAUTH_SCOPES } from "@/lib/latrCollections";
import { sessionSupportsPersonalSpaces } from "@/lib/sessionPersonalSpaceCapability";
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
} as const;
export type OAuthFeature = keyof typeof OAUTH_FEATURE_SCOPES;
export const OAUTH_FEATURE_LABELS: Record<OAuthFeature, string> = { reader: "Reader", personalSpace: "Personal Data", profile: "Profile", socialRead: "Social", posting: "Posting", readLater: "Read Later", semble: "Semble", feedback: "Feedback", livestream: "Livestream", livePosts: "Live Posts", chat: "Messages" };
export function unionOAuthScopes(granted: string, required: readonly string[]): string {
  return [...new Set([...granted.split(/\s+/), ...required].filter(Boolean))].join(" ");
}
/** Existing limited sessions approve the full catalog once, preserving prior grants. */
export function fullOAuthPermissionUpgradeScope(granted: string): string {
  const current = atprotoScopesForNetwork(AT_PROTO_OAUTH_SCOPES).split(/\s+/);
  const declared = atprotoScopesForNetwork(AT_PROTO_OAUTH_METADATA_SCOPES).split(/\s+/);
  const spellings = new Map<string, string>();
  for (const scope of [...current, ...declared]) {
    const normalized = normalizeAtprotoOauthScopeValue(scope);
    if (normalized && !spellings.has(normalized)) spellings.set(normalized, scope);
  }
  // Providers normalize defaults, parameter order and escaping in every scope
  // family. Send the declared spelling of exactly the same permission; do not
  // infer authority, expand bundles, or discard an unrecognized prior grant.
  const previous = granted.split(/\s+/).filter(Boolean).map(scope => {
    if (declared.includes(scope)) return scope;
    const normalized = normalizeAtprotoOauthScopeValue(scope);
    return normalized ? spellings.get(normalized) ?? scope : scope;
  }).join(" ");
  return unionOAuthScopes(previous, current);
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
export function hasFeatureScopes(granted: string, feature: OAuthFeature): boolean {
  return atprotoScopesForNetwork(OAUTH_FEATURE_SCOPES[feature].join(" ")).split(/\s+/).filter(Boolean).every(scope => coversOAuthScope(granted, scope));
}
/** Unsupported PDSes intentionally omit the L@tr Space grant at authorization. */
export async function hasSessionFeatureScopes(session: OAuthSession, feature: OAuthFeature, granted?: string): Promise<boolean> {
  const scope = granted ?? (await session.getTokenInfo()).scope;
  if (hasFeatureScopes(scope, feature)) return true;
  if (feature !== "readLater") return false;
  const publicScopes = OAUTH_FEATURE_SCOPES.readLater.filter(value => value !== LATR_PERSONAL_SPACE_OAUTH_SCOPE);
  if (!atprotoScopesForNetwork(publicScopes.join(" ")).split(/\s+/).filter(Boolean).every(value => coversOAuthScope(scope, value))) return false;
  return !(await sessionSupportsPersonalSpaces(session));
}
export function oauthFeatureForPath(path: string): OAuthFeature | null {
  if (/^\/social\/drafts(?:\/|$)/.test(path))
    return "posting";
  if (/^\/social\/messages(?:\/|$)/.test(path))
    return "chat";
  if (/^\/social(?:\/|$)/.test(path))
    return "socialRead";
  if (/^\/(articles|compose)(?:\/|$)/.test(path))
    return "posting";
  if (/^\/(saved|archive)(?:\/|$)/.test(path))
    return "readLater";
  if (/^\/(feedback|ideas)(?:\/|$)/.test(path))
    return "feedback";
  if (/^\/semble(?:\/|$)/.test(path))
    return "semble";
  if (/^\/livestream(?:\/|$)/.test(path))
    return "livestream";
  if (/^\/live-post(?:\/|$)/.test(path))
    return "livePosts";
  return null;
}
export class MissingFeaturePermissions extends Error {
  constructor(readonly feature: OAuthFeature) { super(`Allow ${OAUTH_FEATURE_LABELS[feature]} Permissions To Continue.`); this.name = "MissingFeaturePermissions"; }
}
type OAuthRequestPermission = {
  feature: OAuthFeature;
  scopes: string[];
};

type RepoAction = "create" | "update" | "delete";

function collectionFeature(collection: string): OAuthFeature | undefined {
  // authSocial is a published bundle rather than an explicit repo token in the
  // posting catalog. Keep its two collections bounded to their actual owners.
  if (collection === "site.standard.graph.recommend") return "posting";
  if (collection === "site.standard.graph.subscription") return "reader";
  if (collection === "link.latr.bookmarks.metadata") return "readLater";
  for (const [feature, scopes] of Object.entries(OAUTH_FEATURE_SCOPES)) {
    if (scopes.some(scope => RepoPermission.fromString(scope)?.collection.some(value => value === collection))) {
      return feature as OAuthFeature;
    }
  }
}

function repoRequestPermission(collection: unknown, actions: RepoAction[]): OAuthRequestPermission[] {
  if (typeof collection !== "string") return [];
  const feature = collectionFeature(collection);
  return feature ? [{ feature, scopes: actions.map(action => `repo:${collection}?action=${action}`) }] : [];
}

/** Alternatives describe the actual wire operation, never the entire feature. */
function oauthRequestPermissions(pathname: string, init?: RequestInit): OAuthRequestPermission[] {
  const method = pathname.split("?")[0].split("/xrpc/").pop() ?? "";
  if (method.startsWith("com.atproto.space.")) {
    let space = new URL(pathname, "https://pds.invalid").searchParams.get("space");
    let spaceType: unknown;
    if (typeof init?.body === "string") {
      try { const body = JSON.parse(init.body); space = body.space ?? space; spaceType = body.spaceType; } catch { /* malformed bodies remain PDS errors */ }
    }
    const latrSpace = spaceType === "link.latr.personal" || (typeof space === "string" && /^at:space\/[^/]+\/link\.latr\.personal\/[^/]+$/.test(space));
    return latrSpace
      ? [{ feature: "readLater", scopes: [LATR_PERSONAL_SPACE_OAUTH_SCOPE] }]
      : [{ feature: "personalSpace", scopes: [PERSONAL_SPACE_SCOPE] }];
  }
  if (/^com\.atproto\.repo\.(createRecord|putRecord|deleteRecord|applyWrites)$/.test(method)) {
    if (typeof init?.body !== "string") return [];
    let body: { collection?: unknown; writes?: unknown };
    try { body = JSON.parse(init.body); } catch { return []; }
    if (!body || typeof body !== "object") return [];
    if (method.endsWith("applyWrites")) {
      if (!Array.isArray(body.writes)) return [];
      return body.writes.flatMap((value: unknown) => {
        if (!value || typeof value !== "object") return [];
        const write = value as { collection?: unknown; $type?: unknown };
        const action = typeof write.$type === "string" ? write.$type.split("#")[1] : undefined;
        return action === "create" || action === "update" || action === "delete"
          ? repoRequestPermission(write.collection, [action]) : [];
      });
    }
    // putRecord is an upsert. The PDS decides whether this rkey creates or
    // updates a record; accepting either grant avoids an extra preflight read.
    const actions: RepoAction[] = method.endsWith("createRecord") ? ["create"]
      : method.endsWith("deleteRecord") ? ["delete"] : ["create", "update"];
    return repoRequestPermission(body.collection, actions);
  }
  for (const [feature, scopes] of Object.entries(OAUTH_FEATURE_SCOPES)) {
    const required = atprotoScopesForNetwork(scopes.join(" ")).split(/\s+/).filter(scope => {
      const rpc = RpcPermission.fromString(scope);
      return rpc?.lxm.some(value => value === method);
    });
    if (required.length) return [{ feature: feature as OAuthFeature, scopes: required }];
  }
  return [];
}

/** Identify recovery ownership without opening consent from background work. */
export function featuresForOAuthRequest(pathname: string, init?: RequestInit): OAuthFeature[] {
  return [...new Set(oauthRequestPermissions(pathname, init).map(permission => permission.feature))];
}

export function featureForOAuthRequest(pathname: string, init?: RequestInit): OAuthFeature | undefined {
  return featuresForOAuthRequest(pathname, init)[0];
}

/** A central safety net only: background requests must never open consent. */
export async function assertOAuthRequestPermissions(session: OAuthSession, pathname: string, init?: RequestInit): Promise<void> {
  const method = pathname.split("?")[0].split("/xrpc/").pop();
  // Capability probes must reach older PDSes before any Space grant exists.
  // Their real insufficient-scope responses still recover Personal Data via
  // featureForOAuthRequest, rather than the already-approved Reader feature.
  if (method === "com.atproto.space.getSpace" || method === "com.atproto.space.listSpaces") return;
  if (method === "com.atproto.repo.uploadBlob") {
    const contentType = new Headers(init?.headers).get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
    const mime = contentType || (init?.body instanceof Blob ? init.body.type : "");
    const info = await session.getTokenInfo();
    if (mime && coversOAuthScope(info.scope, `blob:${mime}`)) return;
    throw new MissingFeaturePermissions("posting");
  }
  const permissions = oauthRequestPermissions(pathname, init);
  if (!permissions.length) return;
  const info = await session.getTokenInfo();
  for (const permission of permissions) {
    if (!permission.scopes.some(scope => coversOAuthScope(info.scope, scope))) {
      throw new MissingFeaturePermissions(permission.feature);
    }
  }
}
