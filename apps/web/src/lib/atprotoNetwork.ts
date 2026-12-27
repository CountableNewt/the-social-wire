import { SpacePermission } from "@atproto/oauth-scopes";
import { LATR_MIGRATION_CLEANUP_REPO_OAUTH_SCOPES } from "latr-packages/gateway-client";
import personalSpaceSchema from "../../../../packages/lexicons/app/thesocialwire/personal.json";
import { SPACES_MIGRATION_REPO_SCOPES } from "./spaceMigrationOAuthScopes";
import { normalizeAppEnv, readAppEnvRaw } from "@/lib/appEnv";
import { getSelectedAppView } from "@/lib/appViewSelection";

export type AtprotoNetwork = {
  publicAppView: string;
  plcDirectory: string;
  handleResolver: string;
  appViewDid: string;
  chatServiceDid?: string;
  appLabelers?: string[];
};

const PUBLIC_APPVIEW = "https://public.api.bsky.app";
const PLC_DIRECTORY = "https://plc.directory";
const CHAT_SERVICE_DID = "did:web:api.bsky.chat";
const APPVIEW_DID = "did:web:api.bsky.app";

type LocalNetworkOverrides = {
  publicAppView?: string;
  plcDirectory?: string;
  handleResolver?: string;
  appViewDid?: string;
  chatServiceDid?: string;
  appLabelers?: string;
};

function httpsOrigin(value: string | undefined, fallback: string): string {
  if (!value?.trim()) return fallback;
  const url = new URL(value.trim());
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("Local ATProto endpoints must be HTTPS origins.");
  }
  return url.origin;
}

