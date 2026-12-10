"use client";

import { ToolsVisibilitySettings } from "./ToolsVisibilitySettings";
import { Switch } from "@/components/ui/switch";
import { DiscoveryFeedDisplaySettings } from "@/components/Account/DiscoveryFeedDisplaySettings";
import { ReadLaterSettingsSection } from "@/components/Account/ReadLaterSettingsSection";
import { useFeedDisplayPreferences } from "@/hooks/useFeedDisplayPreferences";
import { useConfiguredReadLaterService } from "@/hooks/useReadLaterPreferences";
import {
  TOP_LEVEL_FEEDS,
  TOP_LEVEL_FEED_LABELS,
} from "@/lib/feedPreferences";

export function FeedSettingsSection() {
  const configuredReadLater = useConfiguredReadLaterService();
  const {
    preferences,
    setFeedVisible,
    setToolsSectionVisible,
    setToolVisible,
    setDiscoveryFeedVisible,
    setFeedUnreadCountVisible,
    setRssArticleOpenInReader,
    setAutomaticallyMarkAsRead,
    automaticReadReady,
    isPending,
    error,
  } = useFeedDisplayPreferences();
  const displayedFeeds = TOP_LEVEL_FEEDS;
  const feedLabel = (feed: (typeof TOP_LEVEL_FEEDS)[number]) =>
    feed === "readLater" && configuredReadLater.serviceId === "semble"
      ? configuredReadLater.sembleConnection?.collectionName || "Semble Collection"
      : TOP_LEVEL_FEED_LABELS[feed];

  return (
    <div className="flex flex-col gap-4">
      <section className="divide-y">
        <div className="flex min-h-12 items-center justify-between gap-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">Automatically Mark As Read</p>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              Mark articles as read when you open them. Turn this off to use only the mark-as-read buttons.
            </p>
          </div>
          <Switch
            className="shrink-0"
            checked={preferences.automaticallyMarkAsRead}
            disabled={isPending || automaticReadReady === false}
            onCheckedChange={setAutomaticallyMarkAsRead}
            aria-label="Automatically Mark As Read"
          />
        </div>
        <div className="flex min-h-12 items-center justify-between gap-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">
              Open RSS Articles in Reader
            </p>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              Render feed content inside The Social Wire using your appearance
              settings. Turn this off to open the original publisher page.
            </p>
          </div>
          <Switch
            className="shrink-0"
            checked={preferences.rssArticleOpenMode === "reader"}
            disabled={isPending}
            onCheckedChange={setRssArticleOpenInReader}
            aria-label="Open RSS Articles in Reader"
          />
        </div>
      </section>
      <section className="rounded-2xl border bg-card p-4 shadow-[var(--soft-elevation)]">
        <h2 className="text-sm font-bold">Feed Display</h2>
        <div className="mt-3 grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] items-center border-b pb-2 text-xs font-semibold text-muted-foreground">
          <span>Feed</span>
          <span className="justify-self-center">Show Feed</span>
          <span className="justify-self-center">Show Count</span>
        </div>
        <div className="mt-3 divide-y">
          <DiscoveryFeedDisplaySettings
            preferences={preferences}
            isPending={isPending}
            onVisibilityChange={setDiscoveryFeedVisible}
          />
          {displayedFeeds.map((feed) => {
            const feedVisible = preferences.visibleFeeds.includes(feed);
            const countVisible =
              preferences.feedsWithUnreadCounts.includes(feed);
            return (
              <div
                key={feed}
                className="grid min-h-12 grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] items-center py-2 text-sm"
              >
                <span>{feedLabel(feed)}</span>
                <Switch
                  className="justify-self-center"
                  checked={feedVisible}
                  disabled={isPending}
                  onCheckedChange={(value) =>
                    setFeedVisible(feed, value)
                  }
                  aria-label={`Show ${feedLabel(feed)}`}
                />
                <Switch
                  className="justify-self-center"
                  checked={countVisible}
                  disabled={isPending || !feedVisible}
                  onCheckedChange={(value) =>
                    setFeedUnreadCountVisible(feed, value)
                  }
                  aria-label={`Show ${feedLabel(feed)} Count`}
                />
              </div>
            );
          })}
        </div>
        <ToolsVisibilitySettings
          preferences={preferences}
          isPending={isPending}
          setToolsSectionVisible={setToolsSectionVisible}
          setToolVisible={setToolVisible}
        />
      </section>
      <ReadLaterSettingsSection />
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error instanceof Error
            ? error.message
            : "Could not save settings."}
        </p>
      ) : null}
    </div>
  );
}
