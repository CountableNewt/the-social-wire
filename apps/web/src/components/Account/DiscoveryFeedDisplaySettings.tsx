"use client";

import type { useFeedDisplayPreferences } from "@/hooks/useFeedDisplayPreferences";
import { articleTopics } from "@/lib/articleTopics";
import { TOP_LEVEL_FEED_LABELS, type TopLevelFeed } from "@/lib/feedPreferences";
import { podcastsEnabled } from "@/lib/podcasts/podcastsEnabled";
import { SOCIAL_DESTINATIONS, type NavigationID } from "@/lib/sidebarNavigation";
import { FeedDisplayGroup, type DisplayRow } from "./FeedDisplayGroup";
import { ToolsVisibilitySettings } from "./ToolsVisibilitySettings";

type Props = Pick<ReturnType<typeof useFeedDisplayPreferences>,
  "preferences" | "isPending" | "setDiscoveryFeedVisible" | "setNavigationVisible" |
  "setFeedVisible" | "setFeedUnreadCountVisible" | "setToolsSectionVisible" | "setToolVisible"
> & { savedLabel: string };

export function DiscoveryFeedDisplaySettings(props: Props) {
  const { preferences, isPending, setDiscoveryFeedVisible, setNavigationVisible } = props;
  const item = (id: NavigationID) => ({
    visible: !preferences.hiddenTools.includes(id),
    onChange: (value: boolean) => setNavigationVisible(id, value),
  });
  const feed = (id: TopLevelFeed): DisplayRow => ({
    label: id === "readLater" ? props.savedLabel : TOP_LEVEL_FEED_LABELS[id],
    visible: preferences.visibleFeeds.includes(id),
    onChange: value => props.setFeedVisible(id, value),
    count: {
      visible: preferences.feedsWithUnreadCounts.includes(id),
      onChange: value => props.setFeedUnreadCountVisible(id, value),
    },
  });
  const media: DisplayRow[] = [{ label: "Streams", ...item("media:streams") }];
  if (podcastsEnabled()) media.push({
    label: "Podcasts",
    visible: preferences.showPodcasts,
    onChange: value => setDiscoveryFeedVisible("podcasts", value),
  });

  return (
    <div className="mt-2 divide-y">
      <FeedDisplayGroup label="Read Later" disabled={isPending} {...item("section:readLater")}
        rows={[feed("readLater"), feed("archive")]} />
      <FeedDisplayGroup label="Social" disabled={isPending} visible={preferences.showSocial}
        onChange={value => setDiscoveryFeedVisible("social", value)}
        rows={SOCIAL_DESTINATIONS.map(({ section, name }) => ({
          label: name,
          ...item(`social:${section}`),
          count: section === "notifications" || section === "messages" ? item(`count:${section}`) : undefined,
        }))} />
      <FeedDisplayGroup label="News" disabled={isPending} {...item("section:news")}
        rows={[feed("subscribed"), feed("following"), ...articleTopics.map(({ id, label }) => ({
          label, ...item(`topic:${id}`),
        }))]} />
      <FeedDisplayGroup label="Media" disabled={isPending} {...item("section:media")} rows={media} />
      <ToolsVisibilitySettings {...props} />
      <FeedDisplayGroup label="Lists" disabled={isPending} {...item("section:lists")} />
    </div>
  );
}
