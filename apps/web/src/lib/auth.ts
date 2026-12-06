/**
 * ATProto OAuth client setup and session management.
 *
 * Uses @atproto/oauth-client-browser for PKCE + DPoP token flow.
 * - Access token: managed in memory by the OAuthSession
 * - Refresh token: managed by the oauth-client-browser library (IndexedDB)
 * - DPoP signing: handled automatically by OAuthSession.fetchHandler
 */

import {
  BrowserOAuthClient,
  OAuthClient,
  OAuthResponseError,
  OAuthSession,
  TokenInvalidError,
  TokenRefreshError,
  TokenRevokedError,
} from "@atproto/oauth-client-browser";
import { pdsSupportsPersonalSpaces, personalSpaceAwareScopes } from "@/lib/personalSpaceCapability";
import { buildAtprotoLoopbackClientId } from "@atproto/oauth-types";
import { AT_PROTO_OAUTH_SCOPES, AT_PROTO_OAUTH_METADATA_SCOPES } from "@/lib/atprotoOAuthScopes";
import { fullOAuthPermissionUpgradeScope, coversOAuthScope } from "@/lib/progressiveOAuthScopes";
import { sessionSupportsPersonalSpaces } from "@/lib/sessionPersonalSpaceCapability";
import { PermissionApprovalError, providerPermissionApprovalError } from "@/lib/permissionApprovalError";
import { hasCompleteOAuthSessionScopes, claimCompleteOAuthSignInAttempt, clearCompleteOAuthSignInAttempt } from "@/lib/oauthSessionAdmission";
export { hasCompleteOAuthSessionScopes } from "@/lib/oauthSessionAdmission";
import { PROGRESSIVE_OAUTH_STATE_PREFIX, readProgressiveOAuthIntent, saveProgressiveOAuthIntent, clearProgressiveOAuthIntent, validateProgressiveOAuthIntent, safePermissionReturnPath } from "@/lib/progressiveOAuthIntent";
import { notifyOAuthSessionUpdated, oauthSessionRevision, isCurrentOAuthSession, assertCurrentOAuthSession, trackOAuthSession } from "@/lib/oauthSessionUpdates";
export { onOAuthSessionUpdated, notifyOAuthSessionUpdated } from "@/lib/oauthSessionUpdates";
import { normalizeAppEnv, readAppEnvRaw } from "@/lib/appEnv";
import { resolveHostedOAuthClientId } from "@/lib/oauthClientMetadata";
import { createOAuthHandleResolverFetch } from "@/lib/oauthHandleResolverFetch";
import { atprotoScopesForNetwork, getAtprotoNetwork, localLoopbackOAuthScopes, authorizationScopesForClient, compactLoopbackClientId } from "@/lib/atprotoNetwork";

import { brandAccountsEnabled } from "@/lib/brandAccountsEnabled";
import { BRAND_ACCOUNT_OAUTH_SCOPES } from "@/lib/brandAccounts/brandAccountScopes";
import { BrandAwareOAuthClient } from "@/lib/brandAccounts/BrandAwareOAuthClient";
import { BRAND_ACCOUNTS_PATH, BRAND_LINK_STATE_PREFIX, cancelBrandLinkIntent, completeBrandLinkIntent, readBrandLinkIntent } from "@/lib/brandAccounts/brandAccountStorage";

export { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";

/**
 * Prefer IP loopback redirects (RFC 8252); `oauth-client-browser` may redirect the
 * page from hostname `localhost` to `127.0.0.1` after load so IndexedDB aligns.
 */
export const ATPROTO_LOOPBACK_CALLBACK_PATH =
  process.env.NEXT_PUBLIC_ATPROTO_LOOPBACK_CALLBACK_PATH ?? "/callback";

function normalizeLoopbackPath(pathSpec: string): string {
  if (!pathSpec.startsWith("/")) {
    return `/${pathSpec}`;
  }
  return pathSpec;
}

/** True when restoring OAuth via `pathname` — never call `oauthClient.init()` here (avoid racing `/callback`). */
export function pathnameIsOAuthCallbackRoute(pathname: string): boolean {
  return (
    normalizeLoopbackPath(pathname) === normalizeLoopbackPath(ATPROTO_LOOPBACK_CALLBACK_PATH)
  );
}

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]"
  );
}

