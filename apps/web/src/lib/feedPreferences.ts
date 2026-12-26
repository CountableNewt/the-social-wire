import type { PreferencesRecord } from "@/lib/pdsClient";

export const TOP_LEVEL_FEEDS = [
  "readLater",
  "archive",
  "subscribed",
  "following",
] as const;

export type TopLevelFeed = (typeof TOP_LEVEL_FEEDS)[number];
/** Reader navigation also includes server-capability feeds that are not PDS preferences. */
export type ReaderNavigationFeed = TopLevelFeed | "social";
export type RssArticleOpenMode = "reader" | "original";

export const TOP_LEVEL_FEED_LABELS: Record<TopLevelFeed, string> = {
  readLater: "Read Later",
  archive: "Archive",
  subscribed: "Subscribed",
  following: "Following",
};

export type FeedDisplayPreferences = {
  showSocial: boolean;
  showPodcasts: boolean;
  showToolsSection: boolean;
  hiddenTools: string[];
  visibleFeeds: TopLevelFeed[];
  feedsWithUnreadCounts: TopLevelFeed[];
  rssArticleOpenMode: RssArticleOpenMode;
  automaticallyMarkAsRead: boolean;
};

export const DEFAULT_FEED_DISPLAY_PREFERENCES: FeedDisplayPreferences = {
  showSocial: true,
  showPodcasts: true,
  showToolsSection: true,
  hiddenTools: [],
  visibleFeeds: [...TOP_LEVEL_FEEDS],
  feedsWithUnreadCounts: [...TOP_LEVEL_FEEDS],
  rssArticleOpenMode: "original",
  automaticallyMarkAsRead: true,
};

const STORAGE_PREFIX = "the-social-wire.feed-display.v1";

function isTopLevelFeed(value: unknown): value is TopLevelFeed {
  return (
    typeof value === "string" &&
    (TOP_LEVEL_FEEDS as readonly string[]).includes(value)
  );
}

export function isRssArticleOpenMode(
  value: unknown,
): value is RssArticleOpenMode {
  return value === "reader" || value === "original";
}

export function normalizeFeedDisplayPreferences(
  value:
    | Pick<
        PreferencesRecord,
        | "visibleFeeds"
        | "showSocial"
        | "showPodcasts"
        | "showToolsSection"
        | "hiddenTools"
        | "showTopLevelFeedUnreadCounts"
        | "feedsWithUnreadCounts"
        | "rssArticleOpenMode"
        | "automaticallyMarkAsRead"
      >
    | FeedDisplayPreferences
    | null
    | undefined,
): FeedDisplayPreferences {
  const visibleFeeds = Array.isArray(value?.visibleFeeds)
    ? Array.from(new Set(value.visibleFeeds.filter(isTopLevelFeed)))
    : [...DEFAULT_FEED_DISPLAY_PREFERENCES.visibleFeeds];
  const legacyShowCounts =
    value && "showTopLevelFeedUnreadCounts" in value
      ? value.showTopLevelFeedUnreadCounts
      : undefined;
  const requestedCountFeeds = Array.isArray(value?.feedsWithUnreadCounts)
    ? value.feedsWithUnreadCounts.filter(isTopLevelFeed)
    : (legacyShowCounts ?? true)
      ? visibleFeeds
      : [];
  const requestedCountFeedSet = new Set(requestedCountFeeds);
  return {
    showToolsSection: value?.showToolsSection !== false,
    hiddenTools: Array.isArray(value?.hiddenTools) ? Array.from(new Set(value.hiddenTools.filter(id => typeof id === "string"))) : [],
    showSocial: value?.showSocial !== false,
    showPodcasts: value?.showPodcasts !== false,
    visibleFeeds,
    feedsWithUnreadCounts: TOP_LEVEL_FEEDS.filter(
      (feed) =>
        visibleFeeds.includes(feed) &&
        requestedCountFeedSet.has(feed),
    ),
    automaticallyMarkAsRead: value?.automaticallyMarkAsRead !== false,
    rssArticleOpenMode: isRssArticleOpenMode(value?.rssArticleOpenMode)
      ? value.rssArticleOpenMode
      : DEFAULT_FEED_DISPLAY_PREFERENCES.rssArticleOpenMode,
  };
}

export function feedIsVisible(preferences: FeedDisplayPreferences, feed: TopLevelFeed) {
  const section = feed === "archive" || feed === "readLater" ? "section:readLater" : "section:news";
  return preferences.visibleFeeds.includes(feed) && !preferences.hiddenTools.includes(section);
}

export function feedDisplaysUnreadCount(
  preferences: FeedDisplayPreferences,
  feed: TopLevelFeed,
): boolean {
  return (
    feedIsVisible(preferences, feed) &&
    preferences.feedsWithUnreadCounts.includes(feed)
  );
}

export function nextVisibleFeed(
  hiddenFeed: TopLevelFeed,
  visibleFeeds: readonly TopLevelFeed[],
): TopLevelFeed {
  const visible = new Set(visibleFeeds);
  const start = TOP_LEVEL_FEEDS.indexOf(hiddenFeed);
  for (let offset = 1; offset <= TOP_LEVEL_FEEDS.length; offset += 1) {
    const candidate =
      TOP_LEVEL_FEEDS[(start + offset) % TOP_LEVEL_FEEDS.length]!;
    if (visible.has(candidate)) return candidate;
  }
  return "subscribed";
}

export function loadCachedFeedDisplayPreferences(
  storage: Pick<Storage, "getItem">,
  viewerDid: string,
): FeedDisplayPreferences | null {
  try {
    const raw = storage.getItem(`${STORAGE_PREFIX}:${viewerDid}`);
    return raw
      ? normalizeFeedDisplayPreferences(
          JSON.parse(raw) as FeedDisplayPreferences,
        )
      : null;
  } catch {
    return null;
  }
}

export function saveCachedFeedDisplayPreferences(
  storage: Pick<Storage, "setItem">,
  viewerDid: string,
  preferences: FeedDisplayPreferences,
): void {
  try {
    storage.setItem(
      `${STORAGE_PREFIX}:${viewerDid}`,
      JSON.stringify(normalizeFeedDisplayPreferences(preferences)),
    );
  } catch {
    // Private browsing and quota failures must not block reader navigation.
  }
}
