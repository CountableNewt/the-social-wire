import { ScopePermissionsTransition, RepoPermission, RpcPermission, BlobPermission } from "@atproto/oauth-scopes";
import { atprotoScopesForNetwork } from "@/lib/atprotoNetwork";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { ARTICLE_PUBLISHING_SCOPES, BLUESKY_CHAT_RPC_SCOPES, BLUESKY_DRAFT_RPC_SCOPES, BLUESKY_MODERATION_RPC_SCOPES, BLUESKY_SOCIAL_REPO_SCOPES, BLUESKY_SOCIAL_RPC_SCOPES, BLUESKY_VIDEO_SCOPES, PDS_READ_STATE_REPO_SCOPES, SEMBLE_REPO_OAUTH_SCOPES, SKYREADER_REPO_SCOPES, SOCIAL_WIRE_REPO_SCOPES, STREAMPLACE_REPO_SCOPES, STANDARD_SITE_SOCIAL_PERMISSION_SCOPE, STANDARD_SITE_SUBSCRIPTION_SCOPE } from "@/lib/atprotoOAuthScopes";
import { LATR_REPO_OAUTH_SCOPES } from "@/lib/latrCollections";
import { STANDARD_READER_LIST_SAVE_SCOPE, STANDARD_READER_LIST_WRITE_SCOPE } from "@/lib/standardReaderList";
import { USER_INPUT_OAUTH_SCOPE, USER_INPUT_UPVOTE_OAUTH_SCOPE, USER_INPUT_BLOB_OAUTH_SCOPE } from "@/lib/userInputFeedback";
export const READER_OAUTH_SCOPES = ["atproto", STANDARD_SITE_SUBSCRIPTION_SCOPE, ...SOCIAL_WIRE_REPO_SCOPES.filter(scope => !scope.startsWith("repo:app.thesocialwire.liveEvent?")), ...PDS_READ_STATE_REPO_SCOPES, ...SKYREADER_REPO_SCOPES].join(" ");
export const OAUTH_FEATURE_SCOPES = {
  reader: READER_OAUTH_SCOPES.split(" "),
  socialRead: [...BLUESKY_SOCIAL_RPC_SCOPES, ...BLUESKY_MODERATION_RPC_SCOPES],
  profile: [...BLUESKY_SOCIAL_REPO_SCOPES.filter(scope => scope.startsWith("repo:app.bsky.actor.profile?")), USER_INPUT_BLOB_OAUTH_SCOPE],
  posting: [...BLUESKY_SOCIAL_REPO_SCOPES.filter(scope => !scope.startsWith("repo:app.bsky.actor.profile?")), ...ARTICLE_PUBLISHING_SCOPES, ...BLUESKY_DRAFT_RPC_SCOPES, ...BLUESKY_VIDEO_SCOPES, USER_INPUT_BLOB_OAUTH_SCOPE, STANDARD_SITE_SOCIAL_PERMISSION_SCOPE],
  readLater: [...LATR_REPO_OAUTH_SCOPES, STANDARD_READER_LIST_SAVE_SCOPE, STANDARD_READER_LIST_WRITE_SCOPE],
  semble: [...SEMBLE_REPO_OAUTH_SCOPES],
  feedback: [USER_INPUT_OAUTH_SCOPE, USER_INPUT_UPVOTE_OAUTH_SCOPE, USER_INPUT_BLOB_OAUTH_SCOPE],
  livestream: [...STREAMPLACE_REPO_SCOPES, USER_INPUT_BLOB_OAUTH_SCOPE],
  livePosts: SOCIAL_WIRE_REPO_SCOPES.filter(scope => scope.startsWith("repo:app.thesocialwire.liveEvent?")),
  chat: [...BLUESKY_CHAT_RPC_SCOPES],
} as const;
export type OAuthFeature = keyof typeof OAUTH_FEATURE_SCOPES;
export const OAUTH_FEATURE_LABELS: Record<OAuthFeature, string> = { reader: "Reader", profile: "Profile", socialRead: "Social", posting: "Posting", readLater: "Read Later", semble: "Semble", feedback: "Feedback", livestream: "Livestream", livePosts: "Live Posts", chat: "Messages" };
export function unionOAuthScopes(granted: string, required: readonly string[]): string {
  return [...new Set([...granted.split(/\s+/), ...required].filter(Boolean))].join(" ");
}
export function coversOAuthScope(granted: string, required: string): boolean {
  const tokens = new Set(granted.split(/\s+/));
  if (tokens.has(required))
    return true;
  // The publisher documents this exact bundle as CRUD on these two records:
  // https://standard.site/docs/permissions/ . It does not grant document writes.
  const expanded = tokens.has(STANDARD_SITE_SOCIAL_PERMISSION_SCOPE)
    ? granted + " repo:site.standard.graph.subscription repo:site.standard.graph.recommend"
    : granted;
  const permissions = new ScopePermissionsTransition(expanded);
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
export function oauthFeatureForPath(path: string): OAuthFeature | null {
  if (/^\/social\/messages(?:\/|$)/.test(path))
    return "chat";
  if (/^\/social(?:\/|$)/.test(path))
    return "socialRead";
  if (/^\/(articles|compose|content-calendar)(?:\/|$)/.test(path))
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
/** A central safety net only: background requests must never open consent. */
export function featuresForOAuthRequest(pathname: string, init?: RequestInit): OAuthFeature[] {
  const method = pathname.split("?")[0].split("/xrpc/").pop() ?? "";
  let collections: string[] = [];
  if (/^com\.atproto\.repo\.(createRecord|putRecord|deleteRecord|applyWrites)$/.test(method) && typeof init?.body === "string") {
    try {
      const body = JSON.parse(init.body);
      collections = method.endsWith("applyWrites") ? (body.writes ?? []).map((write: {
        collection?: string;
      }) => write.collection).filter(Boolean) : [body.collection].filter(Boolean);
    }
    catch {
      return [];
    }
  }
  if (collections.length) {
    return [...new Set(collections.flatMap(collection => {
      const feature = Object.entries(OAUTH_FEATURE_SCOPES).find(([, scopes]) => scopes.some(scope => scope.startsWith(`repo:${collection}?`)))?.[0] as OAuthFeature | undefined;
      return feature ? [feature] : [];
    }))];
  }
  const feature = Object.entries(OAUTH_FEATURE_SCOPES).find(([, scopes]) => scopes.some(scope => scope.startsWith(`rpc:${method}?`)))?.[0] as OAuthFeature | undefined;
  return feature ? [feature] : [];
}
export function featureForOAuthRequest(pathname: string, init?: RequestInit): OAuthFeature | undefined {
  return featuresForOAuthRequest(pathname, init)[0];
}

export async function assertOAuthRequestPermissions(session: OAuthSession, pathname: string, init?: RequestInit): Promise<void> {
  const method = pathname.split("?")[0].split("/xrpc/").pop();
  if (method === "com.atproto.repo.uploadBlob") {
    const contentType = new Headers(init?.headers).get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
    const mime = contentType || (init?.body instanceof Blob ? init.body.type : "");
    const info = await session.getTokenInfo();
    if (mime && coversOAuthScope(info.scope, `blob:${mime}`)) return;
    throw new MissingFeaturePermissions("posting");
  }
  const features = featuresForOAuthRequest(pathname, init);
  if (!features.length) return;
  const info = await session.getTokenInfo();
  for (const feature of features) {
    if (!hasFeatureScopes(info.scope, feature)) throw new MissingFeaturePermissions(feature);
  }
}
