import { AppBskyRichtextFacet, type AppBskyFeedDefs, type ModerationOpts } from "@atproto/api";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { createAuthenticatedAppViewAgent } from "@/lib/blueskySocialClient";
import { compilePostText } from "@/lib/composePostText";
import { isSocialPostUri } from "@/lib/socialPostNavigation";
import { validateSocialPostRecord } from "@/lib/socialPostRecord";
import { publicLinkUrl } from "@/lib/blueskyExternalEmbed";

export type BlueskyPostLinkReference = {
  /** Exact normalized URL or AT-URI matched from the composer text. */
  url: string;
  /** Validated DID or lowercased ATProto handle. */
  actor: string;
  /** Validated ATProto record key for an `app.bsky.feed.post` record. */
  rkey: string;
};

const DID_PATTERN = /^did:[a-z]+:[a-zA-Z0-9._:%-]+$/;
const HANDLE_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/i;
const RKEY_PATTERN = /^[a-zA-Z0-9._~:-]{1,512}$/;
const POST_COLLECTION = "app.bsky.feed.post";

function safeDecode(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

function validActor(raw: string): string | undefined {
  const decoded = safeDecode(raw);
  if (!decoded) return undefined;
  if (DID_PATTERN.test(decoded)) return decoded;
  if (decoded.length <= 253 && HANDLE_PATTERN.test(decoded)) return decoded.toLowerCase();
  return undefined;
}

function validRkey(raw: string): string | undefined {
  const decoded = safeDecode(raw);
  if (!decoded || decoded === "." || decoded === ".." || !RKEY_PATTERN.test(decoded)) return undefined;
  return decoded;
}

function parseAtPostUri(raw: string, originalUrl: string): BlueskyPostLinkReference | undefined {
  const match = /^at:\/\/([^/?#\s]+)\/app\.bsky\.feed\.post\/([^/?#\s]+)\/?$/.exec(raw.trim());
  if (!match) return undefined;
  const actor = validActor(match[1]);
  const rkey = validRkey(match[2]);
  if (!actor || !rkey) return undefined;
  return { url: originalUrl, actor, rkey };
}

function parsePathAndQuery(pathname: string, searchParams: URLSearchParams, originalUrl: string): BlueskyPostLinkReference | undefined {
  // Standard Bluesky & third-party client route: /profile/<actor>/post/<rkey>
  const profileMatch = /^\/profile\/([^/]+)\/post\/([^/]+)\/?$/.exec(pathname);
  if (profileMatch) {
    const actor = validActor(profileMatch[1]);
    const rkey = validRkey(profileMatch[2]);
    if (actor && rkey) return { url: originalUrl, actor, rkey };
  }

  // Ouranos route: /dashboard/user/<actor>/post/<rkey>
  const ouranosMatch = /^\/dashboard\/user\/([^/]+)\/post\/([^/]+)\/?$/.exec(pathname);
  if (ouranosMatch) {
    const actor = validActor(ouranosMatch[1]);
    const rkey = validRkey(ouranosMatch[2]);
    if (actor && rkey) return { url: originalUrl, actor, rkey };
  }

  // ATProto record explorers (pdsls.dev, atproto.at, atp.tools, etc.): /at://<actor>/app.bsky.feed.post/<rkey>, /at:/..., /at/...
  const atPathMatch = /^\/at(?::\/{1,2}|\/)([^/]+)\/app\.bsky\.feed\.post\/([^/]+)\/?$/.exec(pathname);
  if (atPathMatch) {
    const actor = validActor(atPathMatch[1]);
    const rkey = validRkey(atPathMatch[2]);
    if (actor && rkey) return { url: originalUrl, actor, rkey };
  }

  // Social Wire (/social/post?uri=at://...) and generic /post?uri=at://... or /thread?uri=at://...
  if (/^\/(?:social\/post|post|thread)\/?$/.test(pathname)) {
    const uriParam = searchParams.get("uri");
    if (uriParam) return parseAtPostUri(uriParam, originalUrl);
  }

  return undefined;
}

/**
 * Recognizes a Bluesky post link from any ATProto/Bluesky client or raw `at://` URI.
 * Only structural post references with a valid DID/handle and rkey match; actual
 * existence and embeddability are verified against the AppView before quoting.
 */
export function parseBlueskyPostLink(value: string, depth = 0): BlueskyPostLinkReference | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith("at://")) {
    return parseAtPostUri(trimmed, trimmed);
  }

  const normalized = publicLinkUrl(trimmed);
  if (!normalized) return undefined;

  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return undefined;
  }

  const direct = parsePathAndQuery(url.pathname, url.searchParams, normalized);
  if (direct) return direct;

  // Hash-routed clients such as deck.blue (/#/profile/...) and Klearsky (/#/post?uri=at://...).
  if (url.hash.startsWith("#/")) {
    const hashValue = url.hash.slice(1);
    const queryIndex = hashValue.indexOf("?");
    const hashPath = queryIndex >= 0 ? hashValue.slice(0, queryIndex) : hashValue;
    const hashParams = new URLSearchParams(queryIndex >= 0 ? hashValue.slice(queryIndex + 1) : "");
    const fromHash = parsePathAndQuery(hashPath, hashParams, normalized);
    if (fromHash) return fromHash;
  }

  // Wrapper viewers such as skyview.social/?url=<encoded-post-url> (single unwrap).
  if (depth === 0) {
    const wrapped = url.searchParams.get("url");
    if (wrapped) {
      const inner = parseBlueskyPostLink(wrapped, 1);
      if (inner) return { ...inner, url: normalized };
    }
  }

  return undefined;
}

