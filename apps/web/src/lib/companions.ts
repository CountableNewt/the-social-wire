import { jsonToLex } from "@atproto/api";
import { resolveProfilePDS } from "@/lib/profileLinks";

export const ATMOCHI_PET_COLLECTION = "dev.arigonzalez.atmochi.pet";
export const RPG_ACTOR_SPRITE_COLLECTION = "actor.rpg.sprite";

export type CompanionKind = "rpgActor" | "atmochi";
export type CompanionDirection = "down" | "left" | "right" | "up";

export interface CompanionSprite {
  kind: CompanionKind;
  name: string;
  subtitle?: string;
  spriteUrl: string;
  happySpriteUrl?: string;
  cid: string;
  width: number;
  height: number;
  columns: number;
  rows: number;
  frameWidth: number;
  frameHeight: number;
  animationSpeed: number;
  frameOrder: number[];
  idleFrame: number;
  directionRows: Record<CompanionDirection, number>;
  /** Whole-number pixel multiplier for crisp nearest-neighbor scaling. */
  pixelScale: number;
}

export interface UserCompanions {
  rpgActor: CompanionSprite | null;
  atmochi: CompanionSprite | null;
}

type JSONRecord = Record<string, unknown>;

const ACCEPTED_SPRITE_MIMES = new Set(["image/png", "image/webp"]);
const DEFAULT_DIRECTION_ROWS: Record<CompanionDirection, number> = {
  down: 0,
  left: 1,
  right: 2,
  up: 3,
};

function isRecord(value: unknown): value is JSONRecord {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return !!signal?.aborted || (error instanceof Error && error.name === "AbortError");
}

