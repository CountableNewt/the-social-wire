import type { OAuthSession } from "@atproto/oauth-client-browser";
import { gatewayFetch } from "@/lib/socialWireGatewayClient";
import type {
  PodcastChapter, PodcastDirectoryCandidate, PodcastEpisode, PodcastPage, PodcastPerson, PodcastShow, PodcastTranscriptCue,
} from "./types";

const XRPC = "/xrpc/app.thesocialwire.podcast.";

export class PodcastCatalogError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "PodcastCatalogError";
  }
}

/** The feed may carry a credential; resolve it as a private show instead. */
export class PrivatePodcastFeedError extends Error {
  constructor(message: string) { super(message); this.name = "PrivatePodcastFeedError"; }
}

/** The publisher's audio cannot be sliced in this browser; native clients can still clip it. */
export class ClipSourceUnsupportedError extends Error {
  constructor(message: string) { super(message); this.name = "ClipSourceUnsupportedError"; }
}

type XrpcFailure = { error?: unknown; message?: unknown };

async function failure(response: Response, fallback: string): Promise<Error> {
  const body = await response.json().catch(() => null) as XrpcFailure | null;
  const message = typeof body?.message === "string" && body.message ? body.message : fallback;
  if (body?.error === "PrivateFeed") return new PrivatePodcastFeedError(message);
  return new PodcastCatalogError(response.status, message);
}

async function call<T>(session: OAuthSession, path: string, init: RequestInit | undefined, fallback: string): Promise<T> {
  const response = await gatewayFetch(session, `${XRPC}${path}`, init);
  if (!response.ok) throw await failure(response, fallback);
  return await response.json() as T;
}

function post(body: unknown, signal?: AbortSignal): RequestInit {
  return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal };
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const text = (value: unknown): value is string => typeof value === "string";

function isMetadataUrl(value: unknown): value is string {
  if (!text(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}

function parsePerson(value: unknown): PodcastPerson | null {
  if (!value || typeof value !== "object") return null;
  const person = value as Record<string, unknown>;
  if (!text(person.name) || !person.name.trim()) return null;
  return {
    name: person.name.trim(),
    ...(text(person.role) && person.role.trim() ? { role: person.role.trim() } : {}),
    ...(isMetadataUrl(person.imageUrl) ? { imageUrl: person.imageUrl } : {}),
    ...(isMetadataUrl(person.url) ? { url: person.url } : {}),
  };
}

/** Drop malformed rows so a single bad feed item cannot break a page. */
export function parseEpisode(value: unknown): PodcastEpisode | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (!text(row.id) || !text(row.showId) || !text(row.title) || !text(row.audioUrl) || !text(row.publishedAt)) return null;
  let audio: URL;
  try { audio = new URL(row.audioUrl); } catch { return null; }
  if (audio.protocol !== "https:" && audio.protocol !== "http:") return null;
  const chapters = Array.isArray(row.chapters) ? row.chapters.map(parseChapter).filter((chapter): chapter is PodcastChapter => !!chapter) : [];
  const transcripts = Array.isArray(row.transcripts)
    ? row.transcripts.filter((item): item is { url: string; type: string; language?: string } =>
      !!item && typeof item === "object" && text((item as Record<string, unknown>).url) && text((item as Record<string, unknown>).type))
    : [];
  return {
    id: row.id, showId: row.showId, title: row.title, publishedAt: row.publishedAt, audioUrl: row.audioUrl, chapters, transcripts,
    ...(text(row.description) ? { description: row.description } : {}),
    ...(text(row.audioMimeType) ? { audioMimeType: row.audioMimeType } : {}),
    ...(finite(row.durationSeconds) && row.durationSeconds > 0 ? { durationSeconds: row.durationSeconds } : {}),
    ...(text(row.artworkUrl) ? { artworkUrl: row.artworkUrl } : {}),
    ...(text(row.showArtworkUrl) ? { showArtworkUrl: row.showArtworkUrl } : {}),
    ...(text(row.guid) ? { guid: row.guid } : {}),
    ...(row.visibility === "private" ? { visibility: "private" as const } : {}),
    ...(isMetadataUrl(row.chapterSourceUrl) ? { chapterSourceUrl: row.chapterSourceUrl } : {}),
  };
}

export function parseChapter(value: unknown): PodcastChapter | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (!finite(row.startSeconds) || row.startSeconds < 0 || !text(row.title)) return null;
  return {
    startSeconds: row.startSeconds, title: row.title,
    ...(isMetadataUrl(row.artworkUrl) ? { artworkUrl: row.artworkUrl } : {}),
    ...(isMetadataUrl(row.url) ? { url: row.url } : {}),
  };
}

