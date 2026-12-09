import type { ForgeReference } from "./forgeEmbedTypes";

const TANGLED_HOSTS = new Set(["tangled.org", "www.tangled.org", "tangled.sh", "www.tangled.sh"]);
const KNOTLESS_HOSTS = new Set(["knotless.dev", "www.knotless.dev"]);

const TANGLED_RESERVED_ROOTS = new Set([
  "about",
  "api",
  "auth",
  "blog",
  "docs",
  "explore",
  "feed",
  "goodfirstissues",
  "help",
  "knots",
  "login",
  "logout",
  "new",
  "notifications",
  "oauth",
  "privacy",
  "search",
  "settings",
  "signup",
  "spindles",
  "stars",
  "strings",
  "terms",
  "timeline",
  "xrpc",
]);

const KNOTLESS_RESERVED_ROOTS = new Set([
  "about",
  "api",
  "auth",
  "docs",
  "explore",
  "help",
  "login",
  "logout",
  "new",
  "notifications",
  "oauth",
  "privacy",
  "search",
  "settings",
  "signup",
  "terms",
  "xrpc",
]);

const ACTOR_PATTERN = /^(?:did:(?:plc|web):[a-zA-Z0-9._:%-]+|[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)+)$/;
const REPO_PATTERN = /^[a-zA-Z0-9._-]{1,128}$/;
const RKEY_PATTERN = /^[a-zA-Z0-9._~:-]{1,128}$/;
const TICKET_ID_PATTERN = /^[0-9]{1,12}$/;
const SHA_PATTERN = /^[0-9a-fA-F]{7,40}$/;

function decodeSegment(segment: string): string | undefined {
  try {
    const decoded = decodeURIComponent(segment).trim();
    return decoded || undefined;
  } catch {
    return undefined;
  }
}

function normalizeActor(raw: string): string | undefined {
  const decoded = decodeSegment(raw);
  if (!decoded) return undefined;
  const actor = decoded.startsWith("@") ? decoded.slice(1) : decoded;
  return ACTOR_PATTERN.test(actor) ? actor : undefined;
}

function parseTangledSegments(segments: string[]): ForgeReference | undefined {
  if (segments.length === 0) return undefined;

  // Legacy /strings/{actor}/{rkey}
  if (segments[0] === "strings" && segments.length === 3) {
    const actor = normalizeActor(segments[1]);
    const rkey = decodeSegment(segments[2]);
    if (actor && rkey && RKEY_PATTERN.test(rkey)) {
      return { provider: "tangled", kind: "string", actor, rkey };
    }
    return undefined;
  }

  if (TANGLED_RESERVED_ROOTS.has(segments[0].toLowerCase())) return undefined;
  const actor = normalizeActor(segments[0]);
  if (!actor) return undefined;

  if (segments.length === 1) {
    return { provider: "tangled", kind: "user", actor };
  }

  // /{actor}/strings/{rkey}
  if (segments[1] === "strings" && segments.length === 3) {
    const rkey = decodeSegment(segments[2]);
    if (rkey && RKEY_PATTERN.test(rkey)) {
      return { provider: "tangled", kind: "string", actor, rkey };
    }
    return undefined;
  }

  const repo = decodeSegment(segments[1]);
  if (!repo || !REPO_PATTERN.test(repo) || repo === "strings") return undefined;

  if (segments.length === 2) {
    return { provider: "tangled", kind: "repo", actor, repo };
  }

  const section = segments[2];
  if (section === "issues" && segments.length === 4 && TICKET_ID_PATTERN.test(segments[3])) {
    return { provider: "tangled", kind: "issue", actor, repo, id: segments[3] };
  }
  if (section === "pulls" && segments.length === 4 && TICKET_ID_PATTERN.test(segments[3])) {
    return { provider: "tangled", kind: "pull", actor, repo, id: segments[3] };
  }
  if (section === "commit" && segments.length === 4 && SHA_PATTERN.test(segments[3])) {
    return { provider: "tangled", kind: "commit", actor, repo, sha: segments[3] };
  }
  if (section === "pipelines" && (segments.length === 3 || segments.length === 4)) {
    const id = segments[3] ? decodeSegment(segments[3]) : undefined;
    if (segments.length === 4 && (!id || !RKEY_PATTERN.test(id))) return undefined;
    return { provider: "tangled", kind: "pipeline", actor, repo, ...(id ? { id } : {}) };
  }
  if ((section === "tree" || section === "blob") && segments.length >= 4) {
    const branch = decodeSegment(segments[3]);
    const path = segments.slice(4).map(s => decodeSegment(s) ?? s).join("/") || undefined;
    return { provider: "tangled", kind: "repo", actor, repo, ...(branch ? { branch } : {}), ...(path ? { path } : {}) };
  }
  return undefined;
}

function parseKnotlessSegments(segments: string[]): ForgeReference | undefined {
  if (segments.length === 0) return undefined;
  if (KNOTLESS_RESERVED_ROOTS.has(segments[0].toLowerCase())) return undefined;
  const actor = normalizeActor(segments[0]);
  if (!actor) return undefined;

  if (segments.length === 1) {
    return { provider: "knotless", kind: "user", actor };
  }

  const repo = decodeSegment(segments[1]);
  if (!repo || !REPO_PATTERN.test(repo)) return undefined;

  if (segments.length === 2) {
    return { provider: "knotless", kind: "repo", actor, repo };
  }

  const section = segments[2];
  if ((section === "pull" || section === "issue") && segments.length === 5) {
    const author = normalizeActor(segments[3]);
    const rkey = decodeSegment(segments[4]);
    if (author && rkey && RKEY_PATTERN.test(rkey)) {
      return { provider: "knotless", kind: section, actor, repo, author, rkey };
    }
    return undefined;
  }
  if (section === "commit" && segments.length === 4 && SHA_PATTERN.test(segments[3])) {
    return { provider: "knotless", kind: "commit", actor, repo, sha: segments[3] };
  }
  if ((section === "tree" || section === "blob") && segments.length >= 4) {
    const branch = decodeSegment(segments[3]);
    const path = segments.slice(4).map(s => decodeSegment(s) ?? s).join("/") || undefined;
    return { provider: "knotless", kind: "repo", actor, repo, ...(branch ? { branch } : {}), ...(path ? { path } : {}) };
  }
  return undefined;
}

/** Parses a public Tangled (`tangled.org`/`tangled.sh`) or Knotless (`knotless.dev`) HTTPS URL. */
export function forgeEmbedReference(href: string): ForgeReference | undefined {
  try {
    const url = new URL(href);
    if (url.protocol !== "https:" || url.username || url.password) return undefined;
    const host = url.hostname.toLowerCase();
    const segments = url.pathname.split("/").filter(Boolean);
    if (TANGLED_HOSTS.has(host)) return parseTangledSegments(segments);
    if (KNOTLESS_HOSTS.has(host)) return parseKnotlessSegments(segments);
    return undefined;
  } catch {
    return undefined;
  }
}
