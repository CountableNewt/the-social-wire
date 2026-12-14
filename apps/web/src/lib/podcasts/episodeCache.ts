import type { PodcastEpisode } from "./types";

const PREFIX = "the-social-wire.podcast-episodes.v2";
const LIMIT = 300;

export type CachedEpisode = { episode: PodcastEpisode; showTitle?: string };

/**
 * Episodes the viewer queued or played, kept in this browser so Up Next can
 * show private episodes without re-reading their feeds. Nothing here is sent
 * anywhere.
 */
export function cachedEpisodes(viewerDid: string): Record<string, CachedEpisode> {
  try {
    const raw = window.localStorage.getItem(`${PREFIX}:${viewerDid}`);
    const value = raw ? JSON.parse(raw) as unknown : null;
    return value && typeof value === "object" ? value as Record<string, CachedEpisode> : {};
  } catch { return {}; }
}

export function rememberEpisodes(viewerDid: string, episodes: PodcastEpisode[], showTitle?: string) {
  if (!episodes.length || typeof window === "undefined") return;
  const stored = cachedEpisodes(viewerDid);
  for (const episode of episodes) {
    const prior = stored[episode.id];
    delete stored[episode.id];
    stored[episode.id] = { episode, showTitle: showTitle || prior?.showTitle };
  }
  const keys = Object.keys(stored);
  for (const key of keys.slice(0, Math.max(0, keys.length - LIMIT))) delete stored[key];
  try { window.localStorage.setItem(`${PREFIX}:${viewerDid}`, JSON.stringify(stored)); } catch { /* storage is optional */ }
}

export function cachedEpisode(viewerDid: string, episodeId: string): CachedEpisode | undefined {
  if (typeof window === "undefined") return undefined;
  return cachedEpisodes(viewerDid)[episodeId];
}
