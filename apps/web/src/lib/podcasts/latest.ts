import type { PodcastEpisode, PodcastShow } from "./types";

export type ShowPage = { episodes: PodcastEpisode[]; show?: PodcastShow; cursor?: string };
type Source = { key: string; page?: ShowPage };
export type LatestEntry = { key: string; episode: PodcastEpisode; show?: PodcastShow };

function release(episode: PodcastEpisode) {
  const date = Date.parse(episode.publishedAt);
  return Number.isFinite(date) ? date : -Infinity;
}

/** Merge newest-first publisher pages. Never emit an older episode past an unloaded boundary. */
export async function latestPage(
  sources: Source[],
  load: (key: string, cursor?: string) => Promise<ShowPage>,
  signal: AbortSignal,
  onPreview?: (entries: LatestEntry[]) => void,
) {
  const pages = new Map<string, ShowPage>();
  const failed: string[] = [];
  let index = 0;
  async function worker() {
    while (index < sources.length) {
      signal.throwIfAborted();
      const { key, page } = sources[index++];
      if (page?.episodes.length) {
        pages.set(key, page);
        continue;
      }
      try {
        const result = await load(key, page?.cursor);
        signal.throwIfAborted();
        pages.set(key, {
          ...result,
          episodes: [...result.episodes].sort((a, b) => release(b) - release(a)),
          cursor: result.cursor !== page?.cursor ? result.cursor : undefined,
        });
        // Show available releases while slower publishers finish. Only the
        // completed merge owns pagination and advances publisher cursors.
        if (onPreview && pages.size < sources.length && result.episodes.length) {
          onPreview(mergeEntries(sources, pages).entries);
        }
      } catch {
        signal.throwIfAborted();
        failed.push(key);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, sources.length) }, worker));

  const { entries, offsets } = mergeEntries(sources, pages);
  const next: Source[] = [];
  for (const { key } of sources) {
    const page = pages.get(key);
    if (!page) continue;
    const episodes = page.episodes.slice(offsets.get(key) ?? 0);
    if (episodes.length || page.cursor) next.push({ key, page: { ...page, episodes } });
  }
  return { entries, failed, next: next.length ? next : undefined };
}

function mergeEntries(sources: Source[], pages: Map<string, ShowPage>) {
  const entries: LatestEntry[] = [];
  // Retain unconsumed tails so prolific shows cannot displace newer releases on page two.
  const offsets = new Map<string, number>();
  while (entries.length < 30) {
    let newest: LatestEntry | undefined;
    for (const { key } of sources) {
      const page = pages.get(key);
      if (!page) continue;
      const episode = page.episodes[offsets.get(key) ?? 0];
      if (!episode && page.cursor) {
        newest = undefined;
        break;
      }
      if (episode && (!newest || release(episode) > release(newest.episode))) newest = { key, episode, show: page.show };
    }
    if (!newest) break;
    entries.push(newest);
    offsets.set(newest.key, (offsets.get(newest.key) ?? 0) + 1);
  }
  return { entries, offsets };
}