function isLoopbackIpHostname(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "[::1]";
}

/**
 * Local loopback OAuth redirects must land on an IP host, and browser storage is
 * origin-scoped. If sign-in starts from `localhost`, the callback on `127.0.0.1`
 * cannot read the stored OAuth state, so move the app before creating state.
 */
export function localOAuthCanonicalHref(
  currentHref: string,
  clientId: string,
  redirectUris: readonly string[]
): string | null {
  if (!clientId.startsWith("http://localhost")) return null;

  const current = new URL(currentHref);
  if (current.hostname !== "localhost") return null;

  for (const redirectUri of redirectUris) {
    const redirect = new URL(redirectUri);
    if (!isLoopbackIpHostname(redirect.hostname)) continue;
    if (redirect.protocol !== current.protocol) continue;
    if (redirect.port && redirect.port !== current.port) continue;

    current.hostname = redirect.hostname;
    if (redirect.port) current.port = redirect.port;
    return current.href;
  }

  return null;
}

function resolvedAppEnvForOAuth(): string {
  const raw = readAppEnvRaw();
  if (raw) return normalizeAppEnv(raw);
  return process.env.NODE_ENV === "development" ? "local" : "prod";
}

/** Enable parameterized OAuth loopback (`http://localhost?redirect_uri=…`) for Next dev machines. */
function shouldUseParameterizedLoopbackClientId(): boolean {
  const explicit = process.env.NEXT_PUBLIC_ATPROTO_LOOPBACK_FORCE;
  if (explicit === "0" || explicit === "false") return false;

  const appEnv = resolvedAppEnvForOAuth();
  if (appEnv === "local") return true;
  if (appEnv === "dev" && process.env.NODE_ENV === "development") return true;
  if (!readAppEnvRaw() && process.env.NODE_ENV === "development") return true;

  const force = explicit === "1" || explicit === "true";
  return force && appEnv !== "prod";
}

function isLocalOAuthMode(): boolean {
  if (shouldUseParameterizedLoopbackClientId()) return true;
  return (
    typeof window !== "undefined" &&
    isLoopbackHostname(window.location.hostname)
  );
}

function buildDefaultLocalCallbackUrl(): string {
  const url = new URL(window.location.href);
  if (url.hostname === "localhost") {
    url.hostname = "127.0.0.1";
  }
  url.pathname = normalizeLoopbackPath(ATPROTO_LOOPBACK_CALLBACK_PATH);
  url.search = "";
  url.hash = "";
  return url.toString();
}

function resolveOAuthResponseMode(): "fragment" | "query" {
  const explicit = process.env.NEXT_PUBLIC_OAUTH_RESPONSE_MODE;
  if (explicit === "fragment" || explicit === "query") return explicit;
  return isLocalOAuthMode() ? "query" : "fragment";
}

export function readOAuthCallbackParamsFromWindow(): URLSearchParams | null {
  if (typeof window === "undefined") return null;

  const fromHash = new URLSearchParams(window.location.hash.slice(1));
  if (
    fromHash.has("state") &&
    (fromHash.has("code") || fromHash.has("error"))
  ) {
    return fromHash;
  }

  const fromSearch = new URLSearchParams(window.location.search);
  if (
    fromSearch.has("state") &&
    (fromSearch.has("code") || fromSearch.has("error"))
  ) {
    return fromSearch;
  }

  return null;
}

export function hasPendingOAuthBrowserCallback(): boolean {
  return readOAuthCallbackParamsFromWindow() != null;
}

