import { HISTORICAL_SUBSCRIPTION_SPACE, skyreaderSubscriptionDelegation } from "./skyreaderSubscriptionSpace";
import { preparePersonalConfiguration } from "@/lib/personalConfigurationRepository";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { LATR_UPSTREAM_DPOP_HEADER } from "latr-packages/gateway-client";

import { enqueueForGatewayOrigin } from "@/lib/gatewayOriginQueue";
import { socialWireApiOrigin } from "@/lib/socialWireApiOrigin";
import {
  createUpstreamDpopProof,
  pdsXrpcMethodForSocialWireGatewayRequest,
} from "@/lib/latrGatewayUpstreamDpop";
import {
  buildLatrGatewayUserAuthHeaders,
  captureGatewayDpopNonceFromResponse,
} from "@/lib/latrGatewayUserAuth";
import {
  invalidateOAuthSession,
  isTerminalOAuthSessionError,
} from "@/lib/auth";
import {
  capturePdsSessionAttestationNonce,
  createPdsSessionAttestationProof,
  pdsSessionAttestationReceipt,
  PDS_SESSION_ATTESTATION_RECEIPT_HEADER,
  PDS_SESSION_DPOP_HEADER,
  shouldRefreshPdsSessionAttestation,
  shouldRetryPdsSessionAttestation,
} from "@/lib/pdsSessionAttestation";

export function gatewayBaseUrl(): string {
  return socialWireApiOrigin();
}

type OAuthSessionWithManualDpop = OAuthSession & {
  getTokenSet?: unknown;
  server?: {
    dpopKey?: unknown;
  };
};

function canManuallySignGatewayRequest(
  oauthSession: OAuthSession
): oauthSession is OAuthSession & {
  getTokenSet: NonNullable<OAuthSessionWithManualDpop["getTokenSet"]>;
  server: { dpopKey: NonNullable<OAuthSessionWithManualDpop["server"]>["dpopKey"] };
} {
  const candidate = oauthSession as OAuthSessionWithManualDpop;
  return (
    typeof candidate.getTokenSet === "function" &&
    typeof candidate.server?.dpopKey === "object" &&
    candidate.server.dpopKey !== null
  );
}

function shouldRetryGatewayDpopNonce(res: Response): boolean {
  if (res.status !== 401 && res.status !== 400) return false;
  return Boolean(res.headers.get("DPoP-Nonce")?.trim());
}

const PDS_SESSION_PREFLIGHT_PATH =
  "/v1/auth/session";

function waitForAbort<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const aborted = () => reject(signal.reason);
    signal.addEventListener("abort", aborted, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
  });
}

type ReceiptState = { binding: string; receipt?: string; serializedUntil?: number; pending?: Promise<Response> };
const projectionReceipts = new WeakMap<OAuthSession, Map<string, ReceiptState>>();

function isProjectionRead(path: string, init?: RequestInit): boolean {
  if ((init?.method ?? "GET").toUpperCase() !== "GET") return false;
  const route = path.split("?")[0];
  // Status must remain reachable while projection reads are blocked by recovery.
  if (route === "/xrpc/app.thesocialwire.appview.getReadStateStatus") return false;
  return /^\/xrpc\/app\.thesocialwire\.(appview|discovery)\.get[A-Z]/.test(route) ||
    route === "/xrpc/app.thesocialwire.sync.getPreferences";
}

