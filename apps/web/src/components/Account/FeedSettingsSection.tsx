"use client";

import { Switch } from "@/components/ui/switch";
import { DiscoveryFeedDisplaySettings } from "@/components/Account/DiscoveryFeedDisplaySettings";
import { ReadLaterSettingsSection } from "@/components/Account/ReadLaterSettingsSection";
import { useFeedDisplayPreferences } from "@/hooks/useFeedDisplayPreferences";
import { useConfiguredReadLaterService } from "@/hooks/useReadLaterPreferences";

export function FeedSettingsSection() {
  const configuredReadLater = useConfiguredReadLaterService();
  const settings = useFeedDisplayPreferences();
  const { preferences, setRssArticleOpenInReader, setAutomaticallyMarkAsRead, automaticReadReady, isPending, error } = settings;
  const savedLabel = configuredReadLater.serviceId === "semble"
    ? configuredReadLater.sembleConnection?.collectionName || "Semble Collection"
    : "Saved";

  return (
    <div className="flex flex-col gap-4">
      <section className="divide-y px-4">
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
        <p className="mt-1 text-xs text-muted-foreground">Expand a section to choose tabs and unread counts.</p>
        <DiscoveryFeedDisplaySettings {...settings} savedLabel={savedLabel} />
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
