import type { OAuthSession } from "@atproto/oauth-client-browser";
import type { QueryClient } from "@tanstack/react-query";
import { putPodcastSubscriptions, resolvePodcast } from "./catalogClient";
import type { PodcastSubscription } from "./types";

// Catalog writes share the authenticated gateway queue with interactive reads.
// Let newly mounted feeds start first, then wait for their previews to finish.
async function waitForFeed(client: QueryClient, did: string, signal: AbortSignal) {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      unsubscribe();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => { finish(); reject(signal.reason); };
    const check = () => {
      if (client.isFetching({
        queryKey: ["podcasts", did],
        predicate: ({ queryKey }) => queryKey[2] === "latest" || queryKey[2] === "episodes",
      })) return;
      finish();
      resolve();
    };
    let unsubscribe = () => {};
    const timer = setTimeout(() => {
      unsubscribe = client.getQueryCache().subscribe(check);
      check();
    }, 0);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function enrollLibrary(
  client: QueryClient,
  session: OAuthSession,
  rows: PodcastSubscription[],
  signal: AbortSignal,
  isCurrent: () => boolean,
) {
  const ids = rows.map(row => row.showId!);
  await waitForFeed(client, session.did, signal);
  if (!isCurrent()) return [];
  const catalog = await putPodcastSubscriptions(session, ids, signal);
  const byId = new Map(catalog.shows.map(show => [show.id, show]));
  let indexed = false;
  for (const id of catalog.missing.slice(0, 10)) {
    const row = rows.find(item => item.showId === id);
    if (!row) continue;
    await waitForFeed(client, session.did, signal);
    if (!isCurrent()) return [];
    try {
      const page = await resolvePodcast(session, row.feedUrl, signal);
      byId.set(id, page.show);
      indexed = true;
    } catch {
      signal.throwIfAborted(); // One offline publisher cannot block the other shows.
    }
  }
  // The first snapshot cannot enroll shows that were still missing.
  if (indexed) {
    await waitForFeed(client, session.did, signal);
    if (!isCurrent()) return [];
    try {
      await putPodcastSubscriptions(session, ids.map(id => byId.get(id)?.id ?? id), signal);
    } catch {
      signal.throwIfAborted(); // The next library refresh reconciles enrollment.
    }
  }
  return [...byId];
}
