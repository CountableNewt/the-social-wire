import type { OAuthSession } from "@atproto/oauth-client-browser";
import { resolvePodcast, resolvePrivatePodcast } from "./catalogClient";
import type { PodcastSubscriptionRecord } from "./types";

/** Share resolution between single-show adds and imports, which dedupe by catalog ID before writing. */
export async function resolvePodcastSubscription(session: OAuthSession, url: string, asPrivate = false, signal?: AbortSignal) {
  const page = asPrivate ? await resolvePrivatePodcast(session, url, undefined, signal) : await resolvePodcast(session, url, signal, /^https:\/\//i.test(url.trim()) ? {} : undefined);
  const record: Omit<PodcastSubscriptionRecord, "$type" | "createdAt"> = {
    ...(asPrivate ? { kind: "private", feedUrl: url } : {
      kind: "public", showId: page.show.id, feedUrl: page.show.feedUrl ?? page.show.sourceUri ?? url,
    }),
    title: page.show.title, ...(page.show.artworkUrl ? { artworkUrl: page.show.artworkUrl } : {}),
  };
  return { page, record };
}
