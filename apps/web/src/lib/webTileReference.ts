import { parseAtUri } from "@/lib/atprotoClient";

export const WEB_TILE_COLLECTION = "ing.dasl.masl";

export interface WebTileReference {
  /** Canonical ing.dasl.masl AT-URI (or normalized from appmosphe.re). */
  uri: string;
  /** Optional record CID strong-reference pin (e.g. from embed.external.tile.cid). */
  cid?: string;
}

function validRepoToken(repo: string): boolean {
  if (!repo || repo.length > 256 || /[\s/?#@]/.test(repo)) return false;
  return repo.startsWith("did:") || repo.includes(".");
}

function validRKey(rkey: string): boolean {
  if (!rkey || rkey.length > 512 || rkey === "." || rkey === "..") return false;
  return /^[a-zA-Z0-9._~:-]+$/.test(rkey);
}

/** Parses an ing.dasl.masl AT-URI or appmosphe.re tile URL into a normalized reference. */
export function parseWebTileUri(raw: string | undefined | null, cid?: string): WebTileReference | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;

  if (trimmed.startsWith("at://")) {
    const parsed = parseAtUri(trimmed);
    if (!parsed || parsed.collection !== WEB_TILE_COLLECTION || !validRepoToken(parsed.did) || !validRKey(parsed.rkey)) {
      return null;
    }
    return {
      uri: `at://${parsed.did}/${WEB_TILE_COLLECTION}/${parsed.rkey}`,
      ...(cid && cid.trim() ? { cid: cid.trim() } : {}),
    };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host !== "appmosphe.re" && host !== "www.appmosphe.re") return null;

  const segments = url.pathname.replace(/^\/+|\/+$/g, "").split("/");
  if (segments.length !== 2 || !segments[0]?.startsWith("@")) return null;
  const repo = segments[0].slice(1);
  const rkey = segments[1] ?? "";
  if (!validRepoToken(repo) || !validRKey(rkey)) return null;

  return {
    uri: `at://${repo}/${WEB_TILE_COLLECTION}/${rkey}`,
    ...(cid && cid.trim() ? { cid: cid.trim() } : {}),
  };
}

function tileStrongRefFromExternal(recordExternal: unknown): WebTileReference | null {
  if (!recordExternal || typeof recordExternal !== "object") return null;
  const tile = (recordExternal as Record<string, unknown>).tile;
  if (!tile || typeof tile !== "object") return null;
  const row = tile as Record<string, unknown>;
  const uri = typeof row.uri === "string" ? row.uri : undefined;
  const cid = typeof row.cid === "string" ? row.cid : undefined;
  return parseWebTileUri(uri, cid);
}

/**
 * Extracts a Web Tile reference from an external embed's URL and/or its
 * underlying post record (`record.embed.external.tile`, used by mu.social and
 * other ATProto clients since Bluesky AppView strips unknown fields on views).
 */
export function webTileReferenceFromExternal(
  href: string | undefined,
  recordEmbed?: unknown,
): WebTileReference | null {
  if (recordEmbed && typeof recordEmbed === "object") {
    const rec = recordEmbed as Record<string, unknown>;
    const direct = tileStrongRefFromExternal(rec.external);
    if (direct) return direct;
    if (rec.media && typeof rec.media === "object") {
      const mediaRef = tileStrongRefFromExternal((rec.media as Record<string, unknown>).external);
      if (mediaRef) return mediaRef;
    }
  }
  return parseWebTileUri(href);
}

/** Extracts a Web Tile reference when a post directly quotes an ing.dasl.masl record. */
export function webTileReferenceFromQuotedRecord(
  embed: unknown,
  recordEmbed?: unknown,
): WebTileReference | null {
  if (embed && typeof embed === "object") {
    const rec = (embed as Record<string, unknown>).record;
    if (rec && typeof rec === "object") {
      const row = rec as Record<string, unknown>;
      const fromView = parseWebTileUri(
        typeof row.uri === "string" ? row.uri : undefined,
        typeof row.cid === "string" ? row.cid : undefined,
      );
      if (fromView) return fromView;
    }
  }
  if (recordEmbed && typeof recordEmbed === "object") {
    const top = recordEmbed as Record<string, unknown>;
    const candidate = top.record && typeof top.record === "object" ? (top.record as Record<string, unknown>) : undefined;
    if (candidate) {
      const inner = candidate.record && typeof candidate.record === "object"
        ? (candidate.record as Record<string, unknown>)
        : candidate;
      const fromRecord = parseWebTileUri(
        typeof inner.uri === "string" ? inner.uri : undefined,
        typeof inner.cid === "string" ? inner.cid : undefined,
      );
      if (fromRecord) return fromRecord;
    }
  }
  return null;
}

/** Safe HTTPS fallback link for a tile when interactive rendering is unavailable. */
export function webTileFallbackUrl(uri: string, externalHref?: string): string {
  if (externalHref) {
    try {
      const parsed = new URL(externalHref);
      if (parsed.protocol === "https:" && !parsed.username && !parsed.password) {
        return parsed.toString();
      }
    } catch {
      // fall through
    }
  }
  const parsed = parseAtUri(uri);
  if (parsed && parsed.collection === WEB_TILE_COLLECTION) {
    return `https://appmosphe.re/@${encodeURIComponent(parsed.did)}/${encodeURIComponent(parsed.rkey)}`;
  }
  return "https://appmosphe.re/";
}