async function tokenBinding(oauth: OAuthSession): Promise<string> {
  const token = await (oauth as unknown as { getTokenSet(refresh: "auto"): Promise<{ access_token: string }> }).getTokenSet("auto");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token.access_token));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function projectionRead(oauth: OAuthSession, path: string, init?: RequestInit): Promise<Response> {
  const origin = gatewayBaseUrl();
  let states = projectionReceipts.get(oauth);
  if (!states) { states = new Map(); projectionReceipts.set(oauth, states); }
  for (let attempt = 0; attempt < 2; attempt++) {
    init?.signal?.throwIfAborted();
    const binding = await tokenBinding(oauth);
    init?.signal?.throwIfAborted();
    let state = states.get(origin);
    if (!state || state.binding !== binding) {
      state = { binding }; states.set(origin, state);
    }
    if (state.serializedUntil && state.serializedUntil > Date.now()) return enqueueForGatewayOrigin(origin, () => gatewayFetchAttempt(oauth, path, init), { signal: init?.signal });
    if (!state.receipt) {
      const current = state;
      if (!current.pending) {
        const signal = AbortSignal.timeout(15_000);
        const pending = enqueueForGatewayOrigin(origin, async () => {
          const response = await gatewayFetchAttempt(oauth, PDS_SESSION_PREFLIGHT_PATH, { signal });
          if (response.ok) {
            current.receipt = pdsSessionAttestationReceipt(response);
            current.serializedUntil = current.receipt ? undefined : Date.now() + 50_000;
          }
          return response;
        }, { signal });
        current.pending = pending;
        void pending.finally(() => { if (current.pending === pending) current.pending = undefined; }).catch(() => {});
      }
      const preflight = await waitForAbort(current.pending, init?.signal);
      init?.signal?.throwIfAborted();
      if (!preflight.ok) return preflight.clone();
      // Public-JWKS authentication does not issue receipts. Preserve its existing
      // serialized path rather than sending an unbacked Prepared declaration.
      if (!current.receipt) return enqueueForGatewayOrigin(origin, () => gatewayFetchAttempt(oauth, path, init), { signal: init?.signal });
    }
    init?.signal?.throwIfAborted();
    const receipt = state.receipt;
    const response = await gatewayFetchAttempt(oauth, path, init,
      { "X-ATProto-Upstream-DPoP-Prepared": "true" }, undefined, receipt);
    if (!shouldRefreshPdsSessionAttestation(response) || attempt === 1) return response;
    // Another rejected concurrent read must not discard an already refreshed receipt.
    if (state.receipt === receipt) state.receipt = undefined;
  }
  throw new Error("Gateway receipt refresh did not produce a response");
}

// Canonical client routes consuming personal configuration. Foreign list APIs
// and the bootstrap stream retain their REST contracts; raw feeds need no migration.
const personalConfigurationRoutes = new Set([
  "/v1/lists",
  "/v1/lists/search",
  "/v1/lists/resolve",
  "/v1/lists/refresh",
  "/v1/appview/bootstrap-stream",
  "/xrpc/app.thesocialwire.appview.enrollSources",
  "/xrpc/app.thesocialwire.publication.getSidebar",
  "/xrpc/app.thesocialwire.publication.refreshSidebar",
  "/xrpc/app.thesocialwire.appview.getReadAgeOptions",
  "/xrpc/app.thesocialwire.appview.markReadBefore",
  "/xrpc/app.thesocialwire.appview.prepareReadState",
  "/xrpc/app.thesocialwire.appview.markAllRead",
]);

const membershipReadRoutes = new Set([
  "/xrpc/app.thesocialwire.appview.refreshFeed",
  "/xrpc/app.thesocialwire.appview.getFeed",
  "/xrpc/app.thesocialwire.appview.listEntries",
  "/xrpc/app.thesocialwire.appview.getEntry",
  "/xrpc/app.thesocialwire.appview.getUnreadCounts",
]);
const skyreaderConfigurationRoutes = new Set([...membershipReadRoutes, ...[...personalConfigurationRoutes].filter(path => !path.startsWith("/v1/lists"))]);

async function configurationHeaders(session: OAuthSession, route: string): Promise<Headers> {
  const headers = new Headers();
  const personal = personalConfigurationRoutes.has(route)
    ? await preparePersonalConfiguration(session)
    : await skyreaderSubscriptionDelegation(session, HISTORICAL_SUBSCRIPTION_SPACE);
  if (personal) headers.set("X-ATProto-Space-Delegation", personal);
  if (skyreaderConfigurationRoutes.has(route)) {
    const skyreader = await skyreaderSubscriptionDelegation(session);
    if (skyreader) headers.set("X-ATProto-Skyreader-Space-Delegation", skyreader);
  }
  return headers;
}

// Concurrent membership reads use the same two owner-scoped grants. Share the queued
// PDS work only while pending, and continue signing each Gateway request individually.
const pendingMembershipHeaders = new WeakMap<OAuthSession, { headers?: Promise<Headers> }>();
function queuedConfigurationHeaders(session: OAuthSession, route: string, signal?: AbortSignal | null) {
  signal?.throwIfAborted();
  const prepare = () => configurationHeaders(session, route);
  if (!membershipReadRoutes.has(route)) {
    return waitForAbort(enqueueForGatewayOrigin(gatewayBaseUrl(), prepare, { signal }), signal);
  }
  const group = pendingMembershipHeaders.get(session) ?? {};
  pendingMembershipHeaders.set(session, group);
  const readOnce = () => {
    group.headers ??= prepare().finally(() => pendingMembershipHeaders.delete(session));
    return group.headers;
  };
  return waitForAbort(group.headers ?? enqueueForGatewayOrigin(gatewayBaseUrl(), readOnce, { signal }), signal);
}

