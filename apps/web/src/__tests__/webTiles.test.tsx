import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/hooks/useAuth";
import * as Runtime from "@/lib/webTileRuntime";
import * as Gateway from "@/lib/socialWireGatewayClient";
import {
  parseWebTileUri,
  webTileFallbackUrl,
  webTileReferenceFromExternal,
  webTileReferenceFromQuotedRecord,
} from "@/lib/webTileReference";
import {
  fetchWebTile,
  fetchWebTileResource,
  parseWebTileMetadata,
  type WebTileMetadata,
} from "@/lib/webTileClient";
import {
  createAppViewPathLoader,
  createAppViewTile,
  DEFAULT_WEB_TILES_LOAD_DOMAIN,
  resolveWebTilesLoadDomain,
  toMaslManifest,
  WEB_TILE_REFUSED_FEATURES,
  WEB_TILE_SANDBOX,
} from "@/lib/webTileRuntime";
import { SocialWebTileEmbed } from "@/components/Social/SocialWebTileEmbed";
import { initialTileHeight } from "@/components/Social/SocialWebTileRunner";

const SAMPLE_CID = "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";
const SAMPLE_TILE: WebTileMetadata = {
  uri: "at://did:plc:izttpdp3l6vss5crelt5kcux/ing.dasl.masl/3mcjwwoqjqs2v",
  did: "did:plc:izttpdp3l6vss5crelt5kcux",
  rkey: "3mcjwwoqjqs2v",
  cid: "bafyreifgp34h3kkv5mohjovxkhj5di2pii3ldmqc6xdw7spsa2wbstybwi",
  manifestCid: "bafyreigsu5662et44vaxzznxdpnsd5bpu3wllu7yzaxnali663hlg2gdjy",
  name: "Minesweeper",
  description: "So much fun you might just explode.",
  sizing: { width: 480, height: 320, fit: "height" },
  icon: { path: "/icon.png", cid: SAMPLE_CID, contentType: "image/png", sizes: "64x64" },
  screenshot: { path: "/shot.png", cid: SAMPLE_CID, contentType: "image/png", label: "Board" },
  resources: [
    { path: "/", cid: SAMPLE_CID, size: 42, contentType: "text/html; charset=utf-8", headers: { "content-type": "text/html; charset=utf-8" } },
    { path: "/icon.png", cid: SAMPLE_CID, size: 8, contentType: "image/png" },
    { path: "/shot.png", cid: SAMPLE_CID, size: 8, contentType: "image/png" },
  ],
  totalSize: 58,
  fallbackUrl: "https://appmosphe.re/@did:plc:izttpdp3l6vss5crelt5kcux/3mcjwwoqjqs2v",
};

const restores: Array<() => void> = [];

afterEach(() => {
  cleanup();
  restores.splice(0).forEach((restore) => restore());
});

describe("webTileReference", () => {
  it("parses ing.dasl.masl AT-URIs and appmosphe.re URLs", () => {
    expect(parseWebTileUri(SAMPLE_TILE.uri)).toEqual({ uri: SAMPLE_TILE.uri });
    expect(parseWebTileUri("https://appmosphe.re/@rpg.actor/3n2gvvgkkok2i")).toEqual({
      uri: "at://rpg.actor/ing.dasl.masl/3n2gvvgkkok2i",
    });
    expect(parseWebTileUri("at://did:plc:abc/app.bsky.feed.post/123")).toBeNull();
    expect(parseWebTileUri("https://example.com/@rpg.actor/3n2gvvgkkok2i")).toBeNull();
    expect(parseWebTileUri("http://appmosphe.re/@rpg.actor/3n2gvvgkkok2i")).toBeNull();
  });

  it("extracts record.embed.external.tile strongRefs and quoted ing.dasl.masl records", () => {
    const ref = webTileReferenceFromExternal(
      "https://tiles.mu.social/profile/negs.info/post/3n3ovdpzmy22v",
      {
        $type: "app.bsky.embed.external",
        external: {
          uri: "https://tiles.mu.social/profile/negs.info/post/3n3ovdpzmy22v",
          tile: { uri: SAMPLE_TILE.uri, cid: SAMPLE_TILE.cid },
        },
      },
    );
    expect(ref).toEqual({ uri: SAMPLE_TILE.uri, cid: SAMPLE_TILE.cid });

    const mediaRef = webTileReferenceFromExternal("https://tiles.mu.social/x", {
      $type: "app.bsky.embed.recordWithMedia",
      media: { external: { tile: { uri: SAMPLE_TILE.uri } } },
    });
    expect(mediaRef).toEqual({ uri: SAMPLE_TILE.uri });

    const quoted = webTileReferenceFromQuotedRecord({
      $type: "app.bsky.embed.record#view",
      record: { uri: SAMPLE_TILE.uri, cid: SAMPLE_TILE.cid },
    });
    expect(quoted).toEqual({ uri: SAMPLE_TILE.uri, cid: SAMPLE_TILE.cid });

    expect(webTileFallbackUrl(SAMPLE_TILE.uri)).toBe(
      "https://appmosphe.re/@did%3Aplc%3Aizttpdp3l6vss5crelt5kcux/3mcjwwoqjqs2v",
    );
    expect(webTileFallbackUrl(SAMPLE_TILE.uri, "https://tiles.mu.social/post/1")).toBe(
      "https://tiles.mu.social/post/1",
    );
  });
});

