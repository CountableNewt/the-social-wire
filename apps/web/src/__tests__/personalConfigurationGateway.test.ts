import { afterEach, expect, spyOn, test } from "bun:test";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Skyreader from "@/lib/skyreaderSubscriptionSpace";
import * as Configuration from "@/lib/personalConfigurationRepository";
import * as Upstream from "@/lib/latrGatewayUpstreamDpop";
import * as Attestation from "@/lib/pdsSessionAttestation";
import { gatewayFetch } from "@/lib/socialWireGatewayClient";

const originalFetch = globalThis.fetch;
const restores: (() => void)[] = [];
afterEach(() => { globalThis.fetch = originalFetch; restores.splice(0).reverse().forEach(restore => restore()); });

test("private reader, bulk and list routes carry configuration credentials while recovery stays independent", async () => {
  const prepare = spyOn(Configuration,"preparePersonalConfiguration").mockResolvedValue("private-delegation");
  const proof = spyOn(Attestation,"createPdsSessionAttestationProof").mockResolvedValue("session-proof");
  const upstream=spyOn(Upstream,"createUpstreamDpopProof").mockResolvedValue("route-proof");
  restores.push(() => prepare.mockRestore(),() => proof.mockRestore(),() => upstream.mockRestore());
  let seen: Headers | undefined;
  const oauth = { did:"did:plc:viewer", fetchHandler:async (_url: unknown,init?: RequestInit) => { seen=new Headers(init?.headers);return Response.json({}); } } as unknown as OAuthSession;
  for (const path of ["/v1/appview/bootstrap-stream","/v1/lists","/xrpc/app.thesocialwire.publication.getSidebar","/xrpc/app.thesocialwire.appview.getReadAgeOptions","/xrpc/app.thesocialwire.appview.prepareReadState","/xrpc/app.thesocialwire.appview.markReadBefore","/xrpc/app.thesocialwire.appview.markAllRead"]) {
    await gatewayFetch(oauth,path);
    expect(seen?.get("X-ATProto-Space-Delegation")).toBe("private-delegation");
  }
  prepare.mockClear();
  for (const name of ["getReadStateStatus","exportReadState","beginSpaceReadState","confirmSpaceReadState","confirmReadState"]) {
    await gatewayFetch(oauth,`/xrpc/app.thesocialwire.appview.${name}`);
    expect(seen?.has("X-ATProto-Space-Delegation")).toBe(false);
  }
  expect(prepare).not.toHaveBeenCalled();
});


function manualSession(): OAuthSession {
  const nonces = new Map<string, string>();
  return {
    did: "did:plc:manual",
    getTokenSet: async () => ({ access_token: "manual-token", token_type: "DPoP" }),
    getTokenInfo: async () => ({ aud: "https://pds.example" }),
    server: {
      dpopKey: { bareJwk: { kty: "EC" }, algorithms: ["ES256"], createJwt: async (_: unknown, claims: unknown) => JSON.stringify(claims) },
      dpopNonces: { get: async (origin: string) => nonces.get(origin), set: async (origin: string, value: string) => { nonces.set(origin, value); } },
      serverMetadata: { dpop_signing_alg_values_supported: ["ES256"] },
    },
  } as unknown as OAuthSession;
}