/**
 * Extracts the first Bluesky post link from composer text, honoring Markdown
 * code spans/fences via `compilePostText` and also recognizing bare `at://` URIs.
 */
export function composeBlueskyPostLink(text: string): BlueskyPostLinkReference | undefined {
  const compiled = compilePostText(text);
  for (const facet of compiled.facets ?? []) {
    for (const feature of facet.features) {
      if (AppBskyRichtextFacet.isLink(feature)) {
        const parsed = parseBlueskyPostLink(feature.uri);
        if (parsed) return parsed;
      }
    }
  }

  for (const match of compiled.detectionText.matchAll(/\bat:\/\/[^\s<>"'`]+/g)) {
    const candidate = match[0].replace(/[.,;:!?)\]}]+$/, "");
    const parsed = parseBlueskyPostLink(candidate);
    if (parsed) return parsed;
  }

  return undefined;
}

/**
 * Resolves a parsed Bluesky post link to an embeddable `PostView` through the
 * authenticated AppView. Returns `null` when the target does not exist, cannot
 * be validated as a post, or has quoting disabled (`embeddingDisabled`).
 */
export async function resolveBlueskyPostLink(
  session: OAuthSession,
  link: BlueskyPostLinkReference,
  options?: { moderation?: ModerationOpts; signal?: AbortSignal },
): Promise<AppBskyFeedDefs.PostView | null> {
  const agent = createAuthenticatedAppViewAgent(session);
  if (options?.moderation?.prefs.labelers.length) {
    agent.configureLabelers(options.moderation.prefs.labelers.map(labeler => labeler.did));
  }

  let did = link.actor;
  if (!did.startsWith("did:")) {
    try {
      const resolved = await agent.com.atproto.identity.resolveHandle(
        { handle: did },
        { signal: options?.signal },
      );
      did = resolved.data.did;
    } catch {
      return null;
    }
  }

  const uri = `at://${did}/${POST_COLLECTION}/${link.rkey}`;
  if (!isSocialPostUri(uri)) return null;

  try {
    const { data } = await agent.app.bsky.feed.getPosts(
      { uris: [uri] },
      { signal: options?.signal },
    );
    const post = data.posts.find(item => item.uri === uri);
    if (!post || !post.cid || post.viewer?.embeddingDisabled) return null;
    if (!validateSocialPostRecord(post.record).success) return null;
    return post;
  } catch {
    return null;
  }
}