describe("webTileClient and webTileRuntime", () => {
  it("validates parsed metadata and rejects incomplete manifests", () => {
    expect(parseWebTileMetadata(SAMPLE_TILE)).toEqual(SAMPLE_TILE);
    expect(parseWebTileMetadata({ ...SAMPLE_TILE, resources: [] })).toBeNull();
    expect(parseWebTileMetadata({ ...SAMPLE_TILE, fallbackUrl: "javascript:alert(1)" })).toBeNull();
  });

  it("fetches manifests and resources through authenticated XRPC", async () => {
    const mockSession = { did: "did:plc:viewer" } as unknown as OAuthSession;
    const gwSpy = spyOn(Gateway, "gatewayFetch").mockImplementation(async (_session, path) => {
      if (path.includes("app.thesocialwire.tile.getTile?")) {
        return new Response(JSON.stringify(SAMPLE_TILE), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (path.includes("app.thesocialwire.tile.getTileResource?")) {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        });
      }
      return new Response("not found", { status: 404 });
    });
    restores.push(() => gwSpy.mockRestore());

    const meta = await fetchWebTile(mockSession, { uri: SAMPLE_TILE.uri });
    expect(meta?.name).toBe("Minesweeper");

    const bytes = await fetchWebTileResource(mockSession, SAMPLE_TILE.did, SAMPLE_CID);
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4]);
  });

  it("retries a temporary resource outage once", async () => {
    let attempts = 0;
    const gateway = spyOn(Gateway, "gatewayFetch").mockImplementation(async () =>
      ++attempts === 1 ? new Response(null, { status: 503 }) : new Response("ok"));
    restores.push(() => gateway.mockRestore());
    const bytes = await fetchWebTileResource({} as OAuthSession, SAMPLE_TILE.did, SAMPLE_CID);
    expect(new TextDecoder().decode(bytes)).toBe("ok");
    expect(attempts).toBe(2);
  });

  it("reports document readiness separately from failed script loads", async () => {
    const events: string[] = [];
    const loader = createAppViewPathLoader({
      ...SAMPLE_TILE,
      resources: [...SAMPLE_TILE.resources, { path: "/app.js", cid: "script", size: 12, contentType: "text/javascript" }],
    }, async (_, cid) => {
      if (cid === "script") throw new Error("Unavailable");
      return new Uint8Array([1]);
    }, {
      onDocumentReady: () => events.push("document"),
      onAssetError: () => events.push("error"),
    });
    await loader.resolvePath("/icon.png");
    expect(events).toEqual([]);
    await loader.resolvePath("/");
    expect((await loader.resolvePath("/app.js")).status).toBe(502);
    expect(events).toEqual(["document", "error"]);
  });

  it("builds MASL manifests, caches resolved paths, and applies strict sandbox defaults", async () => {
    expect(resolveWebTilesLoadDomain()).toBe(DEFAULT_WEB_TILES_LOAD_DOMAIN);
    expect(WEB_TILE_SANDBOX).toBe("allow-scripts allow-same-origin allow-forms");
    expect(WEB_TILE_SANDBOX).not.toContain("allow-modals");
    expect(WEB_TILE_SANDBOX).not.toContain("allow-downloads");
    expect(WEB_TILE_REFUSED_FEATURES).toContain("sync-xhr");
    expect(WEB_TILE_REFUSED_FEATURES).toContain("gamepad");

    const masl = toMaslManifest(SAMPLE_TILE);
    expect(masl.name).toBe("Minesweeper");
    expect(masl.resources["/"]?.["content-type"]).toBe("text/html; charset=utf-8");

    let calls = 0;
    const loader = createAppViewPathLoader(SAMPLE_TILE, async () => {
      calls++;
      return new TextEncoder().encode("<h1>Tile</h1>");
    });

    const first = await loader.resolvePath("/");
    const second = await loader.resolvePath("/");
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(calls).toBe(1);

    const missing = await loader.resolvePath("/missing.js");
    expect(missing.ok).toBe(false);
    expect(missing.status).toBe(404);

    const tile = createAppViewTile(SAMPLE_TILE, async () => new Uint8Array([1]));
    expect(tile.url).toBe(SAMPLE_TILE.uri);
    expect(initialTileHeight(SAMPLE_TILE)).toBe(320);
  });
});