export function localLoopbackCanonicalHref(currentHref: string): string | null {
  const current = new URL(currentHref);
  if (current.hostname !== "localhost") return null;

  current.hostname = "127.0.0.1";
  return current.href;
}

/**
 * Resolve the ATProto OAuth client ID.
 *
 * **Loopback (local OAuth to your real PDS):** when app env is `local`, or `dev` during
 * `next dev`, or when APP_ENV is **unset during `next dev`**, builds a parameterized `http://localhost?…`
 * client ID embedding `redirect_uri=http://127.0.0.1:<port>/callback` (+ IPv6 twin) so the
 * port and path match the dev server (`@atproto/oauth-client-browser` rejects bare ports
 * for the default `"http://localhost"` ID alone).
 *
 * **Hosted OAuth:** otherwise use `NEXT_PUBLIC_ATPROTO_CLIENT_ID` or the Web
 * app's same-origin `/oauth-client-metadata.json` route.
 *
 * **Disabling loopback overrides:** `NEXT_PUBLIC_ATPROTO_LOOPBACK_FORCE=false` skips the parameterized client.
 */
function resolveClientId(scopes = AT_PROTO_OAUTH_SCOPES): string {
  if (isLocalOAuthMode()) {
    if (typeof window === "undefined") {
      throw new Error("Local OAuth client ID resolution is browser-only.");
    }

    const explicitRedirect = process.env.NEXT_PUBLIC_LOCAL_REDIRECT_URI?.trim();
    return compactLoopbackClientId(buildAtprotoLoopbackClientId({
      redirect_uris: explicitRedirect
        ? [explicitRedirect]
        : [buildDefaultLocalCallbackUrl()],
      scope: localLoopbackOAuthScopes(atprotoScopesForNetwork(scopes)),
    }));
  }
  return resolveHostedClientId();
}

function resolveHostedClientId(): string {
  if (typeof window !== "undefined") {
    return resolveHostedOAuthClientId(window.location.origin);
  }

  const explicit = process.env.NEXT_PUBLIC_ATPROTO_CLIENT_ID?.trim();
  if (explicit) return explicit;
  return "https://thesocialwire.app/oauth-client-metadata.json";
}

let _clientPromise: Promise<BrowserOAuthClient> | null = null;

const ATPRO_BROWSER_OAUTH_SUB_STORAGE_KEY = "@@atproto/oauth-client-browser(sub)";
const OAUTH_CLIENT_LOAD_TIMEOUT_MS = 10_000;
export const OAUTH_CALLBACK_TIMEOUT_MS = 20_000;
const SESSION_RESTORE_TIMEOUT_MS = 8_000;
const OAUTH_FETCH_DEADLINE_MS = 90_000;
type OAuthSessionInvalidationListener = (did: string, cause: unknown) => void;
const oauthSessionInvalidationListeners =
  new Set<OAuthSessionInvalidationListener>();

export function clearStoredOAuthSessionHint(expectedDid?: string): void {
  try {
    if (expectedDid && localStorage.getItem(ATPRO_BROWSER_OAUTH_SUB_STORAGE_KEY) !== expectedDid) return;
    localStorage.removeItem(ATPRO_BROWSER_OAUTH_SUB_STORAGE_KEY);
    if (typeof window !== "undefined") window.dispatchEvent(new window.Event("the-social-wire.oauth-viewer-changed"));
  } catch {
    //
  }
}

export function invalidateOAuthSession(did: string, cause: unknown): void {
  clearStoredOAuthSessionHint(did);
  for (const listener of oauthSessionInvalidationListeners) {
    listener(did, cause);
  }
}

export function onOAuthSessionInvalidated(
  listener: OAuthSessionInvalidationListener
): () => void {
  oauthSessionInvalidationListeners.add(listener);
  return () => {
    oauthSessionInvalidationListeners.delete(listener);
  };
}

