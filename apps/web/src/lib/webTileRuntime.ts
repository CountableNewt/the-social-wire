import { REFUSABLE, Tile, TileMothership, type TilePathLoader } from "@dasl/tile-loader";
import type { AnyMasl, MaslHeaders, MaslResponse, StoredResourceEntry } from "@dasl/tile-lexicon";
import type { WebTileMetadata, WebTileResource } from "@/lib/webTileClient";

export const DEFAULT_WEB_TILES_LOAD_DOMAIN = "load.webtil.es";

export function resolveWebTilesLoadDomain(): string {
  const configured = process.env.NEXT_PUBLIC_WEB_TILES_LOAD_DOMAIN?.trim();
  return configured || DEFAULT_WEB_TILES_LOAD_DOMAIN;
}

let sharedMothership: TileMothership | null = null;
let sharedMothershipDomain: string | null = null;

/** Lazily initializes one shared TileMothership per browser session. */
export function getSharedTileMothership(loadDomain = resolveWebTilesLoadDomain()): TileMothership {
  if (sharedMothership && sharedMothershipDomain === loadDomain) {
    return sharedMothership;
  }
  if (sharedMothership) {
    sharedMothership.destroy();
  }
  const ship = new TileMothership({ loadDomain });
  ship.init();
  sharedMothership = ship;
  sharedMothershipDomain = loadDomain;
  return ship;
}

/** Converts AppView's validated WebTileMetadata into a DASL MASL manifest for @dasl/tile-loader. */
export function toMaslManifest(metadata: WebTileMetadata): AnyMasl {
  const resources: Record<string, StoredResourceEntry> = {};
  for (const res of metadata.resources) {
    resources[res.path] = {
      ...(res.headers as MaslHeaders | undefined),
      "content-type": res.contentType,
      src: { $link: res.cid },
    };
  }
  return {
    name: metadata.name,
    ...(metadata.shortName ? { short_name: metadata.shortName } : {}),
    ...(metadata.description ? { description: metadata.description } : {}),
    ...(metadata.categories ? { categories: metadata.categories } : {}),
    ...(metadata.themeColor ? { theme_color: metadata.themeColor } : {}),
    ...(metadata.backgroundColor ? { background_color: metadata.backgroundColor } : {}),
    ...(metadata.sizing ? { sizing: metadata.sizing } : {}),
    ...(metadata.icon ? { icons: [{ src: metadata.icon.path, ...(metadata.icon.sizes ? { sizes: metadata.icon.sizes } : {}) }] } : {}),
    ...(metadata.screenshot ? { screenshots: [{ src: metadata.screenshot.path, ...(metadata.screenshot.sizes ? { sizes: metadata.screenshot.sizes } : {}), ...(metadata.screenshot.label ? { label: metadata.screenshot.label } : {}) }] } : {}),
    resources,
  };
}

export type TileResourceFetcher = (did: string, cid: string) => Promise<Uint8Array>;

interface TileLoadEvents {
  onDocumentReady: () => void;
  onAssetError: () => void;
}

/** Creates a TilePathLoader backed by AppView's CID-verified XRPC resource endpoint. */
export function createAppViewPathLoader(
  metadata: WebTileMetadata,
  fetchResource: TileResourceFetcher,
  events?: TileLoadEvents,
): TilePathLoader {
  const byPath = new Map<string, WebTileResource>(
    metadata.resources.map((resource) => [resource.path, resource]),
  );
  const bytesCache = new Map<string, Promise<Uint8Array>>();

  return {
    async resolvePath(requestedPath: string): Promise<MaslResponse> {
      const resource = byPath.get(requestedPath);
      if (!resource) {
        return { ok: false, status: 404, statusText: "Not Found" };
      }
      try {
        let pending = bytesCache.get(resource.cid);
        if (!pending) {
          pending = fetchResource(metadata.did, resource.cid).catch((error) => {
            bytesCache.delete(resource.cid);
            throw error;
          });
          bytesCache.set(resource.cid, pending);
        }
        const bytes = await pending;
        if (requestedPath === "/") {
          if (!bytes.length) throw new Error("Empty tile document");
          events?.onDocumentReady();
        }
        const headers: MaslHeaders = {
          ...(resource.headers as MaslHeaders | undefined),
          "content-type": resource.contentType,
        };
        return {
          ok: true,
          status: 200,
          statusText: "OK",
          headers,
          body: bytes,
        };
      } catch {
        if (/javascript|ecmascript|text\/css|application\/wasm/i.test(resource.contentType)) {
          events?.onAssetError();
        }
        return { ok: false, status: 502, statusText: "Bad Gateway" };
      }
    },
  };
}

/** Strict frame sandbox + feature refusal list for timeline tiles. */
export const WEB_TILE_SANDBOX = "allow-scripts allow-same-origin allow-forms";
export const WEB_TILE_REFUSED_FEATURES: readonly string[] = [...REFUSABLE];

/** Constructs a sandboxed @dasl/tile-loader Tile backed by AppView XRPC resources. */
export function createAppViewTile(
  metadata: WebTileMetadata,
  fetchResource: TileResourceFetcher,
  events?: TileLoadEvents,
  mothership = getSharedTileMothership(),
): Tile {
  const manifest = toMaslManifest(metadata);
  const pathLoader = createAppViewPathLoader(metadata, fetchResource, events);
  return new Tile(mothership, metadata.uri, manifest, pathLoader, {
    cid: metadata.cid,
    manifestCid: metadata.manifestCid,
  });
}
