import { resolveProfilePDS } from "@/lib/profileLinks";

const TEAL_STATUS_COLLECTIONS = [
  "fm.teal.actor.status",
  "fm.teal.alpha.actor.status",
] as const;

const DEFAULT_TEAL_STATUS_TTL_MS = 10 * 60 * 1000;

export type TealListeningStatus = {
  trackName: string;
  artists: string[];
  releaseName?: string;
  url?: string;
  startedAt: number;
  expiresAt: number;
};

type JSONRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JSONRecord {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseTimestampMs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value <= 0) return undefined;
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/^\d{9,13}$/.test(trimmed)) {
    const numeric = Number(trimmed);
    if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
    return numeric < 1e12 ? numeric * 1000 : numeric;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function safeHttpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {
    // Ignore invalid external track URLs.
  }
  return undefined;
}

function extractArtists(source: JSONRecord): string[] {
  const names: string[] = [];
  if (Array.isArray(source.artists)) {
    for (const entry of source.artists) {
      if (typeof entry === "string" && entry.trim()) {
        names.push(entry.trim());
      } else if (isRecord(entry) && typeof entry.artistName === "string" && entry.artistName.trim()) {
        names.push(entry.artistName.trim());
      }
    }
  }
  if (!names.length && Array.isArray(source.artistNames)) {
    for (const entry of source.artistNames) {
      if (typeof entry === "string" && entry.trim()) names.push(entry.trim());
    }
  }
  if (!names.length && typeof source.artistName === "string" && source.artistName.trim()) {
    names.push(source.artistName.trim());
  }
  return names;
}

/** Parse and validate an active teal.fm actor status record. Returns null if invalid or expired. */
export function parseTealListeningStatus(
  value: unknown,
  expectedCollection?: string,
  now = Date.now(),
): TealListeningStatus | null {
  if (!isRecord(value)) return null;
  const type = typeof value.$type === "string" ? value.$type : undefined;
  if (type && !TEAL_STATUS_COLLECTIONS.includes(type as (typeof TEAL_STATUS_COLLECTIONS)[number])) {
    return null;
  }
  if (expectedCollection && type && type !== expectedCollection) return null;

  const item = isRecord(value.item) ? value.item : value;
  const trackName = typeof item.trackName === "string" ? item.trackName.trim() : "";
  if (!trackName) return null;

  const startedAt = parseTimestampMs(value.time) ?? parseTimestampMs(item.playedTime) ?? parseTimestampMs(item.time);
  const explicitExpiry = parseTimestampMs(value.expiry);
  if (value.expiry !== undefined && explicitExpiry === undefined) return null;
  const expiresAt = explicitExpiry ?? (startedAt !== undefined ? startedAt + DEFAULT_TEAL_STATUS_TTL_MS : undefined);
  if (expiresAt === undefined || expiresAt <= now) return null;

  const effectiveStart = startedAt ?? expiresAt - DEFAULT_TEAL_STATUS_TTL_MS;
  if (effectiveStart > now) return null;
  const releaseName = typeof item.releaseName === "string" && item.releaseName.trim() ? item.releaseName.trim() : undefined;
  const url = safeHttpsUrl(item.originUri) ?? safeHttpsUrl(item.originUrl);

  return {
    trackName,
    artists: extractArtists(item),
    releaseName,
    url,
    startedAt: effectiveStart,
    expiresAt,
  };
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return !!signal?.aborted || (error instanceof Error && error.name === "AbortError");
}

function isSupportedDid(did: string): boolean {
  return /^did:plc:[a-z2-7]{24}$/.test(did) || /^did:web:[^\s/?#\\]+$/.test(did);
}

/** Reads the actor's active teal.fm listening status directly from their PDS. */
export async function loadTealListeningStatus(
  did: string,
  signal?: AbortSignal,
  now = Date.now(),
): Promise<TealListeningStatus | null> {
  signal?.throwIfAborted();
  if (!isSupportedDid(did)) return null;

  let pds: URL;
  try {
    pds = await resolveProfilePDS(did, signal);
  } catch (error) {
    if (isAbortError(error, signal)) throw error;
    return null;
  }

  const candidates = await Promise.all(
    TEAL_STATUS_COLLECTIONS.map(async (collection): Promise<TealListeningStatus | null> => {
      try {
        const url = new URL("/xrpc/com.atproto.repo.getRecord", pds);
        url.search = new URLSearchParams({ repo: did, collection, rkey: "self" }).toString();
        const response = await fetch(url.href, {
          credentials: "omit",
          redirect: "error",
          headers: { Accept: "application/json" },
          signal,
        });
        signal?.throwIfAborted();
        if (!response.ok) return null;
        const data: unknown = await response.json();
        signal?.throwIfAborted();
        if (!isRecord(data) || data.uri !== `at://${did}/${collection}/self`) return null;
        return parseTealListeningStatus(data.value, collection, now);
      } catch (error) {
        if (isAbortError(error, signal)) throw error;
        return null;
      }
    }),
  );

  signal?.throwIfAborted();
  let latest: TealListeningStatus | null = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (!latest || candidate.startedAt > latest.startedAt) latest = candidate;
  }
  return latest;
}