export function isTerminalOAuthSessionError(error: unknown): boolean {
  return (
    error instanceof TokenRefreshError ||
    error instanceof TokenRevokedError ||
    error instanceof TokenInvalidError ||
    (error instanceof OAuthResponseError && error.status === 400)
  );
}

export async function authenticatedOAuthFetch(
  session: OAuthSession,
  url: string,
  init?: RequestInit
): Promise<Response> {
  trackOAuthSession(session);
  assertCurrentOAuthSession(session);
  try {
    const response = await session.fetchHandler(url, init);
    const mutation = !["GET", "HEAD"].includes((init?.method ?? "GET").toUpperCase());
    if (!response.ok || !mutation) assertCurrentOAuthSession(session);
    if (
      response.status === 401 &&
      !response.headers.get("DPoP-Nonce")?.trim()
    ) {
      invalidateOAuthSession(
        session.did,
        new Error(`Authenticated request failed with ${response.status}`)
      );
    }
    return response;
  } catch (error) {
    if (isTerminalOAuthSessionError(error) && isCurrentOAuthSession(session)) {
      invalidateOAuthSession(session.did, error);
    }
    throw error;
  }
}

async function raceWithTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout>;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutId!);
  }
}

function createFetchWithDeadline(
  timeoutMs: number,
  base: typeof fetch = createOAuthHandleResolverFetch()
): typeof fetch {
  const wrapped = (input: RequestInfo | URL, init?: RequestInit) => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
    const incoming = init?.signal;
    if (incoming) {
      if (incoming.aborted) {
        globalThis.clearTimeout(timer);
        return Promise.reject(incoming.reason);
      }
      incoming.addEventListener(
        "abort",
        () => {
          globalThis.clearTimeout(timer);
          controller.abort(incoming.reason);
        },
        { once: true }
      );
    }
    const signal =
      typeof AbortSignal !== "undefined" && "any" in AbortSignal
        ? AbortSignal.any(incoming ? [controller.signal, incoming] : [controller.signal])
        : controller.signal;
    return base(input, { ...init, signal }).finally(() => {
      globalThis.clearTimeout(timer);
    });
  };

  return Object.assign(wrapped, { preconnect: base.preconnect }) as typeof fetch;
}

function maybeClearStaleOAuthRoutingHint(err: unknown): void {
  if (!(err instanceof Error)) return;
  if (!err.message.includes("timed out")) return;
  /** `oauth-client-browser` persists `sub` so `restore()` retries; timeouts often mean wedge on refresh. */
  try {
    clearStoredOAuthSessionHint();
  } catch {
    //
  }
}

export function getStoredOAuthDid(): string | null {
  try {
    return localStorage.getItem(ATPRO_BROWSER_OAUTH_SUB_STORAGE_KEY);
  } catch {
    return null;
  }
}

// Promise-based singleton. BrowserOAuthClient.load() is the correct API —
// the constructor only accepts `clientMetadata`, not `clientId`. Passing
// `clientId` to the constructor is silently ignored and the client falls back
// to building a loopback metadata from window.location, which breaks on any
// non-root path. load() handles both loopback (http:) and discoverable
// (https:) client IDs correctly.

/**
 * Returns the singleton ATProto OAuth client.
 * Safe to call concurrently — the load promise is shared across all callers.
 */