export async function gatewayFetch(
  oauthSession: OAuthSession,
  path: string,
  init?: RequestInit,
  prepareProofPool?: () => Promise<Readonly<Record<string, string>>>,
  options: { projectionPreflight?: boolean } = {}
): Promise<Response> {
  const gatewayPath = path.startsWith("/") ? path : `/${path}`;
  const route = gatewayPath.split("?")[0];
  const usesPersonal = personalConfigurationRoutes.has(route);
  const usesSkyreader = skyreaderConfigurationRoutes.has(route);
  const prepareConfiguration = async (queued = false) => {
    if (!usesPersonal && !usesSkyreader) return;
    const credentials = queued
      ? await queuedConfigurationHeaders(oauthSession, route, init?.signal)
      : await configurationHeaders(oauthSession, route);
    const headers = new Headers(init?.headers);
    credentials.forEach((value, name) => headers.set(name, value));
    init = { ...init, headers };
  };
  const run = async () => {
    await prepareConfiguration();
    const upstream = pdsXrpcMethodForSocialWireGatewayRequest(
      init?.method ?? "GET",
      gatewayPath
    );
    const prepared = Boolean(upstream || prepareProofPool);
    const ceremonyLimit = prepared ? 2 : 1;

    for (let ceremony = 0; ceremony < ceremonyLimit; ceremony += 1) {
      const upstreamHeaders: Record<string, string> = {};
      let attestationReceipt: string | undefined;

      if (prepared) {
        // Obtain a portable, short-lived attestation receipt before advancing
        // the PDS nonce chain for the route-specific proof.
        const preflightProof = await createPdsSessionAttestationProof(oauthSession);
        const preflight = await gatewayFetchAttempt(
          oauthSession,
          PDS_SESSION_PREFLIGHT_PATH,
          undefined,
          {},
          preflightProof
        );
        if (!preflight.ok) return preflight;
        attestationReceipt = pdsSessionAttestationReceipt(preflight);

        if (prepareProofPool) {
          Object.assign(upstreamHeaders, await prepareProofPool());
          upstreamHeaders["X-ATProto-Upstream-DPoP-Prepared"] = "true";
        }
        if (upstream) upstreamHeaders[LATR_UPSTREAM_DPOP_HEADER] =
          await createUpstreamDpopProof(
            oauthSession,
            upstream.xrpcMethod,
            upstream.httpMethod
          );
      }

      // Route proof pools advance the PDS nonce chain. Mint the session proof last
      // so the attestation carries the freshest nonce when Gateway validates it.
      const pdsSessionProof = await createPdsSessionAttestationProof(oauthSession);
      const response = await gatewayFetchAttempt(
        oauthSession,
        path,
        init,
        upstreamHeaders,
        pdsSessionProof,
        attestationReceipt
      );
      if (
        prepared &&
        ceremony + 1 < ceremonyLimit &&
        shouldRefreshPdsSessionAttestation(response)
      ) {
        continue;
      }
      return response;
    }

    throw new Error("Gateway attestation ceremony did not produce a response");
  };
  try {
    if (canManuallySignGatewayRequest(oauthSession)) {
      if (options.projectionPreflight !== false && !prepareProofPool && !pdsXrpcMethodForSocialWireGatewayRequest(init?.method ?? "GET", gatewayPath) && isProjectionRead(gatewayPath, init)) {
        // PDS configuration operations retain nonce serialization; projection
        // reads remain concurrent once their configuration is prepared.
        await prepareConfiguration(true);
        return await projectionRead(oauthSession, gatewayPath, init);
      }
      return await waitForAbort(enqueueForGatewayOrigin(gatewayBaseUrl(), run, { signal: init?.signal }), init?.signal);
    }
    return await run();
  } catch (error) {
    // A Gateway 401 can be caused by edge policy or DPoP verification. Only an
    // OAuth-client refresh/revocation failure proves the local session is unusable.
    if (isTerminalOAuthSessionError(error)) {
      invalidateOAuthSession(oauthSession.did, error);
    }
    throw error;
  }
}