/** Explicit local mode is required; hosted development and production ignore overrides. */
export function resolveAtprotoNetwork(appEnv: string, local: LocalNetworkOverrides = {}): AtprotoNetwork {
  if (normalizeAppEnv(appEnv) !== "local") {
    return { publicAppView: PUBLIC_APPVIEW, plcDirectory: PLC_DIRECTORY, handleResolver: PUBLIC_APPVIEW, appViewDid: APPVIEW_DID, chatServiceDid: CHAT_SERVICE_DID };
  }
  const publicAppView = httpsOrigin(local.publicAppView, PUBLIC_APPVIEW);
  const appViewDid = local.appViewDid?.trim() || APPVIEW_DID;
  if (!/^did:(plc:[a-z2-7]{24}|web:[^\s/?#]+)$/.test(appViewDid)) throw new Error("Invalid local AppView service DID.");
  const isolated = publicAppView !== PUBLIC_APPVIEW || appViewDid !== APPVIEW_DID;
  const chatServiceDid = local.chatServiceDid?.trim() || (isolated ? undefined : CHAT_SERVICE_DID);
  if (chatServiceDid && !/^did:(plc:[a-z2-7]{24}|web:[^\s/?#]+)$/.test(chatServiceDid)) throw new Error("Invalid local chat service DID.");
  const appLabelers = local.appLabelers === undefined ? undefined : local.appLabelers.split(",").map(did => did.trim()).filter(Boolean);
  if (appLabelers?.some(did => !/^did:(plc:[a-z2-7]{24}|web:[^\s/?#]+)$/.test(did))) throw new Error("Invalid local application labeler DID.");
  return {
    publicAppView,
    plcDirectory: httpsOrigin(local.plcDirectory, PLC_DIRECTORY),
    handleResolver: httpsOrigin(local.handleResolver, publicAppView),
    appViewDid,
    chatServiceDid,
    appLabelers,
  };
}

export function getAtprotoNetwork(): AtprotoNetwork {
  const base = resolveAtprotoNetwork(readAppEnvRaw(), {
    publicAppView: process.env.NEXT_PUBLIC_LOCAL_ATPROTO_APPVIEW_URL,
    plcDirectory: process.env.NEXT_PUBLIC_LOCAL_ATPROTO_PLC_URL,
    handleResolver: process.env.NEXT_PUBLIC_LOCAL_ATPROTO_HANDLE_RESOLVER_URL,
    chatServiceDid: process.env.NEXT_PUBLIC_LOCAL_ATPROTO_CHAT_DID,
    appViewDid: process.env.NEXT_PUBLIC_LOCAL_ATPROTO_APPVIEW_DID,
    appLabelers: process.env.NEXT_PUBLIC_LOCAL_ATPROTO_APP_LABELERS,
  });
  // Explicit local sandbox overrides take precedence over browser AppView selection.
  const isLocalSandbox = base.plcDirectory !== PLC_DIRECTORY || base.publicAppView !== PUBLIC_APPVIEW || base.appViewDid !== APPVIEW_DID;
  if (isLocalSandbox) return base;
  const selected = getSelectedAppView();
  if (selected.appViewDid === APPVIEW_DID && selected.publicAppView === PUBLIC_APPVIEW) return base;
  return {
    ...base,
    publicAppView: selected.publicAppView,
    appViewDid: selected.appViewDid,
  };
}

export function isIsolatedAtprotoNetwork(network = getAtprotoNetwork()): boolean {
  if (network.plcDirectory !== PLC_DIRECTORY) return true;
  if (network.publicAppView === PUBLIC_APPVIEW && network.appViewDid === APPVIEW_DID) return false;
  const selected = getSelectedAppView();
  if (network.publicAppView === selected.publicAppView && network.appViewDid === selected.appViewDid) return false;
  return true;
}

/** Rewrites Bluesky AppView RPC audiences only when targeting an isolated local sandbox. */
function bindAppViewScopes(scopes: string, network: AtprotoNetwork, isolated: boolean): string {
  if (!isolated) return scopes;
  return scopes
    .replaceAll(`${APPVIEW_DID}%23bsky_appview`, `${network.appViewDid}%23bsky_appview`)
    .replace(/\brpc:(app\.bsky\.(?!video\.)[^\s?]+)\?aud=\*/g, `rpc:$1?aud=${network.appViewDid}%23bsky_appview`);
}

/** Keep the proxy DID and consent audiences aligned without altering production metadata. */
export function atprotoScopesForNetwork(scopes: string, network = getAtprotoNetwork()): string {
  // The isolated sandbox has no video service. Preserve the publisher's
  // network boundary before applying the independent chat-reporting boundary.
  const isolated = isIsolatedAtprotoNetwork(network);
  // It also starts without pre-migration L@tr records, so their delete-only
  // cleanup grants would only spend the 4 KiB authorization URL budget.
  const supported = isolated ? scopes.split(" ").filter(scope => !["blob:video/mp4", "rpc:com.atproto.repo.uploadBlob?aud=*", "rpc:app.bsky.video.getUploadLimits?aud=*"].includes(scope) && !(LATR_MIGRATION_CLEANUP_REPO_OAUTH_SCOPES as readonly string[]).includes(scope)).join(" ") : scopes;
  const reporting = network.chatServiceDid === CHAT_SERVICE_DID && network.appLabelers === undefined
    ? supported
    : supported.split(" ").filter(scope => scope !== "rpc:com.atproto.moderation.createReport?aud=did:plc:ar7c4by46qjdydhdevvrndac%23atproto_labeler").join(" ");
  const scoped = network.chatServiceDid ? reporting.replaceAll(`${CHAT_SERVICE_DID}%23bsky_chat`, `${network.chatServiceDid}%23bsky_chat`) : reporting.split(" ").filter(scope => !scope.includes(`${CHAT_SERVICE_DID}%23bsky_chat`)).join(" ");
  // An isolated network serves the project's own Lexicons. Its loopback client
  // ID carries the entire permission catalog in the authorization URL.
  const grants = scoped.split(" ");
  if (isolated && SPACES_MIGRATION_REPO_SCOPES.every(scope => grants.includes(scope))) {
    const migration = new Set<string>(SPACES_MIGRATION_REPO_SCOPES);
    // This sandbox seeds the current personal Space schema, so its default grant
    // already covers these collections. Public PDSes require the explicit selector.
    if (grants.includes("space:app.thesocialwire.personal?manage=create")) {
      const schemaCollections = new Set(personalSpaceSchema.defs.main.collections);
      for (const grant of grants) {
        if (!grant.startsWith("space:app.thesocialwire.personal?collection=")) continue;
        const selectors = new URLSearchParams(grant.split("?")[1]);
        if ([...selectors].every(([key, value]) => key === "collection" && schemaCollections.has(value))) migration.add(grant);
      }
    }
    const bundled = grants.filter(scope => !migration.has(scope));
    bundled.push("include:app.thesocialwire.authMigrate");
    return bindAppViewScopes(bundled.join(" "), network, isolated);
  }
  return bindAppViewScopes(scoped, network, isolated);
}

/** Compact local loopback scopes; the PDS requires identical strings in its metadata and PAR. */
export function localLoopbackOAuthScopes(scopes: string, appEnv = readAppEnvRaw()): string {
  if (normalizeAppEnv(appEnv) !== "local") return scopes;
  const compact = scopes.split(" ").map(scope => {
    // The scope formatter omits the four default Space record actions while
    // preserving the space key, collections, and separate management grants.
    if (scope.startsWith("space:") && /[?&]action=/.test(scope)) return SpacePermission.fromString(scope)?.toString() ?? scope;
    if (!scope.startsWith("repo:") || !scope.includes("?")) return scope;
    const [resource, query] = scope.split("?", 2);
    const params = new URLSearchParams(query);
    const actions = new Set(params.getAll("action"));
    if (actions.size !== 3 || !["create", "update", "delete"].every(action => actions.has(action))) return scope;
    params.delete("action");
    const remaining = params.toString();
    return remaining ? `${resource}?${remaining}` : resource!;
  });
  // Repo scopes support repeated collections. Share only identical action sets;
  // merging different sets would grant their cross-product to every collection.
  const repoGroups = new Map<string, string[]>();
  const repoActions = (scope: string): string | undefined => {
    const match = /^repo:([^?]+)\?((?:action=(?:create|update|delete)&)*action=(?:create|update|delete))$/.exec(scope);
    if (!match) return undefined;
    return [...new Set(new URLSearchParams(match[2]).getAll("action"))].sort().join("&action=");
  };
  for (const scope of compact) {
    const actions = repoActions(scope);
    if (actions === undefined) continue;
    const group = repoGroups.get(actions) ?? [];
    if (!group.includes(scope)) group.push(scope);
    repoGroups.set(actions, group);
  }
  const repoReplacements = new Map<string, string>();
  for (const [actions, group] of repoGroups) {
    if (group.length < 2) continue;
    const combined = `repo?${group.map(scope => `collection=${scope.slice(5).split("?", 1)[0]}`).join("&")}&action=${actions}`;
    // A single-action group can cost more than positional scopes. Only compact
    // when it saves bytes, including the nested encoding in the OAuth client ID.
    if (encodeURIComponent(combined).length < encodeURIComponent(group.join(" ")).length) {
      repoReplacements.set(group[0], combined);
      for (const scope of group.slice(1)) repoReplacements.set(scope, "");
    }
  }
  const compactRepo = compact.flatMap(scope => {
    const replacement = repoReplacements.get(scope);
    return replacement === "" ? [] : [replacement ?? scope];
  });
  // RPC scopes support repeated lxm values. Group only identical audiences:
  // this preserves exact permissions while keeping loopback client URLs bounded.
  const groups = new Map<string, string[]>();
  for (const scope of compactRepo) {
    const match = /^rpc:([^?]+)\?aud=([^&]+)$/.exec(scope);
    if (match) { const methods = groups.get(match[2]) ?? []; methods.push(match[1]); groups.set(match[2], methods); }
  }
  const emitted = new Set<string>();
  return compactRepo.flatMap(scope => {
    const match = /^rpc:([^?]+)\?aud=([^&]+)$/.exec(scope);
    if (!match || groups.get(match[2])!.length < 2) return [scope];
    if (emitted.has(match[2])) return [];
    emitted.add(match[2]);
    return [`rpc?aud=${match[2]}${groups.get(match[2])!.map(method => `&lxm=${method}`).join("")}`];
  }).join(" ");
}

/** Hosted metadata keeps full scope strings, including when a local HTTPS client is used. */
export function authorizationScopesForClient(scopes: string, clientId: string, appEnv = readAppEnvRaw()): string {
  return clientId.startsWith("http://localhost?") ? localLoopbackOAuthScopes(scopes, appEnv) : scopes;
}

/** These characters are legal inside query values; avoid encoding them twice inside PAR client IDs. */
export function compactLoopbackClientId(clientId: string): string {
  if (!clientId.startsWith("http://localhost?")) return clientId;
  return clientId.replace(/%3A/gi, ":").replace(/%2F/gi, "/").replace(/%3F/gi, "?").replace(/%3D/gi, "=");
}