export async function getOAuthClient(): Promise<BrowserOAuthClient> {
  if (typeof window === "undefined") {
    throw new Error("getOAuthClient is browser-only");
  }
  if (!_clientPromise) {
    const load = BrandAwareOAuthClient.loadForAccounts({
      clientId: resolveClientId(),
      handleResolver: getAtprotoNetwork().handleResolver,
      plcDirectoryUrl: getAtprotoNetwork().plcDirectory,
      fetch: createFetchWithDeadline(OAUTH_FETCH_DEADLINE_MS),
      responseMode: resolveOAuthResponseMode(),
      onSessionDeleted: (did, cause) => invalidateOAuthSession(did, cause),
      onSessionUpdated: (did, stored) => notifyOAuthSessionUpdated(did, stored.dpopKey),
    }, getStoredOAuthDid);
    _clientPromise = raceWithTimeout(
      load,
      OAUTH_CLIENT_LOAD_TIMEOUT_MS,
      "OAuth client load"
    ).catch((err) => {
      _clientPromise = null;
      throw err;
    });
  }
  return _clientPromise;
}

const scopedClientPromises = new Map<string, Promise<BrowserOAuthClient>>();
/** Loopback embeds requested permissions, so a brand keeps its own exact client ID. */
export async function getOAuthClientForScopes(scopes: string): Promise<BrowserOAuthClient> {
  const clientId = resolveClientId(scopes);
  if (clientId === resolveClientId()) return getOAuthClient();
  let promise = scopedClientPromises.get(clientId);
  if (!promise) {
    promise = BrandAwareOAuthClient.loadForAccounts({ clientId,
      handleResolver: getAtprotoNetwork().handleResolver, plcDirectoryUrl: getAtprotoNetwork().plcDirectory,
      fetch: createFetchWithDeadline(OAUTH_FETCH_DEADLINE_MS), responseMode: resolveOAuthResponseMode(),
      onSessionDeleted: (did, cause) => invalidateOAuthSession(did, cause),
      onSessionUpdated: (did, stored) => notifyOAuthSessionUpdated(did, stored.dpopKey),
    }, getStoredOAuthDid).catch(error => { scopedClientPromises.delete(clientId); throw error; });
    scopedClientPromises.set(clientId, promise);
  }
  return promise;
}

export async function redirectToCanonicalLocalOAuthOrigin(): Promise<boolean> {
  if (typeof window === "undefined") return false;

  const client = await getOAuthClient();
  const canonicalHref = localOAuthCanonicalHref(
    window.location.href,
    client.clientMetadata.client_id,
    client.clientMetadata.redirect_uris
  );

  if (!canonicalHref) return false;

  window.location.replace(canonicalHref);
  return true;
}

/**
 * Initiates the ATProto OAuth PKCE flow for the given handle.
 * Redirects the browser to the user's PDS authorization endpoint.
 */
export async function signIn(handle: string): Promise<void> {
  clearCompleteOAuthSignInAttempt();
  clearProgressiveOAuthIntent();
  cancelBrandLinkIntent();
  if (typeof window !== "undefined") {
    const canonicalHref = localLoopbackCanonicalHref(window.location.href);
    if (canonicalHref) {
      window.location.replace(canonicalHref);
      return new Promise(() => {
        // The browser is navigating to the canonical loopback origin.
      });
    }
  }

  const client = await getOAuthClient();
  const { pds } = await client.oauthResolver.resolveFromIdentity(handle);
  const supportsSpaces = await pdsSupportsPersonalSpaces(pds);
  await client.signInRedirect(handle, {
    // Unsupported PDSes must never receive a scope their authorization server cannot parse.
    scope: personalSpaceAwareScopes(initialOAuthScopesForClient(client.clientMetadata.client_id), supportsSpaces),
  });
  // Browser is redirected — execution stops here.
}

/** New sign-ins ask for the complete supported catalog, not legacy declarations. */
export function initialOAuthScopesForClient(clientId: string): string {
 return authorizationScopesForClient(atprotoScopesForNetwork(AT_PROTO_OAUTH_SCOPES), clientId);
}