function isSupportedDid(did: string): boolean {
  return /^did:plc:[a-z2-7]{24}$/.test(did) || /^did:web:[^\s/?#\\]+$/.test(did);
}

function validCID(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 256) return false;
  try {
    return String(jsonToLex({ $link: value })) === value;
  } catch {
    return false;
  }
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isInteger(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function extractBlobCid(value: unknown): string | null {
  if (!isRecord(value) || value.$type !== "blob") return null;
  if (!isRecord(value.ref) || !validCID(value.ref.$link)) return null;
  if (typeof value.mimeType === "string" && !ACCEPTED_SPRITE_MIMES.has(value.mimeType)) {
    return null;
  }
  return value.ref.$link;
}

function blobUrl(pds: URL, did: string, cid: string): string {
  const url = new URL("/xrpc/com.atproto.sync.getBlob", pds);
  url.search = new URLSearchParams({ did, cid }).toString();
  return url.href;
}

function defaultFrameOrder(columns: number): number[] {
  if (columns >= 3) return [0, 1, 2, 1];
  return Array.from({ length: columns }, (_, index) => index);
}

function parseFrameOrder(value: unknown, columns: number): number[] {
  if (!Array.isArray(value) || value.length === 0) return defaultFrameOrder(columns);
  const parsed = value
    .slice(0, 64)
    .filter((item): item is number => typeof item === "number" && Number.isInteger(item) && item >= 0 && item < columns);
  return parsed.length > 0 ? parsed : defaultFrameOrder(columns);
}

function parseDirectionRows(value: unknown, rows: number): Record<CompanionDirection, number> {
  const clampRow = (candidate: unknown, fallback: number) =>
    clampInt(candidate, 0, Math.max(0, rows - 1), Math.min(fallback, Math.max(0, rows - 1)));
  if (!isRecord(value)) {
    return {
      down: clampRow(undefined, DEFAULT_DIRECTION_ROWS.down),
      left: clampRow(undefined, DEFAULT_DIRECTION_ROWS.left),
      right: clampRow(undefined, DEFAULT_DIRECTION_ROWS.right),
      up: clampRow(undefined, DEFAULT_DIRECTION_ROWS.up),
    };
  }
  return {
    down: clampRow(value.down, DEFAULT_DIRECTION_ROWS.down),
    left: clampRow(value.left, DEFAULT_DIRECTION_ROWS.left),
    right: clampRow(value.right, DEFAULT_DIRECTION_ROWS.right),
    up: clampRow(value.up, DEFAULT_DIRECTION_ROWS.up),
  };
}

function formatSubtitle(form: unknown): string | undefined {
  if (typeof form !== "string") return undefined;
  const trimmed = form.trim();
  if (!trimmed) return undefined;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Compute an integer CSS pixel multiplier that keeps a 24px Atmochi and a
 * 48px rpg.actor at exact 1:1 pixel density (2x -> 48px and 96px tall), while
 * clamping oversized custom sheets so they stay unobtrusive at the bottom edge.
 */
function resolvePixelScale(kind: CompanionKind, frameHeight: number, displayScale?: unknown): number {
  if (kind === "atmochi") {
    return frameHeight <= 32 ? 2 : 1;
  }
  const baseTarget = 96;
  const scaleHint =
    typeof displayScale === "number" && Number.isFinite(displayScale) && displayScale >= 0.1 && displayScale <= 8
      ? displayScale
      : 1;
  const desiredHeight = Math.min(120, Math.max(48, Math.round(frameHeight * 2 * scaleHint)));
  const scale = Math.round(desiredHeight / Math.max(1, frameHeight));
  return Math.max(1, Math.min(4, Math.min(scale, Math.max(1, Math.floor(baseTarget / Math.max(1, frameHeight)) || 1))));
}

function extractHappyEmoteUrl(
  value: JSONRecord,
  did: string,
  pds: URL,
  columns: number,
  rows: number,
  frameWidth: number,
  frameHeight: number,
): string | undefined {
  const preferredNames = ["happy", "love", "silly"];

  if (Array.isArray(value.emoteSheets)) {
    for (const targetName of preferredNames) {
      const sheet = value.emoteSheets.find(
        (entry): entry is JSONRecord =>
          isRecord(entry) &&
          typeof entry.name === "string" &&
          entry.name.toLowerCase() === targetName &&
          clampInt(entry.columns, 1, 16, columns) === columns &&
          clampInt(entry.rows, 1, 16, rows) === rows &&
          clampInt(entry.frameWidth, 1, 512, frameWidth) === frameWidth &&
          clampInt(entry.frameHeight, 1, 512, frameHeight) === frameHeight,
      );
      if (sheet) {
        const cid = extractBlobCid(sheet.emoteSheet);
        if (cid) return blobUrl(pds, did, cid);
      }
    }
  }

  // Legacy emotes map uses the standard 144x192, 3x4 contract.
  if (isRecord(value.emotes) && columns === 3 && rows === 4 && frameWidth === 48 && frameHeight === 48) {
    for (const key of preferredNames) {
      const variant = value.emotes[key];
      if (!isRecord(variant)) continue;
      const cid = extractBlobCid(variant.emoteSheet);
      if (cid) return blobUrl(pds, did, cid);
    }
  }

  return undefined;
}

/** Parse a `dev.arigonzalez.atmochi.pet` record into a renderable sprite sheet. */
export function parseAtmochiCompanion(value: unknown, did: string, pds: URL): CompanionSprite | null {
  if (!isRecord(value)) return null;
  if (typeof value.$type === "string" && value.$type !== ATMOCHI_PET_COLLECTION) return null;

  const sheet = isRecord(value.spriteSheet) ? value.spriteSheet : null;
  if (!sheet) return null;
  const cid = extractBlobCid(sheet.spriteSheet);
  if (!cid) return null;

  const columns = clampInt(sheet.columns, 1, 16, 3);
  const rows = clampInt(sheet.rows, 1, 16, 4);
  const frameWidth = clampInt(sheet.frameWidth, 1, 512, 24);
  const frameHeight = clampInt(sheet.frameHeight, 1, 512, 24);
  const width = clampInt(sheet.width, frameWidth, 4096, columns * frameWidth);
  const height = clampInt(sheet.height, frameHeight, 4096, rows * frameHeight);
  const animationSpeed = clampInt(sheet.animationSpeed, 50, 2000, 200);
  const name = typeof value.name === "string" && value.name.trim() ? value.name.trim() : "Atmochi";

  return {
    kind: "atmochi",
    name,
    subtitle: formatSubtitle(value.form),
    spriteUrl: blobUrl(pds, did, cid),
    cid,
    width,
    height,
    columns,
    rows,
    frameWidth,
    frameHeight,
    animationSpeed,
    frameOrder: defaultFrameOrder(columns),
    idleFrame: columns >= 3 ? 1 : 0,
    directionRows: parseDirectionRows(undefined, rows),
    pixelScale: resolvePixelScale("atmochi", frameHeight),
  };
}

/** Parse an `actor.rpg.sprite` record into a renderable sprite sheet. */
export function parseRpgActorCompanion(value: unknown, did: string, pds: URL): CompanionSprite | null {
  if (!isRecord(value)) return null;
  if (typeof value.$type === "string" && value.$type !== RPG_ACTOR_SPRITE_COLLECTION) return null;

  const cid = extractBlobCid(value.spriteSheet);
  if (!cid) return null;

  const columns = clampInt(value.columns, 1, 16, 3);
  const rows = clampInt(value.rows, 1, 16, 4);
  const rawWidth = clampInt(value.width, 1, 4096, columns * 48);
  const rawHeight = clampInt(value.height, 1, 4096, rows * 48);
  const frameWidth = clampInt(
    value.frameWidth,
    1,
    512,
    Math.max(1, Math.floor(rawWidth / columns)),
  );
  const frameHeight = clampInt(
    value.frameHeight,
    1,
    512,
    Math.max(1, Math.floor(rawHeight / rows)),
  );
  const width = Math.max(frameWidth * columns, rawWidth);
  const height = Math.max(frameHeight * rows, rawHeight);
  const animationSpeed = clampInt(value.animationSpeed, 50, 2000, 200);
  const frameOrder = parseFrameOrder(value.frameOrder, columns);
  const idleFrame = clampInt(value.idleFrame, 0, columns - 1, columns >= 3 ? 1 : 0);
  const directionRows = parseDirectionRows(value.directionRows, rows);
  const name = typeof value.name === "string" && value.name.trim() ? value.name.trim() : "RPG Actor";
  const happySpriteUrl = extractHappyEmoteUrl(value, did, pds, columns, rows, frameWidth, frameHeight);

  return {
    kind: "rpgActor",
    name,
    spriteUrl: blobUrl(pds, did, cid),
    ...(happySpriteUrl ? { happySpriteUrl } : {}),
    cid,
    width,
    height,
    columns,
    rows,
    frameWidth,
    frameHeight,
    animationSpeed,
    frameOrder,
    idleFrame,
    directionRows,
    pixelScale: resolvePixelScale("rpgActor", frameHeight, value.displayScale),
  };
}

async function fetchPublicRecord(
  pds: URL,
  did: string,
  collection: string,
  signal?: AbortSignal,
): Promise<unknown> {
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
    return data.value;
  } catch (error) {
    if (isAbortError(error, signal)) throw error;
    return null;
  }
}

/** Loads the actor's public rpg.actor character and Atmochi pet sprites from their PDS. */
export async function loadUserCompanions(did: string, signal?: AbortSignal): Promise<UserCompanions> {
  signal?.throwIfAborted();
  if (!isSupportedDid(did)) return { rpgActor: null, atmochi: null };

  let pds: URL;
  try {
    pds = await resolveProfilePDS(did, signal);
  } catch (error) {
    if (isAbortError(error, signal)) throw error;
    return { rpgActor: null, atmochi: null };
  }

  const [rpgActorValue, atmochiValue] = await Promise.all([
    fetchPublicRecord(pds, did, RPG_ACTOR_SPRITE_COLLECTION, signal),
    fetchPublicRecord(pds, did, ATMOCHI_PET_COLLECTION, signal),
  ]);

  signal?.throwIfAborted();
  return {
    rpgActor: parseRpgActorCompanion(rpgActorValue, did, pds),
    atmochi: parseAtmochiCompanion(atmochiValue, did, pds),
  };
}
