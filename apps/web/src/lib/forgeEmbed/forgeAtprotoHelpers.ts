import { Agent } from "@atproto/api";
import { getAtprotoNetwork } from "@/lib/atprotoNetwork";

import type { ForgeLanguageShare } from "./forgeEmbedTypes";

const PLC_DIRECTORY_ORIGIN = "https://plc.directory";
const PUBLIC_BSKY_API = "https://public.api.bsky.app";
const DID_PATTERN = /^did:(?:plc|web):[a-zA-Z0-9._:%-]+$/;
const CID_PATTERN = /^[a-zA-Z0-9]+$/;
const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function isDid(value: string): boolean {
  return DID_PATTERN.test(value);
}

export function safeHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function safeString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function safeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function safeHexColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return HEX_COLOR_PATTERN.test(trimmed) ? trimmed : undefined;
}

type RawLanguageEntry = {
  name?: unknown;
  size?: unknown;
  percentage?: unknown;
  color?: unknown;
};

/** Normalizes repo language byte sizes or percentages into sorted share entries. */
export function normalizeLanguageShares(
  raw: unknown,
  totalSizeHint?: unknown,
): ForgeLanguageShare[] {
  if (!Array.isArray(raw)) return [];
  const parsed: { name: string; size?: number; percentage?: number; color?: string }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as RawLanguageEntry;
    const name = safeString(entry.name);
    if (!name) continue;
    const size = safeNumber(entry.size);
    const percentage = safeNumber(entry.percentage);
    const color = name.toLowerCase() === "other" ? undefined : safeHexColor(entry.color);
    parsed.push({ name, size, percentage, ...(color ? { color } : {}) });
  }
  if (parsed.length === 0) return [];

  const measuredSum = parsed.reduce((sum, item) => sum + (item.size ?? 0), 0);
  const hintedTotal = safeNumber(totalSizeHint);
  const denominator = measuredSum > 0 ? Math.max(measuredSum, hintedTotal ?? 0) : 0;

  const shares: ForgeLanguageShare[] = [];
  for (const item of parsed) {
    const pct =
      denominator > 0 && item.size !== undefined ? (item.size / denominator) * 100 : item.percentage;
    if (pct === undefined || pct <= 0) continue;
    const rounded = Math.round(pct * 100) / 100;
    if (rounded <= 0) continue;
    shares.push({
      name: item.name,
      percentage: rounded,
      ...(item.color ? { color: item.color } : {}),
    });
  }

  return shares.sort((a, b) => {
    const aOther = a.name.toLowerCase() === "other";
    const bOther = b.name.toLowerCase() === "other";
    if (aOther !== bOther) return aOther ? 1 : -1;
    return b.percentage - a.percentage;
  });
}

export function avatarFromBlob(did: string, blob: unknown): string | undefined {
  if (!isDid(did) || !blob || typeof blob !== "object") return undefined;
  const ref = (blob as { ref?: { $link?: unknown } }).ref;
  const cid = typeof ref?.$link === "string" ? ref.$link : undefined;
  if (!cid || !CID_PATTERN.test(cid)) return undefined;
  return `https://cdn.bsky.app/img/avatar_thumbnail/plain/${did}/${cid}@jpeg`;
}

export async function fetchPublicJson(url: URL, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    signal,
    credentials: "omit",
    redirect: "error",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`Request to ${url.hostname} failed (${response.status}).`);
  }
  return response.json();
}

export async function resolveActorDid(actor: string, signal?: AbortSignal): Promise<string> {
  if (isDid(actor)) return actor;
  const { data } = await new Agent(getAtprotoNetwork().handleResolver).com.atproto.identity.resolveHandle(
    { handle: actor },
    { signal },
  );
  if (!data?.did || !isDid(data.did)) {
    throw new Error("Could not resolve actor DID.");
  }
  return data.did;
}

export async function resolveDidDocument(
  did: string,
  signal?: AbortSignal,
): Promise<{ pdsUrl?: string; handle?: string }> {
  let docUrl: URL;
  if (did.startsWith("did:plc:")) {
    docUrl = new URL(`/${encodeURIComponent(did)}`, PLC_DIRECTORY_ORIGIN);
  } else if (did.startsWith("did:web:")) {
    const domain = decodeURIComponent(did.slice("did:web:".length));
    if (!domain || domain.includes("/") || domain.includes("..")) return {};
    docUrl = new URL("/.well-known/did.json", `https://${domain}`);
  } else {
    return {};
  }
  const doc = (await fetchPublicJson(docUrl, signal)) as {
    alsoKnownAs?: unknown;
    service?: unknown;
  };
  const services = Array.isArray(doc.service)
    ? (doc.service as { id?: unknown; type?: unknown; serviceEndpoint?: unknown }[])
    : [];
  const pdsService = services.find(
    service => service.id === "#atproto_pds" || service.type === "AtprotoPersonalDataServer",
  );
  const pdsUrl = safeHttpsUrl(pdsService?.serviceEndpoint);
  const aka = Array.isArray(doc.alsoKnownAs) ? doc.alsoKnownAs : [];
  const rawHandle = aka.find(
    (entry): entry is string => typeof entry === "string" && entry.startsWith("at://"),
  );
  const handle = rawHandle ? rawHandle.slice("at://".length) : undefined;
  return { ...(pdsUrl ? { pdsUrl } : {}), ...(handle ? { handle } : {}) };
}