export function parseShow(value: unknown): PodcastShow | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (!text(row.id) || !text(row.title) || !["rss", "atproto", "private-rss"].includes(String(row.sourceKind))) return null;
  const hosts = Array.isArray(row.hosts)
    ? row.hosts.map(parsePerson).filter((host): host is PodcastPerson => !!host)
    : [];
  return {
    id: row.id, title: row.title, sourceKind: row.sourceKind as PodcastShow["sourceKind"], hosts,
    ...(text(row.description) ? { description: row.description } : {}),
    ...(text(row.artworkUrl) ? { artworkUrl: row.artworkUrl } : {}),
    ...(text(row.feedUrl) ? { feedUrl: row.feedUrl } : {}),
    ...(text(row.sourceUri) ? { sourceUri: row.sourceUri } : {}),
    ...(row.visibility === "private" ? { visibility: "private" as const } : {}),
  };
}

function parsePage(body: Record<string, unknown>): PodcastPage {
  const show = parseShow(body.show);
  if (!show) throw new Error("The podcast feed returned an invalid show.");
  const episodes = Array.isArray(body.episodes) ? body.episodes.map(parseEpisode).filter((item): item is PodcastEpisode => !!item) : [];
  const shows = Array.isArray(body.shows) ? body.shows.map(parseShow).filter((item): item is PodcastShow => !!item) : undefined;
  return { show, episodes, ...(shows?.length ? { shows } : {}), ...(text(body.cursor) && body.cursor ? { cursor: body.cursor } : {}) };
}

/** Resolve a public feed, ATProto show or handle into the shared catalog. */
export async function resolvePodcast(session: OAuthSession, url: string, signal?: AbortSignal, preview?: { cursor?: string }): Promise<PodcastPage> {
  const input = preview ? { url, preview: true, cursor: preview.cursor } : { url };
  return parsePage(await call(session, "resolveShow", post(input, signal), "This Podcast Could Not Be Added."));
}

/** Read a private (tokenized) feed for this request only; the AppView stores nothing. */
export async function resolvePrivatePodcast(session: OAuthSession, feedUrl: string, cursor?: string, signal?: AbortSignal): Promise<PodcastPage> {
  return parsePage(await call(session, "resolvePrivateShow", post({ feedUrl, ...(cursor ? { cursor } : {}) }, signal), "This Private Podcast Could Not Be Loaded."));
}

/** Keep subscribed public shows fresh; returns known shows and IDs the client must resolve. */
export async function putPodcastSubscriptions(session: OAuthSession, showIds: string[], signal?: AbortSignal): Promise<{ shows: PodcastShow[]; missing: string[] }> {
  const body = await call<Record<string, unknown>>(session, "putSubscriptions", post({ subscriptions: showIds.map(showId => ({ showId })) }, signal), "Podcast Subscriptions Could Not Be Refreshed.");
  return {
    shows: Array.isArray(body.shows) ? body.shows.map(parseShow).filter((show): show is PodcastShow => !!show) : [],
    missing: Array.isArray(body.missing) ? body.missing.filter(text) : [],
  };
}

export async function fetchShowEpisodes(session: OAuthSession, showId: string, cursor?: string, signal?: AbortSignal): Promise<{ episodes: PodcastEpisode[]; cursor?: string }> {
  const query = new URLSearchParams({ showId, limit: "50" });
  if (cursor) query.set("cursor", cursor);
  const body = await call<Record<string, unknown>>(session, `getEpisodes?${query}`, { signal }, "Episodes Could Not Be Loaded.");
  return {
    episodes: Array.isArray(body.episodes) ? body.episodes.map(parseEpisode).filter((item): item is PodcastEpisode => !!item) : [],
    ...(text(body.cursor) && body.cursor ? { cursor: body.cursor } : {}),
  };
}

