import type { OAuthSession } from "@atproto/oauth-client-browser";
import { gatewayFetch } from "@/lib/socialWireGatewayClient";
import { socialWireXrpc } from "@/lib/socialWireXrpc";
import { WEB_TILE_COLLECTION, type WebTileReference } from "@/lib/webTileReference";
import { parseAtUri } from "@/lib/atprotoClient";

export interface WebTileSizing {
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  maxWidth?: number;
  maxHeight?: number;
  fit?: "none" | "width" | "height" | "both";
}

export interface WebTileMedia {
  path: string;
  cid: string;
  contentType: string;
  sizes?: string;
  label?: string;
}

export interface WebTileResource {
  path: string;
  cid: string;
  size: number;
  contentType: string;
  headers?: Record<string, string>;
}

export interface WebTileMetadata {
  uri: string;
  did: string;
  rkey: string;
  cid?: string;
  manifestCid?: string;
  name: string;
  shortName?: string;
  description?: string;
  categories?: string[];
  themeColor?: string;
  backgroundColor?: string;
  sizing?: WebTileSizing;
  icon?: WebTileMedia;
  screenshot?: WebTileMedia;
  resources: WebTileResource[];
  totalSize: number;
  fallbackUrl: string;
}

const VALID_FIT = new Set(["none", "width", "height", "both"]);

function parsePositiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 4096
    ? value
    : undefined;
}

function parseSizing(value: unknown): WebTileSizing | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const sizing: WebTileSizing = {};
  const width = parsePositiveInt(raw.width);
  const height = parsePositiveInt(raw.height);
  const minWidth = parsePositiveInt(raw.minWidth);
  const minHeight = parsePositiveInt(raw.minHeight);
  const maxWidth = parsePositiveInt(raw.maxWidth);
  const maxHeight = parsePositiveInt(raw.maxHeight);
  if (width !== undefined) sizing.width = width;
  if (height !== undefined) sizing.height = height;
  if (minWidth !== undefined) sizing.minWidth = minWidth;
  if (minHeight !== undefined) sizing.minHeight = minHeight;
  if (maxWidth !== undefined) sizing.maxWidth = maxWidth;
  if (maxHeight !== undefined) sizing.maxHeight = maxHeight;
  if (typeof raw.fit === "string" && VALID_FIT.has(raw.fit)) {
    sizing.fit = raw.fit as WebTileSizing["fit"];
  }
  return Object.keys(sizing).length > 0 ? sizing : undefined;
}

function parseMedia(value: unknown): WebTileMedia | undefined {
  if (!value || typeof value !== "object") return undefined;
  const row = value as Record<string, unknown>;
  if (
    typeof row.path !== "string" || !row.path.startsWith("/") ||
    typeof row.cid !== "string" || !row.cid ||
    typeof row.contentType !== "string" || !row.contentType
  ) {
    return undefined;
  }
  return {
    path: row.path,
    cid: row.cid,
    contentType: row.contentType,
    ...(typeof row.sizes === "string" && row.sizes ? { sizes: row.sizes } : {}),
    ...(typeof row.label === "string" && row.label ? { label: row.label } : {}),
  };
}

function parseResource(value: unknown): WebTileResource | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.path !== "string" || !row.path.startsWith("/") ||
    typeof row.cid !== "string" || !row.cid ||
    typeof row.size !== "number" || !Number.isInteger(row.size) || row.size < 0 ||
    typeof row.contentType !== "string" || !row.contentType
  ) {
    return null;
  }
  let headers: Record<string, string> | undefined;
  if (row.headers && typeof row.headers === "object") {
    headers = {};
    for (const [k, v] of Object.entries(row.headers as Record<string, unknown>)) {
      if (typeof v === "string" && v) headers[k.toLowerCase()] = v;
    }
  }
  return {
    path: row.path,
    cid: row.cid,
    size: row.size,
    contentType: row.contentType,
    ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
  };
}

export function parseWebTileMetadata(value: unknown): WebTileMetadata | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  for (const key of ["uri", "did", "rkey", "name", "fallbackUrl"]) {
    if (typeof row[key] !== "string" || !row[key]) return null;
  }
  const parsedUri = parseAtUri(row.uri as string);
  if (!parsedUri || parsedUri.collection !== WEB_TILE_COLLECTION) return null;
  if (!(row.did as string).startsWith("did:")) return null;
  try {
    const fallback = new URL(row.fallbackUrl as string);
    if (fallback.protocol !== "https:" || fallback.username || fallback.password) return null;
  } catch {
    return null;
  }
  if (!Array.isArray(row.resources) || row.resources.length === 0) return null;
  const resources: WebTileResource[] = [];
  for (const entry of row.resources) {
    const parsed = parseResource(entry);
    if (!parsed) return null;
    resources.push(parsed);
  }
  if (!resources.some((entry) => entry.path === "/")) return null;
  if (typeof row.totalSize !== "number" || !Number.isInteger(row.totalSize) || row.totalSize < 0) {
    return null;
  }

  const categories = Array.isArray(row.categories)
    ? row.categories.filter((item): item is string => typeof item === "string" && item.length > 0)
    : undefined;
  const sizing = parseSizing(row.sizing);
  const icon = parseMedia(row.icon);
  const screenshot = parseMedia(row.screenshot);

  return {
    uri: row.uri as string,
    did: row.did as string,
    rkey: row.rkey as string,
    ...(typeof row.cid === "string" && row.cid ? { cid: row.cid } : {}),
    ...(typeof row.manifestCid === "string" && row.manifestCid ? { manifestCid: row.manifestCid } : {}),
    name: row.name as string,
    ...(typeof row.shortName === "string" && row.shortName ? { shortName: row.shortName } : {}),
    ...(typeof row.description === "string" && row.description ? { description: row.description } : {}),
    ...(categories && categories.length > 0 ? { categories } : {}),
    ...(typeof row.themeColor === "string" && row.themeColor ? { themeColor: row.themeColor } : {}),
    ...(typeof row.backgroundColor === "string" && row.backgroundColor ? { backgroundColor: row.backgroundColor } : {}),
    ...(sizing ? { sizing } : {}),
    ...(icon ? { icon } : {}),
    ...(screenshot ? { screenshot } : {}),
    resources,
    totalSize: row.totalSize,
    fallbackUrl: row.fallbackUrl as string,
  };
}