/** Finish one complete personal-account sign-in, rather than asking per feature. */
export async function completeOAuthSignIn(session: OAuthSession, { retry = false }: { retry?: boolean } = {}): Promise<void> {
  const revision = oauthSessionRevision(session.did);
  const ready = await hasCompleteOAuthSessionScopes(session);
  if (getStoredOAuthDid() !== session.did || oauthSessionRevision(session.did) !== revision || !isCurrentOAuthSession(session)) throw new PermissionApprovalError("account_changed");
  if (ready) { clearCompleteOAuthSignInAttempt(session.did); return; }
  if (!claimCompleteOAuthSignInAttempt(session.did, retry)) throw new Error("Sign In Again To Continue.");
  if (retry && readProgressiveOAuthIntent()?.did === session.did) clearProgressiveOAuthIntent();
  await startOAuthScopeUpgrade(session);
}

async function startOAuthScopeUpgrade(session: OAuthSession): Promise<void> {
 const revision = oauthSessionRevision(session.did);
 let scope: string;
 try { ({ scope } = await session.getTokenInfo()); }
 catch (cause) { throw new PermissionApprovalError("session_unavailable", { cause }); }
 if (getStoredOAuthDid() !== session.did) throw new PermissionApprovalError("account_changed");
 if (readProgressiveOAuthIntent()) throw new PermissionApprovalError("approval_in_progress");
 const declared = new Set(atprotoScopesForNetwork(AT_PROTO_OAUTH_METADATA_SCOPES).split(/\s+/));
 const previous = scope.split(/\s+/).filter(Boolean);
 if (previous.some(value => !coversOAuthScope([...declared].join(" "), value))) throw new PermissionApprovalError("legacy_grant_unsupported");
 const prior = previous.join(" ");
 let client: BrowserOAuthClient;
 try { client = await getOAuthClient(); }
 catch (cause) { throw new PermissionApprovalError("provider_metadata_rejected", { cause }); }
 let supportsSpaces: boolean;
 try { supportsSpaces = await sessionSupportsPersonalSpaces(session); }
 catch (cause) { throw new PermissionApprovalError("pds_capability_unavailable", { cause }); }
 const requested = personalSpaceAwareScopes(fullOAuthPermissionUpgradeScope(prior), supportsSpaces);
 if (!supportsSpaces && prior.split(/\s+/).some(value => value.startsWith("space:"))) throw new PermissionApprovalError("existing_space_unavailable");
 if (requested.split(/\s+/).some(value => !declared.has(value))) throw new PermissionApprovalError("legacy_grant_unsupported");
 if (getStoredOAuthDid() !== session.did || oauthSessionRevision(session.did) !== revision || !isCurrentOAuthSession(session)) throw new PermissionApprovalError("account_changed");
 const wireScope = authorizationScopesForClient(requested, client.clientMetadata.client_id);
 const intent = { nonce: crypto.randomUUID(), did: session.did, scope: wireScope,
  returnPath: safePermissionReturnPath(window.location.pathname + window.location.search + window.location.hash), createdAt: Date.now() };
 cancelBrandLinkIntent();
 try {
   saveProgressiveOAuthIntent(intent);
   if (readProgressiveOAuthIntent()?.nonce !== intent.nonce) throw new Error("Approval intent was not retained");
 } catch (cause) { throw new PermissionApprovalError("approval_storage_unavailable", { cause }); }
 try { await client.signInRedirect(session.did, { state: PROGRESSIVE_OAUTH_STATE_PREFIX + intent.nonce,
  scope: wireScope }); }
 catch(error) {
   try { clearProgressiveOAuthIntent(intent.nonce); } catch { /* Preserve the original safe failure category. */ }
   throw providerPermissionApprovalError(error);
 }
}

/**
 * Exchanges the OAuth callback parameters (from the current URL) for tokens.
 * Should be called from the `/callback` route (`src/app/(auth)/callback/page.tsx`).
 * Returns the resolved OAuthSession on success.
 */
let handleCallbackInflight: Promise<OAuthSession> | null = null;
let callbackDestination: string | null = null;
/** Brand linking returns to its workspace while normal sign-in keeps its return path. */
export function consumeOAuthCallbackDestination(): string | null {
  const destination = callbackDestination; callbackDestination = null; return destination;
}

