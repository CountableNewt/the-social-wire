import { afterEach, describe, expect, it, mock } from "bun:test";

import { resetLatrGatewayAuthRejectedForTests } from "@/lib/latrGatewayCredentials";
import {
  LATR_GATEWAY_DPOP_HEADER,
  LATR_CLIENT_ID_HEADER,
  LATR_OFFICIAL_CLIENT_HEADER,
  LATR_UPSTREAM_DPOP_HEADER,
  latrGatewayFetch,
} from "@/lib/latrGatewayClient";
import { LATR_GATEWAY_PROXY_PREFIX } from "@/lib/latrGatewayProxyPath";

const ORIG_FETCH = globalThis.fetch;
const ORIG_LOCATION_DESCRIPTOR = Object.getOwnPropertyDescriptor(
  globalThis,
  "location"
);

afterEach(() => {
  resetLatrGatewayAuthRejectedForTests();
  globalThis.fetch = ORIG_FETCH;
  if (ORIG_LOCATION_DESCRIPTOR) {
    Object.defineProperty(globalThis, "location", ORIG_LOCATION_DESCRIPTOR);
  } else {
    delete (globalThis as { location?: Location }).location;
  }
});

describe("latrGatewayFetch", () => {
  it("calls the same-origin proxy and splits proxy and upstream L@tr DPoP proofs", async () => {
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: new URL("https://testing.thesocialwire.app/saved"),
    });
    const dpopClaims: Array<Record<string, string | number>> = [];

    const fetchMock = mock(async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://jellybaby.us-east.host.bsky.network/xrpc/")) {
        expect(url).toContain("/xrpc/com.atproto.repo.listRecords?");
        return new Response(JSON.stringify({ records: [] }), {
          status: 200,
          headers: { "DPoP-Nonce": "pds-nonce" },
        });
      }

      expect(url).toBe(`${LATR_GATEWAY_PROXY_PREFIX}/xrpc/link.latr.preview.getOpenGraph?url=https://example.com`);
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("DPoP access-token");
      expect(headers.get("DPoP")).toBe("same-origin-dpop-proof");
      expect(headers.get(LATR_GATEWAY_DPOP_HEADER)).toBe("latr-dpop-proof");
      expect(headers.get(LATR_UPSTREAM_DPOP_HEADER)).toBe(
        "pds-session-attestation-proof"
      );
      expect(headers.get(LATR_CLIENT_ID_HEADER)).toBeNull();
      expect(headers.get(LATR_OFFICIAL_CLIENT_HEADER)).toBeNull();
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const oauthSession = {
      getTokenSet: async () => ({
        access_token: "access-token",
        token_type: "DPoP",
      }),
      getTokenInfo: async () => ({
        aud: "https://jellybaby.us-east.host.bsky.network",
      }),
      fetchHandler: fetchMock as unknown as typeof fetch,
      server: {
        dpopKey: {
          bareJwk: { kty: "EC", crv: "P-256", x: "x", y: "y" },
          algorithms: ["ES256"],
          createJwt: async (_header: unknown, claims: Record<string, string | number>) => {
            dpopClaims.push(claims);
            if (
              claims.htu ===
              "https://jellybaby.us-east.host.bsky.network/xrpc/com.atproto.server.getSession"
            ) {
              return "pds-session-attestation-proof";
            }
            return String(claims.htu).startsWith("https://api.testing.latr.link/")
              ? "latr-dpop-proof"
              : "same-origin-dpop-proof";
          },
        },
        dpopNonces: {
          get: async () => undefined,
          set: async () => {},
        },
        serverMetadata: { dpop_signing_alg_values_supported: ["ES256"] },
      },
    } as never;

    await latrGatewayFetch(oauthSession, "/xrpc/link.latr.preview.getOpenGraph?url=https://example.com", {
      method: "GET",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(dpopClaims[0]?.htm).toBe("GET");
    expect(dpopClaims[0]?.htu).toBe(
      "https://testing.thesocialwire.app/api/latr-gateway/xrpc/link.latr.preview.getOpenGraph"
    );
    expect(dpopClaims[0]?.ath).toBeTruthy();
    expect(dpopClaims[1]?.htm).toBe("GET");
    expect(dpopClaims[1]?.htu).toBe(
      "https://api.testing.latr.link/xrpc/link.latr.preview.getOpenGraph"
    );
    expect(dpopClaims[1]?.ath).toBeTruthy();
    expect(dpopClaims[2]?.htm).toBe("GET");
    expect(dpopClaims[2]?.htu).toBe(
      "https://jellybaby.us-east.host.bsky.network/xrpc/com.atproto.server.getSession"
    );
    expect(dpopClaims[2]?.nonce).toBe("pds-nonce");
    expect(dpopClaims[2]?.ath).toBeTruthy();
  });

  it("retries once when the proxy returns a DPoP nonce challenge", async () => {
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: new URL("https://testing.thesocialwire.app/saved"),
    });
    let proxyCalls = 0;
    let nonceCounter = 0;
    const gatewayNonces = new Map<string, string>();
    const dpopClaims: Array<Record<string, string | number>> = [];

    const fetchMock = mock(async (...args: Parameters<typeof fetch>) => {
      const [url] = args;
      if (String(url).endsWith("/xrpc/com.atproto.space.listSpaces")) return new Response(JSON.stringify({ error: "AuthRequired" }), { status: 401 });
      if (String(url).endsWith("/xrpc/com.atproto.space.getSpace")) return Response.json({ error: "InvalidRequest", message: 'Invalid com.atproto.space.getSpace params: Missing required key "space"' }, { status: 400 });
      if (String(url).includes("/xrpc/link.latr.bookmarks.saveBookmark")) {
        proxyCalls += 1;
        if (proxyCalls === 1) {
          return new Response(JSON.stringify({ error: "Unauthorized" }), {
            status: 401,
            headers: { "DPoP-Nonce": "fresh-nonce" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      nonceCounter += 1;
      return new Response(JSON.stringify({ error: "Use DPoP nonce" }), {
        status: 400,
        headers: { "DPoP-Nonce": `pds-nonce-${nonceCounter}` },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const oauthSession = {
      getTokenSet: async () => ({
        access_token: "access-token",
        token_type: "DPoP",
      }),
      getTokenInfo: async () => ({ aud: "https://jellybaby.us-east.host.bsky.network" }),
      fetchHandler: fetchMock as unknown as typeof fetch,
      server: {
        dpopNonces: {
          get: async (origin: string) => gatewayNonces.get(origin),
          set: async (origin: string, nonce: string) => {
            gatewayNonces.set(origin, nonce);
          },
        },
        dpopKey: {
          bareJwk: { kty: "EC", crv: "P-256", x: "x", y: "y" },
          algorithms: ["ES256"],
          createJwt: async (_header: unknown, claims: Record<string, string | number>) => {
            dpopClaims.push(claims);
            return "gateway-dpop-proof";
          },
        },
        serverMetadata: { dpop_signing_alg_values_supported: ["ES256"] },
      },
    } as never;

    const res = await latrGatewayFetch(oauthSession, "/xrpc/link.latr.bookmarks.saveBookmark", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject: "at://did/entry" }),
    });

    expect(res.status).toBe(200);
    expect(proxyCalls).toBe(2);
    // Each attempt obtains the published twelve bookmark proofs.
    expect(nonceCounter).toBe(24);

    const saveCall = fetchMock.mock.calls.find(([url]) =>
      String(url).includes("/xrpc/link.latr.bookmarks.saveBookmark")
    );
    expect(saveCall).toBeDefined();
    const saveHeaders = new Headers(saveCall?.[1]?.headers);
    expect(saveHeaders.get(LATR_UPSTREAM_DPOP_HEADER)).toBeTruthy();
    expect(gatewayNonces.get("https://testing.thesocialwire.app")).toBeUndefined();
    expect(gatewayNonces.get("https://api.testing.latr.link")).toBe(
      "fresh-nonce"
    );
    const latrBoundClaims = dpopClaims.filter((claims) =>
      String(claims.htu).startsWith("https://api.testing.latr.link/")
    );
    expect(latrBoundClaims[0]?.htu).toBe("https://api.testing.latr.link/xrpc/link.latr.bookmarks.saveBookmark");
    expect(latrBoundClaims[0]?.nonce).toBeUndefined();
    expect(latrBoundClaims[1]?.nonce).toBe("fresh-nonce");
  });

  it("signs GET saves with a PDS-bound proof pool for paginated listRecords", async () => {
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: new URL("https://testing.thesocialwire.app/saved"),
    });
    const dpopClaims: Array<Record<string, string | number>> = [];
    let pdsNonceCounter = 0;

    const fetchMock = mock(async (_url: string, init?: RequestInit) => {
      if (String(_url).endsWith("/xrpc/com.atproto.space.listSpaces")) return new Response(JSON.stringify({ error: "AuthRequired" }), { status: 401 });
      if (String(_url).endsWith("/xrpc/com.atproto.space.getSpace")) return Response.json({ error: "InvalidRequest", message: 'Invalid com.atproto.space.getSpace params: Missing required key "space"' }, { status: 400 });
      const headers = new Headers(init?.headers);
      expect(headers.get(LATR_UPSTREAM_DPOP_HEADER)?.split(",")).toHaveLength(10);
      return new Response(JSON.stringify({ records: [] }), { status: 200 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const oauthSession = {
      did: "did:plc:viewer",
      getTokenSet: async () => ({
        access_token: "access-token",
        token_type: "DPoP",
      }),
      getTokenInfo: async () => ({
        aud: "https://jellybaby.us-east.host.bsky.network",
      }),
      fetchHandler: async () => {
        pdsNonceCounter += 1;
        return new Response(JSON.stringify({ records: [] }), {
          status: 200,
          headers: { "DPoP-Nonce": `pds-nonce-${pdsNonceCounter}` },
        });
      },
      server: {
        dpopKey: {
          bareJwk: { kty: "EC", crv: "P-256", x: "x", y: "y" },
          algorithms: ["ES256"],
          createJwt: async (_header: unknown, claims: Record<string, string | number>) => {
            dpopClaims.push(claims);
            return String(claims.htu).endsWith("/xrpc/com.atproto.space.listRecords")
              ? "list-records-proof"
              : "latr-dpop-proof";
          },
        },
        dpopNonces: {
          get: async () => undefined,
          set: async () => {},
        },
        serverMetadata: { dpop_signing_alg_values_supported: ["ES256"] },
      },
    } as never;

    await latrGatewayFetch(oauthSession, "/xrpc/link.latr.bookmarks.listBookmarks", { method: "GET" });

    const upstreamClaims = dpopClaims.filter((claims) =>
      String(claims.htu).endsWith("/xrpc/com.atproto.space.listRecords")
    );
    expect(upstreamClaims).toHaveLength(9);
    expect(
      upstreamClaims.every(
        (claims) =>
          claims.htm === "GET" &&
          claims.htu ===
            "https://jellybaby.us-east.host.bsky.network/xrpc/com.atproto.space.listRecords"
      )
    ).toBe(true);
    expect(new Set(upstreamClaims.map((claims) => claims.nonce)).size).toBe(9);
  });
});


describe("bookmark state transport compatibility", () => {
  for (const state of ["archived", "unread"]) {
    it(`uses PATCH for ${state}, both gateway proofs, and nonce retry`, async () => {
      Object.defineProperty(globalThis, "location", {
        configurable: true,
        value: new URL("https://testing.thesocialwire.app/saved"),
      });
      const path = "/xrpc/link.latr.bookmarks.setState";
      const claims: Array<Record<string, string | number>> = [];
      let calls = 0;
      const body = JSON.stringify({ bookmarkUri: "at://did:plc:viewer/community.lexicon.bookmarks.bookmark/one", state });
      globalThis.fetch = mock(async (_url: string, init?: RequestInit) => {
        if (String(_url).endsWith("/xrpc/com.atproto.space.listSpaces")) return new Response(JSON.stringify({ error: "AuthRequired" }), { status: 401 });
        if (String(_url).endsWith("/xrpc/com.atproto.space.getSpace")) return Response.json({ error: "InvalidRequest", message: 'Invalid com.atproto.space.getSpace params: Missing required key "space"' }, { status: 400 });
        calls += 1;
        expect(init?.method).toBe("PATCH");
        expect(init?.body).toBe(body);
        expect(new Headers(init?.headers).get(LATR_UPSTREAM_DPOP_HEADER)?.split(",")).toHaveLength(4);
        return calls === 1
          ? new Response("{}", { status: 401, headers: { "DPoP-Nonce": "fresh-nonce" } })
          : new Response("{}", { status: 200 });
      }) as unknown as typeof fetch;
      const session = {
        did: "did:plc:viewer",
        getTokenSet: async () => ({ access_token: "token", token_type: "DPoP" }),
        getTokenInfo: async () => ({ aud: "https://pds.example" }),
        fetchHandler: async () => new Response("{}", { status: 400, headers: { "DPoP-Nonce": "pds-nonce" } }),
        server: {
          dpopKey: {
            bareJwk: { kty: "EC", crv: "P-256", x: "x", y: "y" },
            algorithms: ["ES256"],
            createJwt: async (_header: unknown, value: Record<string, string | number>) => {
              claims.push(value);
              return `proof-${claims.length}`;
            },
          },
          dpopNonces: { get: async () => undefined, set: async () => {} },
          serverMetadata: { dpop_signing_alg_values_supported: ["ES256"] },
        },
      } as never;
      expect((await latrGatewayFetch(session, path, { method: "POST", body })).status).toBe(200);
      expect(calls).toBe(2);
      const gatewayClaims = claims.filter(c => String(c.htu).endsWith(path));
      expect(gatewayClaims).toHaveLength(4);
      expect(gatewayClaims.every(c => c.htm === "PATCH")).toBe(true);
      const pdsClaims = claims.filter(c => String(c.htu).startsWith("https://pds.example/"));
      expect(pdsClaims.filter(c => c.htm === "GET")).toHaveLength(4);
      expect(pdsClaims.filter(c => c.htm === "POST")).toHaveLength(4);
    });
  }
});


describe("unsupported PDS bookmark proof compatibility", () => {
  it("mints public repository proofs only after a confirmed unsupported response", async () => {
    Object.defineProperty(globalThis, "location", { configurable: true, value: new URL("https://testing.thesocialwire.app/saved") });
    const claims: Array<Record<string, string | number>> = [];
    let probes = 0;
    globalThis.fetch = mock(async (url: string) => {
      if (String(url).endsWith("/xrpc/com.atproto.space.listSpaces")) {
        probes++;
        return new Response(JSON.stringify({ error: "MethodNotImplemented" }), { status: 501 });
      }
      return new Response(JSON.stringify({ bookmarks: [] }));
    }) as unknown as typeof fetch;
    const session = {
      did: "did:plc:viewer",
      getTokenSet: async () => ({ access_token: "access-token", token_type: "DPoP" }),
      getTokenInfo: async () => ({ aud: "https://pds.example" }),
      fetchHandler: async () => new Response("{}", { headers: { "DPoP-Nonce": "pds-nonce" } }),
      server: { dpopKey: { bareJwk: { kty: "EC", crv: "P-256", x: "x", y: "y" }, algorithms: ["ES256"], createJwt: async (_: unknown, value: Record<string, string | number>) => { claims.push(value); return `proof-${claims.length}`; } }, dpopNonces: { get: async () => undefined, set: async () => {} }, serverMetadata: { dpop_signing_alg_values_supported: ["ES256"] } },
    } as never;
    await latrGatewayFetch(session, "/xrpc/link.latr.bookmarks.listBookmarks");
    await latrGatewayFetch(session, "/xrpc/link.latr.bookmarks.listBookmarks");
    expect(probes).toBe(1);
    expect(claims.filter(value => String(value.htu).endsWith("/com.atproto.repo.listRecords"))).toHaveLength(18);
    expect(claims.some(value => String(value.htu).endsWith("/com.atproto.space.createSpace"))).toBe(false);
  });
});