export async function fetchPdsRecord(
  pdsUrl: string,
  repo: string,
  collection: string,
  rkey: string,
  signal?: AbortSignal,
): Promise<{ uri?: string; cid?: string; value?: Record<string, unknown> } | undefined> {
  const base = safeHttpsUrl(pdsUrl);
  if (!base) return undefined;
  const url = new URL("/xrpc/com.atproto.repo.getRecord", base);
  url.search = new URLSearchParams({ repo, collection, rkey }).toString();
  const data = (await fetchPublicJson(url, signal)) as {
    uri?: unknown;
    cid?: unknown;
    value?: unknown;
  };
  if (!data?.value || typeof data.value !== "object") return undefined;
  return {
    uri: safeString(data.uri),
    cid: safeString(data.cid),
    value: data.value as Record<string, unknown>,
  };
}

export async function listPdsRecords(
  pdsUrl: string,
  repo: string,
  collection: string,
  limit: number,
  signal?: AbortSignal,
): Promise<{ uri: string; cid?: string; value: Record<string, unknown> }[]> {
  const base = safeHttpsUrl(pdsUrl);
  if (!base) return [];
  const url = new URL("/xrpc/com.atproto.repo.listRecords", base);
  url.search = new URLSearchParams({ repo, collection, limit: String(limit) }).toString();
  const data = (await fetchPublicJson(url, signal)) as { records?: unknown };
  const rows = Array.isArray(data.records) ? data.records : [];
  const out: { uri: string; cid?: string; value: Record<string, unknown> }[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const rec = row as { uri?: unknown; cid?: unknown; value?: unknown };
    if (typeof rec.uri === "string" && rec.value && typeof rec.value === "object") {
      out.push({ uri: rec.uri, cid: safeString(rec.cid), value: rec.value as Record<string, unknown> });
    }
  }
  return out;
}

export async function fetchBskyPublicProfile(
  actor: string,
  signal?: AbortSignal,
): Promise<{ did?: string; handle?: string; displayName?: string; avatar?: string; description?: string } | undefined> {
  try {
    const url = new URL("/xrpc/app.bsky.actor.getProfile", PUBLIC_BSKY_API);
    url.search = new URLSearchParams({ actor }).toString();
    const data = (await fetchPublicJson(url, signal)) as Record<string, unknown>;
    return {
      did: safeString(data.did),
      handle: safeString(data.handle),
      displayName: safeString(data.displayName),
      avatar: safeHttpsUrl(data.avatar),
      description: safeString(data.description),
    };
  } catch {
    return undefined;
  }
}

export function stripMarkdownExcerpt(raw: string | undefined, maxLength = 220): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/[*_~>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1).trimEnd()}…` : cleaned;
}

const EXTENSION_LANGUAGES: Record<string, string> = {
  c: "C",
  cc: "C++",
  cpp: "C++",
  css: "CSS",
  dockerfile: "Dockerfile",
  go: "Go",
  h: "C",
  html: "HTML",
  java: "Java",
  js: "JavaScript",
  json: "JSON",
  jsx: "JavaScript",
  kt: "Kotlin",
  md: "Markdown",
  mjs: "JavaScript",
  nix: "Nix",
  py: "Python",
  rb: "Ruby",
  rs: "Rust",
  sh: "Shell",
  sql: "SQL",
  svelte: "Svelte",
  swift: "Swift",
  toml: "TOML",
  ts: "TypeScript",
  tsx: "TypeScript",
  txt: "Plain Text",
  yaml: "YAML",
  yml: "YAML",
  zig: "Zig",
  zsh: "Shell",
};

export function inferLanguageFromFilename(filename: string): string | undefined {
  const lower = filename.trim().toLowerCase();
  if (!lower) return undefined;
  if (lower === "dockerfile") return "Dockerfile";
  const dot = lower.lastIndexOf(".");
  if (dot < 0 || dot === lower.length - 1) return undefined;
  return EXTENSION_LANGUAGES[lower.slice(dot + 1)];
}