export async function handleCallback(): Promise<OAuthSession> {
  if (handleCallbackInflight) return handleCallbackInflight;

  callbackDestination = null;
  handleCallbackInflight = (async () => {
    const params = readOAuthCallbackParamsFromWindow();
    if (!params) {
      throw new TypeError(
        "No OAuth authorization response in URL (missing state/code in query or fragment)."
      );
    }

    const work = (async () => {
      _clientPromise = null;
      if (!brandAccountsEnabled()) cancelBrandLinkIntent();
      const pendingLink = brandAccountsEnabled() ? readBrandLinkIntent() : null;
      const permissionIntent = readProgressiveOAuthIntent();
      if (permissionIntent) callbackDestination = safePermissionReturnPath(permissionIntent.returnPath);
      if (pendingLink) callbackDestination = BRAND_ACCOUNTS_PATH;
      const client = pendingLink ? await getOAuthClientForScopes(BRAND_ACCOUNT_OAUTH_SCOPES) : await getOAuthClient();
      if (pendingLink && pendingLink.clientId !== client.clientMetadata.client_id) throw new Error("Your Account Link Configuration Changed. Start Linking Again.");
      const redirectUri =
        client.findRedirectUrl() ??
        process.env.NEXT_PUBLIC_LOCAL_REDIRECT_URI?.trim() ??
        buildDefaultLocalCallbackUrl();
      // The core callback verifies OAuth state/PKCE/issuer and saves the session
      // in SDK IndexedDB, without BrowserOAuthClient's active-DID side effect.
      window.history.replaceState(null, "", window.location.pathname);
      try {
        const activeDidBeforeCallback = getStoredOAuthDid();
        const { session, state } = await client.callback(params, {
          redirect_uri: redirectUri as Parameters<BrowserOAuthClient["initCallback"]>[1],
        });
        if (!state?.startsWith(BRAND_LINK_STATE_PREFIX)) {
          const activeDidAfterCallback = getStoredOAuthDid();
          // An ordinary SDK callback revokes its previous same-account token,
          // which also removes its browser routing hint. Atomic upgrades do not.
          const sdkRetiredPreviousSession = !state?.startsWith(PROGRESSIVE_OAUTH_STATE_PREFIX)
            && activeDidBeforeCallback === session.did && activeDidAfterCallback === null;
          if (activeDidAfterCallback !== activeDidBeforeCallback && !sdkRetiredPreviousSession) throw new Error("Your Account Changed During Sign-In.");
          const revision = oauthSessionRevision(session.did);
          if (!(await hasCompleteOAuthSessionScopes(session))) throw new Error("Sign-In Did Not Grant The Required Account Access.");
          if (getStoredOAuthDid() !== activeDidAfterCallback || oauthSessionRevision(session.did) !== revision || !isCurrentOAuthSession(session)) throw new Error("Your Account Changed During Sign-In.");
        }
        if (state?.startsWith(PROGRESSIVE_OAUTH_STATE_PREFIX)) {
          if (!permissionIntent || state !== PROGRESSIVE_OAUTH_STATE_PREFIX + permissionIntent.nonce || session.did !== permissionIntent.did) throw new Error("Permission Approval Returned A Different Account.");
          validateProgressiveOAuthIntent(state, getStoredOAuthDid());
          callbackDestination = safePermissionReturnPath(permissionIntent.returnPath);
          localStorage.setItem(ATPRO_BROWSER_OAUTH_SUB_STORAGE_KEY, session.did);
          clearProgressiveOAuthIntent(permissionIntent.nonce);
        } else if (state?.startsWith(BRAND_LINK_STATE_PREFIX)) {
          if (!brandAccountsEnabled()) throw new Error("Delegated Accounts Are Not Available In This Environment.");
          callbackDestination = BRAND_ACCOUNTS_PATH;
          completeBrandLinkIntent(state, session.did, getStoredOAuthDid());
        } else {
          callbackDestination = null;
          localStorage.setItem(ATPRO_BROWSER_OAUTH_SUB_STORAGE_KEY, session.did);
        }
        if (!state?.startsWith(BRAND_LINK_STATE_PREFIX)) clearCompleteOAuthSignInAttempt(session.did);
        return session;
      } catch (error) {
        // SDK errors carry the validated appState, never trust callback query
        // parameters to decide whether this was an additive account link.
        if (permissionIntent) { callbackDestination = safePermissionReturnPath(permissionIntent.returnPath); clearProgressiveOAuthIntent(permissionIntent.nonce); }
        const state = error && typeof error === "object" && "state" in error ? error.state : null;
        if (typeof state === "string" && state.startsWith(BRAND_LINK_STATE_PREFIX)) {
          callbackDestination = brandAccountsEnabled() ? BRAND_ACCOUNTS_PATH : null; cancelBrandLinkIntent();
        }
        throw error;
      }
    })();

    return await raceWithTimeout(
      work,
      OAUTH_CALLBACK_TIMEOUT_MS,
      "OAuth callback"
    );
  })();

  try {
    return await handleCallbackInflight;
  } catch (error) {
    if (callbackDestination === BRAND_ACCOUNTS_PATH) cancelBrandLinkIntent();
    throw error;
  } finally {
    handleCallbackInflight = null;
  }
}