describe("SocialWebTileEmbed", () => {
  it("shows static preview card first and mounts sandboxed iframe only when Run Tile is clicked", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(
      ["socialWebTile", "did:plc:viewer", 0, SAMPLE_TILE.uri, ""],
      SAMPLE_TILE,
    );

    const fakeSession = { did: "did:plc:viewer" } as unknown as OAuthSession;
    const gwSpy = spyOn(Gateway, "gatewayFetch").mockImplementation(
      async () => new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 }),
    );
    restores.push(() => gwSpy.mockRestore());

    const authSpy = spyOn(Auth, "useAuth").mockReturnValue({
      session: { did: "did:plc:viewer" },
      oauthSessionReloadSeq: 0,
      getOAuthSession: () => fakeSession,
      isLoading: false,
    } as ReturnType<typeof Auth.useAuth>);
    restores.push(() => authSpy.mockRestore());

    const view = render(
      <QueryClientProvider client={queryClient}>
        <SocialWebTileEmbed
          tileRef={{ uri: SAMPLE_TILE.uri }}
          fallback={<div data-testid="fallback-link">Fallback</div>}
        />
      </QueryClientProvider>,
    );

    // Static preview card is shown immediately without any iframe.
    expect(view.getByTestId("web-tile-card")).toBeTruthy();
    expect(view.getByText("Minesweeper")).toBeTruthy();
    expect(view.getByText("Run Tile")).toBeTruthy();
    expect(view.container.querySelector("iframe")).toBeNull();

    const createTile = spyOn(Runtime, "createAppViewTile");
    restores.push(() => createTile.mockRestore());
    // Clicking Run Tile mounts the sandboxed iframe on the isolated load domain.
    fireEvent.click(view.getByText("Run Tile"));
    await waitFor(() => expect(view.getByTestId("web-tile-runner")).toBeTruthy());

    const iframe = view.container.querySelector("iframe");
    expect(iframe).toBeTruthy();
    expect(iframe!.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-forms");
    expect(iframe!.getAttribute("src")).toContain("https://load.webtil.es/");
    expect(iframe!.getAttribute("allow")).toContain("sync-xhr 'none'");

    const tile = createTile.mock.results[0]!.value as ReturnType<typeof createAppViewTile>;
    act(() => { tile.dispatchEvent(new Event("load")); });
    expect(view.getByText("Starting Sandboxed Tile…")).toBeTruthy();
    act(() => { tile.dispatchEvent(Object.assign(new Event("error"), { reason: "timeout" })); });
    expect(view.getByText("This Web Tile took too long to start.")).toBeTruthy();
    expect(view.container.querySelector("iframe")).toBeNull();
    fireEvent.click(view.getByText("Retry"));
    expect(view.container.querySelector("iframe")).toBeTruthy();
    expect(createTile).toHaveBeenCalledTimes(2);

    // Closing returns to the static preview card.
    act(() => {
      fireEvent.click(view.getByRole("button", { name: "Close Tile" }));
    });
    expect(view.getByTestId("web-tile-card")).toBeTruthy();
    expect(view.container.querySelector("iframe")).toBeNull();
    queryClient.clear();
  });

  it("falls back to the standard link card when tile metadata is absent", () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const authSpy = spyOn(Auth, "useAuth").mockReturnValue({
      session: null,
      oauthSessionReloadSeq: 0,
      getOAuthSession: () => null,
      isLoading: false,
    } as ReturnType<typeof Auth.useAuth>);
    restores.push(() => authSpy.mockRestore());

    const view = render(
      <QueryClientProvider client={queryClient}>
        <SocialWebTileEmbed
          tileRef={{ uri: SAMPLE_TILE.uri }}
          fallback={<div data-testid="fallback-link">Fallback</div>}
        />
      </QueryClientProvider>,
    );

    expect(view.getByTestId("fallback-link")).toBeTruthy();
    expect(view.queryByTestId("web-tile-card")).toBeNull();
    queryClient.clear();
  });
});