async function gatewayFetchAttempt(
  oauthSession: OAuthSession,
  path: string,
  init?: RequestInit,
  upstreamHeaders: Readonly<Record<string, string>> = {},
  pdsSessionProof?: string,
  attestationReceipt?: string,
  attempts: { gateway: number; pdsSession: number } = {
    gateway: 0,
    pdsSession: 0,
  },
  gatewayDpopNonce?: string
): Promise<Response> {
  init?.signal?.throwIfAborted();
  const gatewayPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${gatewayBaseUrl()}${gatewayPath}`;
  const method = init?.method ?? "GET";
  const sessionProof =
    pdsSessionProof ?? (await createPdsSessionAttestationProof(oauthSession));

  if (!canManuallySignGatewayRequest(oauthSession)) {
    const headers = new Headers(init?.headers);
    if (!headers.has("Accept")) headers.set("Accept", "application/json");
    for (const [name, value] of Object.entries(upstreamHeaders)) {
      headers.set(name, value);
    }
    if (attestationReceipt) {
      headers.set(PDS_SESSION_ATTESTATION_RECEIPT_HEADER, attestationReceipt);
    }
    headers.set(PDS_SESSION_DPOP_HEADER, sessionProof);
    const response = await oauthSession.fetchHandler(url, {
      ...init,
      headers,
    });
    return retryPdsSessionAttestationIfNeeded(
      oauthSession,
      path,
      init,
      upstreamHeaders,
      response,
      attestationReceipt,
      attempts,
      gatewayDpopNonce
    );
  }

  const userAuthHeaders = await buildLatrGatewayUserAuthHeaders(
    oauthSession,
    method,
    url,
    gatewayDpopNonce ? { dpopNonce: gatewayDpopNonce } : {}
  );
  const headers = new Headers(init?.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  for (const [name, value] of Object.entries(upstreamHeaders)) {
    headers.set(name, value);
  }
  if (attestationReceipt) {
    headers.set(PDS_SESSION_ATTESTATION_RECEIPT_HEADER, attestationReceipt);
  }
  for (const [name, value] of Object.entries(userAuthHeaders)) {
    headers.set(name, value);
  }
  headers.set(PDS_SESSION_DPOP_HEADER, sessionProof);

  const res = await fetch(url, {
    ...init,
    headers,
  });

  await captureGatewayDpopNonceFromResponse(oauthSession, url, res);
  const pdsSessionNonce = await capturePdsSessionAttestationNonce(
    oauthSession,
    res
  );

  if (attempts.pdsSession === 0 && shouldRetryPdsSessionAttestation(res)) {
    const retryProof = await createPdsSessionAttestationProof(
      oauthSession,
      pdsSessionNonce
    );
    return gatewayFetchAttempt(
      oauthSession,
      path,
      init,
      upstreamHeaders,
      retryProof,
      attestationReceipt,
      { ...attempts, pdsSession: 1 },
      gatewayDpopNonce
    );
  }

  if (attempts.gateway === 0 && shouldRetryGatewayDpopNonce(res)) {
    const retryNonce =
      res.headers.get("DPoP-Nonce")?.trim() ??
      res.headers.get("dpop-nonce")?.trim();
    const retryProof = await createPdsSessionAttestationProof(oauthSession);
    return gatewayFetchAttempt(
      oauthSession,
      path,
      init,
      upstreamHeaders,
      retryProof,
      attestationReceipt,
      { ...attempts, gateway: 1 },
      retryNonce
    );
  }

  return res;
}


async function retryPdsSessionAttestationIfNeeded(
  oauthSession: OAuthSession,
  path: string,
  init: RequestInit | undefined,
  upstreamHeaders: Readonly<Record<string, string>>,
  response: Response,
  attestationReceipt: string | undefined,
  attempts: { gateway: number; pdsSession: number },
  gatewayDpopNonce?: string
): Promise<Response> {
  const pdsSessionNonce = await capturePdsSessionAttestationNonce(
    oauthSession,
    response
  );
  if (
    attempts.pdsSession > 0 ||
    !shouldRetryPdsSessionAttestation(response)
  ) {
    return response;
  }

  const retryProof = await createPdsSessionAttestationProof(
    oauthSession,
    pdsSessionNonce
  );
  return gatewayFetchAttempt(
    oauthSession,
    path,
    init,
    upstreamHeaders,
    retryProof,
    attestationReceipt,
    { ...attempts, pdsSession: 1 },
    gatewayDpopNonce
  );
}