/**
 * Restores an existing session from storage, or returns null.
 */
export async function getSession(): Promise<OAuthSession | null> {
  const restore = (async () => {
    try {
      if (hasPendingOAuthBrowserCallback()) return null;

      const client = await getOAuthClient();
      const result = await client.initRestore();
      if (!result) return null;
      return result.session ? trackOAuthSession(result.session) : null;
    } catch (err) {
      if (isTerminalOAuthSessionError(err)) {
        const did = getStoredOAuthDid();
        if (did) invalidateOAuthSession(did, err);
      }
      maybeClearStaleOAuthRoutingHint(err);
      return null;
    }
  })();

  return Promise.race([
    restore,
    new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), SESSION_RESTORE_TIMEOUT_MS)
    ),
  ]);
}

/** Restore a new server/DPoP handle without changing routing or clearing hints on failure. */
export async function restoreUpdatedOAuthSession(did: string): Promise<OAuthSession> {
  const client = await getOAuthClient();
  const revision = oauthSessionRevision(did);
  return trackOAuthSession(await OAuthClient.prototype.restore.call(client, did, false), revision);
}

/**
 * Signs the user out and clears stored session data.
 *
 * Server-side token revocation is best-effort (Bluesky may respond 400 for an
 * already-invalid token); local session data is always cleared.
 */
export async function signOut(did: string): Promise<void> {
  clearProgressiveOAuthIntent();
  clearStoredOAuthSessionHint(did);
  try {
    const client = await getOAuthClient();
    await OAuthClient.prototype.revoke.call(client, did);
  } catch (err) {
    console.warn("OAuth revoke failed during sign-out", err);
  } finally {
    try {
      clearStoredOAuthSessionHint(did);
    } catch {
      //
    }
  }
}

/**
 * Creates a fetch function that wraps OAuthSession.fetchHandler so that
 * absolute URLs (e.g. Social Wire service calls) are signed with the
 * session's DPoP-bound access token.
 *
 * OAuthSession.fetchHandler uses `new URL(pathname, tokenSet.aud)` — when
 * `pathname` is already an absolute URL, the base is ignored, so this works
 * correctly for any service that accepts DPoP/Bearer tokens.
 */
export function createAuthFetch(
  session: OAuthSession
): (url: string, init?: RequestInit) => Promise<Response> {
  return (url, init) => authenticatedOAuthFetch(session, url, init);
}
