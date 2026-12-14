import type { OAuthSession } from "@atproto/oauth-client-browser";
import { MAX_OPML_FEEDS, MAX_OPML_FILE_BYTES, opmlOutlines } from "@/lib/opmlImport";
import { validateRssFeedFetchUrl } from "@/lib/rssFeedCore";
import { assertShareableFeedUrl } from "@/lib/skyreaderSubscriptionScope";
import { resolvePodcastSubscription } from "./resolveSubscription";
import { listPodcastSubscriptions, savePodcastSubscription } from "./spaceState";
import type { PodcastSubscription } from "./types";

export type PodcastOutline = { url: string; title: string; privateFeed: boolean };
type Subscription = Pick<PodcastSubscription, "feedUrl" | "title" | "kind">;

// The AppView only accepts public HTTPS feeds with feed-format parameters.
function feedUrl(value: string) {
  const result = validateRssFeedFetchUrl(value);
  if (!result.ok) return;
  const url = result.url;
  url.protocol = "https:";
  url.hash = "";
  if (url.href.length <= 4096) return url.href;
}

function looksPrivate(value: string) {
  try { assertShareableFeedUrl(value); } catch { return true; }
  return [...new URL(value).searchParams].some(([key, value]) =>
    !/^(feed|format)$/i.test(key) || !/^(rss|rss2|atom|rdf|xml)$/i.test(value));
}

export function parsePodcastOpml(xml: string) {
  if (new TextEncoder().encode(xml).length > MAX_OPML_FILE_BYTES) throw new Error("Choose an OPML file up to 2 MB.");
  const feeds = new Map<string, PodcastOutline>();
  let invalid = 0, duplicates = 0;
  for (const { xmlUrl, label, privateFeed } of opmlOutlines(xml)) {
    const url = feedUrl(xmlUrl);
    if (!url) { invalid++; continue; }
    const prior = feeds.get(url);
    if (prior) {
      duplicates++;
      // A later private marker must override any earlier public duplicate.
      prior.privateFeed ||= privateFeed;
      continue;
    }
    if (feeds.size >= MAX_OPML_FEEDS) throw new Error("This file contains too many feeds.");
    const title = label && !label.includes("://") ? label : new URL(url).hostname;
    feeds.set(url, { url, title, privateFeed: privateFeed || looksPrivate(url) });
  }
  if (!feeds.size) throw new Error("No supported podcast feeds were found in this file.");
  return { feeds: [...feeds.values()], invalid, duplicates };
}

export function podcastExportFeeds(subscriptions: readonly Subscription[]) {
  const feeds = new Map<string, PodcastOutline>();
  for (const subscription of subscriptions) {
    const url = feedUrl(subscription.feedUrl);
    if (!url) continue;
    const privateFeed = subscription.kind === "private" || looksPrivate(url);
    if (!feeds.has(url) || privateFeed) feeds.set(url, { url, title: subscription.title, privateFeed });
  }
  return [...feeds.values()];
}

export function podcastOpmlXml(feeds: readonly PodcastOutline[], includePrivate = false) {
  const xml = document.implementation.createDocument(null, "opml");
  const root = xml.documentElement;
  root.setAttribute("version", "2.0");
  const head = root.appendChild(xml.createElement("head"));
  head.appendChild(xml.createElement("title")).textContent = "Podcast Subscriptions";
  const body = root.appendChild(xml.createElement("body"));
  for (const feed of feeds) {
    if (feed.privateFeed && !includePrivate) continue;
    const outline = body.appendChild(xml.createElement("outline"));
    outline.setAttribute("type", "rss");
    outline.setAttribute("text", feed.title);
    outline.setAttribute("title", feed.title);
    outline.setAttribute("xmlUrl", feed.url);
    if (feed.privateFeed) outline.setAttribute("private", "true");
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + new window.XMLSerializer().serializeToString(xml);
}

// putSubscriptions accepts at most 500 public shows. Keep a large import from breaking library refresh.
export const MAX_PUBLIC_PODCASTS = 500;

export async function importPodcastOpml({
  feeds, session, isCurrent, signal, onProgress,
}: {
  feeds: readonly PodcastOutline[];
  session: OAuthSession;
  isCurrent: () => boolean;
  signal: AbortSignal;
  onProgress: (completed: number) => void;
}) {
  const guard = () => {
    signal.throwIfAborted();
    if (!isCurrent()) throw new Error("Your account changed.");
  };
  guard();
  const subscriptions = await listPodcastSubscriptions(session);
  guard();
  const urls = new Set(subscriptions.map(sub => feedUrl(sub.feedUrl)));
  const ids = new Set(subscriptions.flatMap(sub => sub.kind === "public" && sub.showId ? [sub.showId] : []));
  let imported = 0, skipped = 0, limitReached = false, rateLimited = false;
  const failed = new Set<string>();
  for (const [index, feed] of feeds.entries()) {
    guard();
    try {
      if (urls.has(feed.url)) { skipped++; continue; }
      if (!feed.privateFeed && ids.size >= MAX_PUBLIC_PODCASTS) {
        limitReached = true;
        failed.add(feed.url);
        continue;
      }
      const { record } = await resolvePodcastSubscription(session, feed.url, feed.privateFeed, signal);
      guard();
      if (record.showId && ids.has(record.showId)) { skipped++; continue; }
      await savePodcastSubscription(session, record);
      guard();
      imported++;
      urls.add(feed.url);
      urls.add(feedUrl(record.feedUrl));
      if (record.showId) ids.add(record.showId);
    } catch (error) {
      guard();
      failed.add(feed.url);
      if (error && typeof error === "object" && "status" in error && error.status === 429) {
        rateLimited = true;
        for (const pending of feeds.slice(index + 1)) failed.add(pending.url);
        break;
      }
    } finally { onProgress(index + 1); }
  }
  return { imported, skipped, failed, limitReached, rateLimited };
}