export async function fetchWebTile(
  session: OAuthSession,
  ref: WebTileReference,
  signal?: AbortSignal,
): Promise<WebTileMetadata | null> {
  const params = new URLSearchParams({ uri: ref.uri });
  if (ref.cid) params.set("cid", ref.cid);
  const response = await gatewayFetch(session, `${socialWireXrpc.getTile}?${params}`, { signal });
  if (response.status === 404 || response.status === 422) return null;
  if (!response.ok) throw new Error("Web Tile details are temporarily unavailable.");
  const metadata = parseWebTileMetadata(await response.json());
  if (!metadata) throw new Error("Invalid Web Tile details.");
  return metadata;
}

export async function fetchWebTileResource(
  session: OAuthSession,
  did: string,
  cid: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const params = new URLSearchParams({ did, cid });
  const path = `${socialWireXrpc.getTileResource}?${params}`;
  let response = await gatewayFetch(session, path, { signal });
  if ([502, 503, 504].includes(response.status) && !signal?.aborted) {
    await response.body?.cancel();
    response = await gatewayFetch(session, path, { signal });
  }
  if (!response.ok) {
    throw new Error(`Web Tile resource unavailable (${response.status}).`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

export interface WebTileDirectoryItem {
  uri: string;
  did: string;
  handle?: string;
  rkey: string;
  name: string;
  description?: string;
  categories?: string[];
  iconUrl?: string;
  screenshotUrl?: string;
  fallbackUrl: string;
  authorDisplayName?: string;
  authorHandle?: string;
  authorAvatarUrl?: string;
  likeCount?: number;
  createdAt?: string;
}

export interface WebTileDirectoryPage {
  cursor?: string;
  tiles: WebTileDirectoryItem[];
}

function safeHttps(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function parseWebTileDirectoryPage(value: unknown): WebTileDirectoryPage | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (!Array.isArray(row.tiles)) return null;
  const tiles: WebTileDirectoryItem[] = [];
  for (const entry of row.tiles) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    if (
      typeof item.uri !== "string" ||
      typeof item.did !== "string" ||
      typeof item.rkey !== "string" ||
      typeof item.name !== "string" ||
      !item.name
    ) {
      continue;
    }
    const fallbackUrl = safeHttps(item.fallbackUrl);
    if (!fallbackUrl) continue;
    const categories = Array.isArray(item.categories)
      ? item.categories.filter((c): c is string => typeof c === "string" && c.length > 0)
      : undefined;
    const iconUrl = safeHttps(item.iconUrl);
    const screenshotUrl = safeHttps(item.screenshotUrl);
    const authorAvatarUrl = safeHttps(item.authorAvatarUrl);
    tiles.push({
      uri: item.uri,
      did: item.did,
      rkey: item.rkey,
      name: item.name,
      fallbackUrl,
      ...(typeof item.handle === "string" && item.handle ? { handle: item.handle } : {}),
      ...(typeof item.description === "string" && item.description ? { description: item.description } : {}),
      ...(categories && categories.length > 0 ? { categories } : {}),
      ...(iconUrl ? { iconUrl } : {}),
      ...(screenshotUrl ? { screenshotUrl } : {}),
      ...(typeof item.authorDisplayName === "string" && item.authorDisplayName ? { authorDisplayName: item.authorDisplayName } : {}),
      ...(typeof item.authorHandle === "string" && item.authorHandle ? { authorHandle: item.authorHandle } : {}),
      ...(authorAvatarUrl ? { authorAvatarUrl } : {}),
      ...(typeof item.likeCount === "number" && item.likeCount >= 0 ? { likeCount: item.likeCount } : {}),
      ...(typeof item.createdAt === "string" && item.createdAt ? { createdAt: item.createdAt } : {}),
    });
  }
  return {
    ...(typeof row.cursor === "string" && row.cursor ? { cursor: row.cursor } : {}),
    tiles,
  };
}

export async function fetchWebTileDirectory(
  session: OAuthSession,
  options: { q?: string; category?: string; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<WebTileDirectoryPage> {
  const params = new URLSearchParams();
  if (options.q?.trim()) params.set("q", options.q.trim());
  if (options.category?.trim()) params.set("category", options.category.trim());
  if (options.cursor?.trim()) params.set("cursor", options.cursor.trim());
  if (options.limit) params.set("limit", String(options.limit));
  const query = params.toString();
  const response = await gatewayFetch(
    session,
    query ? `${socialWireXrpc.listTiles}?${query}` : socialWireXrpc.listTiles,
    { signal },
  );
  if (!response.ok) {
    throw new Error("Minis directory is temporarily unavailable.");
  }
  const parsed = parseWebTileDirectoryPage(await response.json());
  if (!parsed) throw new Error("Invalid Minis directory response.");
  return parsed;
}