test("manual projection config reads carry delegation while raw feeds and recovery skip migration", async () => {
  const prepare = spyOn(Configuration, "preparePersonalConfiguration").mockResolvedValue("manual-delegation");
  const proof = spyOn(Attestation, "createPdsSessionAttestationProof").mockResolvedValue("session-proof");
  restores.push(() => prepare.mockRestore(), () => proof.mockRestore());
  const seen = new Map<string, Headers>();
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    seen.set(path, new Headers(init?.headers));
    return Response.json({}, { headers: path === "/v1/auth/session" ? { [Attestation.PDS_SESSION_ATTESTATION_RECEIPT_HEADER]: "manual-receipt" } : {} });
  }) as unknown as typeof fetch;
  const oauth = manualSession();
  const age = "/xrpc/app.thesocialwire.appview.getReadAgeOptions";
  await gatewayFetch(oauth, age + "?kind=subscribed");
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(seen.get(age)?.get("X-ATProto-Space-Delegation")).toBe("manual-delegation");
  expect(seen.get(age)?.get(Attestation.PDS_SESSION_ATTESTATION_RECEIPT_HEADER)).toBe("manual-receipt");
  expect(seen.get(age)?.get("Authorization")).toBe("DPoP manual-token");
  expect(seen.get("/v1/auth/session")?.has("X-ATProto-Space-Delegation")).toBe(false);
  prepare.mockClear();
  prepare.mockRejectedValue(new Error("irrelevant migration unavailable"));
  for (const method of ["getFeed", "getReadStateStatus", "exportReadState", "beginSpaceReadState", "confirmSpaceReadState", "confirmReadState"]) {
    const path = `/xrpc/app.thesocialwire.appview.${method}`;
    expect((await gatewayFetch(oauth, path)).ok).toBe(true);
    expect(seen.get(path)?.has("X-ATProto-Space-Delegation")).toBe(false);
  }
  expect(prepare).not.toHaveBeenCalled();
});

test("failed configuration preparation blocks manual config reads before gateway network", async () => {
  const failure = new Error("private configuration authorization unavailable");
  const prepare = spyOn(Configuration, "preparePersonalConfiguration").mockRejectedValue(failure);
  restores.push(() => prepare.mockRestore());
  let requests = 0;
  globalThis.fetch = (async () => { requests++; return Response.json({}); }) as unknown as typeof fetch;
  await expect(gatewayFetch(manualSession(), "/xrpc/app.thesocialwire.appview.getReadAgeOptions")).rejects.toBe(failure);
  expect(requests).toBe(0);
});

test("passes owner-scoped Skyreader credentials on reader requests and keeps them off public list search", async () => {
  const skyreader = spyOn(Skyreader, "skyreaderSubscriptionDelegation").mockImplementation(async (_session, type) =>
    type === Skyreader.HISTORICAL_SUBSCRIPTION_SPACE ? "historical-delegation" : "skyreader-delegation");
  const historical = spyOn(Configuration, "preparePersonalConfiguration").mockResolvedValue("historical-delegation");
  const proof = spyOn(Attestation, "createPdsSessionAttestationProof").mockResolvedValue("session-proof");
  const upstream = spyOn(Upstream, "createUpstreamDpopProof").mockResolvedValue("route-proof");
  restores.push(() => upstream.mockRestore(), () => skyreader.mockRestore(), () => historical.mockRestore(), () => proof.mockRestore());
  let headers = new Headers();
  const oauth = {
    did: "did:plc:ewvi7nxzyoun6zhxrhs64oiz",
    getTokenInfo: async () => ({scope: "space:app.thesocialwire.personal?manage=create"}),
    fetchHandler: async (_path: unknown, init?: RequestInit) => { headers = new Headers(init?.headers); return Response.json({}); },
  } as unknown as OAuthSession;
  for (const path of ["/v1/appview/bootstrap-stream", "/xrpc/app.thesocialwire.appview.getFeed", "/xrpc/app.thesocialwire.appview.getEntry", "/xrpc/app.thesocialwire.appview.getUnreadCounts", "/xrpc/app.thesocialwire.appview.refreshFeed"]) {
    await gatewayFetch(oauth, path);
    expect(headers.get("X-ATProto-Skyreader-Space-Delegation")).toBe("skyreader-delegation");
    expect(headers.get("X-ATProto-Space-Delegation")).toBe("historical-delegation");
  }
  // Only bootstrap uses the provisioning-capable configuration preparation.
  expect(historical).toHaveBeenCalledTimes(1);
  await gatewayFetch(oauth, "/v1/lists/search");
  expect(headers.has("X-ATProto-Skyreader-Space-Delegation")).toBe(false);
});