/** Public catalog episodes by ID (queue, history), in request order. */
export async function fetchEpisodesById(session: OAuthSession, ids: string[], signal?: AbortSignal): Promise<PodcastEpisode[]> {
  const publicIds = ids.filter(id => !id.startsWith("private-podcast:")).slice(0, 100);
  if (!publicIds.length) return [];
  const query = new URLSearchParams();
  for (const id of publicIds) query.append("episodeIds", id);
  const body = await call<Record<string, unknown>>(session, `getEpisodes?${query}`, { signal }, "Episodes Could Not Be Loaded.");
  return Array.isArray(body.episodes) ? body.episodes.map(parseEpisode).filter((item): item is PodcastEpisode => !!item) : [];
}

export async function searchPodcastDirectory(session: OAuthSession, query: string, signal?: AbortSignal): Promise<PodcastDirectoryCandidate[]> {
  const body = await call<Record<string, unknown>>(session, "findPodcasts", post({ query, scope: "directory", kind: "shows", limit: 30 }, signal), "Podcast Search Is Unavailable.");
  return Array.isArray(body.candidates)
    ? body.candidates.filter((row): row is PodcastDirectoryCandidate => !!row && typeof row === "object" && text((row as Record<string, unknown>).title) && text((row as Record<string, unknown>).feedUrl))
    : [];
}

export async function searchPodcastLibrary(session: OAuthSession, query: string, signal?: AbortSignal): Promise<{ shows: PodcastShow[]; episodes: PodcastEpisode[] }> {
  const body = await call<Record<string, unknown>>(session, "findPodcasts", post({ query, scope: "library", kind: "all", limit: 40 }, signal), "Search Is Unavailable.");
  return {
    shows: Array.isArray(body.shows) ? body.shows.map(parseShow).filter((show): show is PodcastShow => !!show) : [],
    episodes: Array.isArray(body.episodes) ? body.episodes.map(parseEpisode).filter((item): item is PodcastEpisode => !!item) : [],
  };
}

export async function fetchChapters(session: OAuthSession, episode: PodcastEpisode, signal?: AbortSignal): Promise<PodcastChapter[]> {
  if (!episode.chapterSourceUrl) return episode.chapters;
  const query = new URLSearchParams({ url: episode.chapterSourceUrl });
  if (episode.durationSeconds) query.set("durationSeconds", String(episode.durationSeconds));
  const body = await call<Record<string, unknown>>(session, `getChapters?${query}`, { signal }, "Chapters Could Not Be Loaded.");
  return Array.isArray(body.chapters) ? body.chapters.map(parseChapter).filter((chapter): chapter is PodcastChapter => !!chapter) : [];
}

export async function fetchTranscript(session: OAuthSession, url: string, type: string, signal?: AbortSignal): Promise<{ text: string; cues: PodcastTranscriptCue[] }> {
  const body = await call<Record<string, unknown>>(session, `getTranscript?${new URLSearchParams({ url, type })}`, { signal }, "Transcript Could Not Be Loaded.");
  const cues = Array.isArray(body.cues)
    ? body.cues.filter((cue): cue is PodcastTranscriptCue => !!cue && typeof cue === "object" && finite((cue as Record<string, unknown>).startSeconds) && text((cue as Record<string, unknown>).text))
    : [];
  return { text: text(body.text) ? body.text : "", cues };
}

/** A bounded MP3 slice around a clip, for publishers that block cross-origin reads. */
export async function fetchClipSource(session: OAuthSession, episode: PodcastEpisode, startSeconds: number, endSeconds: number, durationSeconds: number, signal?: AbortSignal): Promise<{ audio: Blob; offsetSeconds: number }> {
  const query = new URLSearchParams({ url: episode.audioUrl, startSeconds: String(startSeconds), endSeconds: String(endSeconds), durationSeconds: String(durationSeconds) });
  const response = await gatewayFetch(session, `${XRPC}getClipSource?${query}`, { signal });
  if (response.status === 415 || response.status === 413) throw new ClipSourceUnsupportedError((await failure(response, "Clips From This Episode Are Available In The iOS App.")).message);
  if (!response.ok) throw await failure(response, "Episode Audio Could Not Be Loaded.");
  const offset = Number(response.headers.get("X-Clip-Source-Start-Seconds"));
  return { audio: await response.blob(), offsetSeconds: Number.isFinite(offset) && offset >= 0 ? offset : 0 };
}
